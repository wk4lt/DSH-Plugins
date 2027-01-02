"""User-DSH decentralized GEPA runner.

Zero server-side model keys and zero server-side SSH credentials:
all trial executions, rubric evaluations, and reflection rewrites are dispatched
over the Studio <-> User DSH node RPC channel and run with the user's own DSH model.
"""

import difflib
import hashlib
import json
import os
import re
import statistics
import time
import uuid
from pathlib import Path

from dsh_frame import require
from .bridge import TOOLS
from .events import check_stop, emit


def load_suite(path):
    raw = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    rows = raw["cases"] if isinstance(raw, dict) else raw
    require(isinstance(rows, list) and len(rows) > 0, "题库不能为空")
    splits = {k: [] for k in ("train", "val", "test")}
    ids, groups, questions = set(), {}, set()
    for idx, spec in enumerate(rows, 1):
        require(isinstance(spec, dict), f"第 {idx} 题格式无效")
        name = str(spec.get("id") or "").strip()
        split = str(spec.get("split") or "").strip()
        group = str(spec.get("group") or name).strip()
        task = str(spec.get("task") or "").strip()
        rubric = str(spec.get("rubric") or "").strip()
        reference = str(spec.get("reference") or "").strip()
        verify_cmd = str(spec.get("verify_cmd") or "").strip()
        verify_gate = bool(spec.get("verify_gate", False))
        require(
            re.fullmatch(r"[A-Za-z0-9_.-]{1,120}", name) and name not in ids,
            f"第 {idx} 题 ID 重复或无效",
        )
        require(
            group and split in splits and groups.setdefault(group, split) == split,
            f"题目 {name} 分组无效或同组跨集合",
        )
        key = "".join(task.split()).casefold()
        require(key and key not in questions, f"题目 {name} 内容为空或重复")
        require(
            rubric or verify_cmd,
            f"题目 {name} 须至少填写评分标准 (rubric) 或验收命令 (verify_cmd)",
        )
        ids.add(name)
        questions.add(key)
        splits[split].append(
            {
                "id": name,
                "split": split,
                "group": group,
                "task": task,
                "rubric": rubric,
                "reference": reference,
                "verify_cmd": verify_cmd,
                "verify_gate": verify_gate,
            }
        )
    require(all(splits.values()), "train、val、test 三组题目均不能为空")
    return splits


def rpc_call(spec, timeout_seconds):
    stop_file = os.environ.get("STUDIO_STOP_FILE")
    require(stop_file, "缺少 STUDIO_STOP_FILE 环境变量")
    folder = Path(stop_file).parent
    rpc_id = uuid.uuid4().hex
    payload = {**spec, "rpc": rpc_id}
    pending = folder / "rpc.json"
    reply = folder / (rpc_id + ".json")
    tmp = pending.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf8")
    tmp.replace(pending)
    started = time.monotonic()
    try:
        while not reply.exists():
            check_stop()
            require(
                time.monotonic() - started < timeout_seconds,
                "等待用户 DSH 节点响应超时",
            )
            time.sleep(0.12)
        return json.loads(reply.read_text(encoding="utf8"))
    finally:
        pending.unlink(missing_ok=True)
        reply.unlink(missing_ok=True)


