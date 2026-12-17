// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test, type FrameLocator, type Page } from "@playwright/test";

const studio = "/design-gallery.html#lab/app/studio";

// The first request can trigger Vite's dependency optimization.
test.describe.configure({ timeout: 120_000 });

async function openStudio(page: Page) {
  await page.goto(studio, { waitUntil: "domcontentloaded" });
  const app = page.getByTitle("App Preview", { exact: true }).contentFrame();
  await expect(app.locator(".xterm-rows:visible").first()).toContainText("Codex", {
    timeout: 30_000,
  });
  return app;
}

test("Studio restores four agent terminals and keeps the selected tab across comparisons", async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("Studio needs a local server");
  const origin = new URL(baseURL).origin;
  const external = (url: URL) => url.origin.replace(/^ws/u, "http") !== origin;
  const unexpected: string[] = [];
  await page.route(external, (route) => {
    unexpected.push(route.request().url());
    return route.abort();
  });
  await page.routeWebSocket(external, (socket) => {
    unexpected.push(socket.url());
    return socket.close();
  });

  const app = await openStudio(page);
  const terminals = app.locator("section[data-pane-id]:visible .xterm-rows");
  await expect(terminals).toHaveCount(4);
  await expect(terminals).toContainText([
    /Codex.*rank\.ts.*base \+ 2.*Keep the title boost/u,
    /Claude Code.*search\.test\.ts.*400.*18 passed.*Exit 0/u,
    /OpenCode.*README\.md.*GET \/search.*Checking links/u,
    /Gemini CLI.*p50.*p95.*p99.*75%/u,
  ]);
  const grid = await terminals.evaluateAll((screens) => {
    const [tl, tr, bl, br] = screens.map((screen) => screen.getBoundingClientRect());
    if (!tl || !tr || !bl || !br) return false;
    return tl.right <= tr.left && bl.right <= br.left && tl.bottom <= bl.top && tr.bottom <= br.top;
  });
  expect(grid).toBe(true);

  const hosts = app.getByRole("tree", { name: "Hosts and projects" });
  await expect(hosts.locator('[role="treeitem"][aria-level="1"]')).toHaveCount(11);
  await expect(hosts.getByRole("treeitem", { selected: true })).toHaveAccessibleName("Synapse");
  await expect(app.getByRole("tablist", { name: "Terminal tabs" }).getByRole("tab")).toHaveCount(3);
  await expect(app.locator('[data-file-path="rank.ts"]')).toBeVisible();
  const logs = app.getByRole("tab", { name: /Query log/u });
  await logs.click();
  await expect(terminals).toContainText("GET /search");
  const versions = page.getByRole("button", { name: "Version set", exact: true });
  const add = app.getByRole("button", { name: "Add host", exact: true });
  const compare = async (name: string) => {
    await versions.click();
    await page.getByRole("option", { name, exact: true }).click();
    await expect(versions).toHaveText(name);
    await expect(versions).toHaveAccessibleDescription(name);
    await expect(logs).toHaveAttribute("aria-selected", "true");
    await expect(hosts.getByRole("treeitem", { selected: true })).toHaveAccessibleName("Synapse");
    await expect(terminals).toContainText("GET /search");
  };
  await compare("Compact v2");
  await expect(add).toContainClass("pg-button-v2-compact");
  await compare("Original");
  await expect(add).not.toContainClass("pg-button-v2-compact");
  await app.getByRole("tab", { name: /Search review/u }).click();
  await expect(terminals).toHaveCount(4);
  expect(unexpected).toEqual([]);
});

test("Studio and Ten hosts show the operating system of each sample host", async ({ page }) => {
  const app = await openStudio(page);
  const hosts = app.getByRole("tree", { name: "Hosts and projects" });
  const mark = (host: string, name: string) =>
    hosts
      .getByRole("treeitem", { name: host, exact: true })
      .getByRole("img", { name, exact: true });
  await expect(mark("This computer", "Windows")).toBeVisible();
  await expect(mark("build-mac", "macOS")).toBeVisible();
  await expect(mark("ci-runner-02", "Debian")).toBeVisible();
  await expect(mark("dev-box", "Ubuntu")).toBeVisible();
  await expect(mark("docs-preview", "Alpine Linux")).toBeVisible();
  await expect(mark("pi-lab", "Raspberry Pi OS")).toBeVisible();
  await expect(hosts.locator('[data-status="connected"][data-tip*="Running 3.4"]')).toHaveCount(3);
  await expect(hosts).not.toContainText("Check failed");
  await expect(
    hosts.getByRole("treeitem", { name: "pi-lab" }).locator('[data-status="connected"]'),
  ).toBeVisible();
  await page.getByRole("button", { name: "Ten hosts", exact: true }).click();
  await expect(hosts.locator('[role="treeitem"][aria-level="1"]')).toHaveCount(10);
  await expect(mark("dev-box", "Ubuntu")).toBeVisible();
  await expect(mark("ci-runner-02", "Debian")).toBeVisible();
});

