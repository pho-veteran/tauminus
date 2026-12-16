// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test, type FrameLocator, type Locator, type Page } from "@playwright/test";
import inventory from "../design-catalogue/inventory.json" with { type: "json" };

const lab = "/design-gallery.html#lab";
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

async function choose(frame: FrameLocator | Page, field: string, option: string) {
  await frame.getByLabel(field, { exact: true }).click();
  await frame.getByRole("option", { name: option, exact: true }).click();
}

test("search separates declarations, narrows paths and clears empty filters", async ({ page }) => {
  await page.goto(lab);
  const search = page.getByRole("searchbox", { name: "Search components" });
  const results = page.getByRole("list", { name: "Results" });
  const row = (id: string) => results.getByRole("listitem").filter({ hasText: "Lab / " + id });
  await expectReferences(row("saving"), "saving");
  await expectReferences(row("host-row"), "host-row");
  await search.fill("Button");
  await expect(search).toBeFocused();
  await expect(results.getByRole("link", { name: /^Button \//u })).toBeVisible();
  const local = results
    .getByRole("listitem")
    .filter({ hasText: "PromptDialog.tsx" })
    .filter({ has: page.getByText("Button", { exact: true }) });
  await expect(local).toContainText("Private");
  await local.getByText("Inspect record").click();
  await expect(local.getByRole("link", { name: "Source" })).toHaveAttribute(
    "href",
    /PromptDialog.tsx#L\d+$/u,
  );
  await expect(local.getByText(/check the caller/u)).toBeVisible();
  await search.fill("features/ssh/PromptDialog.tsx");
  await expect(local).toBeVisible();
  await expect(results.getByText("design/Button.tsx")).toHaveCount(0);
  await choose(page, "Access", "Private");
  await search.fill("does not exist anywhere");
  await expect(page.getByText("No matching components")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await search.fill("Upload");
  await expectReferences(row("button-disabled"), "button-disabled");
  await results.getByRole("link", { name: /^Button \//u }).click();
  await expect(page).toHaveURL(/#lab\/button-disabled$/u);
  await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
  await expectReferences(page, "button-disabled");
  const source = fork + inventory.revision + "/apps/desktop/src/";
  await expect(page.getByRole("link", { name: "Source" })).toHaveAttribute(
    "href",
    source + "design/Button.tsx#L63",
  );
  await page.getByText(/^Where used/u).click();
  await expect(page.getByRole("link", { name: "apps/desktop/src/app/Frame.tsx" })).toHaveAttribute(
    "href",
    source + "app/Frame.tsx",
  );
});

test("HostRow opens the real tree and history restores clean cases", async ({ page }) => {
  await page.goto(lab + "/button-disabled");
  await pane(page, "Right").getByLabel("Label", { exact: true }).fill("Only in this example");
  await page.getByRole("link", { name: "HostRow" }).click();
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
  await page.getByRole("link", { name: "Button", exact: true }).click();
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
  const search = page.getByRole("searchbox");
  await search.fill("absent task");
  await page.getByRole("button", { name: "Clear filters" }).press("Enter");
  await expect(search).toBeFocused();
  await page.getByRole("link", { name: "Button", exact: true }).press("Enter");
  const left = pane(page, "Left");
  const right = pane(page, "Right");
  await right.getByLabel("Disabled", { exact: true }).uncheck();
  await left.getByLabel("Motion", { exact: true }).press("Tab");
  const reset = page.getByRole("button", { name: "Reset right" });
  await expect(reset).toBeFocused();
  await reset.press("Enter");
  await expect(reset).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(upload(right)).toBeDisabled();
  await expect(upload(right)).toBeFocused();
  await right.getByLabel("Motion", { exact: true }).press("Tab");
  await expect(page.getByLabel("Button corner radius")).toBeFocused();
  const headings = page.getByRole("heading", { name: /^(Left|Right)$/u });
  const [first, second] = await headings.evaluateAll((rows) =>
    rows.map((row) => row.getBoundingClientRect().top),
  );
  expect(second).toBeGreaterThan(first ?? 0);
  expect(await page.locator("main").evaluate((el) => el.scrollWidth)).toBeLessThanOrEqual(390);
});

test("the right preview tries changes locally and its reset removes only that family", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(lab + "/button-disabled");
  const right = pane(page, "Right");
  const left = pane(page, "Left");
  const apply = page.getByRole("button", { name: "Apply to app preview" });
  await choose(page, "Button corner radius", "--tm-radius-sm");
  await expect(upload(right)).toHaveCSS("border-radius", "4px");
  await expect(upload(left)).toHaveCSS("border-radius", "6px");
  await expect(page.getByRole("button", { name: "Changes (0)" })).toBeVisible();
  await apply.click();
  await page.getByRole("link", { name: "Dialog", exact: true }).click();
  await choose(page, "Dialog corner radius", "--tm-radius-xl");
  await right.getByRole("button", { name: "Open dialog" }).click();
  await expect(right.getByRole("dialog")).toHaveCSS("border-radius", "12px");
  await page.keyboard.press("Escape");
  await apply.click();
  await page.getByRole("button", { name: "Reset left" }).click();
  await expect(page.getByRole("button", { name: "Changes (2)" })).toBeVisible();
  await page.getByRole("button", { name: "Reset right" }).click();
  await page.getByRole("button", { name: "Changes (1)" }).click();
  await expect(page.getByRole("button", { name: "Revert Button" })).toBeVisible();
  await expect(page.getByLabel("Dialog corner radius")).toHaveAttribute(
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
    const links = page.getByRole("link", { name: /^(Guide|Test)$/u });
    await expect(links).toHaveCount(2);
    const sizes = await links.evaluateAll((elements) =>
      elements.flatMap((el) => [el.clientWidth, el.clientHeight]),
    );
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(40);
    const left = pane(page, "Left");
    const button = upload(left);
    await button.tap({ force: true });
    const explanation = left
      .getByRole("paragraph", { includeHidden: true })
      .filter({ hasText: "Connect the host first" });
    await expect(explanation).toBeInViewport();
    await expect(count(left)).toHaveText("Actions 0");
    const reason = "Select a file and connect the host before uploading this example.";
    await left.getByLabel("Reason").fill(reason);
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
    await left.getByLabel("Disabled", { exact: true }).uncheck();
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
    await page.getByRole("heading", { name: side, exact: true }).focus();
    await page.keyboard.press("Tab");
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

test("state, actions, display and reset stay in their own document", async ({ page, baseURL }) => {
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
  await right.getByLabel("Disabled", { exact: true }).click();
  await upload(right).click();
  await expect(count(right)).toHaveText("Actions 1");
  await expect(count(right)).toMatchAriaSnapshot('- status "Actions": "1"');
  await right.getByLabel("Busy", { exact: true }).click();
  await upload(right).press("Enter");
  await expect(upload(right)).toHaveAttribute("aria-busy", "true");
  await expect(count(right)).toHaveText("Actions 1");
  const label = "A long button label ".repeat(8);
  await right.getByLabel("Label", { exact: true }).fill(label);
  await expect(right.getByRole("button", { name: /^A long button label/u })).toBeVisible();
  await choose(right, "Theme", "Dark");
  await choose(right, "Density", "Compact");
  await choose(right, "Width", "320 px");
  await expect(right.locator("html")).toHaveClass(/dark/u);
  await expect(right.locator("html")).toHaveAttribute("data-density", "compact");
  await expect(right.locator("body")).toHaveCSS("width", "320px");
  await expect(upload(left)).toBeDisabled();
  await expect(count(left)).toHaveText("Actions 0");
  await expect(left.locator("html")).toHaveClass(/light/u);
  await expect(left.locator("html")).not.toHaveAttribute("data-density", "compact");
  await left.getByLabel("Reason").fill("Select a file");
  await page.getByRole("button", { name: "Reset right" }).click();
  await expect(upload(left)).toHaveAccessibleDescription("Select a file");
  await expect(upload(right)).toHaveAccessibleDescription("Connect the host first");
  await page.getByRole("button", { name: "Reset left" }).click();
  await expect(upload(left)).toHaveAccessibleDescription("Connect the host first");
  await expect(count(right)).toHaveText("Actions 0");
  await expect(right.locator("html")).toHaveClass(/light/u);
  expect(await right.locator("body").evaluate((el) => el.clientWidth)).toEqual(
    await left.locator("body").evaluate((el) => el.clientWidth),
  );
  expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
  expect(unexpected).toEqual([]);
});

test("Saving respects both pane and system motion through Button and Pill", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(lab + "/saving");
  await expectReferences(page, "saving");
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
  await choose(right, "Motion", "Reduced");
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

function placeholder(el: Element) {
  const { color, opacity } = getComputedStyle(el, "::placeholder");
  return { color, opacity };
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`Lab controls keep readable text in ${colorScheme} mode`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto(lab);
    const search = page.getByRole("searchbox", { name: "Search components" });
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

    const reset = page.getByRole("button", { name: "Reset draft" });
    await expect(reset).toBeDisabled();
    await expect(reset).toHaveAccessibleDescription("The draft is empty");
    await expect(reset).toHaveCSS("color", muted);
    await expect(reset).toHaveCSS("opacity", "1");
    await expect(reset.getByText("Reset draft")).toHaveCSS("opacity", "1");
    await expect(reset).toHaveCSS("border-style", "dashed");

    await page.getByRole("link", { name: "Button", exact: true }).click();
    const frame = pane(page, "Right");
    if (colorScheme === "dark") await choose(frame, "Theme", "Dark");
    const label = frame.getByRole("textbox", { name: "Label" });
    const reason = frame.getByRole("textbox", { name: "Reason" });
    await label.clear();
    await reason.clear();
    expect(await label.evaluate(placeholder)).toEqual(hint);
    expect(await reason.evaluate(placeholder)).toEqual(hint);

    const apply = page.getByRole("button", { name: "Apply to app preview" });
    const caption = apply.getByText("Apply to app preview");
    // Keep the pair verified by theme-contrast.test.ts intact through hover and press.
    async function checkPrimary() {
      await expect(apply).toHaveCSS("filter", "none");
      await expect(apply).toHaveCSS("opacity", "1");
      await expect(apply).toHaveCSS("background-color", primary);
      await expect(caption).toHaveCSS("color", onPrimary);
      await expect(caption).toHaveCSS("opacity", "1");
      await expect(caption).toHaveCSS("text-decoration-line", "underline");
    }
    await apply.hover();
    await checkPrimary();
    await page.mouse.down();
    await checkPrimary();
    await page.mouse.up();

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
