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

function versionSet(page: Page) {
  return page.getByRole("button", { name: "Version set", exact: true });
}

async function expectVersion(page: Page, name: string) {
  const trigger = versionSet(page);
  await expect(trigger).toHaveText(name);
  await expect(trigger).toHaveAccessibleDescription(name);
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
}

async function selectVersion(page: Page, name: string) {
  await versionSet(page).click();
  await page.getByRole("option", { name, exact: true }).click();
  await expectVersion(page, name);
}

async function expectNoDraftOption(page: Page) {
  await versionSet(page).click();
  const list = page.getByRole("listbox", { name: "Version set", exact: true });
  await expect(list).toBeFocused();
  await expect(list.getByRole("option", { name: "My draft", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(versionSet(page)).toBeFocused();
}

async function expectDraft(page: Page, count: 0 | 1 | 2) {
  const customize = page.getByRole("button", { name: "Customize", exact: true });
  await expect(customize).toBeVisible();
  const descriptions = [
    "No components in your draft",
    "1 component in your draft",
    "2 components in your draft",
  ] as const;
  await expect(customize).toHaveAccessibleDescription(descriptions[count]);
  return customize;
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
  await expectDraft(page, 0);
  await apply(page, "Button", "--tm-radius-sm");
  await expectDraft(page, 1);
  if (layout === "phone") {
    await page.getByRole("button", { name: "Components", exact: true }).click();
  }
  await page.getByRole("link", { name: "Dialog", exact: true }).click();
  await apply(page, "Dialog", "--tm-radius-xl");
  await expectDraft(page, 2);
  await openTenHosts(page);
  await expectDraft(page, 2);
  await expectVersion(page, "My draft");
}

async function radii(dialog: Locator, buttonToken: string, dialogToken: string) {
  const [buttonRadius, dialogRadius] = await dialog.evaluate(
    (node, tokens) =>
      tokens.map((token) =>
        token === "0px" ? token : getComputedStyle(node).getPropertyValue(token).trim(),
      ),
    [buttonToken, dialogToken],
  );
  if (!buttonRadius || !dialogRadius) throw new Error("Missing product radius token");
  await expect(dialog).toHaveCSS("border-radius", dialogRadius);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toHaveCSS(
    "border-radius",
    buttonRadius,
  );
  await expect(dialog.getByRole("button", { name: "Save host" })).toHaveCSS(
    "border-radius",
    buttonRadius,
  );
}

test("Original and My draft preserve the mounted form, selection and keyboard focus", async ({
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
  const trigger = versionSet(page);
  const list = page.getByRole("listbox", { name: "Version set", exact: true });
  const compare = async () => {
    await name.press("F6");
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("Enter");
    await expect(list).toBeFocused();
    await expect(list.getByRole("option", { selected: true })).toHaveAccessibleName("My draft");
    await page.keyboard.press("Home");
    await page.keyboard.press("Enter");
    await expect(trigger).toBeFocused();
    await expectVersion(page, "Original");
    await radii(dialog, "--tm-radius", "--tm-radius-lg");
    await page.keyboard.press("Space");
    await expect(list).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Space");
    await expect(trigger).toBeFocused();
    await expectVersion(page, "My draft");
    await radii(dialog, "--tm-radius-sm", "--tm-radius-xl");
    await page.keyboard.press("F6");
    await expect(name).toBeFocused();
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
  await expectDraft(page, 2);
  await page.getByRole("link", { name: "Back to components" }).click();
  await expect(page).toHaveURL("/design-gallery.html#lab/dialog");
  await page.getByRole("link", { name: "Button", exact: true }).click();
  await expect(page).toHaveURL(editor);
  await apply(page, "Button", "--tm-radius-xs");
  await openTenHosts(page);
  const app = workspace(page);
  const dialog = await openHostDialog(page, "desktop");
  await radii(dialog, "--tm-radius-xs", "--tm-radius-xl");
  const frameHeight = await app.locator("html").evaluate(() => window.innerHeight);
  const reset = page.getByRole("button", { name: "Reset draft" });
  await expect(reset).toBeHidden();
  const customize = await expectDraft(page, 2);
  await customize.click();
  await expect(page.getByRole("button", { name: "Revert Button" })).toBeVisible();
  await expect(reset).toBeVisible();
  expect(await app.locator("html").evaluate(() => window.innerHeight)).toBe(frameHeight);
  await radii(dialog, "--tm-radius-xs", "--tm-radius-xl");
  await page.getByRole("button", { name: "Revert Button" }).click();
  await expectDraft(page, 1);
  await expect(customize).toHaveAttribute("aria-expanded", "true");
  await radii(dialog, "--tm-radius", "--tm-radius-xl");
  await reset.click();
  await expectDraft(page, 0);
  await expectVersion(page, "Original");
  await expectNoDraftOption(page);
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
  const customize = await expectDraft(page, 0);
  await expectNoDraftOption(page);
  const hint = page.getByText(
    "Select a component version or change a corner radius to start a draft.",
  );
  await expect(hint).toBeHidden();
  await customize.click();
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

test("narrow Customize keeps draft actions readable when its trigger is icon-only", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 600 });
  await draft(page, "phone");
  await selectVersion(page, "Raised v2");
  const trigger = versionSet(page);
  await expect(trigger).toBeInViewport({ ratio: 1 });
  const dialog = await openHostDialog(page, "phone");
  await dialog.getByRole("textbox", { name: "Name", exact: true }).press("F6");
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Enter");
  const list = page.getByRole("listbox", { name: "Version set", exact: true });
  await expect(list).toBeFocused();
  const highlight = async (key: string, name: string) => {
    await page.keyboard.press(key);
    const option = list.getByRole("option", { name, exact: true });
    await expect(option).toBeInViewport({ ratio: 1 });
    const id = await option.getAttribute("id");
    if (!id) throw new Error("Missing option ID for " + name);
    await expect(list).toHaveAttribute("aria-activedescendant", id);
  };
  await highlight("Home", "Original");
  await highlight("ArrowDown", "My draft");
  const labels = await list.getByRole("option").allTextContents();
  await highlight("ArrowDown", labels[2] ?? "");
  await highlight("ArrowDown", labels[3] ?? "");
  await highlight("End", labels.at(-1) ?? "");
  await highlight("ArrowUp", labels.at(-2) ?? "");
  await highlight("m", "My draft");
  const selected = list.getByRole("option", { selected: true });
  await expect(selected).toHaveAccessibleName("Raised v2");
  await expect(list.getByRole("option", { name: "My draft", exact: true })).not.toHaveCSS(
    "background-color",
    await selected.evaluate((node) => getComputedStyle(node).backgroundColor),
  );
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expectVersion(page, "Raised v2");
  await expect(dialog.getByRole("button", { name: "Save host" })).toContainClass(
    "pg-button-v2-raised",
  );
  await (await expectDraft(page, 2)).click();
  const panel = page.getByRole("region", { name: "Applied changes" });
  await Promise.all(
    ["Revert Button", "Revert Dialog", "Load file draft", "Reset draft"].map((name) =>
      expect(panel.getByRole("button", { name, exact: true })).toBeVisible(),
    ),
  );
});

test("browser Back and Forward restore the sample and its version set", async ({ page }) => {
  const samples = page.getByRole("group", { name: "Sample data", exact: true });
  const add = workspace(page).getByRole("button", { name: "Add host", exact: true });
  const expectView = async (sample: "Studio" | "Ten hosts") => {
    const inStudio = sample === "Studio";
    await expect(page).toHaveURL(
      inStudio
        ? "/design-gallery.html?set=compact-v2#lab/app/studio"
        : "/design-gallery.html?set=raised-v2#lab/app/ten-hosts",
    );
    await expect(samples.getByRole("button", { pressed: true })).toHaveAccessibleName(sample);
    await expectVersion(page, inStudio ? "Compact v2" : "Raised v2");
    await expect(add).toContainClass(inStudio ? "pg-button-v2-compact" : "pg-button-v2-raised", {
      timeout: 30_000,
    });
  };

  await page.goto(studio);
  await selectVersion(page, "Compact v2");
  await expectView("Studio");
  await samples.getByRole("button", { name: "Ten hosts", exact: true }).click();
  await selectVersion(page, "Raised v2");
  await expectView("Ten hosts");
  await page.goBack();
  await expectView("Studio");
  await page.goForward();
  await expectView("Ten hosts");
});

test("Original stays selected when switching samples with a nonempty draft", async ({ page }) => {
  await draft(page);
  await selectVersion(page, "Original");
  await page.getByRole("button", { name: "Studio", exact: true }).click();
  await expect(page).toHaveURL(studio);
  await expect(workspace(page).getByRole("tab", { name: /Search review/u })).toBeVisible({
    timeout: 30_000,
  });
  await expectVersion(page, "Original");
  await expectDraft(page, 2);
  const dialog = await openHostDialog(page, "desktop");
  await radii(dialog, "--tm-radius", "--tm-radius-lg");
  await selectVersion(page, "My draft");
  await radii(dialog, "--tm-radius-sm", "--tm-radius-xl");
});

test("a shared version set survives a delayed sample switch without saving preferences", async ({
  page,
}) => {
  await page.goto("/design-gallery.html?set=raised-v2#lab/app/ten-hosts");
  await expectVersion(page, "Raised v2");
  await expect(page).toHaveURL("/design-gallery.html?set=raised-v2#lab/app/ten-hosts");
  await expectDraft(page, 0);
  await expectNoDraftOption(page);
  const add = workspace(page).getByRole("button", { name: "Add host", exact: true });
  await expect(add).toContainClass("pg-button-v2-raised", { timeout: 30_000 });
  const samples = page.getByRole("group", { name: "Sample data", exact: true });
  await expect(samples.getByRole("button", { name: "Ten hosts", pressed: true })).toBeVisible();
  const launch = await delaySample(page);
  await samples.getByRole("button", { name: "Studio", exact: true }).click();
  await expect(page).toHaveURL("/design-gallery.html?set=raised-v2#lab/app/studio");
  await expectVersion(page, "Raised v2");
  await selectVersion(page, "Compact v3");
  await expect(page).toHaveURL("/design-gallery.html?set=compact-v3#lab/app/studio");
  await launch();
  await expect(add).toContainClass("pg-button-v3-compact");
  await expect(add).not.toContainClass("pg-button-v2-raised");
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
  await expectDraft(page, 0);
  await selectVersion(page, "Original");
  await expect(page).toHaveURL(studio);
  await expect(add).not.toContainClass("pg-button-v3-compact");
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([]);
});

test("an untouched Studio launch gives the terminal keyboard focus", async ({ page }) => {
  await page.goto(studio);
  await expect(terminal(page)).toBeFocused({ timeout: 30_000 });
  await expectVersion(page, "Original");
  await expectNoDraftOption(page);
  await expect(page.getByRole("button", { name: "Preview", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Changes (0)", exact: true })).toHaveCount(0);
  await expectDraft(page, 0);
});

for (const layout of ["desktop", "phone"] as const) {
  test.describe(layout, () => {
    if (layout === "phone")
      test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

    test("named sets preserve the typed form and restore My draft", async ({ page }) => {
      await draft(page, layout);
      const dialog = await openHostDialog(page, layout);
      const name = dialog.getByRole("textbox", { name: "Name", exact: true });
      const save = dialog.getByRole("button", { name: "Save host", exact: true });
      await name.fill("Sample machine");
      const input = await name.elementHandle();
      const expectSameForm = async () => {
        await expect(name).toHaveValue("Sample machine");
        expect(await name.evaluate((node, initial) => node === initial, input)).toBe(true);
      };
      const custom = layout === "phone" ? "0px" : "--tm-radius-xl";
      const standard = layout === "phone" ? "0px" : "--tm-radius-lg";
      await radii(dialog, "--tm-radius-sm", custom);
      await name.press("F6");
      await expect(versionSet(page)).toBeFocused();
      await expectVersion(page, "My draft");

      const chooseSet = async (label: string, slug: string, style: string) => {
        await selectVersion(page, label);
        await expect(page).toHaveURL(`/design-gallery.html?set=${slug}#lab/app/ten-hosts`);
        await expect(save).toContainClass(style);
        await expect(dialog).toContainClass("pg-dialog-v2-roomy");
        await radii(dialog, "--tm-radius", standard);
        await expectDraft(page, 2);
        await expectSameForm();
      };
      await chooseSet("Compact v2", "compact-v2", "pg-button-v2-compact");
      await chooseSet("Compact v3", "compact-v3", "pg-button-v3-compact");
      await chooseSet("Raised v2", "raised-v2", "pg-button-v2-raised");

      await selectVersion(page, "My draft");
      await expect(page).toHaveURL(tenHosts);
      await expect(save).not.toHaveClass(/\bpg-button-/u);
      await expect(dialog).not.toContainClass("pg-dialog-v2-roomy");
      await radii(dialog, "--tm-radius-sm", custom);
      await expectSameForm();
      await selectVersion(page, "Original");
      await radii(dialog, "--tm-radius", standard);
      await expectSameForm();
      if (layout === "phone") {
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          390,
        );
      }
      await page.keyboard.press("F6");
      await expect(name).toBeFocused();
    });

    test("activating Original during launch keeps keyboard focus", async ({ page }) => {
      const trigger = versionSet(page);
      const launch = await delaySample(page);
      await page.goto(studio, { waitUntil: "domcontentloaded" });
      await expect(trigger).toBeFocused();
      const activate = layout === "desktop" ? "Enter" : "Space";
      await page.keyboard.press(activate);
      const list = page.getByRole("listbox", { name: "Version set", exact: true });
      await expect(list).toBeFocused();
      await expect(list.getByRole("option", { selected: true })).toHaveAccessibleName("Original");
      await page.keyboard.press(activate);
      await expectVersion(page, "Original");
      await expect(trigger).toBeFocused();
      await launch();
      await expect(trigger).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Customize", exact: true })).toBeFocused();
    });

    test("delayed launch respects Tab and F6", async ({ page }) => {
      const trigger = versionSet(page);
      const customize = page.getByRole("button", { name: "Customize", exact: true });
      const launch = await delaySample(page);
      await page.goto(studio, { waitUntil: "domcontentloaded" });
      await expect(trigger).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(customize).toBeFocused();
      await launch();
      await expect(customize).toBeFocused();
      await page.keyboard.press("F6");
      await expect(terminal(page)).toBeFocused();
      await page.keyboard.press("F6");
      await expect(trigger).toBeFocused();
      await page.keyboard.press("F6");
      await expect(terminal(page)).toBeFocused();
      await page.keyboard.press("F6");
      await expect(trigger).toBeFocused();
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
      await expect(versionSet(page)).toBeFocused();
      await expectVersion(page, "My draft");
      await page.keyboard.press("Tab");
      const customize = await expectDraft(page, 1);
      await expect(customize).toBeFocused();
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

async function openHostDialog(page: Page, layout: "desktop" | "phone") {
  const app = workspace(page);
  if (layout === "phone") {
    await app
      .getByRole("navigation", { name: "Workspace views" })
      .getByRole("button", { name: "Hosts" })
      .click();
    await app.getByRole("banner").getByRole("button", { name: "Add host" }).click();
  } else {
    await app.getByRole("button", { name: "Add host", exact: true }).click();
  }
  return app.getByRole("dialog", { name: "Add host" });
}

test("phone dialogs retain their full-viewport corners in Original and My draft", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await draft(page, "phone");
  const dialog = await openHostDialog(page, "phone");
  await expect(dialog).toHaveCSS("border-radius", "0px");
  await selectVersion(page, "Original");
  await expect(dialog).toHaveCSS("border-radius", "0px");
  await selectVersion(page, "My draft");
  await expect(dialog).toHaveCSS("border-radius", "0px");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("F6 closes Customize and restores the edited field on a short phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 420 });
  await draft(page, "phone");
  const dialog = await openHostDialog(page, "phone");
  const name = dialog.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Sample machine");
  await name.press("F6");
  await expect(versionSet(page)).toBeFocused();
  const customize = await expectDraft(page, 2);
  const revert = page.getByRole("button", { name: "Revert Button" });
  await customize.click();
  await expect(customize).toHaveAttribute("aria-expanded", "true");
  await expect(revert).toBeVisible();
  await page.keyboard.press("F6");
  await expect(customize).toHaveAttribute("aria-expanded", "false");
  await expect(revert).toBeHidden();
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Sample machine");
});
