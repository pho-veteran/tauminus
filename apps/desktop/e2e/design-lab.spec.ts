// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test, type FrameLocator, type Locator, type Page } from "@playwright/test";
import guides from "../design-catalogue/guides.json" with { type: "json" };
import inventory from "../design-catalogue/inventory.json" with { type: "json" };

const lab = "/design-gallery.html#lab";
const components = (page: Page) => page.getByRole("navigation", { name: "Components" });
const inspector = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const pane = (page: Page, side: "Left" | "Right") =>
  page.frameLocator(`iframe[title="${side} preview"]`);
const upload = (frame: FrameLocator) => frame.getByRole("button", { name: "Upload" });
const count = (frame: FrameLocator) => frame.getByRole("status", { name: "Actions" });

const fork = "https://github.com/pho-veteran/tauminus/blob/";
const branch = fork + "feat/design-system-lab/";
const tests = {
  "button-disabled": "e2e/design-primitives.spec.ts",
  saving: "src/design/Button.test.tsx",
  "host-row": "e2e/tree-menus.spec.ts",
};

async function expectReferences(scope: Page | Locator, id: keyof typeof tests) {
  await expect(scope.getByRole("link", { name: "Guide", exact: true })).toHaveAttribute(
    "href",
    branch + "docs/design.md#" + id,
  );
  await expect(scope.getByRole("link", { name: "Test", exact: true })).toHaveAttribute(
    "href",
    branch + "apps/desktop/" + tests[id],
  );
}

async function expectDraft(page: Page, size: 0 | 1 | 2) {
  const customize = page.getByRole("button", { name: "Customize", exact: true });
  await expect(customize).toBeVisible();
  const descriptions = [
    "No components in your draft",
    "1 component in your draft",
    "2 components in your draft",
  ] as const;
  await expect(customize).toHaveAccessibleDescription(descriptions[size]);
  return customize;
}

async function choose(scope: Locator, field: string, option: string) {
  await scope.getByLabel(field, { exact: true }).click();
  await scope.page().getByRole("option", { name: option, exact: true }).click();
}

