#!/usr/bin/env python3
"""Copies the indexed SKILL.md files of the skills catalogue into one tidy offline library with a searchable index."""
import json
import re
import sys
import urllib.parse
from pathlib import Path

source, target = Path(sys.argv[1]).resolve(), Path(sys.argv[2])
target.mkdir(parents=True, exist_ok=True)
index, seen = [], set()
for skill in json.loads((source / "skills-index.json").read_text(encoding="utf-8"))["skills"]:
    path = (source / urllib.parse.unquote(skill["p"])).resolve()
    if not path.is_relative_to(source) or path.is_symlink() or not path.is_file() or path.stat().st_size > 200_000:
        continue
    text = path.read_text(encoding="utf-8", errors="replace")
    # Some upstream skills are source-available only; those are not redistributed.
    if re.search(r"(?im)^license:.*proprietary", text[:2000]):
        continue
    name = re.sub(r"[^a-z0-9]+", "-", str(skill["n"]).lower()).strip("-")[:80] or "skill"
    base, number = name, 2
    while name in seen:
        name, number = f"{base}-{number}", number + 1
    seen.add(name)
    (target / name).mkdir()
    (target / name / "SKILL.md").write_text(text, encoding="utf-8")
    description = " ".join(str(skill.get("d", "")).split())[:240]
    index.append(f"{name}\t{description}")
(target / "INDEX.tsv").write_text("\n".join(sorted(index)) + "\n", encoding="utf-8")
print(f"Skills library: {len(index)} skills")
if len(index) < 1000:
    sys.exit("The skills catalogue looks incomplete.")
