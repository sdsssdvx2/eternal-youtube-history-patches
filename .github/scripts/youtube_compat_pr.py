#!/usr/bin/env python3
"""Helpers for the daily YouTube compatibility pull request (youtube-compat-pr.yml).

Commands:
  target <Morphe youtube Constants.kt>
      Print "<version> <minSdk>" of the first non-experimental YouTube target that Morphe declares.
      This is the version the private builder (eternal-android-builds build-android.yml) builds
      first, provided Eternal declares it compatible.
  has <EternalHistoryPatch.kt> <version>
      Print "present" or "missing" (exit 0 either way).
  add <EternalHistoryPatch.kt> <version> <minSdk>
      Add one AppTarget inside the MORPHE_COMPAT block, keeping every existing entry, newest first.
      The file is written only after the result has been parsed back and checked.

Every failure exits non-zero before anything is written.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

START = "        // MORPHE_COMPAT_START"
END = "        // MORPHE_COMPAT_END"
VERSION = re.compile(r"\d+(?:\.\d+){1,3}")


def version_key(value: str) -> tuple[int, ...]:
    return tuple(int(part) for part in value.split("."))


def check_version(value: str) -> str:
    if not VERSION.fullmatch(value):
        raise ValueError(f"not a YouTube version: {value!r}")
    return value


def check_sdk(value: int) -> int:
    if not 21 <= value <= 60:
        raise ValueError(f"implausible minSdk: {value}")
    return value


def morphe_first_stable(constants_text: str) -> tuple[str, int]:
    for body in re.findall(r"AppTarget\((.*?)\)", constants_text, flags=re.S):
        version = re.search(r'version\s*=\s*"([^"]+)"', body)
        if not version or re.search(r"isExperimental\s*=\s*true", body):
            continue
        sdk = re.search(r"minSdk\s*=\s*(\d+)", body)
        if not sdk:
            raise ValueError(f"Morphe target {version.group(1)} has no minSdk")
        return check_version(version.group(1)), check_sdk(int(sdk.group(1)))
    raise ValueError("No stable Morphe YouTube target was found")


def block_bounds(text: str) -> tuple[int, int]:
    if text.count(START) != 1 or text.count(END) != 1:
        raise ValueError("MORPHE_COMPAT markers must each appear exactly once in EternalHistoryPatch.kt")
    start = text.index(START)
    end = text.index(END) + len(END)
    if end < start:
        raise ValueError("MORPHE_COMPAT markers are out of order")
    return start, end


def eternal_targets(text: str) -> list[tuple[str, int]]:
    start, end = block_bounds(text)
    block = text[start:end]
    result: list[tuple[str, int]] = []
    for body in re.findall(r"AppTarget\((.*?)\)", block, flags=re.S):
        version = re.search(r'version\s*=\s*"([^"]+)"', body)
        sdk = re.search(r"minSdk\s*=\s*(\d+)", body)
        if not version or not sdk:
            raise ValueError(f"Unreadable AppTarget in MORPHE_COMPAT block: {body.strip()!r}")
        result.append((check_version(version.group(1)), int(sdk.group(1))))
    if not result:
        raise ValueError("MORPHE_COMPAT block has no AppTarget")
    return result


def render(targets: list[tuple[str, int]]) -> str:
    blocks = [
        "        AppTarget(\n"
        f'            version = "{version}",\n'
        f"            minSdk = {sdk}\n"
        "        )"
        for version, sdk in targets
    ]
    return START + "\n" + ",\n".join(blocks) + "\n" + END


def add_target(text: str, version: str, sdk: int) -> str:
    check_version(version)
    check_sdk(sdk)
    before = eternal_targets(text)
    if any(v == version for v, _ in before):
        raise ValueError(f"{version} is already declared")
    after = sorted(before + [(version, sdk)], key=lambda t: version_key(t[0]), reverse=True)
    start, end = block_bounds(text)
    updated = text[:start] + render(after) + text[end:]
    # Parse the result back: exactly the old entries plus the new one, and nothing outside the
    # block changed.
    parsed = eternal_targets(updated)
    if sorted(parsed) != sorted(before + [(version, sdk)]):
        raise ValueError("Re-parsed compatibility list does not match the intended change")
    new_start, new_end = block_bounds(updated)
    if updated[:new_start] != text[:start] or updated[new_end:] != text[end:]:
        raise ValueError("Text outside the MORPHE_COMPAT block would change")
    return updated


def main(argv: list[str]) -> int:
    if len(argv) >= 2 and argv[1] == "target" and len(argv) == 3:
        version, sdk = morphe_first_stable(Path(argv[2]).read_text(encoding="utf-8"))
        print(f"{version} {sdk}")
        return 0
    if len(argv) >= 2 and argv[1] == "has" and len(argv) == 4:
        version = check_version(argv[3])
        targets = eternal_targets(Path(argv[2]).read_text(encoding="utf-8"))
        print("present" if any(v == version for v, _ in targets) else "missing")
        return 0
    if len(argv) >= 2 and argv[1] == "add" and len(argv) == 5:
        path = Path(argv[2])
        updated = add_target(path.read_text(encoding="utf-8"), argv[3], int(argv[4]))
        path.write_text(updated, encoding="utf-8")
        print(f"Added YouTube {argv[3]} (minSdk {argv[4]})")
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    try:
        raise SystemExit(main(sys.argv))
    except (ValueError, OSError) as error:
        print(f"::error::{error}", file=sys.stderr)
        raise SystemExit(1)