test("sidebar search separates declarations, clears filters and keeps the query across selections", async ({
  page,
}) => {
  await page.goto(lab);
  const nav = components(page);
  const search = nav.getByRole("searchbox", { name: "Search components" });
  const results = nav.getByRole("list", { name: "Results" });
  const shared = results.getByRole("link", {
    name: "Button Playground design/Button.tsx",
    exact: true,
  });
  const local = results.getByRole("link", { name: "Button Private features/ssh/PromptDialog.tsx" });
  await nav.getByRole("button", { name: `All components (${inventory.records.length})` }).click();
  await expect(results.getByRole("link", { name: /^Spinner Playground /u })).toHaveAttribute(
    "href",
    "#lab/saving",
  );
  await expect(results.getByRole("link", { name: /^HostRow Playground /u })).toHaveAttribute(
    "href",
    "#lab/host-row",
  );
  await search.fill("Button");
  await expect(search).toBeFocused();
  await expect(shared).toHaveAttribute("href", "#lab/button-disabled");
  await local.click();
  await expect(page).toHaveURL(
    lab + "/record/" + encodeURIComponent("features/ssh/PromptDialog.tsx#Button"),
  );
  await expect(local).toHaveAttribute("aria-current", "page");
  await expect(search).toHaveValue("Button");
  await expect(page.getByRole("link", { name: "Source", exact: true })).toHaveAttribute(
    "href",
    /PromptDialog.tsx#L\d+$/u,
  );
  await expect(page.getByText(/check the caller/u)).toBeVisible();
  await search.fill("features/ssh/PromptDialog.tsx");
  await expect(local).toBeVisible();
  await expect(results.getByText("design/Button.tsx")).toHaveCount(0);
  await nav.getByRole("button", { name: "Filters", exact: true }).click();
  await choose(nav, "Access", "Private");
  await search.fill("Button");
  await expect(local).toBeVisible();
  await expect(shared).toHaveCount(0);
  await search.fill("does not exist anywhere");
  await expect(page.getByText("No matching components")).toBeVisible();
  await nav.getByRole("button", { name: "Clear filters" }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await search.fill("Upload");
  await shared.click();
  await expect(page).toHaveURL(lab + "/button-disabled");
  await expect(page.getByRole("heading", { level: 1, name: "Unavailable action" })).toBeFocused();
  await expect(shared).toHaveAttribute("aria-current", "page");
  await expect(search).toHaveValue("Upload");
  const panel = inspector(page);
  await panel.getByRole("button", { name: "Evidence" }).click();
  await expectReferences(panel, "button-disabled");
  const source = fork + inventory.revision + "/apps/desktop/src/";
  await expect(panel.getByRole("link", { name: "Source" })).toHaveAttribute(
    "href",
    source + "design/Button.tsx#L63",
  );
  await panel.getByText(/^Where used/u).click();
  await expect(panel.getByRole("link", { name: "apps/desktop/src/app/Frame.tsx" })).toHaveAttribute(
    "href",
    source + "app/Frame.tsx",
  );
  await page.goBack();
  await expect(page.getByText(/check the caller/u)).toBeVisible();
  await expect(search).toHaveValue("Upload");
  await page.goForward();
  await expect(shared).toHaveAttribute("aria-current", "page");
  await expect(search).toHaveValue("Upload");
});

test("All components keeps Back to playground pinned through the last result and retains the draft", async ({
  page,
}) => {
  await page.goto(lab + "/button-disabled");
  const panel = inspector(page);
  await choose(panel, "Button corner radius", "--tm-radius-sm");
  await panel.getByRole("button", { name: "Apply to app preview" }).click();
  const nav = components(page);
  const all = nav.getByRole("button", { name: `All components (${inventory.records.length})` });
  await all.press("Enter");
  const results = nav.getByRole("list", { name: "Results" });
  const back = nav.getByRole("button", { name: "Back to playground", exact: true });
  await expect(back).toBeInViewport({ ratio: 1 });
  await expect(nav.getByRole("searchbox")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(back).toBeFocused();
  const top = await back.evaluate((el) => el.getBoundingClientRect().top);
  await results.getByRole("link").last().scrollIntoViewIfNeeded();
  await expect(results.getByRole("link").first()).not.toBeInViewport();
  await expect(back).toBeInViewport({ ratio: 1 });
  expect(await back.evaluate((el) => el.getBoundingClientRect().top)).toBe(top);
  await back.press("Enter");
  await expect(results).toBeHidden();
  await expect(all).toBeInViewport({ ratio: 1 });
  await expect(nav.getByRole("link", { name: "Unavailable action" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expectDraft(page, 1);
  await expect(panel.getByLabel("Button corner radius")).toHaveText("--tm-radius-sm");
});

test("Back to playground in phone detail returns to the example before the private component", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(lab + "/switch");
  const label = inspector(page).getByLabel("Label", { exact: true });
  await label.fill("Keep this label");
  await page.getByRole("button", { name: "Components", exact: true }).press("Enter");
  const drawer = page.getByRole("dialog", { name: "Components" });
  await drawer.getByRole("button", { name: /^All components/u }).press("Enter");
  await drawer
    .getByRole("link", { name: "Button Private features/ssh/PromptDialog.tsx" })
    .press("Enter");
  await expect(drawer).toBeHidden();
  await expect(page).toHaveURL(
    lab + "/record/" + encodeURIComponent("features/ssh/PromptDialog.tsx#Button"),
  );
  const back = page.getByRole("link", { name: "Back to playground", exact: true });
  await expect(back).toBeVisible();
  await back.press("Enter");
  await expect(page).toHaveURL(lab + "/switch");
  await expect(page.getByRole("heading", { name: "Switch", level: 1 })).toBeFocused();
  await expect(label).toHaveValue("Keep this label");
  await page.getByRole("button", { name: "Components", exact: true }).press("Enter");
  await expect(drawer.getByRole("button", { name: /^All components/u })).toBeVisible();
});

test("landscape search keeps the focused match visible with filters open", async ({ page }) => {
  await page.setViewportSize({ width: 568, height: 320 });
  await page.goto(lab + "/button");
  const menu = page.getByRole("button", { name: "Components", exact: true });
  await expect(menu).toBeVisible();
  await page.getByRole("main").evaluate((el) => (el.scrollTop = 90));
  await menu.press("Enter");
  const nav = components(page);
  await nav.getByRole("button", { name: "Filters", exact: true }).click();
  const search = nav.getByRole("searchbox");
  await search.fill("PromptDialog.tsx#Button");
  const match = nav.getByRole("link", { name: /Button Private/u });
  await expect(match).toBeVisible();
  await expect(nav.getByRole("status")).toHaveText("1 result");
  await search.press("ArrowDown");
  await expect(match).toBeFocused();
  await expect(match).toBeInViewport({ ratio: 1 });
  await expect(nav.getByRole("button", { name: "Back to playground" })).toBeInViewport();
  await page.keyboard.press("Enter");
  const back = page.getByRole("link", { name: "Back to playground" });
  await expect(back).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(back).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Button", level: 1 })).toBeFocused();
  await page.keyboard.press("Tab");
  const preview = page.getByRole("button", { name: "Preview", exact: true });
  await expect(preview).toBeFocused();
  const toolbarBottom = await menu.evaluate(
    (el) => el.closest("header")!.getBoundingClientRect().bottom,
  );
  expect(await preview.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(
    toolbarBottom,
  );
});

test("HostRow opens the real tree and history restores clean cases", async ({ page }) => {
  await page.goto(lab + "/button-disabled");
  await inspector(page).getByLabel("Label", { exact: true }).fill("Only in this example");
  await components(page).getByRole("link", { name: "HostRow" }).click();
  await expectReferences(page, "host-row");
  await page.getByRole("link", { name: "Open ten-hosts workspace" }).press("Enter");
  const app = page.getByTitle("App Preview").contentFrame();
  const host = app.getByRole("treeitem", { name: "dev-box", exact: true });
  await expect(host).toHaveAttribute("aria-level", "1");
  await host.press("Shift+F10");
  await expect(app.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(host).toBeFocused();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "HostRow / Host actions" })).toBeFocused();
  await page.goBack();
  await expect(upload(pane(page, "Right"))).toBeDisabled();
  await page.goForward();
  await expect(page.getByRole("heading", { name: "HostRow / Host actions" })).toBeFocused();
  await components(page).getByRole("link", { name: "Unavailable action" }).click();
  await expect(page).toHaveURL(lab + "/button-disabled");
  await page.reload();
  await expect(upload(pane(page, "Right"))).toBeDisabled();
  await expect(upload(pane(page, "Left"))).toBeDisabled();
});

test("the phone HostRow route uses the host card and returns focus to its actions", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(lab + "/host-row");
  await expect(page.getByText(/On a phone/u)).toContainText("More actions for dev-box");
  await page.getByRole("link", { name: "Open ten-hosts workspace" }).click();
  const app = page.getByTitle("App Preview").contentFrame();
  await app
    .getByRole("navigation", { name: "Workspace views" })
    .getByRole("button", { name: "Hosts" })
    .click();
  const actions = app.getByRole("button", { name: "More actions for dev-box" });
  await actions.press("Enter");
  const sheet = app.getByRole("dialog");
  await expect(sheet.getByText("Add project…", { exact: true })).toBeVisible();
  const close = sheet.getByRole("button", { name: "Close", exact: true });
  await expect(close).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(sheet.getByRole("button").nth(1)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(actions).toBeFocused();
});

test("phone keyboard users can clear filters, leave both panes and reset", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(lab);
  await page.getByRole("button", { name: "Components", exact: true }).press("Enter");
  const sheet = page.getByRole("dialog", { name: "Components" });
  const search = sheet.getByRole("searchbox", { name: "Search components" });
  await expect(search).toBeFocused();
  await search.fill("absent task");
  await sheet.getByRole("button", { name: "Clear filters" }).press("Enter");
  await expect(search).toBeFocused();
  await sheet.getByRole("link", { name: "Unavailable action" }).press("Enter");
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1, name: "Unavailable action" })).toBeFocused();
  const left = pane(page, "Left");
  const right = pane(page, "Right");
  await inspector(page).getByLabel("Disabled", { exact: true }).press("Space");
  await expect(upload(right)).toBeEnabled();
  await expect(upload(left)).toBeDisabled();
  await page.getByRole("button", { name: "Reset left" }).press("Tab");
  await expect(upload(left)).toBeFocused();
  await page.keyboard.press("Tab");
  const editRight = page.getByRole("button", { name: "Edit right" });
  await expect(editRight).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  const reset = page.getByRole("button", { name: "Reset right" });
  await expect(reset).toBeFocused();
  await reset.press("Enter");
  await expect(reset).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(upload(right)).toBeDisabled();
  await expect(upload(right)).toBeFocused();
  await page.keyboard.press("Tab");
  const variants = page.getByRole("region", { name: "Button variants" });
  await expect(variants.getByRole("button", { name: "Primary" })).toBeFocused();
  await variants.getByRole("button", { name: "Ghost" }).press("Tab");
  await expect(inspector(page).getByRole("button", { name: "Properties" })).toBeFocused();
  const leftBottom = await left.owner().evaluate((el) => el.getBoundingClientRect().bottom);
  expect(
    await right.owner().evaluate((el) => el.getBoundingClientRect().top),
  ).toBeGreaterThanOrEqual(leftBottom);
  expect(await page.locator("main").evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(390);
});