async function hostAction(app: FrameLocator, host: string, action: string) {
  await app
    .getByRole("treeitem", { name: host, exact: true })
    .getByRole("button", { name: `More actions for ${host}`, exact: true })
    .click();
  await app
    .getByRole("menu", { name: `Actions for ${host}`, exact: true })
    .getByRole("menuitem", { name: action, exact: true })
    .click();
}

async function checkEnvironment(app: FrameLocator, host: string) {
  await hostAction(
    app,
    host,
    host === "This computer" ? "Settings for This computer" : "Host settings",
  );
  const settings = app.getByRole("dialog", { name: "Settings" });
  await settings.getByRole("button", { name: "Check environment", exact: true }).click();
  const environment = settings.getByRole("list", { name: `Environment of ${host}`, exact: true });
  await expect(environment.getByText("Shells", { exact: true })).toBeVisible();
  return environment;
}

test.describe("Studio host details", () => {
  test("This computer still reports Windows and Windows shells after a check", async ({ page }) => {
    const app = await openStudio(page);
    const local = app.getByRole("treeitem", { name: "This computer", exact: true });
    await expect(local.getByRole("img", { name: "Windows", exact: true })).toBeVisible();
    const environment = await checkEnvironment(app, "This computer");
    const rows = environment.getByRole("listitem");
    await expect.soft(rows.filter({ hasText: /^System/u })).toContainText("Windows");
    const shells = rows.filter({ hasText: /^Shells/u });
    await expect.soft(shells).toContainText("PowerShell", { useInnerText: true });
    await expect.soft(shells).toContainText("cmd", { useInnerText: true });
  });

  for (const [host, user] of [
    ["dev-box", "vinh"],
    ["ci-runner-02", "ci"],
  ] as const) {
    test(`${host} reports its Linux account and running agents`, async ({ page }) => {
      const app = await openStudio(page);
      const environment = await checkEnvironment(app, host);
      await expect(environment.getByText("Linux", { exact: true })).toBeVisible();
      await expect.soft(environment.getByText(user, { exact: true })).toBeVisible();
      const found = (agent: string) =>
        environment.getByRole("button", { name: `${agent}: Found`, exact: true });
      await expect.soft(found("Claude Code")).toBeVisible();
      if (host === "dev-box") await expect.soft(found("Gemini CLI")).toBeVisible();
    });
  }

  test("Connect opens an interactive sample shell on dev-box", async ({ page }) => {
    const app = await openStudio(page);
    await hostAction(app, "dev-box", "Connect");
    await expect(
      app.getByRole("tab", { name: "dev-box", exact: true, selected: true }),
    ).toBeVisible();
    const pane = app.locator('section[data-focused="true"]');
    await expect(pane).toContainText("$");
    await expect(pane).not.toContainText("could not resolve");
    const input = pane.getByRole("textbox", { name: "Terminal input" });
    await input.pressSequentially("echo connected");
    await input.press("Enter");
    await expect(pane.locator(".xterm-rows").getByText("connected", { exact: true })).toBeVisible();
  });
});

test("Studio shows the changes for the active project and the Ranking diff", async ({ page }) => {
  const app = await openStudio(page);
  const inspector = app.getByRole("region", { name: "Project Inspector" });
  const changes = inspector.getByRole("tab", { name: "Changes", exact: true });
  await changes.click();
  const rank = inspector.getByTitle("rank.ts", { exact: true });
  await expect(rank).toBeVisible();
  await expect(inspector.getByTitle("README.md", { exact: true })).toBeVisible();
  await expect(inspector).not.toContainText("conflict.txt");
  await rank.dblclick();
  await expect(app.getByRole("region", { name: "Diff for rank.ts" })).toContainText("base + 2");
  await app.getByRole("button", { name: /^Embeddings\./u }).click();
  await changes.click();
  await expect(inspector.getByTitle("metrics.json", { exact: true })).toBeVisible();
  await expect(rank).toHaveCount(0);
  await app.getByRole("button", { name: /^Build\./u }).click();
  await changes.click();
  await expect(inspector.getByText("Working tree clean")).toBeVisible();
});

