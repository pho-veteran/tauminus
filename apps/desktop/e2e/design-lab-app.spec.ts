// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test, type Locator, type Page } from "@playwright/test";
import { TEN_HOSTS } from "./fixtures/index.ts";
import { frame } from "./pages/index.ts";

const editor = "/design-gallery.html#lab/button-disabled";
const preview = "/design-gallery.html#lab/app/ten-hosts";

// The first navigation also waits for Vite to optimise the workspace dependencies.
test.describe.configure({ timeout: 120_000 });

declare function reportNativeAccess(): Promise<void>;

function workspace(page: Page) {
  return page.getByTitle("App Preview", { exact: true }).contentFrame();
}

async function apply(page: Page, component: "Button" | "Dialog", token: string) {
  await page.getByLabel(component + " corner radius").click();
  await page.getByRole("option", { name: token, exact: true }).click();
  await page.getByRole("button", { name: "Apply to app preview" }).click();
}

async function draft(page: Page) {
  await page.goto(editor);
  await apply(page, "Button", "--tm-radius-sm");
  await page.getByRole("link", { name: "Dialog", exact: true }).click();
  await apply(page, "Dialog", "--tm-radius-xl");
  await page.getByRole("link", { name: "App Preview", exact: true }).click();
  await expect(page).toHaveURL(preview);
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
  await page.getByRole("link", { name: "Back to components" }).click();
  await expect(page).toHaveURL("/design-gallery.html#lab/dialog");
  await page.getByRole("link", { name: "Button", exact: true }).click();
  await apply(page, "Button", "--tm-radius-xs");
  await page.getByRole("link", { name: "App Preview", exact: true }).click();
  const app = workspace(page);
  await app.getByRole("button", { name: "Add host", exact: true }).click();
  const dialog = app.getByRole("dialog", { name: "Add host" });
  await radii(dialog, "--tm-radius-xs", "--tm-radius-xl");
  const frameHeight = await app.locator("html").evaluate(() => window.innerHeight);
  await page.getByRole("button", { name: "Changes (2)" }).click();
  await expect(page.getByRole("button", { name: "Revert Button" })).toBeVisible();
  expect(await app.locator("html").evaluate(() => window.innerHeight)).toBe(frameHeight);
  await radii(dialog, "--tm-radius-xs", "--tm-radius-xl");
  await page.getByRole("button", { name: "Revert Button" }).click();
  await expect(page.getByRole("button", { name: "Changes (1)" })).toBeVisible();
  await radii(dialog, "--tm-radius", "--tm-radius-xl");
  await page.getByRole("button", { name: "Reset draft" }).click();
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
  await expect(page.getByRole("button", { name: "Changes (0)" })).toBeVisible();
  await expect(
    page.getByText("Choose a radius in Button or Dialog to start a draft."),
  ).toBeVisible();
  await draft(page);
  await page.addInitScript((seed) => {
    window.tauminusSeed = seed;
  }, TEN_HOSTS);
  await page.goto("/");
  const sidebar = frame(page);
  await sidebar.ready();
  await sidebar.addHostButton.click();
  await radii(sidebar.addHostDialog, "--tm-radius", "--tm-radius-lg");
  await expect(page.getByRole("button", { name: "Reset draft" })).toHaveCount(0);
});

test("a failed workspace seed offers recovery without starting a real client", async ({ page }) => {
  const entries: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/src/main.tsx") entries.push(request.url());
  });
  await page.route("**/e2e/fixtures/data.ts*", (route) => route.abort(), { times: 1 });
  await page.goto(preview);
  const app = workspace(page);
  await expect(app.getByRole("alert")).toContainText("Could not load the sample workspace");
  expect(entries).toHaveLength(0);
  await app.getByRole("button", { name: "Retry" }).click();
  await expect(app.getByRole("treeitem", { name: "dev-box", exact: true })).toBeVisible();
  expect(entries).toHaveLength(1);
});

test("phone dialogs retain their full-viewport corners in both modes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await draft(page);
  const app = workspace(page);
  await app
    .getByRole("navigation", { name: "Workspace views" })
    .getByRole("button", { name: "Hosts" })
    .click();
  await app.getByRole("banner").getByRole("button", { name: "Add host" }).click();
  const dialog = app.getByRole("dialog", { name: "Add host" });
  await expect(dialog).toHaveCSS("border-radius", "0px");
  await page.getByRole("button", { name: "Original", exact: true }).click();
  await expect(dialog).toHaveCSS("border-radius", "0px");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(dialog).toHaveCSS("border-radius", "0px");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
