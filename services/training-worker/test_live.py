"""Offline checks for calibration, split integrity and the scoring boundary."""

import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from live import jobs
from live.remote import safe_path


class Tests(unittest.TestCase):
    def setUp(self):
        self.ds = jobs.cases(HERE / "tasks/suite.json")
        self.checks = [dict(name=s, rc=0) for s in jobs.PHASES]

    def test_pass(self):
        self.assertEqual(
            jobs.grade_trial(dict(status="completed"), self.checks, True), 1
        )

    def test_gates(self):
        for i in range(3):
            summary = [dict(s) for s in self.checks]
            summary[i]["rc"] = 1
            self.assertEqual(
                jobs.grade_trial(dict(status="completed"), summary, True), 0
            )
        for status in ("timeout", "step_limit"):
            self.assertEqual(
                jobs.grade_trial(dict(status=status), self.checks, True), 0
            )
        for changed, steps in [(False, self.checks), (True, self.checks[:2])]:
            self.assertEqual(
                jobs.grade_trial(dict(status="completed"), steps, changed), 0
            )

    def test_not_discriminating(self):
        with patch.object(jobs, "verify", return_value=self.checks):
            with self.assertRaises(ValueError):
                jobs.calibrate({}, self.ds)

    def test_group_isolation(self):
        with tempfile.TemporaryDirectory() as root:
            dst = Path(root) / "tasks"
            shutil.copytree(HERE / "tasks", dst)
            f = dst / "suite.json"
            x = json.loads(f.read_text())
            x[1]["group"] = x[0]["group"]
            f.write_text(json.dumps(x))
            with self.assertRaises(ValueError):
                jobs.cases(f)

    def test_worker_receives_only_before(self):
        case = self.ds["train"][0]
        requests = []

        def call(dest, x, timeout=90):
            requests.append(x)
            return "/work"

        with (
            patch.object(jobs, "rpc", side_effect=call),
            patch.object(jobs, "session", side_effect=ValueError("failure")),
        ):
            with self.assertRaises(ValueError):
                jobs.trial({"worker": {}}, None, case, "role")
        self.assertEqual([r["action"] for r in requests], ["stage", "clean"])
        self.assertEqual(requests[0]["files"], case["base"])
        self.assertEqual(set(requests[0]), {"id", "action", "files"})

    def test_file_scope(self):
        for name in ("../out", "/abs", ".git/config", "a/../../b", "a\\b"):
            with self.assertRaises(ValueError):
                safe_path(Path("/src"), name)


if __name__ == "__main__":
    unittest.main(verbosity=2)
