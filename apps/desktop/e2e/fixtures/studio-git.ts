// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { fakeGit } from "../../src/ipc/fake-git.ts";
import type { Seed } from "../../src/ipc/fake-seed.ts";

// The three edits shown in the terminals. Read the new lines from the Inspector's files.
function change(name: string, bytes: readonly number[]) {
  const text = new TextDecoder().decode(Uint8Array.from(bytes)).trimEnd();
  const lines = text.split("\n");
  switch (name) {
    case "rank.ts":
      return { line: 2, before: ["  return base;"], after: lines.slice(1, -1) };
    case "README.md":
      return { line: 4, before: [], after: lines.slice(3) };
    case "metrics.json":
      return { line: 1, before: [text.replace("0.94", "0.91")], after: lines };
    default:
      return null;
  }
}

export function prepareStudioGit(
  projects: readonly { id: string; path: string }[],
  files: NonNullable<Seed["files"]>,
): void {
  for (const { id, path } of projects) {
    if (id === "home") continue;
    const tracked = files.filter((file) => file.project === id);
    fakeGit.seedProject(
      id,
      path,
      new Map(tracked.map(({ name, bytes }) => [name, change(name, bytes)])),
    );
  }
}
