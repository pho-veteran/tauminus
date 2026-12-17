// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { createRequire } from "node:module";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

test("outside e2e Studio and Ten hosts offer launch instructions without starting clients", async ({
  context,
}, info) => {
  test.setTimeout(120_000);
  const { createServer } = await import("vite");
  const { default: config } = await import("../vite.config.ts");
  const icons = "@phosphor-icons/react";
  const server = await createServer({
    ...config,
    configFile: false,
    root: resolve(import.meta.dirname, ".."),
    mode: "development",
    cacheDir: info.outputPath("node_modules", ".vite"),
    // The package's single-file build avoids scanning thousands of icon modules.
    resolve: {
      ...config.resolve,
      alias: { [icons]: createRequire(import.meta.url).resolve(icons) },
    },
    optimizeDeps: { noDiscovery: true, include: [icons, "react-dom/client"] },
    server: { host: "127.0.0.1", port: 0, hmr: false, watch: null },
  });
  try {
    await server.listen();
    const local = server.resolvedUrls?.local[0];
    if (!local) throw new Error("Missing local Vite URL");
    const { origin } = new URL(local);
    const blocked: string[] = [];
    await context.route(
      (url) =>
        url.origin !== origin ||
        url.pathname === "/src/main.tsx" ||
        url.pathname.startsWith("/src/ipc/") ||
        url.pathname.includes("@tauri-apps") ||
        url.pathname === "/e2e/fixtures/data.ts" ||
        url.pathname === "/e2e/fixtures/studio.ts",
      (route) => {
        blocked.push(route.request().url());
        return route.abort();
      },
    );
    await context.routeWebSocket(
      (url) => url.origin.replace(/^ws/u, "http") !== origin,
      (socket) => {
        blocked.push(socket.url());
        return socket.close();
      },
    );

    const gallery = origin + "/design-gallery.html";
    async function checkLaunch(hash: string) {
      const appRoute = hash.replace("#preview/", "#lab/app/");
      // A hash-only navigation would reuse the previous route's document.
      const page = await context.newPage();
      await page.goto(gallery + hash);
      await expect(page.getByText("pnpm --filter @tauminus/desktop dev:e2e")).toBeVisible();
      await expect(page.getByText("/design-gallery.html" + appRoute)).toBeVisible();
      await expect(page.locator("iframe")).toHaveCount(0);
      await page.getByRole("link", { name: "Back to components" }).press("Enter");
      await expect(page).toHaveURL(gallery + "#lab");
      await expect(page.getByRole("searchbox", { name: "Search components" })).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Customize", exact: true }),
      ).toHaveAccessibleDescription("No components in your draft");
      await page.close();
      expect(blocked, hash).toEqual([]);
    }
    await checkLaunch("#lab/app/ten-hosts");
    await checkLaunch("#preview/ten-hosts");
    await checkLaunch("#lab/app/studio");
    await checkLaunch("#preview/studio");
  } finally {
    await server.close();
  }
});
