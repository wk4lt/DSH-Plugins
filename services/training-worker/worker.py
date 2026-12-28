"""Project-bound, outbound-only Studio training node. Run with python -I -S worker.py."""

import argparse
import getpass
import http.client
import json
import os
from pathlib import Path
import queue
import ssl
import subprocess
import sys
import threading
import time
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from live.events import safe
from live.jobs import cases
from dsh_frame import require


class Unauthorized(Exception):
    pass


def request(link, body):
    url = urlsplit(link["server"])
    require(
        url.scheme in ("https", "http")
        and url.hostname
        and not (
            url.username
            or url.password
            or url.query
            or url.fragment
            or url.path.rstrip("/")
        ),
        "请使用 Studio 服务根地址",
    )
    c = (
        http.client.HTTPSConnection(
            url.hostname,
            url.port,
            timeout=8,
            context=ssl.create_default_context(cafile=link.get("ca")),
        )
        if url.scheme == "https"
        else http.client.HTTPConnection(url.hostname, url.port, timeout=8)
    )
    try:
        c.request(
            "POST",
            "/api/training/node",
            json.dumps(body, ensure_ascii=False).encode(),
            {
                "Content-Type": "application/json",
                "Authorization": "Bearer " + link["key"],
            },
        )
        r = c.getresponse()
        if r.status in (401, 403):
            raise Unauthorized("配对已失效，请重新配对")
        obj = json.loads(r.read())
        if r.status != 200:
            raise ValueError(obj.get("error", "训练接口异常"))
        return obj
    finally:
        c.close()


def inputs(path):
    cfg = json.loads(path.read_text(encoding="utf-8-sig"))
    suites = cfg.get("suites", {"C++ 示例": "tasks/suite.json"})
    paths = {
        name: (path.parent / loc).resolve(strict=True) for name, loc in suites.items()
    }
    catalog = []
    for name, p in paths.items():
        sets = cases(p)
        catalog.append({"name": name, **{k: len(v) for k, v in sets.items()}})
    return (
        cfg,
        paths,
        {
            "action": "poll",
            "model": cfg["model"],
            "teacher": cfg.get("reflection_model") or cfg["model"],
            "maxSeconds": cfg["seconds"],
            "maxSteps": cfg["max_steps"],
            "suites": catalog,
        },
    )


def work(link, job, cfg, paths, base):
    import uuid

    jobid = str(uuid.UUID(job["id"]))
    folder = base / "runs" / jobid
    folder.mkdir(parents=True, exist_ok=False)
    flag = folder / "STOP"
    for field, key in (("max_steps", "steps"), ("seconds", "seconds")):
        require(0 < job[key] <= cfg[field], "超过本机预算")
        cfg[field] = job[key]
    require(0 < job["rounds"] <= 50 and 0 < job["batch"] <= 5000, "超出任务范围")
    asset = folder / "agent.md"
    asset.write_text(job["original"], encoding="utf-8")
    config = folder / "temporary.json"
    config.write_text(json.dumps(cfg), encoding="utf8")
    out = folder / "results"
    cmd = [
        sys.executable,
        "-I",
        "-S",
        "-X",
        "utf8",
        "-u",
        str(ROOT / "run.py"),
        "live",
        "--asset",
        str(asset),
        "--data",
        str(paths[job["suite"]]),
        "--config",
        str(config),
        "--out",
        str(out),
        "--batch",
        str(job["batch"]),
        "--rounds",
        str(job["rounds"]),
    ]
    env = {**os.environ, "STUDIO_STOP_FILE": str(flag)}
    env.pop("STUDIO_PAIR_CODE", None)
    child = subprocess.Popen(
        cmd, cwd=base, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env
    )
    logs = queue.Queue()
    tail = []

    def reader():
        for line in child.stdout:
            text = line.decode("utf-8", "replace").rstrip()
            if text.startswith("STUDIO_EVENT "):
                logs.put(json.loads(text[13:]))
            elif text:
                tail.append(safe(text))
                del tail[:-4]
                print(safe(text)[:160], flush=True)

    reader_thread = threading.Thread(target=reader, daemon=True)
    reader_thread.start()
    pending = []
    seq = 0
    stopped = False
    last = time.monotonic()
    try:
        while True:
            done = child.poll() is not None and not reader_thread.is_alive()
            while len(pending) < 20 and not logs.empty():
                seq += 1
                pending.append({**logs.get(), "seq": seq})
            if done and not pending and logs.empty():
                break
            try:
                ack = request(
                    link,
                    dict(id=jobid, lease=job["lease"], action="sync", events=pending),
                )
                last = time.monotonic()
                if ack.get("closed"):
                    return {"error": "任务已关闭"}
                if ack.get("stop"):
                    stopped = True
                    flag.touch(exist_ok=True)
                pending = [e for e in pending if e["seq"] > ack["cursor"]]
            except (OSError, http.client.HTTPException):
                if time.monotonic() - last > 36:
                    raise ValueError("与 Studio 通信中断")
            time.sleep(0.45)
        if stopped:
            return {"error": "已停止"}
        if child.returncode:
            return {"error": "\n".join(tail) or "训练进程失败"}
        result = json.loads((out / "report.json").read_text(encoding="utf-8"))
        del result["attempts"]
        return {
            "candidate": (out / "candidate.md").read_text(encoding="utf-8").strip(),
            "report": result,
        }
    finally:
        if child.poll() is None:
            flag.touch(exist_ok=True)
            try:
                child.wait(timeout=12)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        config.unlink(missing_ok=True)


def main():
    os.umask(0o077)
    p = argparse.ArgumentParser(description="DSH Studio 训练执行端")
    p.add_argument("--config", default="config.json", type=Path)
    p.add_argument("--pair", metavar="SERVER")
    p.add_argument("--ca")
    p.add_argument("--once", action="store_true")
    args = p.parse_args()
    path = args.config.resolve()
    binding = path.with_suffix(".node.json")
    cfg, paths, advert = inputs(path)
    if args.pair:
        code = os.environ.pop("STUDIO_PAIR_CODE", None) or getpass.getpass(
            "项目配对码："
        )
        link = dict(
            server=args.pair,
            key=code.strip(),
            ca=str(Path(args.ca).resolve()) if args.ca else None,
        )
        info = request(link, {"action": "pair"})
        link.update(info)
        binding.write_text(json.dumps(link), encoding="utf8")
    else:
        require(binding.is_file(), "请先使用 --pair 加 Studio 地址完成配对")
        link = json.loads(binding.read_text(encoding="utf8"))
    print("训练节点", link["name"], "· 等待网页任务", flush=True)
    while True:
        try:
            job = request(link, advert).get("job")
            if not job:
                time.sleep(2)
                continue
            print("启动", job["id"], flush=True)
            try:
                result = work(link, job, cfg.copy(), paths, path.parent)
            except Exception as exc:
                result = {"error": safe(exc)}
            for attempt in range(6):
                try:
                    request(
                        link,
                        dict(
                            id=job["id"], lease=job["lease"], action="finish", **result
                        ),
                    )
                    break
                except (OSError, http.client.HTTPException):
                    time.sleep(2)
            print("任务结束", result.get("error", "已提交候选供审核"), flush=True)
            if args.once:
                return
        except (OSError, http.client.HTTPException) as exc:
            print("Studio 暂不可达", type(exc).__name__, flush=True)
            time.sleep(4)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except Exception as exc:
        sys.exit(safe(exc))