test("the right preview tries changes locally and its reset removes only that family", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(lab + "/button-disabled");
  const right = pane(page, "Right");
  const left = pane(page, "Left");
  const panel = inspector(page);
  const apply = panel.getByRole("button", { name: "Apply to app preview" });
  await expect(page.getByRole("button", { name: "Compare", pressed: true })).toBeVisible();
  await choose(panel, "Button corner radius", "--tm-radius-sm");
  await expect(upload(right)).toHaveCSS("border-radius", "4px");
  await expect(upload(left)).toHaveCSS("border-radius", "6px");
  await expectDraft(page, 0);
  await apply.click();
  await expect(apply).toBeDisabled();
  await components(page).getByRole("link", { name: "Dialog", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Preview", exact: true, pressed: true }),
  ).toBeVisible();
  await choose(panel, "Dialog corner radius", "--tm-radius-xl");
  await right.getByRole("button", { name: "Open dialog" }).click();
  await expect(right.getByRole("dialog")).toHaveCSS("border-radius", "12px");
  await page.keyboard.press("Escape");
  await apply.click();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await page.getByRole("button", { name: "Reset left" }).click();
  await expectDraft(page, 2);
  await page.getByRole("button", { name: "Reset right" }).click();
  const customize = await expectDraft(page, 1);
  await customize.click();
  await expect(page.getByRole("button", { name: "Revert Button" })).toBeVisible();
  await expect(panel.getByLabel("Dialog corner radius")).toHaveAttribute(
    "data-value",
    "--tm-radius-lg",
  );
});

