"""Normalize a one-turn DSH model request and replace only two verified slots."""

import json
import secrets
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

MARK = "DSH_GEPA_TASK_97C163"
ROLE = "DSH_GEPA_ROLE_A1487B"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def blocks(content):
    if isinstance(content, str):
        return content
    require(
        isinstance(content, list)
        and all(
            isinstance(b, dict)
            and b.get("type") == "text"
            and isinstance(b.get("text"), str)
            for b in content
        ),
        "只支持纯文本的首轮请求",
    )
    return "\n\n".join(b["text"] for b in content)


def template(body, original):
    messages = []
    if body.get("system"):
        messages.append({"role": "system", "content": blocks(body["system"])})
    for turn in body["messages"]:
        require(
            turn["role"] in ("system", "user"), "请使用新会话，不带历史对话或工具结果"
        )
        messages.append({"role": turn["role"], "content": blocks(turn["content"])})
    require(messages and messages[-1]["role"] == "user", "缺少用户消息")
    tools = []
    for item in body.get("tools") or []:
        if item.get("type") == "function":
            tools.append({"type": "function", "function": item["function"]})
        else:
            tools.append(
                {
                    "type": "function",
                    "function": {
                        "name": item["name"],
                        "description": item.get("description", ""),
                        "parameters": item["input_schema"],
                    },
                }
            )
    data = {"messages": messages, "tools": tools}
    require(
        original.strip() and ROLE not in original and MARK not in original,
        "Agent 正文无效",
    )
    require(ROLE not in str(data), "保留标记冲突")
    require(
        sum(m["content"].count(original) for m in messages) == 1,
        "Agent 正文未唯一匹配。检查版本、空行、换行符及首轮选择",
    )
    require(
        sum(m["content"].count(MARK) for m in messages) == 1
        and MARK in messages[-1]["content"],
        "任务占位符必须在末条用户消息中唯一出现",
    )
    for m in messages:
        if original in m["content"]:
            require(
                m["role"] == "system"
                and "\n\n" + original + "\n\n" in "\n\n" + m["content"] + "\n\n",
                "Agent 必须是系统消息中的独立段落",
            )
            m["content"] = m["content"].replace(original, ROLE)
    return data


def render(frame, role, task):
    return [
        {
            "role": m["role"],
            "content": m["content"].replace(
                ROLE if m["role"] == "system" else MARK,
                role if m["role"] == "system" else task,
            ),
        }
        for m in frame["messages"]
    ]


def capture(original, port, path):
    # Local stand-in for a model. No relay, no request header logging.
    token = secrets.token_hex(12)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            self.connection.settimeout(10)
            if self.headers.get("Origin") or self.headers.get("Host") not in (
                "127.0.0.1:" + str(port),
                "localhost:" + str(port),
            ):
                return self.send_error(403)
            try:
                n = int(self.headers.get("Content-Length", 0))
                require(0 < n <= 8_000_000, "无效请求长度")
                body = json.loads(self.rfile.read(n))
                require(
                    any(
                        token in blocks(m["content"])
                        for m in body["messages"]
                        if m["role"] == "user"
                    ),
                    "请发送本次终端显示的完整标记",
                )
                for msg in body["messages"]:
                    if msg["role"] == "user":
                        msg["content"] = blocks(msg["content"]).replace(token, MARK)
                frame = template(body, original)
            except (ValueError, KeyError, TypeError, AttributeError) as exc:
                print(
                    str(exc) if type(exc) is ValueError else "请求格式不符", flush=True
                )
                return self.send_error(400)
            # Only persist normalized messages and tool definitions.
            with path.open("x", encoding="utf-8") as fp:
                json.dump(
                    {
                        "messages": render(frame, original, MARK),
                        "tools": frame["tools"],
                    },
                    fp,
                    ensure_ascii=False,
                    indent=2,
                )
            self.server.done = True
            self.send_error(400, "Capture complete - no inference")

    require(not path.exists(), "快照已存在，请更换文件名")
    with HTTPServer(("127.0.0.1", port), Handler) as server:
        server.timeout, server.done = 1, False
        print(
            f"仅在临时 DSH 配置中设模型地址为 http://127.0.0.1:{port} ，使用虚拟密钥。"
            f"新会话选好专家后发送下行内容（5 分钟内）：\n{token}",
            flush=True,
        )
        deadline = time.monotonic() + 300
        while not server.done and time.monotonic() < deadline:
            server.handle_request()
        require(server.done, "等待请求超时")
        print("已保存", path, "。DSH 显示 400 为预期，未转发请求。")
