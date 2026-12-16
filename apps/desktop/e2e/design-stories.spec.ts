// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test, type Page } from "@playwright/test";
import inventory from "../design-catalogue/inventory.json" with { type: "json" };

const fork = "https://github.com/pho-veteran/tauminus/blob/";
const storyTest = fork + "feat/design-system-lab/apps/desktop/e2e/design-stories.spec.ts";
const lab = "/design-gallery.html#lab/";
const preview = (page: Page, side: "Left" | "Right" = "Right") =>
  page.getByTitle(side + " preview", { exact: true }).contentFrame();
const disabled = (page: Page) => page.getByRole("checkbox", { name: "Disabled", exact: true });
const label = (page: Page) => page.getByRole("textbox", { name: "Label", exact: true });

test("Textarea links its Lab story and test while keeping the indexed source and review status", async ({
  page,
}) => {
  await page.goto(lab + "button");
  await page.getByRole("searchbox", { name: "Search components" }).fill("Textarea");
  const result = page.getByRole("link", { name: "Textarea Playground design/Field.tsx" });
  await expect(result).toHaveAccessibleDescription("Module / textarea / Test linked");
  await result.click();
  await expect(page).toHaveURL(lab + "textarea");
  const panel = page.getByRole("complementary", { name: "Inspector" });
  await panel.getByRole("button", { name: "Evidence" }).click();
  await expect(panel.getByRole("link", { name: "Test", exact: true })).toHaveAttribute(
    "href",
    storyTest,
  );
  await expect(panel.getByRole("link", { name: "Source" })).toHaveAttribute(
    "href",
    fork + inventory.revision + "/apps/desktop/src/design/Field.tsx#L58",
  );
  await expect(panel.getByText("#lab/textarea", { exact: true })).toBeVisible();
  await expect(panel).toContainText("unverified");
  await expect(panel).toContainText("needs review");
  await expect(panel).not.toContainText("No linked test");
  await expect(panel).not.toContainText("No example route");
});