test.describe("touch controls", () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test("reference links meet the touch target and Upload explains a tap in full", async ({
    page,
  }) => {
    await page.goto(lab + "/button-disabled");
    const panel = inspector(page);
    await panel.getByRole("button", { name: "Evidence" }).tap();
    const links = panel.getByRole("link", { name: /^(Guide|Test)$/u });
    await expect(links).toHaveCount(2);
    const sizes = await links.evaluateAll((elements) =>
      elements.flatMap((el) => [el.clientWidth, el.clientHeight]),
    );
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(40);
    await panel.getByRole("button", { name: "Properties" }).tap();
    const left = pane(page, "Left");
    const button = upload(left);
    await button.tap({ force: true });
    const explanation = left
      .getByRole("paragraph", { includeHidden: true })
      .filter({ hasText: "Connect the host first" });
    await expect(explanation).toBeInViewport();
    await expect(count(left)).toHaveText("Actions 0");
    const reason = "Select a file and connect the host before uploading this example.";
    await expect(panel.getByRole("button", { name: "Left", pressed: true })).toBeVisible();
    await panel.getByLabel("Reason").fill(reason);
    await expect(button).toHaveAccessibleDescription(reason);
    const wrapped = left
      .getByRole("paragraph", { includeHidden: true })
      .filter({ hasText: reason });
    await expect(wrapped).toBeVisible();
    expect(
      await wrapped.evaluate(
        (el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight,
      ),
    ).toBe(true);
    await panel.getByLabel("Disabled", { exact: true }).uncheck();
    await expect(wrapped).toHaveCount(0);
  });
});

test("removed cases recover to search without nesting the workbench", async ({ page }) => {
  await page.goto(lab + "/removed");
  await expect(page.getByRole("alert")).toContainText("unavailable");
  await expect(page.locator("iframe")).toHaveCount(0);
  await page.getByRole("link", { name: "Back to search" }).press("Enter");
  await expect(page.getByRole("searchbox")).toBeFocused();
});

test("both disabled examples explain the reason and ignore keyboard and pointer activation", async ({
  page,
}) => {
  await page.goto(lab + "/button-disabled");
  async function check(side: "Left" | "Right") {
    const frame = pane(page, side);
    const button = upload(frame);
    await expect(button).toBeVisible();
    await page.getByRole("button", { name: "Reset " + side.toLowerCase() }).press("Tab");
    await expect(button).toBeFocused();
    await expect(button).toHaveAccessibleDescription("Connect the host first");
    await expect(frame.getByRole("tooltip")).toContainText("Connect the host first");
    await button.press("Enter");
    await button.press("Space");
    await button.click({ force: true });
    await expect(count(frame)).toHaveText("Actions 0");
  }
  await check("Left");
  await check("Right");
});

