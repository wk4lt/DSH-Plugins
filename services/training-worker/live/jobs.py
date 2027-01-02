"""Trusted controller. No hidden checks or historical solutions in worker requests."""

import base64
import difflib
import hashlib
import ipaddress
import json
import re
import subprocess
import tempfile
import uuid
import zipfile
import zlib
from pathlib import Path

from dsh_frame import require
from intranet import NETWORKS, Model

from .bridge import TOOLS, session
from .events import emit, check_stop

HERE = Path(__file__).resolve().parent
PHASES = ("build", "regression", "acceptance")


def encode(data):
    return base64.b64encode(data).decode()


def files(folder):
    result = {}
    require(folder.is_dir() and not folder.is_symlink(), f"缺少目录 {folder}")
    total = 0
    for p in sorted(folder.rglob("*")):
        require(
            not p.is_symlink() and p.name not in {".git", ".env", ".ssh", ".dsh"},
            "快照包含链接、仓库历史或敏感目录",
        )
        if p.is_dir():
            continue
        total += p.stat().st_size
        require(
            p.is_file() and total <= 32 * 1024**2,
            "请使用 32 MiB 内的最小可构建任务快照",
        )
        result[p.relative_to(folder).as_posix()] = encode(p.read_bytes())
    return result


def cases(path):
    splits = {k: [] for k in ["train", "val", "test"]}
    ids, groups, questions = set(), {}, set()
    for spec in json.loads(path.read_text(encoding="utf-8-sig")):
        name, group, split = spec["id"], spec["group"], spec["split"]
        require(
            re.fullmatch("[A-Za-z0-9_-]+", name) and name not in ids, "重复或无效 ID"
        )
        require(
            group and split in splits and groups.setdefault(group, split) == split,
            "同源任务跨集合",
        )
        ids.add(name)
        root = path.parent / name
        task = (root / "task.md").read_text(encoding="utf-8-sig").strip()
        key = "".join(task.split()).casefold()
        require(key and key not in questions, "题目为空或重复")
        questions.add(key)
        base = files(root / "before")
        patch = files(root / "after")
        paths = sorted(spec["editable"])
        require(
            paths and set(paths) == set(patch) and len(set(paths)) == len(paths),
            "after 必须逐项包含全部允许提交的文件",
        )
        require(
            all(len(base64.b64decode(b)) <= 2 * 1024**2 for b in patch.values()),
            "单个提交文件最多 2 MiB",
        )
        checks = files(root / "checks")
        require(
            set(checks) == {s + ".sh" for s in PHASES},
            "checks 需要 build、regression 和 acceptance 三个 sh 脚本",
        )
        require(
            all(b"\r" not in base64.b64decode(s) for s in checks.values()),
            "验收脚本须使用 LF 换行",
        )
        require({**base, **patch} != base, "交付代码与初始代码一致")
        splits[split].append(
            dict(
                id=name,
                split=split,
                group=group,
                task=task,
                base=base,
                patch=patch,
                editable=paths,
                checks=checks,
            )
        )
    require(all(splits.values()), "训练、验证、留出三组均不能为空")
    return splits


def endpoint(item):
    host = item["host"]
    require(
        any(
            ipaddress.IPv4Address(host) in network
            for network in NETWORKS
            if network.version == 4
        ),
        "SSH 只允许私有 IPv4 或回环地址",
    )
    require(
        re.fullmatch("[A-Za-z_][A-Za-z0-9_.-]*", item["username"])
        and item["username"] != "root",
        "使用普通 Linux 测试账号",
    )
    require(type(item["port"]) is int and 1 <= item["port"] <= 65535, "SSH 端口无效")
    key = Path(item["privateKeyPath"]).expanduser().resolve(strict=True)
    require(key.is_file(), "缺少 SSH 密钥")
    item["privateKeyPath"] = str(key)
    parts = item["hostKey"].split()
    require(
        len(parts) >= 2 and parts[0] == "ssh-ed25519", "填入受信的 SSH Ed25519 主机公钥"
    )
    item["fingerprint"] = encode(
        hashlib.sha256(base64.b64decode(parts[1], validate=True)).digest()
    )
    item["hostKey"] = " ".join(parts[:2])


