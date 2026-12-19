#!/usr/bin/env python3
"""Verify that every VaultError has an asserting test registration or reasoned reservation."""

import json
import re
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
ERRORS = ROOT / "src" / "errors.rs"
REGISTRY = ROOT / "scripts" / "vault_error_tests.json"


def test_bodies():
    tests = {}
    for path in (ROOT / "src").glob("test*.rs"):
        source = path.read_text(encoding="utf-8")
        for match in re.finditer(r"#\[test\]\s*fn\s+(\w+)\s*\(", source):
            body_start = source.find("{", match.end())
            if body_start < 0:
                continue
            depth = 0
            for index in range(body_start, len(source)):
                if source[index] == "{":
                    depth += 1
                elif source[index] == "}":
                    depth -= 1
                    if depth == 0:
                        tests[match.group(1)] = source[body_start : index + 1]
                        break
    return tests


def main():
    source = ERRORS.read_text(encoding="utf-8")
    enum_match = re.search(r"pub enum VaultError\s*\{(.*?)^\}", source, re.S | re.M)
    if not enum_match:
        raise SystemExit("Unable to find VaultError enum")
    variants = set(re.findall(r"^\s*(\w+)\s*=\s*\d+", enum_match.group(1), re.M))
    registrations = json.loads(REGISTRY.read_text(encoding="utf-8"))
    failures = []

    for missing in sorted(variants - registrations.keys()):
        failures.append(f"{missing}: no test or reserved-code registration")
    for extra in sorted(registrations.keys() - variants):
        failures.append(f"{extra}: registered but absent from VaultError")

    tests = test_bodies()
    for variant, registration in registrations.items():
        if variant not in variants:
            continue
        if isinstance(registration, dict):
            reason = registration.get("reserved", "").strip()
            if set(registration) != {"reserved"} or not reason:
                failures.append(f"{variant}: reserved entry must include a reason")
            continue
        if not isinstance(registration, list) or not registration:
            failures.append(f"{variant}: expected one or more registered test names")
            continue
        for test_name in registration:
            body = tests.get(test_name)
            if body is None:
                failures.append(f"{variant}: registered test {test_name!r} does not exist")
            elif not re.search(
                rf"assert(?:_eq|_ne)?!\s*\([\s\S]*?VaultError::{re.escape(variant)}",
                body,
            ):
                failures.append(
                    f"{variant}: {test_name!r} does not assert the matching error variant"
                )

    if failures:
        print("\n".join(failures), file=sys.stderr)
        return 1
    print(f"VaultError coverage registered: {len(variants)} variants checked.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
