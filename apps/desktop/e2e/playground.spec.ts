// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test, type FrameLocator, type Locator, type Page } from "@playwright/test";

const lab = "/design-gallery.html#lab/button";
const button = (scope: Page | FrameLocator | Locator, name: string) =>
  scope.getByRole("button", { name, exact: true });
const pane = (page: Page, side: "Left" | "Right") =>
  page.getByTitle(side + " preview", { exact: true }).contentFrame();

const tenHosts = "/design-gallery.html#lab/app/ten-hosts";
const appliedChanges = (page: Page) =>
  page.getByRole("region", { name: "Applied changes", exact: true });

const draftFile = "**/playground/draft.json*";

async function serveDraft(page: Page, raw = '{"Button":"v2/compact","Dialog":"v2/roomy"}') {
  // Vite's ?raw module exports text. Leave parsing and validation to the Lab.
  await page.route(draftFile, (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `export default ${JSON.stringify(raw)};`,
    }),
  );
}

async function holdRequest(page: Page, file: string) {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(file, async (route) => {
    await pending;
    await route.fallback();
  });
  return release;
}

async function choose(scope: Page | Locator, field: string, option: string) {
  const trigger = scope.getByLabel(field, { exact: true });
  await trigger.click();
  await trigger.page().getByRole("option", { name: option, exact: true }).click();
}

async function expectOriginal(control: Locator) {
  await expect(control).toBeVisible();
  await expect(control).not.toHaveClass(/\bpg-(?:button|dialog)-v\d+-/u);
}

async function openHost(page: Page) {
  const app = page.getByTitle("App Preview", { exact: true }).contentFrame();
  await button(app, "Add host").click();
  const dialog = app.getByRole("dialog", { name: "Add host", exact: true });
  return { dialog, save: button(dialog, "Save host") };
}

async function fillHostName(dialog: Locator) {
  const name = dialog.getByRole("textbox", { name: "Name", exact: true });
  await name.fill("Sample machine");
  const input = await name.elementHandle();
  return async () => {
    await expect(name).toHaveValue("Sample machine");
    expect(await name.evaluate((node, initial) => node === initial, input)).toBe(true);
  };
}

async function preview(page: Page) {
  await page.getByRole("link", { name: "App Preview", exact: true }).click();
  await button(page, "Ten hosts").click();
  return openHost(page);
}

// The first App Preview launch can include Vite's workspace dependency optimization.
test.describe.configure({ timeout: 120_000 });

test("the version picker tries sibling variants and versions only in Right", async ({ page }) => {
  await page.goto(lab);
  await button(page, "Compare").click();
  const left = button(pane(page, "Left"), "Upload");
  const rightFrame = pane(page, "Right");
  const right = button(rightFrame, "Upload");
  const apply = button(page, "Apply to app preview");
  await expect(page.getByLabel("Button version", { exact: true })).toHaveText("Original");
  await expect(apply).toBeDisabled();
  await expectOriginal(right);

  async function tryVersion(option: string, marker: string) {
    await choose(page, "Button version", option);
    await expect(right).toContainClass(marker);
    await expectOriginal(left);
    await expect(apply).toBeEnabled();
    await expect(button(page, "Changes (0)")).toBeVisible();
  }
  await tryVersion("v2 / compact", "pg-button-v2-compact");
  await tryVersion("v2 / raised", "pg-button-v2-raised");
  await tryVersion("v3 / compact", "pg-button-v3-compact");
  await expect(right).toHaveCSS("font-weight", "600");
  await expect(left).toHaveCSS("font-weight", "500");
  await right.press("Enter");
  await expect(rightFrame.getByRole("status", { name: "Actions" })).toHaveText("Actions 1");
  await choose(page, "Button version", "Original");
  await expectOriginal(right);
  await expect(apply).toBeDisabled();
});

