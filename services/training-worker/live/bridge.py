"""DSH's OpenAI streaming interface to an internal non-streaming model."""

import json
import os
import secrets
import subprocess
import tempfile
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from dsh_frame import require
from .events import emit, check_stop

TOOLS = {
    "rw_read_file",
    "rw_list_dir",
    "rw_search",
    "rw_stat",
    "rw_edit",
    "rw_append",
    "rw_write_file",
    "rw_mkdir",
    "rw_exec",
}


def session(cfg, model, remote, prompt, task, debug=False):
    ticket = secrets.token_hex(24)
    steps = []
    errors = []
    pending = {}
    started = time.monotonic()
    limit = cfg["max_steps"]

    class Gateway(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            if (
                self.path != "/v1/chat/completions"
                or self.headers.get("Authorization") != "Bearer " + ticket
            ):
                return self.send_error(403)
            try:
                self.connection.settimeout(30)
                size = int(self.headers.get("Content-Length", 0))
                require(0 < size <= 16_000_000, "请求长度异常")
                body = json.loads(self.rfile.read(size))
                messages = body["messages"]
                skill = cfg.get("desktop", {}).get("skill")
                allowed = TOOLS | ({"studio_read_resource"} if skill else set())
                tools = [t for t in body["tools"] if t["function"]["name"] in allowed]
                names = {t["function"]["name"] for t in tools}
                require("rw_exec" in names, "没有挂载 Remote 执行工具")
                if not steps:
                    text = "\n".join(
                        m["content"] for m in messages if m["role"] == "system"
                    )
                    require(
                        (
                            any(
                                "本题已启用技能 " in str(m["content"])
                                and prompt in str(m["content"])
                                for m in messages if m["role"] == "user"
                            )
                            if skill else text.count(prompt) == 1
                        )
                        and (not skill or cfg["desktop"]["agent"] in text)
                        and remote in str(messages),
                        "专家正文或 SSH 工作区未正确装配",
                    )
                for m in messages:
                    if m.get("role") != "tool":
                        continue
                    tag = pending.pop(m.get("tool_call_id"), None)
                    if not tag:
                        continue
                    output = str(m.get("content", ""))
                    bad = any(
                        flag in output.lower()
                        for flag in ("error:", "failed", "错误", "失败", "denied")
                    ) or ("[exit code:" in output and "[exit code: 0]" not in output)
                    emit("failure" if bad else "output", tag + " · " + output)
                if len(steps) >= limit:
                    errors.append("step_limit")
                    return self.send_error(400)
                check_stop()
                last = [
                    str(m.get("content", ""))[-420:]
                    for m in messages
                    if m["role"] == "tool"
                ]
                if steps and last:
                    steps[-1]["result"] = last[-1]
                msg = model.chat(messages, tools, raw=True)
                delta = {"role": "assistant", "content": msg.get("content") or ""}
                calls = msg.get("tool_calls") or []
                require(len(calls) <= 8, "单步工具调用超过 8 个")
                events = []
                if calls:
                    delta["tool_calls"] = []
                    for i, call in enumerate(calls):
                        func = call["function"]
                        name = func["name"]
                        require(name in names, "工具不在本次会话的允许范围内")
                        params = json.loads(func["arguments"])
                        if name == "rw_exec":
                            params["run_in_background"] = False
                            params["promoteOnTimeout"] = False
                            params["timeoutMs"] = min(
                                600000, int(cfg["seconds"]) * 1000
                            )
                        cid = call.get("id") or "call_" + uuid.uuid4().hex
                        tag = f"{len(steps) + 1}.{i + 1}  {name}"
                        pending[cid] = tag
                        detail = (
                            params.get("command")
                            if name == "rw_exec"
                            else json.dumps(params, ensure_ascii=False)
                        )
                        emit("command", tag + " · " + str(detail))
                        events.append(name)
                        delta["tool_calls"].append(
                            {
                                "index": i,
                                "id": cid,
                                "type": "function",
                                "function": {
                                    "name": name,
                                    "arguments": json.dumps(params, ensure_ascii=False),
                                },
                            }
                        )
                else:
                    require(delta["content"], "内网模型返回空文本")
                    emit("assistant", delta["content"])
                steps.append({"tools": events})
                chunk = {
                    "id": "chatcmpl-" + uuid.uuid4().hex,
                    "object": "chat.completion.chunk",
                    "model": "trial-model",
                    "created": int(time.time()),
                }
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Connection", "close")
                self.end_headers()
                for value, reason in [
                    (delta, None),
                    ({}, "tool_calls" if calls else "stop"),
                ]:
                    packet = dict(
                        chunk,
                        choices=[dict(index=0, delta=value, finish_reason=reason)],
                    )
                    self.wfile.write(
                        (
                            "data: " + json.dumps(packet, ensure_ascii=False) + "\n\n"
                        ).encode()
                    )
                self.wfile.write(b"data: [DONE]\n\n")
            except Exception as exc:
                if debug:
                    print(type(exc), str(exc)[:200], flush=True)
                errors.append(
                    str(exc) if type(exc) is ValueError else type(exc).__name__
                )
                self.send_error(400)

    with (
        tempfile.TemporaryDirectory(prefix="dsh-session-") as root,
        ThreadingHTTPServer(("127.0.0.1", 0), Gateway) as srv,
    ):
        loop = threading.Thread(
            target=srv.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True
        )
        loop.start()
        if cfg.get("desktop"):
            from .desktop import exchange
            try:
                result = exchange(cfg, srv, ticket, remote, prompt, task, started, errors)
                require(steps, "DSH 未发起模型请求")
                return dict(status=result, steps=steps, seconds=round(time.monotonic()-started,1))
            finally:
                srv.shutdown()
                loop.join()
        env = {
            k: v
            for k, v in os.environ.items()
            if k.upper()
            in (
                "PATH",
                "SYSTEMROOT",
                "COMSPEC",
                "WINDIR",
                "LANG",
                "PATHEXT",
                "SYSTEMDRIVE",
            )
        }
        env.update(
            HOME=root,
            USERPROFILE=root,
            DSH_HOME=str(Path(root) / "profile"),
            DSH_TELEMETRY_DISABLED="1",
            TMP=root,
            TEMP=root,
            DSH_TRIAL_TOKEN=ticket,
            TRIAL_DEBUG="1" if debug else "0",
        )
        params = dict(
            root=root,
            worker=cfg["worker"],
            gateway=f"http://127.0.0.1:{srv.server_port}/v1",
            runtime=cfg["runtime"],
            remotePath=remote,
            prompt=prompt,
            task=task,
            context=cfg.get("context", ""),
            contextWindow=cfg.get("context_window", 131072),
            maxTokens=model.limit,
        )
        result = "completed"
        try:
            check_stop()
            process = subprocess.Popen(
                ["node", str(Path(__file__).with_name("runner.mjs"))],
                stdin=subprocess.PIPE,
                cwd=root,
                env=env,
                stdout=subprocess.DEVNULL,
                stderr=None if debug else subprocess.DEVNULL,
            )
            try:
                process.stdin.write(json.dumps(params).encode())
                process.stdin.close()
                while process.poll() is None:
                    check_stop()
                    if time.monotonic() - started > cfg["seconds"]:
                        raise subprocess.TimeoutExpired("DSH", cfg["seconds"])
                    time.sleep(0.2)
            finally:
                if process.poll() is None:
                    process.kill()
                    process.wait()
            if errors:
                if errors[0] == "step_limit":
                    result = "step_limit"
                else:
                    raise ValueError("模型调用异常 " + errors[0])
            elif process.returncode or not (Path(root) / "completed.json").exists():
                f = Path(root) / "failed.json"
                stage = (
                    json.loads(f.read_text(encoding="utf8"))["stage"]
                    if f.exists()
                    else "Node 环境"
                )
                raise ValueError("DSH 失败，检查 " + stage)
        except subprocess.TimeoutExpired:
            require(steps, "DSH 启动或首个模型请求超时")
            result = "timeout"
        finally:
            srv.shutdown()
            loop.join()
    return dict(
        status=result, steps=steps, seconds=round(time.monotonic() - started, 1)
    )