def rpc(dest, payload, timeout=90):
    # The remote helper is a fixed source file. All dynamic values travel on stdin.
    code = encode(zlib.compress((HERE / "remote.py").read_bytes()))
    remote = (
        "python3 -I -S -c 'import base64,zlib;exec(zlib.decompress(base64.b64decode(\""
        + code
        + "\")))'"
    )
    with tempfile.TemporaryDirectory() as folder:
        known = Path(folder) / "hosts"
        host, port = dest["host"], dest["port"]
        label = host if port == 22 else f"[{host}]:{port}"
        known.write_text(label + " " + dest["hostKey"] + "\n", encoding="ascii")
        cmd = [
            "ssh",
            "-T",
            "-F",
            "none",
            "-o",
            "StrictHostKeyChecking=yes",
            "-o",
            "BatchMode=yes",
            "-o",
            "IdentitiesOnly=yes",
            "-o",
            "ConnectTimeout=10",
            "-o",
            "ForwardAgent=no",
            "-o",
            "ClearAllForwardings=yes",
            "-o",
            "GlobalKnownHostsFile=none",
            "-o",
            'UserKnownHostsFile="' + known.as_posix() + '"',
            "-i",
            dest["privateKeyPath"],
            "-p",
            str(port),
            dest["username"] + "@" + host,
            remote,
        ]
        result = subprocess.run(
            cmd,
            input=json.dumps(payload).encode(),
            capture_output=True,
            timeout=timeout,
        )
        require(
            result.returncode == 0,
            "SSH 或远端 Python 任务失败："
            + result.stderr.decode(errors="replace")[-460:],
        )
        return json.loads(result.stdout)


def verify(cfg, case, sources):
    return rpc(
        cfg["judge"],
        dict(
            action="verify",
            id=uuid.uuid4().hex,
            files=sources,
            checks=case["checks"],
            engine=cfg["engine"],
            image=cfg["image"],
            limit=cfg["check_seconds"],
        ),
        timeout=cfg["check_seconds"] * 3 + 90,
    )


def passed(steps):
    return [s["name"] for s in steps] == list(PHASES) and all(
        s["rc"] == 0 for s in steps
    )


def calibrate(cfg, ds):
    for rows in ds.values():
        for case in rows:
            emit("phase", "校准历史样本 · " + case["id"])
            before = verify(cfg, case, case["base"])
            check_stop()
            after = verify(cfg, case, {**case["base"], **case["patch"]})
            require(
                [s["rc"] for s in before] == [0, 0, 1] and passed(after),
                f"{case['id']} 无法区分历史版本。开发前 {before}，交付后 {after}",
            )
            print("验收校准通过", case["id"], flush=True)


def grade_trial(trace, checks, changed):
    if trace["status"] != "completed" or not changed:
        return 0.0
    if passed(checks):
        return 1.0
    return 0.0


def trial(cfg, model, case, text):
    request = uuid.uuid4().hex
    worker = cfg["worker"]
    path = rpc(worker, dict(action="stage", id=request, files=case["base"]))
    try:
        task = (
            case["task"]
            + "\n允许提交的文件："
            + ", ".join(case["editable"])
            + "。请在远端实际修改、编译并验证。"
        )
        trace = session(cfg, model, path, text, task)
        patch = rpc(
            worker, dict(action="collect", id=request, editable=case["editable"])
        )
    finally:
        rpc(worker, dict(action="clean", id=request))
    checks = []
    if patch is not None:
        require(sorted(patch) == case["editable"], "返回文件范围异常")
        source = {**case["base"], **patch}
        emit("phase", "干净工作区 · 独立编译、回归及新增需求验收")
        checks = verify(cfg, case, source)
    changed = bool(patch) and source != case["base"]
    score = grade_trial(trace, checks, changed)
    summary = {
        "status": trace["status"],
        "changed": changed,
        "steps": len(trace["steps"]),
        "seconds": trace["seconds"],
        "checks": checks,
        "score": score,
    }
    feedback = dict(summary, task=task, trajectory=trace["steps"][-10:])
    return summary, feedback, patch