test("the inspector keeps state, actions, display and reset scoped to each preview", async ({
  page,
  baseURL,
}) => {
  if (!baseURL) throw new Error("The gallery needs a local server");
  const origin = new URL(baseURL).origin;
  const unexpected: string[] = [];
  await page.route(
    (url) =>
      url.origin !== origin ||
      url.pathname.startsWith("/src/ipc/") ||
      url.pathname.includes("@tauri-apps") ||
      url.pathname === "/src/main.tsx",
    (route) => {
      unexpected.push(route.request().url());
      return route.abort();
    },
  );
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(lab + "/button-disabled");
  const right = pane(page, "Right");
  const left = pane(page, "Left");
  const panel = inspector(page);
  await expect(panel).toHaveCount(1);
  await expect(panel.getByRole("button", { name: "Right", pressed: true })).toBeVisible();
  await panel.getByLabel("Disabled", { exact: true }).uncheck();
  await upload(right).click();
  await expect(count(right)).toHaveText("Actions 1");
  await expect(count(right)).toMatchAriaSnapshot('- status "Actions": "1"');
  const body = right.locator("body");
  const fitWidth = await body.evaluate((el) => getComputedStyle(el).width);
  // Activate in the same turn as the inspector change, before Playwright can yield to a render.
  await upload(right).evaluate((button: HTMLButtonElement) => {
    window.parent.document.addEventListener("change", () => button.click(), { once: true });
  });
  await panel.getByLabel("Busy", { exact: true }).check();
  await expect(upload(right)).toHaveAttribute("aria-busy", "true");
  await upload(right).press("Enter");
  await expect(count(right)).toHaveText("Actions 1");
  const label = "A long button label ".repeat(8);
  const input = panel.getByLabel("Label", { exact: true });
  await input.fill(label);
  await expect(right.getByRole("button", { name: /^A long button label/u })).toBeVisible();
  await choose(panel, "Theme", "Dark");
  await choose(panel, "Density", "Compact");
  await choose(panel, "Width", "320 px");
  await expect(right.locator("html")).toHaveClass(/dark/u);
  await expect(right.locator("html")).toHaveAttribute("data-density", "compact");
  await expect(body).toHaveCSS("width", "320px");
  await expect(upload(left)).toBeDisabled();
  await expect(count(left)).toHaveText("Actions 0");
  await expect(left.locator("html")).toHaveClass(/light/u);
  await expect(left.locator("html")).not.toHaveAttribute("data-density", "compact");
  await page.getByRole("button", { name: "Edit left" }).click();
  await expect(panel.getByRole("button", { name: "Left", pressed: true })).toBeVisible();
  await expect(input).toHaveValue("Upload");
  await expect(panel.getByLabel("Button corner radius")).toHaveCount(0);
  await panel.getByLabel("Reason").fill("Select a file");
  await page.getByRole("button", { name: "Edit right" }).click();
  await expect(input).toHaveValue(label);
  await expect(panel.getByLabel("Busy", { exact: true })).toBeChecked();
  await expect(count(right)).toHaveText("Actions 1");
  await page.getByRole("button", { name: "Reset right" }).click();
  await expect(input).toHaveValue("Upload");
  await expect(panel.getByLabel("Width")).toHaveAttribute("data-value", "fit pane");
  await expect(body).toHaveCSS("width", fitWidth);
  await expect(upload(left)).toHaveAccessibleDescription("Select a file");
  await expect(upload(right)).toHaveAccessibleDescription("Connect the host first");
  await page.getByRole("button", { name: "Reset left" }).click();
  await expect(upload(left)).toHaveAccessibleDescription("Connect the host first");
  await expect(count(right)).toHaveText("Actions 0");
  await expect(right.locator("html")).toHaveClass(/light/u);
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
  expect(unexpected).toEqual([]);
});

