"""One SSH request per process. Python 3.9+ on Linux. No third-party dependencies."""

import base64
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
from pathlib import Path


def check(ok):
    if not ok:
        raise ValueError("invalid path or trial data")


def safe_path(folder, name):
    check(
        name
        and not name.startswith("/")
        and "\\" not in name
        and all(part not in (".", "..", "", ".git") for part in name.split("/"))
    )
    return folder / name


def put(folder, files):
    for name, encoded in files.items():
        path = safe_path(folder, name)
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_bytes(base64.b64decode(encoded, validate=True))


def verify(root, x):
    src = root / "src"
    src.mkdir()
    put(src, x["files"])
    checks = root / "checks"
    checks.mkdir()

    steps = []
    for label in ["build", "regression", "acceptance"]:
        name = label + ".sh"
        put(checks, {name: x["checks"][name]})
        if x["engine"] == "native":
            # For disposable, isolated Linux judges with no other credentials.
            cmd = ["/bin/bash", str(checks / name)]
        else:
            check(x["engine"] in ("podman", "docker"))
            cmd = [
                x["engine"],
                "run",
                "--rm",
                "--pull=never",
                "--network=none",
                "--name",
                "dsh-" + x["id"],
                "--read-only",
                "--cap-drop=ALL",
                "--security-opt=no-new-privileges",
                "--pids-limit=256",
                "--memory=2g",
                "--tmpfs",
                "/tmp:rw,nosuid,size=256m",
                "-v",
                str(src) + ":/work:rw",
                "-v",
                str(checks) + ":/checks:ro",
                "-w",
                "/work",
                "--entrypoint",
                "/bin/bash",
                x["image"],
                "/checks/" + name,
            ]
        if x["engine"] == "docker":
            cmd[2:2] = ["--user", f"{os.getuid()}:{os.getgid()}"]
        with open(os.devnull, "wb") as out:
            child = subprocess.Popen(
                cmd,
                cwd=src,
                stdout=out,
                stderr=subprocess.STDOUT,
                stdin=subprocess.DEVNULL,
                start_new_session=True,
            )
            try:
                rc = child.wait(timeout=x["limit"])
            except subprocess.TimeoutExpired:
                os.killpg(child.pid, signal.SIGKILL)
                child.wait()
                if x["engine"] != "native":
                    subprocess.run(
                        [x["engine"], "rm", "-f", "dsh-" + x["id"]],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        timeout=15,
                    )
                rc = 124
        if rc in (125, 126, 127):
            raise RuntimeError("missing command, image or container runtime")
        steps.append({"name": label, "rc": rc})
        if rc:
            break
    return steps


def main(x):
    os.umask(0o077)
    action = x["action"]
    if action == "verify":
        with tempfile.TemporaryDirectory(prefix="dsh-judge-") as folder:
            return verify(Path(folder), x)
    check(len(x["id"]) == 32 and all(c in "0123456789abcdef" for c in x["id"]))
    folder = Path.home() / ("dsh-gepa-" + x["id"])
    if action == "stage":
        folder.mkdir(mode=0o700)
        try:
            put(folder, x["files"])
        except Exception:
            shutil.rmtree(folder)
            raise
        return str(folder)
    check(folder.is_dir() and not folder.is_symlink())
    if action == "clean":
        shutil.rmtree(folder)
        return True
    check(action == "collect")
    files = {}
    for name in x["editable"]:
        p = safe_path(folder, name)
        if not p.exists() or p.is_symlink() or p.resolve() != p or not p.is_file():
            return None
        st = p.stat()
        if st.st_size > 2 * 1024 * 1024 or st.st_nlink != 1:
            return None
        files[name] = base64.b64encode(p.read_bytes()).decode()
    return files


if __name__ == "__main__":
    print(json.dumps(main(json.load(sys.stdin))))