def run(args, out, gepa, Adapter, asset, page):
    cfg = json.loads(args.config.read_text(encoding="utf-8-sig"))
    for dest in ("worker", "judge"):
        endpoint(cfg[dest])
    require(
        cfg["worker"]["fingerprint"] != cfg["judge"]["fingerprint"]
        or cfg["worker"]["username"] != cfg["judge"]["username"],
        "验收需使用独立 Linux 账号",
    )
    require(
        cfg.get("isolated_worker") is True, "只在独立测试环境配置 isolated_worker=true"
    )
    if cfg["engine"] == "native":
        require(
            cfg.get("disposable_judge") is True,
            "原生模式需要可丢弃、无凭据的隔离验收环境",
        )
        cfg["image"] = ""
    else:
        require(
            cfg["engine"] in ("docker", "podman")
            and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_./:@-]+", cfg["image"]),
            "指定已预载的验收容器镜像",
        )
    for k in ["max_steps", "seconds", "check_seconds"]:
        require(type(cfg[k]) is int and cfg[k] > 0, "无效预算 " + k)
    ds = cases(args.data)
    calibrate(cfg, ds)
    if args.command == "calibrate":
        return
    if not cfg.get("desktop"):
        require(args.kind == "Agent", "Skill 训练需使用 Studio 插件节点")
        cfg["runtime"] = str(Path(cfg["runtime"]).resolve(strict=True))
        require(
            (
                Path(cfg["runtime"]) / "node_modules/@deepseek-ai/dsh/lib/profile-boot.js"
            ).is_file(),
            "未找到 DSH 运行目录",
        )
    _, seed = asset(args)
    model = Model(cfg)
    model.chat([{"role": "user", "content": "仅回复 OK"}])
    train(cfg, ds, seed, model, args, out, gepa, Adapter, page)