test("Saving respects both pane and system motion through Button and Pill", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(lab + "/saving");
  const panel = inspector(page);
  await panel.getByRole("button", { name: "Evidence" }).click();
  await expectReferences(panel, "saving");
  await panel.getByRole("button", { name: "Properties" }).click();
  await expect(page.getByRole("button", { name: "Compare", pressed: true })).toBeVisible();
  const left = pane(page, "Left");
  const right = pane(page, "Right");
  await Promise.all(
    [left, right].map(async (frame) => {
      await expect(frame.getByRole("button", { name: "Saving" })).toBeVisible();
      await expect(frame.locator(".tm-pill")).toHaveText("Saving");
      await expect(frame.locator(".tm-spinner-arc:visible")).toHaveCount(2);
      const sizes = await frame.locator(".tm-spinner-arc").evaluateAll((arcs) =>
        arcs.flatMap((arc) => {
          const css = getComputedStyle(arc);
          return [parseFloat(css.width), parseFloat(css.height)];
        }),
      );
      expect(Math.max(...sizes)).toBeLessThanOrEqual(16);
    }),
  );
  await choose(panel, "Motion", "Reduced");
  await expect(right.locator(".tm-spinner-mark:visible")).toHaveCount(2);
  await expect(left.locator(".tm-spinner-arc:visible")).toHaveCount(2);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await Promise.all(
    [left, right].map(async (frame) => {
      await expect(frame.locator(".tm-spinner-arc:visible")).toHaveCount(0);
      await expect(frame.locator(".tm-spinner-mark:visible")).toHaveCount(2);
      await expect(frame.getByText("Saving", { exact: true })).toHaveCount(2);
    }),
  );
});

test("keyboard lookup respects text fields and exposes evidence before opening a match", async ({
  page,
}) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/design-catalogue/inventory.json", async (route) => {
    await pending;
    await route.continue();
  });
  await page.goto(lab + "/button");
  const label = inspector(page).getByLabel("Label", { exact: true });
  await label.fill("server");
  await label.press("/");
  await expect(label).toHaveValue("server/");
  await page.getByRole("heading", { level: 1 }).press("/");
  const search = components(page).getByRole("searchbox");
  await expect(search).toBeFocused();
  await search.fill("button");
  await expect(components(page).getByRole("status")).toContainText("Loading catalogue");
  await page.keyboard.press("ArrowDown");
  await expect(search).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(search).toBeFocused();
  await expect(components(page).getByRole("link")).toHaveCount(0);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(components(page).locator(":focus")).toHaveCount(0);
  await search.focus();
  release();
  const result = components(page).getByRole("link", {
    name: "Button Playground design/Button.tsx",
    exact: true,
  });
  await expect(result).toBeVisible();
  await expect(search).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(result).toBeFocused();
  await expect(result).toHaveAccessibleDescription("Index / button-disabled / Test linked");
  await result.press("ArrowUp");
  await expect(search).toBeFocused();
  await search.press("Enter");
  await expect(page).toHaveURL(lab + "/button-disabled");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("Enter in mobile search opens the first result and closes Components", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(lab);
  const menu = page.getByRole("button", { name: "Components", exact: true });
  await menu.click();
  const search = components(page).getByRole("searchbox");
  await search.fill("Dialog");
  await expect(components(page).getByRole("link").first()).toHaveAttribute("href", "#lab/dialog");
  await search.press("Enter");
  await expect(page).toHaveURL(lab + "/dialog");
  await expect(menu).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
});

test("variant selection and live inputs survive Preview, Compare and a workspace visit", async ({
  page,
}) => {
  await page.goto(lab);
  const left = pane(page, "Left");
  const right = pane(page, "Right");
  await expect(left.owner()).toBeHidden();
  await upload(right).click();
  await expect(count(right)).toHaveText("Actions 1");
  const compare = page.getByRole("button", { name: "Compare", exact: true });
  await compare.click();
  await page.getByRole("button", { name: "Edit left" }).click();
  await page.getByRole("button", { name: "Danger", exact: true }).click();
  await expect(upload(left)).toHaveClass(/tm-btn-danger/u);
  await expect(upload(right)).toHaveClass(/tm-btn-primary/u);
  await inspector(page).getByLabel("Label", { exact: true }).fill("Remove");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(left.owner()).toBeHidden();
  await page.getByRole("link", { name: "App Preview", exact: true }).click();
  await page.getByRole("link", { name: "Back to components" }).click();
  await compare.click();
  await expect(left.getByRole("button", { name: "Remove" })).toHaveClass(/tm-btn-danger/u);
  await expect(count(right)).toHaveText("Actions 1");
});

test("on a phone the sample stays visible while its inspector scrolls", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(lab + "/button-disabled");
  await choose(inspector(page), "Button corner radius", "--tm-radius-xl");
  await Promise.all(
    (["Left", "Right"] as const).map(async (side) => {
      const button = upload(pane(page, side));
      await expect(button).toBeInViewport({ ratio: 1 });
      await expect(button).toHaveCSS("border-radius", side === "Right" ? "12px" : "6px");
    }),
  );
  const menu = page.getByRole("button", { name: "Components", exact: true });
  await menu.press("Enter");
  await page.getByRole("searchbox").press("Escape");
  await expect(menu).toBeFocused();
});