for (const width of [1200, 390]) {
  test(`Load file draft and Reset draft preserve both Compare panes at ${width}px`, async ({
    page,
  }) => {
    await serveDraft(page);
    await page.setViewportSize({ width, height: 844 });
    await page.goto(lab);
    const compare = button(page, "Compare");
    await compare.click();
    const left = pane(page, "Left");
    const right = pane(page, "Right");
    const send = button(left, "Send");
    const publish = button(right, "Publish");
    const label = page.getByRole("textbox", { name: "Label", exact: true });
    await button(page, "Edit left").click();
    await label.fill("Send");
    await send.click();
    await button(page, "Edit right").click();
    await label.fill("Publish");
    await publish.click();
    await publish.click();
    await choose(page, "Button version", "v2 / raised");
    await expect(publish).toContainClass("pg-button-v2-raised");

    async function expectPanes() {
      await expect(compare).toHaveAttribute("aria-pressed", "true");
      await expect(label).toHaveValue("Publish");
      await expectOriginal(send);
      await expect(left.getByRole("status", { name: "Actions" })).toHaveText("Actions 1");
      await expect(right.getByRole("status", { name: "Actions" })).toHaveText("Actions 2");
    }

    await button(page, "Changes (0)").click();
    await button(page, "Load file draft").click();
    await expect(button(page, "Changes (2)")).toBeVisible();
    await expectPanes();
    await expect(publish).toContainClass("pg-button-v2-compact");

    await button(page, "Reset draft").click();
    await expect(button(page, "Changes (0)")).toBeVisible();
    await expectPanes();
    await expectOriginal(publish);
  });
}

test("reapplying Button keeps Dialog and toggling Original preserves the same input", async ({
  page,
}) => {
  await page.goto(lab);
  const apply = button(page, "Apply to app preview");
  await choose(page, "Button version", "v2 / compact");
  await choose(page, "Button corner radius", "--tm-radius-sm");
  await apply.click();
  await expect(button(page, "Changes (1)")).toBeVisible();

  await page.getByRole("link", { name: "Dialog", exact: true }).click();
  await button(page, "Compare").click();
  await choose(page, "Dialog version", "v2 / roomy");
  const left = pane(page, "Left");
  const right = pane(page, "Right");
  await button(left, "Open dialog").click();
  await expectOriginal(left.getByRole("dialog"));
  await button(right, "Open dialog").click();
  await expect(right.getByRole("dialog")).toContainClass("pg-dialog-v2-roomy");
  await apply.click();
  await expect(button(page, "Changes (2)")).toBeVisible();

  await page.getByRole("link", { name: "Button", exact: true }).click();
  await choose(page, "Button version", "v3 / compact");
  await expect(button(pane(page, "Right"), "Upload")).toContainClass("pg-button-v3-compact");
  const first = await preview(page);
  await expect(first.save).toContainClass("pg-button-v2-compact");
  await expect(first.save).toHaveCSS("border-radius", "4px");
  await expect(first.dialog).toContainClass("pg-dialog-v2-roomy");
  await page.getByRole("link", { name: "Back to components" }).click();
  await apply.click();
  await expect(button(page, "Changes (2)")).toBeVisible();

  const { dialog, save } = await preview(page);
  await expect(save).toContainClass("pg-button-v3-compact");
  await expect(save).not.toContainClass("pg-button-v2-compact");
  await expect(save).toHaveCSS("border-radius", "4px");
  await expect(dialog).toContainClass("pg-dialog-v2-roomy");
  const expectSameName = await fillHostName(dialog);
  await button(page, "Original").click();
  await expectOriginal(save);
  await expectOriginal(dialog);
  await expect(save).toHaveCSS("border-radius", "6px");
  await expectSameName();
  await button(page, "Preview").click();
  await expect(save).toContainClass("pg-button-v3-compact");
  await expect(dialog).toContainClass("pg-dialog-v2-roomy");
  await expectSameName();

  await button(page, "Changes (2)").click();
  await button(page, "Revert Button").click();
  await expect(button(page, "Changes (1)")).toBeVisible();
  await expectOriginal(save);
  await expect(save).toHaveCSS("border-radius", "6px");
  await expect(dialog).toContainClass("pg-dialog-v2-roomy");
  await button(page, "Reset draft").click();
  await expect(button(page, "Changes (0)")).toBeVisible();
  await expectOriginal(dialog);
  await expectOriginal(save);
});

