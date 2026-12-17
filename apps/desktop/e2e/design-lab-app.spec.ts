// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test, type Locator, type Page } from "@playwright/test";
import { TEN_HOSTS } from "./fixtures/index.ts";
import { frame } from "./pages/index.ts";

const editor = "/design-gallery.html#lab/button";
const studio = "/design-gallery.html#lab/app/studio";
const tenHosts = "/design-gallery.html#lab/app/ten-hosts";

// The first navigation also waits for Vite to optimise the workspace dependencies.
test.describe.configure({ timeout: 120_000 });

declare function reportNativeAccess(): Promise<void>;

function workspace(page: Page) {
  return page.getByTitle("App Preview", { exact: true }).contentFrame();
}

function terminal(page: Page) {
  return workspace(page).getByRole("textbox", { name: "Terminal input", exact: true }).first();
}

const entry = /\/(?:src\/main\.tsx|assets\/main-[\w-]+\.js)(?:\?.*)?$/u;

async function delaySample(page: Page) {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    entry,
    async (route) => {
      await pending;
      await route.continue();
    },
    { times: 1 },
  );
  return async () => {
    const loaded = page.waitForResponse(entry);
    release();
    await loaded;
    await expect(terminal(page)).toBeVisible({ timeout: 30_000 });
  };
}

async function apply(page: Page, component: "Button" | "Dialog", token: string) {
  await page.getByLabel(component + " corner radius").click();
  await page.getByRole("option", { name: token, exact: true }).click();
  await page.getByRole("button", { name: "Apply to app preview" }).click();
}

async function openTenHosts(page: Page) {
  await page.getByRole("link", { name: "App Preview", exact: true }).click();
  await expect(page).toHaveURL(studio);
  await expect(page.getByText("Sample data", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Ten hosts", exact: true }).click();
  await expect(page).toHaveURL(tenHosts);
}

async function draft(page: Page, layout: "desktop" | "phone" = "desktop") {
  await page.goto(editor);
  await apply(page, "Button", "--tm-radius-sm");
  if (layout === "phone") {
    await page.getByRole("button", { name: "Components", exact: true }).click();
  }
  await page.getByRole("link", { name: "Dialog", exact: true }).click();
  await apply(page, "Dialog", "--tm-radius-xl");
  await openTenHosts(page);
  await expect(page.getByRole("button", { name: "Changes (2)" })).toBeVisible();
}

async function radii(dialog: Locator, buttonToken: string, dialogToken: string) {
  const [buttonRadius, dialogRadius] = await dialog.evaluate(
    (node, tokens) => tokens.map((token) => getComputedStyle(node).getPropertyValue(token).trim()),
    [buttonToken, dialogToken],
  );
  if (!buttonRadius || !dialogRadius) throw new Error("Missing product radius token");
  await expect(dialog).toHaveCSS("border-top-left-radius", dialogRadius);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toHaveCSS(
    "border-radius",
    buttonRadius,
  );
  await expect(dialog.getByRole("button", { name: "Save host" })).toHaveCSS(
    "border-radius",
    buttonRadius,
  );
}

test("Original and Preview preserve the mounted form, selection and keyboard focus", async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("The workspace requires a local Vite server");
  const origin = new URL(baseURL).origin;
  const unexpected: string[] = [];
  const local = (url: URL) => url.origin.replace(/^ws/u, "http") === origin;
  await page.route(
    (url) => !local(url),
    (route) => {
      unexpected.push(route.request().url());
      return route.abort();
    },
  );
  await page.routeWebSocket(
    (url) => !local(url),
    (socket) => {
      unexpected.push(socket.url());
      return socket.close();
    },
  );
  await page.exposeFunction("reportNativeAccess", () => unexpected.push("native IPC"));
  await page.addInitScript(() => {
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      get() {
        void reportNativeAccess();
        return undefined;
      },
    });
  });
  await draft(page);
  const app = workspace(page);
  const host = app.getByRole("treeitem", { name: "dev-box", exact: true });
  const selected = app
    .getByRole("tree", { name: "Hosts and projects" })
    .getByRole("treeitem", { selected: true, includeHidden: true });
  await expect(selected).toHaveAccessibleName("Home");
  await host.press("ArrowLeft");
  await expect(host).toHaveAttribute("aria-expanded", "false");
  await host.press("ArrowRight");
  await expect(host).toHaveAttribute("aria-expanded", "true");
  await host.press("Shift+F10");
  await expect(app.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(host).toBeFocused();

  const add = app.getByRole("button", { name: "Add host", exact: true });
  await add.click();
  const dialog = app.getByRole("dialog", { name: "Add host" });
  const name = dialog.getByRole("textbox", { name: "Name", exact: true });
  await expect(dialog.getByRole("button", { name: "Save host" })).toBeEnabled();
  await radii(dialog, "--tm-radius-sm", "--tm-radius-xl");
  await name.fill("Sample machine");
  const originalDialog = await dialog.elementHandle();
  const originalSelection = await selected.elementHandle();
  const compare = async () => {
    await name.press("F6");
    const original = page.getByRole("button", { name: "Original", exact: true });
    await expect(original).toBeFocused();
    await expect(original).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("Enter");
    await radii(dialog, "--tm-radius", "--tm-radius-lg");
    await page.getByRole("button", { name: "Preview", exact: true }).press("Enter");
    await radii(dialog, "--tm-radius-sm", "--tm-radius-xl");
    await page.keyboard.press("F6");
    await expect(name).toBeFocused();
    const active = page.getByRole("button", { name: "Preview", exact: true, pressed: true });
    await expect(active).toBeVisible();
    await expect(active).not.toHaveCSS(
      "background-color",
      await original.evaluate((node) => getComputedStyle(node).backgroundColor),
    );
    await expect(name).toHaveValue("Sample machine");
    expect(await dialog.evaluate((node, initial) => node === initial, originalDialog)).toBe(true);
    expect(await selected.evaluate((node, initial) => node === initial, originalSelection)).toBe(
      true,
    );
  };
  await compare();
  await compare();
  await name.press("Escape");
  await app.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await add.click();
  await radii(dialog, "--tm-radius-sm", "--tm-radius-xl");
  await expect(name).toHaveValue("");
  expect(unexpected).toEqual([]);
});

