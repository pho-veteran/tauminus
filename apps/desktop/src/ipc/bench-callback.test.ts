// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, expect, it, vi } from "vitest";

import { benchmarkCallbackAt, calibrateBenchmarkEcho } from "./sessions.ts";

vi.mock("@tauri-apps/api/core", async (load) => ({
  ...(await load<typeof import("@tauri-apps/api/core")>()),
  invoke: vi.fn().mockResolvedValue(undefined),
}));

afterEach(() => vi.unstubAllGlobals());

it("dates the original quiet callback before in-order delivery and only wraps it once", async () => {
  const original = vi.fn((message: { index: number; message: ArrayBuffer }) => {
    expect(benchmarkCallbackAt(new Uint8Array(message.message))).toBeTypeOf("number");
  });
  const registry = new Map([
    [17, original],
    [99, original],
  ]);
  vi.stubGlobal("__TAUMINUS_BENCH_UI_BOUNDARIES__", true);
  vi.stubGlobal("__TAURI_INTERNALS__", { callbacks: registry });
  await calibrateBenchmarkEcho(5, 17, 1);
  const observed = registry.get(17)!;
  await calibrateBenchmarkEcho(5, 17, 2);
  expect(registry.get(17)).toBe(observed);
  expect(registry.get(99)).toBe(original);
  const second = { index: 1, message: new ArrayBuffer(1) };
  const first = { index: 0, message: new ArrayBuffer(1) };
  observed(second);
  observed(first);
  expect(original.mock.calls).toEqual([[second], [first]]);
});

it("leaves the channel and callback clock alone when tracing is off", async () => {
  const callback = vi.fn();
  const registry = new Map([[23, callback]]);
  vi.stubGlobal("__TAUMINUS_BENCH_UI_BOUNDARIES__", false);
  vi.stubGlobal("__TAURI_INTERNALS__", { callbacks: registry });
  await calibrateBenchmarkEcho(5, 23, 1);
  expect(registry.get(23)).toBe(callback);
  expect(benchmarkCallbackAt(new Uint8Array(1))).toBeNull();
});
