// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { fakeHostLinks, setFakeLink } from "../../src/ipc/fake-host-links.ts";
import { fakeInventory } from "../../src/ipc/fake-preflight.ts";
import { fakeLayout } from "../../src/ipc/fake-layout.ts";
import { fakeSeededProjects, type Seed } from "../../src/ipc/fake-seed.ts";
import { fakeWorkspace } from "../../src/ipc/fake-workspace.ts";
import { TEN_HOSTS } from "./data.ts";
import { prepareStudioGit } from "./studio-git.ts";

const ansi = (code: number, line: string) => `\u001b[${code}m${line}\u001b[0m`;

const file = (project: string, name: string, text: string) => ({
  project,
  name,
  bytes: [...new TextEncoder().encode(text + "\n")],
});

export async function preparePreview(studio: boolean): Promise<void> {
  if (!TEN_HOSTS?.hosts.some((host) => host.id === "dev-box"))
    throw new Error("Missing sample hosts");
  fakeInventory.now = Date.now();
  fakeInventory.seedSystem(null, "Windows", "x86_64", "11", null);
  for (const id of ["dev-box", "gpu-lab", "staging"])
    fakeInventory.seedSystem(id, "Linux", "x86_64", "6.8", "ubuntu");
  for (const id of ["ci-runner-02", "db-replica", "prod-web"])
    fakeInventory.seedSystem(id, "Linux", "x86_64", "6.1", "debian");
  fakeInventory.seedSystem("edge-ams-1", "Linux", "x86_64", "6.12", "alpine");
  fakeInventory.seedSystem("build-mac", "Darwin", "arm64", "24.5.0", null);
  fakeInventory.seedSystem("pi-lab", "Linux", "aarch64", "6.6", "raspbian");
  if (!studio) {
    globalThis.tauminusSeed = { ...TEN_HOSTS, appPreview: true };
    await fakeInventory.run(null);
    return;
  }
  fakeInventory.seedSystem("docs-preview", "Linux", "x86_64", "6.12", "alpine");

  const runtimes: NonNullable<Seed["runtimes"]> = {};
  const seed: Seed = {
    ...TEN_HOSTS,
    appPreview: true,
    hosts: [
      ...TEN_HOSTS.hosts,
      {
        id: "docs-preview",
        label: "docs-preview",
        address: "docs.example.test",
        group: "development",
      },
    ],
    runtimes,
  };
  globalThis.tauminusSeed = seed;
  await fakeInventory.run(null);
  globalThis.tauminusLink = { runtime: { kind: "running", version: "3.4" }, runtimes: ["tmux"] };
  for (const { id } of TEN_HOSTS.hosts) setFakeLink(id, { kind: "connected" });
  const client = await fakeSeededProjects();
  const projects = await client.list();
  function project(host: string, name: string) {
    const found = projects.find((p) => p.host === host && p.name === name);
    if (!found) throw new Error("Missing Studio project " + name);
    return { hostId: host, projectId: found.id, folder: found.path };
  }
  const search = project("dev-box", "Synapse");
  const models = project("gpu-lab", "NLP");
  const ci = project("ci-runner-02", "pipelines");
  seed.files = [
    file(
      search.projectId,
      "README.md",
      "# Synapse\n\nSearch notes by title and topic.\n\n## Try a query\n\nGET /search?q=orion\n\nBest match first.",
    ),
    file(
      search.projectId,
      "rank.ts",
      "export function score(base: number, exact: boolean) {\n  return exact ? base + 2 : base;\n}",
    ),
    file(
      search.projectId,
      "search.test.ts",
      'import { score } from "./rank";\n\nconsole.assert(score(1, true) === 3);\nconsole.assert(score(1, false) === 1);',
    ),
    file(search.projectId, "queries.json", '["orion", "lunar atlas", "pulsars"]'),
    file(models.projectId, "metrics.json", '{"samples": 2400, "recall": 0.94}'),
    file(ci.projectId, "checks.yml", "steps:\n  - pnpm test\n  - pnpm build"),
  ];

  prepareStudioGit(projects, seed.files);

  // Keep the selected project in view without expanding every other host.
  await fakeLayout({ storage: sessionStorage }).saveOpenBranches({
    hostsOpen: false,
    projectsOpen: false,
    flipped: [{ kind: "host", id: search.hostId }],
  });

  const { fakeAgents } = await import("../../src/ipc/fake-agents.ts");
  fakeAgents.now = Date.now();
  const question = "Keep the title boost?";
  function session(
    place: typeof search,
    pane: number,
    name: string,
    lines: string[],
    cli?: string,
    state: "working" | "completed" | "needsInput" = "working",
  ) {
    const { hostId, projectId, folder } = place;
    const instance = "tmux:4242:1700000000";
    const runtime = (runtimes[hostId] ??= { instance, sessions: [] });
    const key = { hostId, instance, runtimeId: "$" + pane };
    const witness = 1_700_000_000 + pane;
    runtime.sessions.push({
      id: key.runtimeId,
      name,
      witness,
      placement: { kind: "project", projectId, confirmed: true },
      windows: [
        {
          index: 0,
          name: cli ?? "shell",
          panes: 1,
          pane,
          startDir: folder,
          currentDir: folder,
          initialOutput: lines.join("\r\n") + "\r\n",
        },
      ],
    });
    if (cli) {
      // Single-pane tabs attach on first use. Only the split needs a specific pane to focus.
      fakeAgents.restore(key, cli, place === search ? pane : null);
      fakeAgents.report(key, {
        projectId,
        attached: true,
        source: "osc7501",
        activity: state === "completed" ? "idle" : state,
        result: state === "completed" ? "completed" : null,
        ...(state === "needsInput" && { inputKind: "question", question }),
      });
      if (state === "needsInput") {
        seed.agentQuestions = [
          {
            key,
            cli,
            pane,
            project: projectId,
            text: question,
            keys: [
              ["y", "Keep boost"],
              ["n", "Request revert"],
            ],
          },
        ];
      }
    }
    return { kind: "pane", name, launch: { kind: "session", ...key, witness } } as const;
  }

  const rank = session(
    search,
    1,
    "Ranking",
    [
      ansi(1, "Codex"),
      "",
      "Boost exact matches",
      ansi(34, "$ git diff -- rank.ts"),
      ansi(31, "- return base;"),
      ansi(32, "+ return exact"),
      ansi(32, "+   ? base + 2 : base;"),
      "Top hit is now Orion",
      ansi(35, question),
      "[y] Keep  [n] Request revert",
    ],
    "codex",
    "needsInput",
  );
  const tests = session(
    search,
    2,
    "Tests",
    [
      ansi(1, "Claude Code"),
      "Verify search ranking",
      "",
      "$ pnpm test search.test.ts",
      ansi(32, "PASS") + "  exact title wins",
      ansi(32, "PASS") + "  stable ties",
      ansi(32, "PASS") + "  empty query: 400",
      "",
      "Tests     18 passed (18)",
      ansi(32, "Exit 0") + "    842 ms",
    ],
    "claude-code",
    "completed",
  );
  const docs = session(
    search,
    3,
    "Examples",
    [
      ansi(1, "OpenCode"),
      "Add a search example",
      "",
      ansi(34, "Editing README.md"),
      ansi(32, "+ ") + "## Try a query",
      ansi(32, "+ ") + "GET /search?q=orion",
      ansi(32, "+ ") + "Best match first.",
      "",
      "$ pnpm docs:check",
      ansi(34, "Checking links") + "   12 / 16",
    ],
    "opencode",
  );
  const timing = session(
    search,
    4,
    "Latency",
    [
      ansi(1, "Gemini CLI"),
      "Compare cache latency",
      "",
      "$ pnpm bench --sample 2400",
      "         cold       warm",
      "p50      18 ms       7 ms",
      "p95      46 ms      21 ms",
      "p99      72 ms      35 ms",
      "",
      ansi(34, "Sampling") + "  1800/2400  75%",
    ],
    "gemini-cli",
  );
  const logs = session(search, 5, "Query log", [
    "$ tail -f search.log",
    "14:32:01  GET /search?q=orion   200 18ms",
    "14:32:02  GET /search?q=pulsars 200 21ms",
    "14:32:03  GET /search?q=orion   304  3ms",
    "14:32:05  GET /search           " + ansi(35, "400") + "  1ms",
    "          Missing parameter: q",
    "14:32:06  GET /search?q=lunar   200 12ms",
    "14:32:08  GET /search?q=orion   200  7ms",
  ]);
  const bench = session(search, 6, "Benchmark", [
    "$ pnpm bench --baseline",
    "Loaded queries.json",
    "Warmup       100 requests",
    "Sample      2400 requests",
    "Median        18 ms",
    "p95           46 ms",
    "Errors         0",
    ansi(32, "Saved baseline") + "  43.2 s",
  ]);
  const embeddings = session(
    models,
    7,
    "Embeddings",
    [
      ansi(1, "Codex"),
      "Evaluate search embeddings",
      "",
      "$ python evaluate.py",
      "Samples      2400",
      "Recall@10    0.91 -> 0.94",
      "Target       0.93",
      ansi(32, "PASS") + "  Wrote metrics.json",
    ],
    "codex",
    "completed",
  );
  const build = session(
    ci,
    8,
    "Build",
    [
      ansi(1, "Claude Code"),
      "Run checks.yml on the review",
      "",
      "$ pnpm test",
      ansi(32, "PASS") + "  18 tests in 842 ms",
      "$ pnpm build",
      "Bundled 136 modules",
      ansi(34, "Generating type declarations..."),
    ],
    "claude-code",
  );
  await Promise.all(
    Object.keys(runtimes).map((id) =>
      fakeHostLinks.reconnect(id, async () => ({ kind: "cancel" })),
    ),
  );
  await fakeWorkspace({ storage: sessionStorage }).save({
    tabs: [
      {
        id: "review",
        title: "Search review",
        ...search,
        kind: "agent",
        tree: {
          kind: "split",
          direction: "column",
          sizes: [1, 1],
          children: [
            { kind: "split", direction: "row", sizes: [1, 1], children: [rank, tests] },
            { kind: "split", direction: "row", sizes: [1, 1], children: [docs, timing] },
          ],
        },
      },
      { id: "log", title: "Query log", ...search, kind: "terminal", tree: logs },
      { id: "bench", title: "Benchmark", ...search, kind: "terminal", tree: bench },
      { id: "models", title: "Embeddings", ...models, kind: "agent", tree: embeddings },
      { id: "build", title: "Build", ...ci, kind: "agent", tree: build },
    ],
    activeTab: "review",
  });
}