test("replace, remove and clear individual appearance choices without changing product preferences", async ({
  page,
}) => {
  await draft(page);
  await page.getByRole("button", { name: "Studio", exact: true }).click();
  await expect(page).toHaveURL(studio);
  await expect(workspace(page).getByRole("tab", { name: /Search review/u })).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByRole("button", { name: "Changes (2)" })).toBeVisible();
  await page.getByRole("link", { name: "Back to components" }).click();
  await expect(page).toHaveURL("/design-gallery.html#lab/dialog");
  await page.getByRole("link", { name: "Button", exact: true }).click();
  await expect(page).toHaveURL(editor);
  await apply(page, "Button", "--tm-radius-xs");
  await openTenHosts(page);
  const app = workspace(page);
  await app.getByRole("button", { name: "Add host", exact: true }).click();
  const dialog = app.getByRole("dialog", { name: "Add host" });
  await radii(dialog, "--tm-radius-xs", "--tm-radius-xl");
  const frameHeight = await app.locator("html").evaluate(() => window.innerHeight);
  const reset = page.getByRole("button", { name: "Reset draft" });
  await expect(reset).toBeHidden();
  await page.getByRole("button", { name: "Changes (2)" }).click();
  await expect(page.getByRole("button", { name: "Revert Button" })).toBeVisible();
  await expect(reset).toBeVisible();
  expect(await app.locator("html").evaluate(() => window.innerHeight)).toBe(frameHeight);
  await radii(dialog, "--tm-radius-xs", "--tm-radius-xl");
  await page.getByRole("button", { name: "Revert Button" }).click();
  await expect(page.getByRole("button", { name: "Changes (1)", expanded: true })).toBeVisible();
  await radii(dialog, "--tm-radius", "--tm-radius-xl");
  await reset.click();
  await expect(page.getByRole("button", { name: "Changes (0)" })).toBeVisible();
  await radii(dialog, "--tm-radius", "--tm-radius-lg");
  await expect(page.getByText("Sample data", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)]),
  ).toEqual([[], []]);
});

test("a reload and a normal workspace launch cannot inherit the Lab draft", async ({ page }) => {
  await draft(page);
  await expect(workspace(page).getByRole("treeitem", { name: "dev-box" })).toBeVisible();
  await page.reload();
  const changes = page.getByRole("button", { name: "Changes (0)" });
  const hint = page.getByText(
    "Select a component version or change a corner radius to start a draft.",
  );
  await expect(changes).toBeVisible();
  await expect(hint).toBeHidden();
  await changes.click();
  await expect(hint).toBeVisible();
  await draft(page);
  await page.addInitScript((seed) => {
    window.tauminusSeed = seed;
  }, TEN_HOSTS);
  await page.goto("/");
  const sidebar = frame(page);
  await sidebar.ready();
  const devBox = page.getByRole("treeitem", { name: "dev-box", exact: true });
  await expect(devBox.locator("[data-os]")).toHaveAttribute("data-os", "");
  await sidebar.addHostButton.click();
  await radii(sidebar.addHostDialog, "--tm-radius", "--tm-radius-lg");
  await expect(page.getByRole("button", { name: "Reset draft" })).toHaveCount(0);
});

test("an untouched Studio launch gives the terminal keyboard focus", async ({ page }) => {
  await page.goto(studio);
  await expect(terminal(page)).toBeFocused({ timeout: 30_000 });
});

