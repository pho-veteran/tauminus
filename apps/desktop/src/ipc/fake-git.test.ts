// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, it } from "vitest";

import { prepareStudioGit } from "../../e2e/fixtures/studio-git.ts";
import { FakeGitClient, sharedFakeGit } from "./fake-git.ts";

const file = (project: string, name: string, text: string) => ({
  project,
  name,
  bytes: [...new TextEncoder().encode(text + "\n")],
});

it("keeps Studio changes with the project owning the file, including clean projects", async () => {
  prepareStudioGit(
    [
      { id: "home", path: "C:\\Users\\vinh" },
      { id: "local", path: "C:\\work\\synapse" },
      { id: "search", path: "/home/vinh/synapse" },
      { id: "models", path: "/home/vinh/NLP" },
      { id: "ci", path: "/home/ci/pipelines" },
    ],
    [
      file(
        "search",
        "README.md",
        "# Synapse\n\nSearch notes\n\n## Try a query\n\nGET /search?q=orion",
      ),
      file("search", "queries.json", "[]"),
      file("models", "metrics.json", '{"samples": 2400, "recall": 0.94}'),
      file("ci", "checks.yml", "steps:\n  - pnpm test"),
    ],
  );
  const git = sharedFakeGit();
  await expect(git.status("home", "manual")).rejects.toMatchObject({ code: "not_a_repository" });
  expect((await git.status("local", "manual")).entries).toEqual([]);
  expect((await git.status("ci", "manual")).entries).toEqual([]);
  await expect(git.diff("ci", "checks.yml")).resolves.toMatchObject({ content: { kind: "empty" } });
  await expect(git.diff("local", "README.md")).rejects.toMatchObject({ code: "git_file_absent" });
  await expect(git.status("search", "manual", true)).resolves.toMatchObject({
    repoRoot: "/home/vinh/synapse",
    entries: [{ path: "README.md", state: "modified", stats: { additions: 4, deletions: 0 } }],
  });
  const { content } = await git.diff("models", "metrics.json");
  if (content.kind !== "patch") throw new Error("Expected the recall change");
  expect(content.hunks[0]?.lines.map((line) => line.text)).toEqual([
    '{"samples": 2400, "recall": 0.91}',
    '{"samples": 2400, "recall": 0.94}',
  ]);
});

it("preserves the original conflict and addition patches for unseeded clients", async () => {
  const git = new FakeGitClient();
  expect((await git.status("search", "manual")).entries).toContainEqual(
    expect.objectContaining({ path: "conflict.txt", state: "conflicted" }),
  );
  await expect(git.diff("search", "README.md")).resolves.toMatchObject({
    content: { hunks: [{ header: "@@ -0,0 +1 @@", lines: [{ text: "Updated content" }] }] },
  });
  await expect(git.diff("search", "conflict.txt")).resolves.toMatchObject({
    content: { hunks: [{ header: "@@ -0,0 +1,5 @@" }] },
  });
});

it("keeps the same Studio patch through refresh and changes of index scope", async () => {
  prepareStudioGit(
    [{ id: "review", path: "/workspace" }],
    [file("review", "rank.ts", "function score() {\n  return exact ? base + 2 : base;\n}")],
  );
  const git = sharedFakeGit();
  const diff = await git.diff("review", "rank.ts", "unstaged");
  expect(diff).toMatchObject({
    path: "rank.ts",
    content: {
      kind: "patch",
      stats: { additions: 1, deletions: 1 },
      hunks: [
        {
          lines: [
            { kind: "deletion", text: "  return base;", oldLine: 2 },
            { kind: "addition", text: "  return exact ? base + 2 : base;", newLine: 2 },
          ],
        },
      ],
    },
  });
  await git.stage("review", ["rank.ts"], (await git.status("review", "manual")).branch);
  const refreshed = await git.status("review", "manual", true);
  expect(refreshed.entries).toMatchObject([
    { path: "rank.ts", staged: true, stats: { additions: 1, deletions: 1 } },
  ]);
  expect(await git.diff("review", "rank.ts", "staged")).toEqual(diff);
  expect(await git.diff("review", "rank.ts", "tabHead")).toEqual(diff);
  expect((await git.diff("review", "rank.ts", "unstaged")).content.kind).toBe("empty");
  await git.unstage("review", ["rank.ts"], refreshed.branch);
  expect(await git.diff("review", "rank.ts", "unstaged")).toEqual(diff);
  await git.rollback("review", ["rank.ts"], refreshed.branch);
  expect((await git.status("review", "manual")).entries).toEqual([]);
  expect((await git.diff("review", "rank.ts")).content.kind).toBe("empty");
});