def train(cfg, ds, seed, model, args, out, gepa, Adapter, page):
    from gepa.utils.stop_condition import MaxCandidateProposalsStopper

    kind = args.kind
    attempts = []

    class RemoteAdapter(Adapter):
        def evaluate(self, batch, candidate, capture_traces=False):
            scores, outputs, trajectories = [], [], []
            for case in batch:
                self.evals += 1
                require(
                    self.evals <= cfg.get("max_trials", 100),
                    "运行次数达到预算，已保留逐次记录",
                )
                print(f"任务 {self.evals} · {case['split']} / {case['id']}", flush=True)
                text = candidate[kind]
                emit(
                    "trial",
                    f"第 {self.evals} 次会话 · {case['split']} / {case['id']} · "
                    + ("原版" if text == seed else "候选"),
                )
                summary, feedback, patch = trial(cfg, model, case, text)
                digest = hashlib.sha256(text.encode()).hexdigest()
                record = dict(
                    summary, id=case["id"], split=case["split"], agent_sha256=digest
                )
                states = {
                    "build": "编译",
                    "regression": "回归",
                    "acceptance": "新增验收",
                }
                emit(
                    "score",
                    ("通过" if summary["score"] else "未通过")
                    + " · "
                    + " / ".join(
                        states[x["name"]] + " " + str(x["rc"])
                        for x in summary["checks"]
                    )
                    + f" · {summary['steps']} 步 · {summary['seconds']} 秒 · {summary['status']}",
                )
                attempts.append(record)
                with (out / "trials.jsonl").open("a", encoding="utf-8") as f:
                    f.write(json.dumps(record, ensure_ascii=False) + "\n")
                if patch:
                    with zipfile.ZipFile(
                        out / f"submission-{self.evals:03}.zip",
                        "w",
                        zipfile.ZIP_DEFLATED,
                    ) as z:
                        for name, encoded in patch.items():
                            z.writestr(name, base64.b64decode(encoded, validate=True))
                scores.append(summary["score"])
                outputs.append(summary)
                trajectories.append(feedback if case["split"] == "train" else None)
                print(
                    "  ",
                    summary["status"],
                    summary["checks"],
                    "得分",
                    scores[-1],
                    flush=True,
                )
            return gepa.EvaluationBatch(
                outputs=outputs,
                scores=scores,
                trajectories=trajectories if capture_traces else None,
            )

    skill_meta = (cfg.get("desktop") or {}).get("skill") if kind == "Skill" else None
    tool_names = sorted(TOOLS | ({"studio_read_resource"} if skill_meta else set()))
    frame = {"tools": [{"function": {"name": n}} for n in tool_names]}
    if skill_meta:
        frame["skill_name"] = skill_meta.get("name", "")
        frame["skill_resources"] = [r["path"] for r in skill_meta.get("resources", [])]
    runner = RemoteAdapter(
        kind,
        model,
        frame,
        None,
    )
    r = gepa.optimize(
        seed_candidate={kind: seed},
        trainset=ds["train"],
        valset=ds["val"],
        seed=42,
        adapter=runner,
        logger=runner,
        track_best_outputs=False,
        raise_on_exception=True,
        reflection_minibatch_size=min(len(ds["train"]), args.batch),
        stop_callbacks=[
            MaxCandidateProposalsStopper(args.rounds),
            gepa.ScoreThresholdStopper(1.0),
        ],
    )
    winner = r.best_candidate[kind]
    (out / "candidate.md").write_text(winner + "\n", encoding="utf8")
    (out / "baseline.md").write_text(seed + "\n", encoding="utf8")
    diff = "".join(
        difflib.unified_diff(
            (seed + "\n").splitlines(True),
            (winner + "\n").splitlines(True),
            fromfile="baseline",
            tofile="candidate",
        )
    )
    (out / "changes.diff").write_text(diff, encoding="utf8")
    (out / "proposals.json").write_text(
        json.dumps(runner.proposals, ensure_ascii=False, indent=2), encoding="utf8"
    )
    emit("phase", "候选已锁定，开始独立留出测试")
    print("候选已锁定，留出任务开始", flush=True)

    def test(s):
        return runner.evaluate(ds["test"], {kind: s}).scores

    a = test(seed)
    b = test(winner) if winner != seed else a
    verdict = "保留原版"
    if winner != seed and sum(b) > sum(a) and all(x <= y for x, y in zip(a, b)):
        verdict = "可进入人工复核"
    details = [
        dict(id=row["id"], before=x, after=y) for row, x, y in zip(ds["test"], a, b)
    ]
    report = dict(
        mode="DSH Native · SSH 实际执行",
        kind=kind,
        model=model.target,
        reflection=model.teacher,
        validation=r.val_aggregate_scores,
        selected=r.best_idx,
        baseline_test=sum(a) / len(a),
        candidate_test=sum(b) / len(b),
        test=details,
        verdict=verdict,
        evaluations=runner.evals,
        proposals=len(runner.proposals),
        usage=model.totals,
        evaluation_types=["编译", "回归", "新增验收"],
        tool_count=len(TOOLS),
        live=True,
        attempts=attempts,
        dataset_sha256=hashlib.sha256(
            json.dumps(ds, sort_keys=True).encode()
        ).hexdigest(),
    )
    (out / "report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf8"
    )
    (out / "report.html").write_text(page(report, diff), encoding="utf8")
    print(verdict, out / "report.html")