test("App Preview changes Button and Dialog independently in the open Add host form", async ({
  page,
}) => {
  await page.goto(tenHosts);
  const { dialog, save } = await openHost(page);
  const expectSameName = await fillHostName(dialog);
  await expectOriginal(save);
  await expectOriginal(dialog);
  await button(page, "Changes (0)").click();
  const changes = appliedChanges(page);

  await choose(changes, "Button version", "v3 / compact");
  await expect(button(page, "Changes (1)")).toBeVisible();
  await expect(save).toContainClass("pg-button-v3-compact");
  await expectOriginal(dialog);
  await expectSameName();

  await choose(changes, "Dialog version", "v2 / roomy");
  await expect(button(page, "Changes (2)")).toBeVisible();
  await expect(save).toContainClass("pg-button-v3-compact");
  await expect(dialog).toContainClass("pg-dialog-v2-roomy");
  await expectSameName();

  await choose(changes, "Button version", "Original");
  await expect(button(page, "Changes (1)")).toBeVisible();
  await expectOriginal(save);
  await expect(dialog).toContainClass("pg-dialog-v2-roomy");
  await expectSameName();
});

test("Load file draft replaces active selections and reload starts clean", async ({ page }) => {
  await serveDraft(page);
  await page.goto(lab);
  await choose(page, "Button version", "v2 / raised");
  await choose(page, "Button corner radius", "--tm-radius-sm");
  await button(page, "Apply to app preview").click();
  const { dialog, save } = await preview(page);
  await expect(save).toContainClass("pg-button-v2-raised");
  await expect(save).toHaveCSS("border-radius", "4px");
  await expectOriginal(dialog);
  await button(page, "Changes (1)").click();
  await button(page, "Load file draft").click();
  await expect(button(page, "Changes (2)")).toBeVisible();
  await expect(save).toContainClass("pg-button-v2-compact");
  await expect(save).not.toContainClass("pg-button-v2-raised");
  await expect(save).toHaveCSS("border-radius", "6px");
  await expect(dialog).toContainClass("pg-dialog-v2-roomy");

  await page.reload();
  await expect(button(page, "Changes (0)")).toBeVisible();
  const clean = await openHost(page);
  await expectOriginal(clean.dialog);
  await expectOriginal(clean.save);
});

test("changing only Dialog in App Preview keeps the unapplied Button choice", async ({ page }) => {
  await page.goto(lab);
  const upload = button(pane(page, "Right"), "Upload");
  await choose(page, "Button version", "v2 / raised");
  await expect(upload).toContainClass("pg-button-v2-raised");
  const { dialog, save } = await preview(page);
  await button(page, "Changes (0)").click();
  await choose(appliedChanges(page), "Dialog version", "v2 / roomy");
  await expect(dialog).toContainClass("pg-dialog-v2-roomy");
  await expectOriginal(save);

  await page.getByRole("link", { name: "Back to components" }).click();
  await expect(page).toHaveURL(lab);
  await expect(button(page, "Changes (1)")).toBeVisible();
  await expect(page.getByLabel("Button version", { exact: true })).toHaveText("v2 / raised");
  await expect(upload).toContainClass("pg-button-v2-raised");
  await expect(button(page, "Apply to app preview")).toBeEnabled();
});

test("a throwing renderer falls back to Original and a working version clears the error", async ({
  page,
}) => {
  await page.route("**/playground/experiments/Button/v2/compact.tsx*", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: 'export default function Broken() { throw new Error("Broken Button"); }',
    }),
  );
  await page.goto(lab);
  const right = pane(page, "Right");
  const alert = page.getByRole("alert");
  const apply = button(page, "Apply to app preview");
  await choose(page, "Button version", "v2 / compact");
  await expect(alert).toContainText("Original");
  await expectOriginal(button(right, "Upload"));
  await expect(apply).toBeDisabled();
  const label = page.getByRole("textbox", { name: "Label", exact: true });
  await label.fill("Send");
  await expect(label).toBeFocused();
  await button(right, "Send").click();
  await expect(right.getByRole("status", { name: "Actions" })).toHaveText("Actions 1");
  await expect(apply).toBeDisabled();

  await choose(page, "Button version", "v2 / raised");
  await expect(button(right, "Send")).toContainClass("pg-button-v2-raised");
  await expect(alert).toHaveCount(0);
  await expect(apply).toBeEnabled();
});

