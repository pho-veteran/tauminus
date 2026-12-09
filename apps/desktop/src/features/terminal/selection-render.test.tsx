// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { Terminal } from "@xterm/xterm";
import { expect, it } from "vitest";

import "@/app/styles.css";

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

it("keeps rendered rows on an empty selection refresh and clears a real selection", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const terminal = new Terminal({ cols: 16, rows: 3 });
  try {
    terminal.open(host);
    await new Promise<void>((resolve) => terminal.write("one\r\ntwo\r\nthree", resolve));
    await nextFrame();
    await nextFrame();
    const firstRow = host.querySelector(".xterm-rows > div")!;
    const firstText = firstRow.firstChild;
    expect(firstRow.textContent).toContain("one");
    terminal.clearSelection();
    await nextFrame();
    expect(firstRow.firstChild).toBe(firstText);

    terminal.select(0, 0, 3);
    await nextFrame();
    expect(terminal.getSelection()).toBe("one");
    expect(host.querySelector(".xterm-selection > div")).toBeTruthy();
    terminal.clearSelection();
    await nextFrame();
    expect(host.querySelector(".xterm-selection > div")).toBeNull();
    terminal.resize(17, 3);
    await nextFrame();
    terminal.clearSelection();
    await nextFrame();
    expect(host.querySelector(".xterm-selection > div")).toBeNull();
    await new Promise<void>((resolve) => terminal.write("\r\nfour", resolve));
    await nextFrame();
    expect(firstRow.textContent).toContain("two");
  } finally {
    terminal.dispose();
    host.remove();
  }
});
