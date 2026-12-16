// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Each fixture scenario boots the app into its state, and nothing leaves the
// page for the network: every request goes to the dev server that serves the
// app, as an asset of it.

import { expect, test } from "@playwright/test";

import { SCENARIO_NAMES, SCENARIOS, bootScenario } from "./fixtures/index.ts";
import { frame } from "./pages/index.ts";

for (const name of SCENARIO_NAMES) {
  test(`scenario ${name} boots into its state with no network call`, async ({ page, baseURL }) => {
    const origin = new URL(baseURL ?? "http://localhost").origin;
    const foreign: string[] = [];
    page.on("request", (request) => {
      const url = request.url();
      // data: and blob: URLs never leave the page.
      if (/^(data|blob):/u.test(url)) return;
      if (new URL(url).origin !== origin) foreign.push(`${request.method()} ${url}`);
    });
    // The dev server's own hot-reload socket is the one socket allowed.
    page.on("websocket", (socket) => {
      if (new URL(socket.url()).host !== new URL(origin).host) foreign.push(`ws ${socket.url()}`);
    });
    await bootScenario(page, name);
    await frame(page).ready();
    if (name === "ten-hosts") {
      const sidebar = frame(page);
      const home = sidebar.project("Home");
      const host = sidebar.host("dev-box");
      const project = sidebar.project("cloudops-copilot");
      await expect(home).toHaveAttribute("aria-selected", "true");
      await host.focus();
      await expect(project).toBeVisible();
      await page.keyboard.press("ArrowLeft");
      await expect(host).toHaveAttribute("aria-expanded", "false");
      await expect(project).toBeHidden();
      await page.keyboard.press("ArrowRight");
      await expect(host).toHaveAttribute("aria-expanded", "true");
      await expect(project).toBeVisible();
      await expect(host).toBeFocused();
      await page.keyboard.press("Shift+F10");
      const menu = page.getByRole("menu", { name: "Actions for dev-box" });
      await expect(menu).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await expect(host).toBeFocused();
      await expect(home).toHaveAttribute("aria-selected", "true");
    }
    expect(foreign, SCENARIOS[name].label).toEqual([]);
  });
}