test("phone Dialog comparison leaves room for the focused field and the footer", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(lab + "/dialog");
  const compare = page.getByRole("button", { name: "Compare" });
  await compare.press("Enter");
  await expect(compare).toBeFocused();
  await expect(compare).toBeInViewport({ ratio: 1 });
  async function fillDialog(side: "Left" | "Right") {
    await inspector(page).getByRole("button", { name: side, exact: true }).click();
    const frame = pane(page, side);
    await frame.getByRole("button", { name: "Open dialog" }).click();
    const input = frame.getByRole("textbox", { name: "Sample name" });
    await expect(input).toBeInViewport({ ratio: 1 });
    await input.fill(side);
    await expect(frame.getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
  }
  await fillDialog("Right");
  await fillDialog("Left");
  await inspector(page).getByRole("button", { name: "Right", exact: true }).click();
  await expect(pane(page, "Right").getByRole("textbox", { name: "Sample name" })).toHaveValue(
    "Right",
  );
});

test("a failed catalogue cannot route a typed search to an unrelated example", async ({ page }) => {
  await page.route("**/design-catalogue/inventory.json", (route) => route.abort(), { times: 1 });
  await page.goto(lab + "/switch");
  await expect(page.getByRole("alert")).toContainText("Could not load the catalogue");
  const search = components(page).getByRole("searchbox");
  await search.fill("Dialog");
  await search.press("Enter");
  await expect(page).toHaveURL(lab + "/switch");
  await components(page).getByRole("button", { name: "Retry" }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Dialog");
  await expect(components(page).getByRole("list", { name: "Results" })).toBeVisible();
  await search.press("Enter");
  await expect(page).toHaveURL(lab + "/dialog");
});

test("a record link recovers in place when the catalogue is unavailable", async ({ page }) => {
  const url = lab + "/record/" + encodeURIComponent("features/ssh/PromptDialog.tsx#Button");
  await page.route("**/design-catalogue/inventory.json", (route) => route.abort(), { times: 1 });
  await page.goto(url);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Catalogue unavailable");
  await expect(page.getByRole("alert")).toHaveCount(1);
  const nav = components(page);
  await nav.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Button");
  await expect(nav.getByRole("searchbox")).toBeFocused();
  await expect(page).toHaveURL(url);
  await expect(page.getByRole("link", { name: "Source", exact: true })).toHaveAttribute(
    "href",
    /PromptDialog.tsx#L\d+$/u,
  );
});

test("a phone can retry the catalogue from Components without losing the draft", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/design-catalogue/guides.json", (route) => route.abort(), { times: 1 });
  await page.goto(lab + "/button");
  const panel = inspector(page);
  await choose(panel, "Button corner radius", "--tm-radius-sm");
  await panel.getByRole("button", { name: "Apply to app preview" }).click();
  await panel.getByRole("button", { name: "Evidence" }).click();
  await expect(panel.getByRole("status")).toContainText("Choose Retry in Components");
  await page.getByRole("button", { name: "Components", exact: true }).click();
  const nav = components(page);
  await nav.getByRole("searchbox").fill("Upload");
  const retry = nav.getByRole("button", { name: "Retry" });
  const button = inventory.records.find((row) => row.key === "design/Button.tsx#Button");
  async function retryInvalid(name: string, json: unknown) {
    await page.route("**/design-catalogue/" + name + ".json", (route) => route.fulfill({ json }), {
      times: 1,
    });
    await retry.press("Enter");
    await expect(nav.getByRole("searchbox")).toBeFocused();
    await expect(nav.getByRole("alert")).toContainText("Could not load the catalogue");
  }
  await retryInvalid("inventory", { records: inventory.records });
  await retryInvalid("inventory", { ...inventory, records: [{ ...button, callers: null }] });
  await retryInvalid("guides", [{ ...guides[0], terms: {} }]);
  await retry.press("Enter");
  await expect(nav.getByRole("searchbox")).toBeFocused();
  await expect(nav.getByRole("searchbox")).toHaveValue("Upload");
  await expect(
    nav.getByRole("link", { name: "Button Playground design/Button.tsx" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel.getByRole("link", { name: "Test", exact: true })).toBeVisible();
  await expectDraft(page, 1);
  await panel.getByRole("button", { name: "Properties" }).click();
  await expect(panel.getByLabel("Button corner radius")).toHaveText("--tm-radius-sm");
});

test("a short phone keeps Compare in sight when it gets keyboard focus", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 420 });
  await page.goto(lab + "/dialog");
  const compare = page.getByRole("button", { name: "Compare" });
  await compare.press("Enter");
  await expect(compare).toBeFocused();
  await expect(compare).toBeInViewport({ ratio: 1 });
});