def run_user_dsh(
    args, out, gepa, asset, page, prompt_template, clean_proposal, validate_proposal
):
    from gepa.utils.stop_condition import MaxCandidateProposalsStopper

    cfg = json.loads(args.config.read_text(encoding="utf-8-sig"))
    max_steps = int(cfg.get("max_steps", 20))
    seconds = int(cfg.get("seconds", 300))
    max_trials = int(cfg.get("max_trials", 120))
    require(max_steps > 0 and seconds > 0, "无效的步数或超时参数")

    ds = load_suite(args.data)
    _, seed = asset(args)
    kind = args.kind
    binding = cfg.get("desktop") or {}
    skill_meta = binding.get("skill") if kind == "Skill" else None
    tool_names = sorted(
        TOOLS
        | {"rw_remove", "rw_move"}
        | ({"studio_read_resource"} if skill_meta else set())
    )
    attempts = []
    seen_models = {"target": cfg.get("model") or "用户 DSH 模型", "teacher": cfg.get("reflection_model") or cfg.get("model") or "用户 DSH 模型"}

    class UserDshAdapter:
        def __init__(self):
            self.evals = 0
            self.proposals = []

        def log(self, message):
            pass

        def evaluate(self, batch, candidate, capture_traces=False):
            scores, outputs, trajectories = [], [], []
            for case in batch:
                self.evals += 1
                require(
                    self.evals <= max_trials,
                    "运行次数达到上限，已保留逐次记录",
                )
                text = candidate[kind]
                emit(
                    "trial",
                    f"第 {self.evals} 次会话 · {case['split']} / {case['id']} · "
                    + ("原版" if text == seed else "候选"),
                )
                spec = {
                    "type": "trial",
                    "kind": kind,
                    "case": case,
                    "prompt": binding.get("agent", "") if kind == "Skill" else text,
                    "skill": {**skill_meta, "body": text} if skill_meta else None,
                    "context": cfg.get("context", ""),
                    "maxSteps": max_steps,
                    "seconds": seconds,
                }
                result = rpc_call(spec, seconds + 120)
                status = str(result.get("status") or "failed")
                require(
                    status in ("completed", "timeout", "step_limit"),
                    "用户 DSH 试跑异常 · " + str(result.get("stage") or status),
                )
                if result.get("model"):
                    seen_models["target"] = str(result["model"])
                raw_score = result.get("score", 0.0)
                score = float(raw_score) if isinstance(raw_score, (int, float)) else 0.0
                score = max(0.0, min(1.0, score))
                verify_info = result.get("verify")
                rubric_info = result.get("rubric")
                parts = []
                if verify_info and verify_info.get("ran"):
                    parts.append(
                        f"命令检查 rc={verify_info.get('rc')}"
                    )
                if rubric_info and rubric_info.get("score") is not None:
                    parts.append(f"Rubric {float(rubric_info['score']):.0%}")
                detail_tail = " / ".join(parts) if parts else "完成"
                fb_short = str((rubric_info or {}).get("feedback") or "").strip()
                emit(
                    "score",
                    f"{score:.0%} · {detail_tail} · {int(result.get('steps', 0))} 步 · "
                    f"{int(result.get('seconds', 0))} 秒 · {status}"
                    + (f" · {fb_short[:260]}" if fb_short else ""),
                )
                record = {
                    "id": case["id"],
                    "split": case["split"],
                    "status": status,
                    "steps": int(result.get("steps", 0)),
                    "seconds": int(result.get("seconds", 0)),
                    "score": score,
                    "checks": [
                        {
                            "name": "verify",
                            "rc": int(verify_info["rc"]),
                        }
                    ]
                    if verify_info and verify_info.get("ran") and "rc" in verify_info
                    else [],
                    "verify": verify_info,
                    "rubric": rubric_info,
                    "agent_sha256": hashlib.sha256(text.encode()).hexdigest(),
                }
                attempts.append(record)
                with (out / "trials.jsonl").open("a", encoding="utf-8") as f:
                    f.write(json.dumps(record, ensure_ascii=False) + "\n")
                scores.append(score)
                outputs.append(record)
                if capture_traces and case["split"] == "train":
                    trajectories.append(
                        {
                            "task": case["task"],
                            "rubric": case["rubric"],
                            "verify_cmd": case["verify_cmd"],
                            "status": status,
                            "score": score,
                            "verify": verify_info,
                            "rubric_feedback": fb_short[:1800],
                            "response_excerpt": str(result.get("response") or "")[:1600],
                            "artifacts": (result.get("artifacts") or [])[:6],
                            "trajectory": (result.get("trajectory") or [])[-12:],
                        }
                    )
                else:
                    trajectories.append(None)
            return gepa.EvaluationBatch(
                outputs=outputs,
                scores=scores,
                trajectories=trajectories if capture_traces else None,
            )

        def make_reflective_dataset(self, candidate, eval_batch, components_to_update):
            require(all(eval_batch.trajectories), "禁止验证或测试任务进入改写")
            return {kind: eval_batch.trajectories}

        def propose_new_texts(self, candidate, reflective_dataset, components_to_update):
            old = candidate[kind]
            data = {
                "component": kind,
                "current": old,
                "training": reflective_dataset[kind],
                "available_tools": tool_names,
            }
            if skill_meta:
                data["skill_name"] = skill_meta.get("name", "")
                data["skill_resources"] = [
                    r["path"] for r in skill_meta.get("resources", [])
                ]
            emit("phase", "正在由用户 DSH 模型总结训练问题并生成候选正文")
            new = ""
            problem = None
            for attempt in range(3):
                payload = data if not problem else {**data, "format_error": problem}
                res = rpc_call(
                    {
                        "type": "reflect",
                        "kind": kind,
                        "system": prompt_template,
                        "payload": payload,
                        "seconds": min(300, max(90, seconds)),
                    },
                    min(360, max(120, seconds + 60)),
                )
                if res.get("model"):
                    seen_models["teacher"] = str(res["model"])
                if res.get("status") != "completed":
                    problem = "反思调用失败：" + str(res.get("stage") or res.get("status"))
                    continue
                new = clean_proposal(res.get("text", ""))
                problem = validate_proposal(new, old, kind)
                if not problem:
                    break
            if problem:
                emit("failure", f"GEPA 候选校验失败，已保留当前正文 · {problem}")
                return {kind: old}
            self.proposals.append(new)
            emit("candidate", f"GEPA 已生成第 {len(self.proposals)} 份候选正文")
            return {kind: new}

    runner = UserDshAdapter()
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

    def test(body):
        return runner.evaluate(ds["test"], {kind: body}).scores

    before = test(seed)
    after = test(winner) if winner != seed else before
    verdict = "保留原版"
    if (
        winner != seed
        and statistics.mean(after) > statistics.mean(before)
        and all(x <= y for x, y in zip(before, after))
    ):
        verdict = "可进入人工复核"
    details = [
        {"id": row["id"], "before": x, "after": y}
        for row, x, y in zip(ds["test"], before, after)
    ]
    eval_types = []
    if any(c["rubric"] for cases in ds.values() for c in cases):
        eval_types.append("Rubric 评审")
    if any(c["verify_cmd"] for cases in ds.values() for c in cases):
        eval_types.append("命令/编译检查")
    report = {
        "mode": "用户 DSH 节点 · 只读工作区 + 临时目录执行",
        "kind": kind,
        "model": seen_models["target"],
        "reflection": seen_models["teacher"],
        "validation": r.val_aggregate_scores,
        "selected": r.best_idx,
        "baseline_test": statistics.mean(before),
        "candidate_test": statistics.mean(after),
        "test": details,
        "verdict": verdict,
        "evaluations": runner.evals,
        "proposals": len(runner.proposals),
        "usage": {},
        "evaluation_types": eval_types or ["Rubric 评审"],
        "tool_count": len(tool_names),
        "live": True,
        "attempts": attempts,
        "dataset_sha256": hashlib.sha256(
            json.dumps(ds, sort_keys=True, ensure_ascii=False).encode()
        ).hexdigest(),
    }
    (out / "report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf8"
    )
    (out / "report.html").write_text(page(report, diff), encoding="utf8")
    print(verdict, out / "report.html", flush=True)
