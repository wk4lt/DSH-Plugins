"""Tests for user-dsh decentralized GEPA mode."""

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PYTHON = sys.executable


class UserDshTests(unittest.TestCase):
    def test_suite_validation_and_full_gepa_loop(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            seed = base / "seed.md"
            seed.write_text("你是一个代码设计专家，帮助用户分析代码并编写设计文档。", encoding="utf8")
            suite = base / "suite.json"
            suite.write_text(
                json.dumps(
                    {
                        "name": "SW 设计测试",
                        "cases": [
                            {
                                "id": "case-train",
                                "split": "train",
                                "group": "g1",
                                "task": "阅读 ~/SW/core 并输出 design.md",
                                "rubric": "必须包含并发策略和错误处理",
                                "verify_cmd": "test -f design.md",
                            },
                            {
                                "id": "case-val",
                                "split": "val",
                                "group": "g2",
                                "task": "阅读 ~/SW/net 并输出 net_design.md",
                                "rubric": "必须说明超时重试机制",
                            },
                            {
                                "id": "case-test",
                                "split": "test",
                                "group": "g3",
                                "task": "阅读 ~/SW/cache 并实现 cache.cpp",
                                "rubric": "代码需符合命名规范并附设计说明",
                                "verify_cmd": "true",
                            },
                        ],
                    },
                    ensure_ascii=False,
                ),
                encoding="utf8",
            )
            cfg = base / "job.json"
            cfg.write_text(
                json.dumps(
                    {
                        "max_steps": 10,
                        "seconds": 60,
                        "model": "user-default-model",
                        "desktop": {
                            "agent": "执行专家",
                            "skill": None,
                        },
                    },
                    ensure_ascii=False,
                ),
                encoding="utf8",
            )
            stop_file = base / "STOP"
            out_dir = base / "results"
            seen = {"trials": 0, "reflects": 0}
            done = threading.Event()

            def mock_dsh_node():
                req_file = base / "rpc.json"
                while not done.is_set():
                    if req_file.exists():
                        try:
                            req = json.loads(req_file.read_text(encoding="utf8"))
                        except Exception:
                            time.sleep(0.05)
                            continue
                        rpc_id = req["rpc"]
                        reply = base / f"{rpc_id}.json"
                        if not reply.exists():
                            if req["type"] == "trial":
                                seen["trials"] += 1
                                improved = "并发策略" in req["prompt"]
                                score = 0.95 if improved else 0.4
                                payload = {
                                    "status": "completed",
                                    "score": score,
                                    "steps": 2,
                                    "seconds": 3,
                                    "verify": {"ran": bool(req["case"]["verify_cmd"]), "rc": 0, "output": "ok"}
                                    if req["case"]["verify_cmd"]
                                    else None,
                                    "rubric": {
                                        "score": score,
                                        "feedback": "完整覆盖并发策略与错误处理" if improved else "缺少并发策略说明",
                                    },
                                    "response": "已完成设计文档",
                                    "artifacts": [{"path": "design.md", "excerpt": "# Design"}],
                                    "trajectory": [{"tool": "rw_read_file", "summary": "read ~/SW/core"}],
                                    "model": "deepseek-chat",
                                }
                            else:
                                seen["reflects"] += 1
                                if seen["reflects"] == 1:
                                    # First attempt intentionally fails validation (empty) to test retry!
                                    payload = {"status": "completed", "text": "", "model": "deepseek-chat"}
                                else:
                                    payload = {
                                        "status": "completed",
                                        "text": "```markdown\n你是一个代码设计专家，帮助用户分析 ~/SW 代码并编写设计文档。\n所有设计文档必须明确给出并发策略、超时重试机制和错误处理。\n```",
                                        "model": "deepseek-chat",
                                    }
                            tmp_reply = reply.with_suffix(".tmp")
                            tmp_reply.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf8")
                            tmp_reply.replace(reply)
                    time.sleep(0.04)

            t = threading.Thread(target=mock_dsh_node, daemon=True)
            t.start()
            try:
                env = {**os.environ, "STUDIO_STOP_FILE": str(stop_file)}
                proc = subprocess.run(
                    [
                        PYTHON,
                        "-I",
                        "-S",
                        "-B",
                        "-X",
                        "utf8",
                        str(ROOT / "run.py"),
                        "user-dsh",
                        "--kind",
                        "Agent",
                        "--asset",
                        str(seed),
                        "--config",
                        str(cfg),
                        "--data",
                        str(suite),
                        "--batch",
                        "1",
                        "--rounds",
                        "1",
                        "--out",
                        str(out_dir),
                    ],
                    env=env,
                    capture_output=True,
                    text=True,
                    encoding="utf8",
                    timeout=90,
                )
            finally:
                done.set()
                t.join(timeout=2)

            self.assertEqual(proc.returncode, 0, f"stderr: {proc.stderr}\nstdout: {proc.stdout}")
            report = json.loads((out_dir / "report.json").read_text(encoding="utf8"))
            candidate = (out_dir / "candidate.md").read_text(encoding="utf8").strip()
            self.assertEqual(report["verdict"], "可进入人工复核")
            self.assertGreater(report["candidate_test"], report["baseline_test"])
            self.assertEqual(report["model"], "deepseek-chat")
            self.assertIn("并发策略", candidate)
            self.assertFalse(candidate.startswith("```"))
            self.assertGreaterEqual(seen["reflects"], 2)


if __name__ == "__main__":
    unittest.main()
