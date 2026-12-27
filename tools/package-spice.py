#!/usr/bin/env python3
"""Build a Cinnamon Spices submission directory from the applet source."""

import argparse
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory

PROJECT = Path(__file__).resolve().parents[1]
APPLET = PROJECT / "mint-monitor@avv"
ASSETS = PROJECT / "spices"


def package(destination):
    metadata = json.loads((APPLET / "metadata.json").read_text(encoding="utf-8"))
    uuid = metadata["uuid"]
    if uuid != APPLET.name:
        raise ValueError("The metadata UUID must match the applet directory")
    target = destination / uuid
    if target.exists():
        raise FileExistsError(f"Package already exists at {target}")

    destination.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".mint-monitor-", dir=destination) as temporary:
        staging = Path(temporary) / uuid
        payload = staging / "files" / uuid
        shutil.copytree(APPLET, payload, ignore=shutil.ignore_patterns(
            "__pycache__", "*.mo", "*.pyc",
        ))
        for asset in ("info.json", "README.md", "screenshot.png"):
            shutil.copy2(ASSETS / asset, staging)
        shutil.copy2(PROJECT / "LICENSE", staging)
        shutil.copy2(PROJECT / "LICENSE", payload)
        staging.rename(target)
    return target


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path, help="directory that will contain the applet UUID")
    args = parser.parse_args()
    try:
        print(package(args.destination.resolve()))
    except (OSError, ValueError, KeyError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
