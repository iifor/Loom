#!/usr/bin/env python3
import argparse
import re
from pathlib import Path


def main():
    parser = argparse.ArgumentParser(description="生成新的 Loom SQLite 迁移文件")
    parser.add_argument("name", help="迁移名称，使用 snake_case")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-z][a-z0-9]*(?:_[a-z0-9]+)*", args.name):
        parser.error("迁移名称必须使用 snake_case")

    root = Path(__file__).resolve().parents[2]
    directory = root / "src-tauri" / "migrations"
    directory.mkdir(parents=True, exist_ok=True)
    versions = [int(path.name.split("_", 1)[0]) for path in directory.glob("[0-9]*_*.sql")]
    version = max(versions, default=0) + 1
    path = directory / f"{version:04d}_{args.name}.sql"
    path.touch(exist_ok=False)
    print(path.relative_to(root))


if __name__ == "__main__":
    main()
