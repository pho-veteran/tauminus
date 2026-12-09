// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { Terminal } from "@xterm/xterm";
import { expect, it, vi } from "vitest";
import { recordPanes } from "./pane-ownership.ts";

it("records real xterm parse, row rendering and the original ordered message without changing delivery", async () => {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const terminal = new Terminal({ cols: 20, rows: 4 });
  terminal.open(element);
  let parsed = false;
  const original = vi.fn<(e: { index: number; message?: ArrayBuffer }) => void>((e) => {
    if (e.message)
      terminal.write(new Uint8Array(e.message), () => {
        parsed = true;
      });
  });
  const callbacks = new Map([[7, original]]);
  vi.stubGlobal("__TAURI_INTERNALS__", { callbacks });
  vi.stubGlobal("tauminusBenchPaneOwnership", true);
  const panes = [{ terminal, benchmarkChannel: 7, sessionId: 9 }];
  const observer = recordPanes(panes)!;
  try {
    observer.begin(performance.now());
    window.tauminusBenchWriting!(9, "X");
    const rendered = new Promise<void>((resolve) => {
      const listener = terminal.onRender(() => {
        if (parsed) {
          listener.dispose();
          resolve();
        }
      });
    });
    callbacks.get(7)!({ index: 18, message: Uint8Array.of(88).buffer });
    await rendered;
    const result = observer.finish()!;
    expect(result.dropped).toBe(0);
    expect(result.spans.map((s) => s[0])).toEqual(
      expect.arrayContaining(["invoke", "delivery", "parse", "render"]),
    );
    expect(result.spans.find((s) => s[0] === "delivery")?.slice(4)).toEqual([18, 1]);
    expect(result.spans.some((s) => s[0] === "render" && typeof s[4] === "number")).toBe(true);
    expect(original).toHaveBeenCalledTimes(1);
    expect(terminal.buffer.active.getLine(0)?.getCell(0)?.getChars()).toBe("X");
  } finally {
    observer.dispose();
    terminal.dispose();
    element.remove();
    vi.unstubAllGlobals();
  }
  expect(callbacks.get(7)).toBe(original);
});