test("Studio opens each single-pane agent without a missing-pane warning", async ({ page }) => {
  const app = await openStudio(page);
  const warning = app.getByText("The agent's pane could not be found in the open session");
  const screen = app.locator(".xterm-rows:visible");
  await app.getByRole("button", { name: /^Embeddings\./u }).click();
  await expect(screen).toContainText("Recall@10");
  expect(await warning.count()).toBe(0);
  await app.getByRole("button", { name: /^Build\./u }).click();
  await expect(screen).toContainText("Bundled 136 modules");
  expect(await warning.count()).toBe(0);
  await app.getByRole("button", { name: /^Latency\./u }).click();
  await expect(app.locator('section[data-focused="true"] .xterm-rows')).toContainText("Gemini CLI");
});

test("a typed Studio answer reaches Ranking once and leaves a clean shell prompt", async ({
  page,
}) => {
  const app = await openStudio(page);
  const pane = app.getByRole("region", { name: "Ranking", exact: true });
  const input = pane.getByRole("textbox", { name: "Terminal input" });
  const screen = pane.locator(".xterm-rows");
  await input.pressSequentially("echo normal");
  await input.press("Enter");
  await expect(screen.getByText("normal", { exact: true })).toBeVisible();
  await expect(app.getByRole("button", { name: /^Ranking\..*Needs input/u })).toBeVisible();
  await input.press("y");
  await input.press("Enter");
  await expect(screen).toContainText("Answer received: Keep boost");
  expect(
    await pane.evaluate(() => window.tauminusSentToHost?.filter((key) => key === "y")),
  ).toEqual(["y"]);
  await expect(app.getByRole("button", { name: /^Ranking\..*Working/u })).toBeVisible();
  await input.pressSequentially("echo ready");
  await input.press("Enter");
  await expect(screen.getByText("ready", { exact: true })).toBeVisible();
  await expect(screen).not.toContainText("command not found");
});

test("Studio on a phone navigates between a live agent, its files and hosts", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const app = await openStudio(page);
  const nav = app.getByRole("navigation", { name: "Workspace views" });
  const agents = nav.getByRole("button", { name: /^Agents/u });
  await expect(agents).toHaveAccessibleName("Agents, 1 needs input");
  await app.getByRole("button", { name: "n Request revert, answer" }).click();
  await expect(app.locator(".xterm-rows:visible")).toContainText("Answer received: Request revert");
  expect(await nav.evaluate(() => window.tauminusSentToHost)).toEqual(["n"]);
  await expect(agents).toHaveAccessibleName("Agents");
  const command = app.getByRole("textbox", { name: "Command", exact: true });
  await command.fill("echo ready");
  await command.press("Enter");
  await expect(
    app.locator(".xterm-rows:visible").getByText("ready", { exact: true }),
  ).toBeVisible();
  await agents.click();
  await expect(
    app.getByRole("button", { name: /Ranking.*Synapse on dev-box.*Working/u }),
  ).toBeVisible();
  await expect(app.getByRole("button", { name: /pipelines on ci-runner-02/u })).toBeVisible();
  await app.getByRole("button", { name: /NLP on gpu-lab/u }).click();
  await expect(app.locator(".xterm-rows:visible")).toContainText("embeddings");
  expect(
    await app.getByText("The agent's pane could not be found in the open session").count(),
  ).toBe(0);
  await nav.getByRole("button", { name: "More" }).click();
  await app.getByRole("button", { name: "Files", exact: true }).click();
  await expect(app.locator('[data-file-path="metrics.json"]')).toBeVisible();
  await nav.getByRole("button", { name: "Hosts" }).click();
  await expect(
    app.getByRole("region", { name: "ci-runner-02" }).getByRole("img", { name: "Debian" }),
  ).toBeVisible();
  await expect(
    app.getByRole("region", { name: "dev-box" }).getByRole("img", { name: "Ubuntu" }),
  ).toBeVisible();
});