for (const layout of ["desktop", "phone"]) {
  test.describe(layout, () => {
    if (layout === "phone")
      test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test("activating Original during launch keeps keyboard focus", async ({ page }) => {
      const original = page.getByRole("button", { name: "Original", exact: true });
      const launch = await delaySample(page);
      await page.goto(studio, { waitUntil: "domcontentloaded" });
      await expect(original).toBeFocused();
      await page.keyboard.press(layout === "desktop" ? "Enter" : "Space");
      await expect(original).toHaveAttribute("aria-pressed", "true");
      await launch();
      await expect(original).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Preview", exact: true })).toBeFocused();
    });

    test("delayed launch respects Tab and F6", async ({ page }) => {
      const original = page.getByRole("button", { name: "Original", exact: true });
      const preview = page.getByRole("button", { name: "Preview", exact: true });
      const launch = await delaySample(page);
      await page.goto(studio, { waitUntil: "domcontentloaded" });
      await expect(original).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(preview).toBeFocused();
      await launch();
      await expect(preview).toBeFocused();
      await page.keyboard.press("F6");
      await expect(terminal(page)).toBeFocused();
      await page.keyboard.press("F6");
      await expect(original).toBeFocused();
      await page.getByRole("button", { name: "Return to workspace" }).click();
      await expect(terminal(page)).toBeFocused();
    });

    test("switching samples preserves Revert Button and Back to components", async ({ page }) => {
      await page.goto(editor);
      await apply(page, "Button", "--tm-radius-sm");
      await page.getByRole("link", { name: "App Preview", exact: true }).click();
      await expect(terminal(page)).toBeFocused({ timeout: 30_000 });
      const loadHosts = await delaySample(page);
      await page.getByRole("button", { name: "Ten hosts", exact: true }).press("Enter");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Changes (1)" })).toBeFocused();
      await page.keyboard.press("Enter");
      await page.keyboard.press("Tab");
      const revert = page.getByRole("button", { name: "Revert Button" });
      await expect(revert).toBeFocused();
      await loadHosts();
      await expect(revert).toBeFocused();
      await page.keyboard.press("F6");
      await expect(revert).toBeHidden();
      await expect(terminal(page)).toBeFocused();

      const loadStudio = await delaySample(page);
      await page.getByRole("button", { name: "Studio", exact: true }).press("Enter");
      await page.keyboard.press("Shift+Tab");
      const back = page.getByRole("link", { name: "Back to components" });
      await expect(back).toBeFocused();
      await loadStudio();
      await expect(back).toBeFocused();
      const pane = workspace(page).getByTestId("terminal-host").first();
      if (layout === "phone") await pane.tap();
      else await pane.click();
      await expect(terminal(page)).toBeFocused();
    });
  });
}

test("a failed workspace seed offers recovery without starting a real client", async ({ page }) => {
  const entries: string[] = [];
  page.on("request", (request) => {
    if (entry.test(request.url())) entries.push(request.url());
  });
  await page.route(
    /\/(?:e2e\/fixtures\/data\.ts|assets\/studio-[\w-]+\.js)(?:\?.*)?$/u,
    (route) => route.abort(),
    { times: 1 },
  );
  await page.goto(tenHosts);
  const app = workspace(page);
  await expect(app.getByRole("alert")).toContainText("Could not load the sample workspace");
  expect(entries).toHaveLength(0);
  const retry = await delaySample(page);
  await app.getByRole("button", { name: "Retry" }).click();
  const back = page.getByRole("link", { name: "Back to components" });
  await back.focus();
  await retry();
  await expect(app.getByRole("treeitem", { name: "dev-box", exact: true })).toBeVisible();
  await expect(back).toBeFocused();
  expect(entries).toHaveLength(1);
});

async function phoneDialog(page: Page, height: number) {
  await page.setViewportSize({ width: 390, height });
  await draft(page, "phone");
  const app = workspace(page);
  await app
    .getByRole("navigation", { name: "Workspace views" })
    .getByRole("button", { name: "Hosts" })
    .click();
  await app.getByRole("banner").getByRole("button", { name: "Add host" }).click();
  return app.getByRole("dialog", { name: "Add host" });
}

test("phone dialogs retain their full-viewport corners in both modes", async ({ page }) => {
  const dialog = await phoneDialog(page, 844);
  await expect(dialog).toHaveCSS("border-radius", "0px");
  await page.getByRole("button", { name: "Original", exact: true }).click();
  await expect(dialog).toHaveCSS("border-radius", "0px");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(dialog).toHaveCSS("border-radius", "0px");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("F6 closes Changes and restores the edited field on a short phone", async ({ page }) => {
  const dialog = await phoneDialog(page, 420);
  const name = dialog.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Sample machine");
  await name.press("F6");
  await expect(page.getByRole("button", { name: "Original", exact: true })).toBeFocused();
  const changes = page.getByRole("button", { name: "Changes (2)" });
  const revert = page.getByRole("button", { name: "Revert Button" });
  await changes.click();
  await expect(changes).toHaveAttribute("aria-expanded", "true");
  await expect(revert).toBeVisible();
  await page.keyboard.press("F6");
  await expect(changes).toHaveAttribute("aria-expanded", "false");
  await expect(revert).toBeHidden();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Sample machine");
});
