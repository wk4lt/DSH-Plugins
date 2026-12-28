"""Stage a new training runtime from existing DSH-Plugins files. Never runs npm."""

import argparse
import json
import shutil
from pathlib import Path

VERSIONS = {"dsh-remote": "0.1.19", "software-workflow": "1.3.0-alpha.10"}
DEPS = {
    "@deepseek-ai/dsh": "0.2.2-rc.5",
    "@deepseek-ai/schemastery": "3.19.0",
    "yaml": "2.9.1",
    "iconv-lite": "0.7.3",
    "tar-stream": "3.3.0",
    "asn1": "0.2.6",
    "bcrypt-pbkdf": "1.0.2",
}


def main():
    p = argparse.ArgumentParser()
    p.add_argument("repo", type=Path, help="DSH-Plugins 仓库根目录")
    p.add_argument("--out", type=Path, default=Path("runtime"))
    a = p.parse_args()
    folder = a.repo / "plugins"
    for name, version in VERSIONS.items():
        if (
            json.loads((folder / name / "package.json").read_text(encoding="utf8"))[
                "version"
            ]
            != version
        ):
            raise SystemExit(f"需要 {name} {version}")
    a.out.mkdir()
    for name in VERSIONS:
        dest = a.out / "plugins" / name
        dest.mkdir(parents=True)
        src = folder / name
        shutil.copyfile(src / "package.json", dest / "package.json")
        if name == "dsh-remote":
            for part in ("lib", "vendor"):
                shutil.copytree(
                    src / part,
                    dest / part,
                    ignore=shutil.ignore_patterns("node_modules"),
                )
        else:
            for js in src.glob("*.js"):
                shutil.copyfile(js, dest / js.name)
    (a.out / "package.json").write_text(
        json.dumps(
            {"name": "dsh-gepa-runtime", "private": True, "dependencies": DEPS},
            indent=2,
        ),
        encoding="utf8",
    )
    print("插件已复制到", a.out, "。按 README 使用 npm 离线缓存或内网镜像安装依赖。")


if __name__ == "__main__":
    main()
