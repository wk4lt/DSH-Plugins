"""Synchronous, pinned-address client for a trusted on-premises model gateway."""

import http.client
import ipaddress
import json
import os
import socket
import ssl
from urllib.parse import urlsplit

from dsh_frame import require

NETWORKS = tuple(
    map(
        ipaddress.ip_network,
        (
            "10.0.0.0/8",
            "172.16.0.0/12",
            "192.168.0.0/16",
            "127.0.0.0/8",
            "fc00::/7",
            "::1/128",
        ),
    )
)


class Model:
    def __init__(self, config):
        u = urlsplit(config["url"])
        require(
            u.scheme in ("http", "https")
            and u.hostname
            and not u.username
            and not u.password
            and not u.query
            and not u.fragment
            and u.path.endswith("/chat/completions"),
            "填写内网模型完整 URL，末尾为 /chat/completions",
        )
        self.host, self.port, self.path = (
            u.hostname,
            u.port or (443 if u.scheme == "https" else 80),
            u.path,
        )
        ips = [
            x[4][0]
            for x in socket.getaddrinfo(self.host, self.port, type=socket.SOCK_STREAM)
        ]
        require(
            ips
            and all(
                any(ipaddress.ip_address(ip) in net for net in NETWORKS) for ip in ips
            ),
            "地址不在允许范围内，仅支持本机、RFC1918 内网和 IPv6 ULA",
        )
        self.ip = ips[0]
        self.tls = (
            ssl.create_default_context(cafile=config.get("ca_file"))
            if u.scheme == "https"
            else None
        )
        self.timeout = int(config.get("timeout", 120))
        self.limit = int(config.get("max_tokens", 2048))
        self.target = config["model"]
        self.teacher = config.get("reflection_model") or self.target
        self.totals = {"requests": 0, "tokens_reported": 0}
        self.headers = {"Content-Type": "application/json"}
        if key := os.environ.get("DSH_GEPA_KEY"):
            self.headers["Authorization"] = "Bearer " + key
        require(
            self.target and self.target.strip() and self.timeout > 0 and self.limit > 0,
            "模型名或参数无效",
        )

    def chat(self, messages, tools=None, teacher=False, raw=False):
        payload = {
            "model": self.teacher if teacher else self.target,
            "messages": messages,
            "stream": False,
            "max_tokens": self.limit,
        }
        if tools:
            payload["tools"] = tools
        options = {"host": self.host, "port": self.port, "timeout": self.timeout}
        conn = (
            http.client.HTTPSConnection(**options, context=self.tls)
            if self.tls
            else http.client.HTTPConnection(**options)
        )
        # Keep the hostname for TLS and Host, connect only to the previously checked IP.
        conn._create_connection = lambda address, timeout, *args, **kw: (
            socket.create_connection((self.ip, self.port), timeout)
        )
        try:
            conn.request(
                "POST",
                self.path,
                json.dumps(payload, ensure_ascii=False).encode(),
                self.headers,
            )
            response = conn.getresponse()
            require(
                response.status == 200,
                f"模型 HTTP {response.status}，请检查路径、权限、模型和 tools 支持",
            )
            data = json.loads(response.read(8_000_000))
            self.totals["requests"] += 1
            self.totals["tokens_reported"] += int(
                (data.get("usage") or {}).get("total_tokens") or 0
            )
            choice = data["choices"][0]
            require(
                choice.get("finish_reason") not in ("length", "content_filter"),
                "模型返回被截断或过滤，请检查 max_tokens",
            )
            msg = choice["message"]
            if raw:
                return msg
            if calls := msg.get("tool_calls"):
                require(not teacher, "优化模型意外调用工具")
                return {
                    "tools": [x["function"]["name"] for x in calls],
                    "arguments": [x["function"].get("arguments", "") for x in calls],
                }
            require(
                isinstance(msg.get("content"), str) and msg["content"].strip(),
                "模型没有返回可用正文",
            )
            return msg["content"].strip()
        finally:
            conn.close()

    def instruction(self, system, data):
        return self.chat(
            [
                {"role": "system", "content": system},
                {"role": "user", "content": json.dumps(data, ensure_ascii=False)},
            ],
            teacher=True,
        )
