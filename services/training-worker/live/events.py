"""Opt-in event channel for the Windows Studio worker."""

import json
import os
import re
from pathlib import Path


def check_stop():
    flag = os.environ.get("STUDIO_STOP_FILE")
    if flag and Path(flag).exists():
        raise ValueError("训练已停止")


def safe(value):
    value = str(value)
    for key in ("DSH_GEPA_KEY", "STUDIO_PAIR_CODE"):
        if os.environ.get(key):
            value = value.replace(os.environ[key], "***")
    value = re.sub(
        r"-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)",
        "[私钥已隐藏]",
        value,
    )
    value = re.sub(
        r"""(?i)(bearer\s+|(?:token|password|api[_-]?key|secret|passwd)["']?\s*[:=]\s*["']?|--password\s+)[^\s"',}]+""",
        r"\1***",
        value,
    )
    return (
        value
        if len(value) <= 7800
        else value[:3600] + "\n… 省略部分输出 …\n" + value[-4100:]
    )


def emit(kind, value):
    if os.environ.get("STUDIO_STOP_FILE"):
        check_stop()
        print(
            "STUDIO_EVENT "
            + json.dumps({"kind": kind, "detail": safe(value)}, ensure_ascii=True),
            flush=True,
        )