test("restoring Button takes effect while the Dialog experiment is still loading", async ({
  page,
}) => {
  await page.goto(tenHosts);
  const { dialog, save } = await openHost(page);
  await button(page, "Changes (0)").click();
  const changes = appliedChanges(page);
  await choose(changes, "Button version", "v3 / compact");
  await expect(save).toContainClass("pg-button-v3-compact");
  await expect(save).toHaveCSS("font-weight", "600");

  const file = "**/playground/experiments/Dialog/v2/roomy.tsx*";
  const release = await holdRequest(page, file);
  try {
    await Promise.all([page.waitForRequest(file), choose(changes, "Dialog version", "v2 / roomy")]);
    await choose(changes, "Button version", "Original");
    await expectOriginal(save);
    await expect(save).toHaveCSS("font-weight", "500");
    await expectOriginal(dialog);
  } finally {
    release();
  }
  await expect(dialog).toContainClass("pg-dialog-v2-roomy");
  await expectOriginal(save);
});

test("a draft=file link loads the file once and reload starts clean", async ({ page }) => {
  await serveDraft(page, '{"Button":"v3/compact"}');
  await page.goto("/design-gallery.html?draft=file#lab/button");
  const upload = button(pane(page, "Right"), "Upload");
  await expect(page).toHaveURL(lab);
  await expect(button(page, "Changes (1)")).toBeVisible();
  await expect(upload).toContainClass("pg-button-v3-compact");
  await page.reload();
  await expect(button(page, "Changes (0)")).toBeVisible();
  await expectOriginal(upload);
});

test("invalid draft JSON leaves the applied Button intact", async ({ page }) => {
  await serveDraft(page, '{"Button":');
  await page.goto(lab);
  await choose(page, "Button version", "v2 / raised");
  await button(page, "Apply to app preview").click();
  await button(page, "Changes (1)").click();
  await button(page, "Load file draft").click();
  await expect(page.getByRole("alert")).toContainText("Invalid JSON");
  await expect(button(page, "Changes (1)")).toBeVisible();
  await expect(button(pane(page, "Right"), "Upload")).toContainClass("pg-button-v2-raised");
});

test("a late file draft cannot undo Reset draft", async ({ page }) => {
  await serveDraft(page);
  await page.goto(lab);
  await choose(page, "Button version", "v2 / raised");
  await button(page, "Apply to app preview").click();
  await button(page, "Changes (1)").click();
  const load = button(page, "Load file draft");
  const reset = button(page, "Reset draft");
  const upload = button(pane(page, "Right"), "Upload");
  const release = await holdRequest(page, draftFile);
  const response = page.waitForResponse(draftFile);
  try {
    await Promise.all([page.waitForRequest(draftFile), load.click()]);
    await expect(load).toBeDisabled();
    await reset.click();
    await expect(button(page, "Changes (0)")).toBeVisible();
    await expectOriginal(upload);
  } finally {
    release();
  }

  const file = await response;
  await file.finished();
  // Await evaluation of the same module before asserting that its result was discarded.
  await page.addScriptTag({ type: "module", url: file.url() });
  await expect(reset).toBeDisabled();
  await expect(load).toBeEnabled();
  await expect(button(page, "Changes (0)")).toBeVisible();
  await expectOriginal(upload);
});

test("a broken handoff stays visible through workspace startup until Escape", async ({ page }) => {
  await serveDraft(page, "{");
  await page.goto("/design-gallery.html?draft=file#lab/app/studio");
  const changes = button(page, "Changes (0)");
  const app = page.getByTitle("App Preview", { exact: true }).contentFrame();
  await expect(app.getByRole("tab", { name: /Search review/u })).toBeVisible({ timeout: 30_000 });
  await expect(changes).toBeFocused();
  await expect(page.getByRole("alert")).toContainText("Invalid JSON");
  await page.keyboard.press("Escape");
  await expect(changes).toBeFocused();
  await expect(changes).toHaveAttribute("aria-expanded", "false");
  await page.getByRole("link", { name: "Back to components" }).click();
  await expect(changes).toHaveAttribute("aria-expanded", "false");
});
