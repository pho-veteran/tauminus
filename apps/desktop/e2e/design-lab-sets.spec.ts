// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, test } from "@playwright/test";

test("Version set supports long lists without widening the workspace", async ({ page }) => {
  test.setTimeout(120_000);
  // Add local set files to this page's registry without triggering HMR in other tests.
  await page.route("**/src/design/lab/files.ts*", async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    await route.fulfill({
      response,
      body:
        body +
        `
        for (let i = 1; i <= 12; i++) {
          sets["../../../playground/sets/version-" + i + ".json"] =
            async () => '{"Button":"v2/raised","Dialog":"v2/roomy"}';
        }
        for (const slug of ["original", "my-draft"]) {
          sets["../../../playground/sets/" + slug + ".json"] = async () => '{"Button":"v3/compact"}';
        }
        sets["../../../playground/sets/zenith-long-name-for-narrow-workspaces.json"] =
          async () => '{"Button":"v3/compact","Dialog":"v2/roomy"}';
      `,
    });
  });
  await page.goto("/design-gallery.html#lab/app/ten-hosts");
  const trigger = page.getByRole("button", { name: "Version set", exact: true });
  const list = page.getByRole("listbox", { name: "Version set", exact: true });
  const app = page.getByTitle("App Preview").contentFrame();
  const add = app.getByRole("button", { name: "Add host", exact: true });
  await expect(add).toBeVisible({ timeout: 30_000 });
  await trigger.click();
  await expect(list.getByRole("option", { name: "Original (set)", exact: true })).toHaveCount(1);
  await expect(list.getByRole("option", { name: "My draft (set)", exact: true })).toHaveCount(1);
  await list.getByRole("option", { name: "Version 12", exact: true }).click();
  await expect(trigger).toHaveText("Version 12");
  await expect(add).toContainClass("pg-button-v2-raised");
  await expect(page).toHaveURL(/\?set=version-12#lab\/app\/ten-hosts$/u);

  await add.click();
  const input = app.getByRole("textbox", { name: "Name", exact: true });
  await input.fill("Demo");
  await input.press("F6");
  await trigger.press("Enter");
  await list.press("F6");
  await expect(list).toHaveCount(0);
  await expect(input).toBeFocused();
  await trigger.click();
  await input.click();
  await expect(list).toHaveCount(0);
  await expect(input).toHaveValue("Demo");
  await page.setViewportSize({ width: 320, height: 568 });
  await trigger.click();
  await expect(list).toBeInViewport({ ratio: 1 });
  await expect(list.getByRole("option", { selected: true })).toBeInViewport({ ratio: 1 });
  await list.press("Home");
  await list.press("z");
  await list.press("Enter");
  await expect(trigger).toHaveAccessibleDescription("Zenith long name for narrow workspaces");
  await expect(trigger).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(320);
  await trigger.click();
  await list.press("Home");
  await list.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(trigger).toHaveText("Zenith long name for narrow workspaces");
});