test("Pill links its story test only for the registered declaration", async ({ page }) => {
  await page.goto(lab + "pill");
  await page.getByRole("button", { name: "Evidence" }).click();
  await expect(page.getByRole("link", { name: "Test", exact: true })).toHaveAttribute(
    "href",
    storyTest,
  );
  await page.getByRole("searchbox", { name: "Search components" }).fill("Pill");
  const other = page.getByRole("link", { name: "Pill Module features/settings-dialog/parts.tsx" });
  await expect(other).toHaveAccessibleDescription("No route / No linked test");
  await other.click();
  await expect(page.getByText("No example route", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Test", exact: true })).toHaveCount(0);
});

for (const [id, name] of [
  ["text-input", "Host address"],
  ["textarea", "Host notes"],
] as const) {
  test(`${id} keeps typed text when its placeholder and availability change`, async ({ page }) => {
    await page.goto(lab + id);
    const input = preview(page).getByRole("textbox", { name });
    if (id === "textarea") await expect(input).toHaveValue("Builds the nightly releases.");
    else await expect(input).toHaveAttribute("placeholder", "build.example.com");
    await input.fill("dev-box");
    await page.getByLabel("Placeholder", { exact: true }).fill("Build host");
    await disabled(page).check();
    await expect(input).toBeDisabled();
    await expect(input).toHaveValue("dev-box");
    await disabled(page).uncheck();
    await input.clear();
    await expect(preview(page).getByPlaceholder("Build host")).toBeVisible();
  });
}

test("Compare edits each checkbox independently and restores its inspector values", async ({
  page,
}) => {
  await page.goto(lab + "checkbox");
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  const left = preview(page, "Left").getByRole("checkbox");
  const right = preview(page).getByRole("checkbox");
  await page.getByRole("button", { name: "Edit left", exact: true }).click();
  await label(page).fill("Restore split panes");
  await disabled(page).check();
  await expect(left).toHaveAccessibleName("Restore split panes");
  await expect(left).toBeDisabled();
  await expect(right).toHaveAccessibleName("Restore tabs on startup");
  await page.getByRole("button", { name: "Edit right", exact: true }).click();
  await expect(disabled(page)).not.toBeChecked();
  await label(page).fill("Restore open tabs");
  await right.check();
  await expect(right).toHaveAccessibleName("Restore open tabs");
  await expect(left).not.toBeChecked();
  await page.getByRole("button", { name: "Edit left", exact: true }).click();
  await expect(label(page)).toHaveValue("Restore split panes");
  await expect(disabled(page)).toBeChecked();
});

for (const [id, role, name, state] of [
  ["switch", "switch", "Show hidden files", "aria-checked"],
  ["icon-button", "button", "Favourite host", "aria-pressed"],
] as const) {
  test(`${id} keeps its toggle state when relabelled and disabled`, async ({ page }) => {
    await page.goto(lab + id);
    const toggle = preview(page).getByRole(role);
    await expect(toggle).toHaveAccessibleName(name);
    await toggle.click();
    await expect(toggle).toHaveAttribute(state, "true");
    await label(page).fill("Pin project");
    await disabled(page).check();
    await expect(toggle).toBeDisabled();
    await expect(toggle).toHaveAccessibleName("Pin project");
    await expect(toggle).toHaveAttribute(state, "true");
    await disabled(page).uncheck();
    await label(page).clear();
    await expect(toggle).toHaveAccessibleName(name);
    await toggle.click();
    await expect(toggle).toHaveAttribute(state, "false");
  });
}

test("Select retains the chosen shell while disabled and describes the reason", async ({
  page,
}) => {
  await page.goto(lab + "select");
  const frame = preview(page);
  const shell = frame.getByRole("button", { name: "Shell" });
  await expect(shell).toHaveText("Bash");
  await shell.click();
  await frame.getByRole("option", { name: "Zsh" }).click();
  await disabled(page).check();
  await page.getByLabel("Reason", { exact: true }).fill("Session is running");
  await expect(shell).toBeDisabled();
  await expect(shell).toHaveAccessibleDescription("Zsh Session is running");
  await disabled(page).uncheck();
  await expect(shell).toHaveAccessibleDescription("Zsh");
});

test("Radio group disables both choices without losing the selected pane", async ({ page }) => {
  await page.goto(lab + "radio-group");
  const group = preview(page).getByRole("radiogroup", { name: "Open terminal in" });
  const tab = group.getByRole("radio", { name: "New tab" });
  const split = group.getByRole("radio", { name: "Split pane" });
  await expect(tab).toBeChecked();
  await split.check();
  await disabled(page).check();
  await expect(tab).toBeDisabled();
  await expect(split).toBeDisabled();
  await expect(split).toBeChecked();
});

test("Field announces the error with its hint and clears the invalid state", async ({ page }) => {
  await page.goto(lab + "field");
  const frame = preview(page);
  const input = frame.getByRole("textbox");
  await expect(input).toHaveValue("Build server");
  await label(page).fill("Display name");
  await expect(input).toHaveAccessibleName("Display name");
  const error = page.getByLabel("Error", { exact: true });
  await error.fill("Name already in use");
  await expect(frame.getByRole("alert")).toHaveText("Name already in use");
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(input).toHaveAccessibleDescription("Shown in the sidebar Name already in use");
  await error.clear();
  await expect(frame.getByRole("alert")).toHaveCount(0);
  await expect(input).not.toHaveAttribute("aria-invalid", "true");
  await expect(input).toHaveAccessibleDescription("Shown in the sidebar");
});

test("Pill changes its label and tone without offering a disabled state", async ({ page }) => {
  await page.goto(lab + "pill");
  const frame = preview(page);
  await expect(frame.getByText("Connected", { exact: true })).toBeVisible();
  await expect(disabled(page)).toHaveCount(0);
  await label(page).fill("Connecting");
  await page.getByLabel("Tone", { exact: true }).click();
  await page.getByRole("option", { name: "Busy", exact: true }).click();
  await expect(frame.getByText("Connecting", { exact: true }).locator(".tm-spinner")).toBeVisible();
});
