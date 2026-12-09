# SPDX-FileCopyrightText: 2026 Tauminus contributors
# SPDX-License-Identifier: GPL-3.0-or-later
"""Keep both measured frontends in one executable, verifying every shared asset."""
import hashlib
import json
import shutil
import sys
from html.parser import HTMLParser
from pathlib import Path


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


class Imports(HTMLParser):
    def __init__(self):
        super().__init__()
        self.modules = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "script" and attrs.get("type") == "module":
            self.modules.append(attrs["src"])


def combine(control, candidate, target):
    target.mkdir(parents=True, exist_ok=False)
    manifests = {}
    for role, root in (("control", control), ("candidate", candidate)):
        entries = {}
        for file in sorted(root.rglob("*")):
            if not file.is_file():
                continue
            key = file.relative_to(root).as_posix()
            destination = target / (role + ".html" if key == "index.html" else key)
            sha = digest(file)
            if destination.exists():
                if sha != digest(destination):
                    raise ValueError(f"Conflicting shared asset {key}")
            else:
                destination.parent.mkdir(parents=True, exist_ok=True)
                shutil.copyfile(file, destination)
            entries[key] = sha
        document = target / (role + ".html")
        parser = Imports()
        parser.feed(document.read_text(encoding="utf-8"))
        assert len(parser.modules) == 1
        entry = parser.modules[0].removeprefix("/")
        assert entry in entries and digest(target / entry) == entries[entry]
        manifests[role] = {"html": entries["index.html"], "entry": entry,
                           "entrySha256": entries[entry], "files": entries}
    assert manifests["control"]["entrySha256"] != manifests["candidate"]["entrySha256"]
    # Tauri's ordinary index remains available. Both measured launches select a named entry.
    shutil.copyfile(target / "control.html", target / "index.html")
    return manifests


if __name__ == "__main__":
    control, candidate, destination, output = map(Path, sys.argv[1:])
    result = combine(control, candidate, destination)
    output.write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    for role, data in result.items():
        print(role, len(data["files"]), data["entry"], data["entrySha256"])
