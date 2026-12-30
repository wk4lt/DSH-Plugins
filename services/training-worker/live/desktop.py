"""Single-job IPC. Only the parent Studio service reads the loopback credential."""
import json
import os
import time
import uuid
from pathlib import Path

from .events import check_stop, emit
from dsh_frame import require


def exchange(cfg, gateway, ticket, remote, text, task, started, errors):
    binding = cfg["desktop"]
    folder = Path(os.environ["STUDIO_STOP_FILE"]).parent
    trial = uuid.uuid4().hex
    skill = binding.get("skill")
    spec = dict(
        trial=trial, port=gateway.server_port, ticket=ticket,
        remotePath=remote, task=task, seconds=cfg["seconds"],
        prompt=binding["agent"] if skill else text,
        context=cfg.get("context", ""), maxTokens=cfg.get("max_tokens", 4096),
        contextWindow=cfg.get("context_window", 131072),
        skill={**skill, "body": text} if skill else None,
    )
    pending = folder / "trial.json"
    reply = folder / (trial + ".json")
    tmp = pending.with_suffix(".tmp")
    tmp.write_text(json.dumps(spec), encoding="utf8")
    tmp.replace(pending)
    try:
        emit("phase", "等待 Studio 插件启动独立 DSH 会话")
        while not reply.exists():
            check_stop()
            if errors:
                break
            require(time.monotonic()-started < cfg["seconds"]+15, "Studio 插件会话超时")
            time.sleep(.12)
        if errors:
            if errors[0] == "step_limit":
                return "step_limit"
            raise ValueError("DSH 模型请求失败 · " + errors[0])
        result = json.loads(reply.read_text(encoding="utf8"))
        require(result["status"] in ("completed","timeout"), "插件执行异常 · " + result.get("stage",""))
        return result["status"]
    finally:
        pending.unlink(missing_ok=True)
        reply.unlink(missing_ok=True)
