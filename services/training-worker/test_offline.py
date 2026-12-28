"""Run via python -I -S test_offline.py [optional local DSH fixtures ...]."""

import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT))
from dsh_frame import MARK, render, template
from intranet import Model
from run import DEMO_RULE, EX, asset, dataset, grade, load

fixtures = [Path(x).resolve() for x in sys.argv[1:]] or [EX / "sample-frame.json"]
seed = (EX / "agent.md").read_text(encoding="utf8").strip()


def run(*args, cwd):
    result = subprocess.run(
        [sys.executable, "-I", "-S", str(ROOT / "run.py"), *map(str, args)],
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=35,
        env={
            **os.environ,
            "DSH_GEPA_KEY": "dummy-service-credential",
            "HTTP_PROXY": "http://127.0.0.1:1",
        },
    )
    if result.returncode:
        raise AssertionError(result.stderr)
    return result.stdout


class Tests(unittest.TestCase):
    def test_exact_and_tools(self):
        self.assertEqual(grade({"tools": ["read"]}, {"tools": ["read"]}, None)[0], 1)
        self.assertEqual(grade({"expected": "read"}, "reading", None)[0], 0)

    def test_role(self):
        data = load(EX / "sample-frame.json")
        for wrong in ("no role", seed[:4]):
            with self.assertRaises(ValueError):
                template(data, wrong)
        data["messages"][0]["content"] += "\n\n" + seed
        with self.assertRaises(ValueError):
            template(data, seed)

    def test_no_history(self):
        data = load(EX / "sample-frame.json")
        data["messages"].insert(1, {"role": "assistant", "content": "old"})
        with self.assertRaises(ValueError):
            template(data, seed)

    def test_no_network_demo(self):
        with tempfile.TemporaryDirectory() as d:
            code = """import sys,runpy
def deny(event,args):
    if event.startswith('socket.'):raise AssertionError(event)
sys.addaudithook(deny)
sys.argv=sys.argv[1:]
runpy.run_path(sys.argv[0],run_name='__main__')"""
            subprocess.run(
                [
                    sys.executable,
                    "-I",
                    "-S",
                    "-c",
                    code,
                    str(ROOT / "run.py"),
                    "demo",
                    "--out",
                    "r",
                ],
                cwd=d,
                check=True,
                stdout=subprocess.PIPE,
                timeout=30,
            )
            self.assertEqual(load(Path(d) / "r/report.json")["selected"], 1)

    def test_public_blocked(self):
        for host in ("1.1.1.1", "169.254.169.254", "0.0.0.0", "[::ffff:1.1.1.1]"):
            with self.assertRaises(ValueError):
                Model({"url": f"http://{host}/chat/completions", "model": "m"})

    def test_dataset(self):
        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "x"
            for key in ("duplicate", "same_group"):
                p.write_text(
                    "\n".join(
                        json.dumps(
                            {
                                "split": s,
                                "id": s,
                                "input": s if key == "same_group" else "q",
                                "group": "g" if key == "same_group" else s,
                                "expected": "x",
                            }
                        )
                        for s in ("train", "val", "test")
                    )
                )
                with self.assertRaises(ValueError):
                    dataset(p)

    def test_studio(self):
        from argparse import Namespace

        with tempfile.TemporaryDirectory() as d:
            p = Path(d) / "assets.json"
            p.write_text(
                json.dumps(
                    {
                        "version": 2,
                        "assets": [
                            {
                                "type": "Skill",
                                "id": "a",
                                "content": "---\nname: foo\n---\ncontent",
                            }
                        ],
                    }
                )
            )
            self.assertEqual(
                asset(Namespace(asset=p, id="a", kind="Skill")),
                ("---\nname: foo\n---\n", "content"),
            )

    def test_model_and_snapshot(self):
        records = []

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *a):
                pass

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                records.append(body)
                a, b = body["messages"][0]["content"], body["messages"][-1]["content"]
                text = "CODE"
                if body["model"] == "teacher":
                    text = seed + "\n\n" + DEMO_RULE
                elif DEMO_RULE in a:
                    if "字段编号" in b or "消息定义" in b:
                        text = "PROTO"
                    elif "配置映射" in b:
                        text = "XML"
                self.send_response(200)
                self.end_headers()
                self.wfile.write(
                    json.dumps({"choices": [{"message": {"content": text}}]}).encode()
                )

        with (
            tempfile.TemporaryDirectory() as d,
            HTTPServer(("127.0.0.1", 0), Handler) as server,
        ):
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            cfg = Path(d) / "c.json"
            cfg.write_text(
                json.dumps(
                    {
                        "url": "http://127.0.0.1:%d/v1/chat/completions"
                        % server.server_port,
                        "model": "student",
                        "reflection_model": "teacher",
                    }
                )
            )
            ds = dataset(EX / "tasks.jsonl")
            try:
                run("check", "--config", cfg, cwd=d)
                self.assertEqual(len(records), 2)
                for i, path in enumerate(fixtures):
                    records.clear()
                    out = Path(d) / str(i)
                    run(
                        "train",
                        "--config",
                        cfg,
                        "--asset",
                        EX / "agent.md",
                        "--data",
                        EX / "tasks.jsonl",
                        "--snapshot",
                        path,
                        "--batch",
                        "4",
                        "--out",
                        out,
                        cwd=d,
                    )
                    frame = template(load(path), seed)
                    report = load(out / "report.json")
                    self.assertEqual(report["selected"], 1)
                    self.assertNotIn(
                        "dummy-service-credential",
                        str([f.read_bytes() for f in out.iterdir()]),
                    )
                    for body in records:
                        messages = body["messages"]
                        if body["model"] == "teacher":
                            rows = json.loads(messages[-1]["content"])["training"]
                            self.assertEqual(
                                {r["task"] for r in rows},
                                {r["input"] for r in ds["train"]},
                            )
                        else:
                            self.assertEqual(body.get("tools", []), frame["tools"])
                            p = next(
                                r["input"]
                                for rows in ds.values()
                                for r in rows
                                if r["input"] in messages[-1]["content"]
                            )
                            role = seed + (
                                "\n\n" + DEMO_RULE
                                if DEMO_RULE in messages[0]["content"]
                                else ""
                            )
                            self.assertEqual(messages, render(frame, role, p))
                            self.assertNotIn(MARK, str(messages))
            finally:
                server.shutdown()
                thread.join()


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0]], verbosity=2)