test.describe("narrow select", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });
  test("the preview toolbar leaves shell options reachable by touch", async ({ page }) => {
    await page.goto(lab + "/select");
    await page.getByRole("button", { name: "Compare" }).tap();
    const right = pane(page, "Right");
    const select = right.getByLabel("Shell");
    await select.tap();
    await right.getByRole("option", { name: "Bash", exact: true }).tap();
    await expect(right.getByRole("listbox")).toHaveCount(0);
    await select.tap();
    await right.getByRole("option", { name: "Zsh", exact: true }).tap();
    await expect(select).toHaveAttribute("data-value", "zsh");
  });
});

function placeholder(el: Element) {
  const { color, opacity } = getComputedStyle(el, "::placeholder");
  return { color, opacity };
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`Lab controls keep readable text in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto(lab);
    const search = components(page).getByRole("searchbox", { name: "Search components" });
    const { muted, fill, primary, onPrimary } = await search.evaluate((el) => {
      const style = getComputedStyle(el);
      // Resolve the fill's color-mix() the same way as the input background.
      const sample = document.createElement("span");
      sample.style.backgroundColor = "var(--tm-fill)";
      el.after(sample);
      const resolvedFill = getComputedStyle(sample).backgroundColor;
      sample.remove();
      return {
        muted: style.getPropertyValue("--tm-muted"),
        fill: resolvedFill,
        primary: style.getPropertyValue("--tm-primary"),
        onPrimary: style.getPropertyValue("--tm-on-primary"),
      };
    });
    const hint = { color: muted, opacity: "1" };
    await expect(search).toHaveCSS("background-color", fill);
    expect(await search.evaluate(placeholder)).toEqual(hint);

    const customize = await expectDraft(page, 0);
    await customize.click();
    const reset = page.getByRole("button", { name: "Reset draft" });
    await expect(reset).toBeDisabled();
    await expect(reset).toHaveAccessibleDescription("The draft is empty");
    await expect(reset).toHaveCSS("color", muted);
    await expect(reset).toHaveCSS("opacity", "1");
    await expect(reset.getByText("Reset draft")).toHaveCSS("opacity", "1");
    await expect(reset).toHaveCSS("border-style", "dashed");

    await customize.press("Escape");
    await components(page).getByRole("link", { name: "Unavailable action" }).click();
    const panel = inspector(page);
    const label = panel.getByRole("textbox", { name: "Label" });
    const reason = panel.getByRole("textbox", { name: "Reason" });
    await label.clear();
    await reason.clear();
    expect(await label.evaluate(placeholder)).toEqual(hint);
    expect(await reason.evaluate(placeholder)).toEqual(hint);

    // Preserve the tested token pair on Lab controls without changing the example.
    async function checkPrimary(button: Locator, name: string) {
      const caption = button.getByText(name, { exact: true });
      async function checkColors() {
        await expect(button).toHaveCSS("filter", "none");
        await expect(button).toHaveCSS("opacity", "1");
        await expect(button).toHaveCSS("background-color", primary);
        await expect(caption).toHaveCSS("color", onPrimary);
        await expect(caption).toHaveCSS("opacity", "1");
        await expect(caption).toHaveCSS("text-decoration-line", "underline");
      }
      await button.hover();
      await checkColors();
      await page.mouse.down();
      await checkColors();
      await page.mouse.up();
    }
    const variants = page.getByRole("region", { name: "Button variants" });
    await checkPrimary(variants.getByRole("button", { name: "Primary" }), "Primary");
    const apply = panel.getByRole("button", { name: "Apply to app preview" });
    await expect(apply).toBeDisabled();
    await choose(panel, "Button corner radius", "--tm-radius-sm");
    await checkPrimary(apply, "Apply to app preview");

    await page.getByRole("link", { name: "App Preview", exact: true }).click();
    const resume = page.getByRole("button", { name: "Return to workspace" });
    const shortcut = resume.getByText("F6");
    await expect(resume).toHaveCSS("opacity", "1");
    await expect(shortcut).toHaveCSS("color", muted);
    await expect(shortcut).toHaveCSS("opacity", "1");
    await resume.hover();
    await expect(resume).toHaveCSS("opacity", "1");
    await expect(shortcut).toHaveCSS("color", muted);
    await expect(shortcut).toHaveCSS("opacity", "1");
  });
}
