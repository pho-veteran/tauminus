// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, it, vi } from "vitest";

import { experiment } from "./experiment.tsx";
import { discover, loadSets, readDraft, versionLabel } from "./versions.ts";

const load = async () => ({ default: () => null });
const { found, invalid } = discover({
  "../../../playground/experiments/Button/v10/compact.tsx": load,
  "../../../playground/experiments/Button/v2/raised.tsx": load,
  "../../../playground/experiments/Button/v2/compact.tsx": load,
  "../../../playground/experiments/Dialog/v1/extra-roomy.tsx": load,
});

it("groups options by component and orders versions numerically, then by variant", () => {
  expect(invalid).toEqual([]);
  expect(Array.from(found.get("Button")?.keys() ?? [])).toEqual([
    "v2/compact",
    "v2/raised",
    "v10/compact",
  ]);
  expect(found.get("Dialog")?.get("v1/extra-roomy")).toBe(load);
  expect(versionLabel("v2/compact")).toBe("v2 / compact");
});

it.each([
  "Unknown/v2/compact.tsx",
  "button/v2/compact.tsx",
  "Button/v0/compact.tsx",
  "Button/v02/compact.tsx",
  "Button/V2/compact.tsx",
  "Button/v2/Compact.tsx",
  "Button/v2/extra--roomy.tsx",
  "Button/compact.tsx",
  "nested/experiments/Button/v2/compact.tsx",
])("reports %s without registering it", (file) => {
  const result = discover({ [`../../../playground/experiments/${file}`]: load });
  expect(result.invalid).toEqual([file]);
  expect(result.found.size).toBe(0);
});

it("reads selections from the supplied catalogue and allows an empty draft", () => {
  const draft = { Button: "v10/compact", Dialog: "v1/extra-roomy" };
  expect(readDraft(JSON.stringify(draft), found)).toEqual(draft);
  expect(readDraft("{}", found)).toEqual({});
});

it("indexes valid sets without loading renderers and rechecks them when experiments disappear", () => {
  const render = vi.fn<typeof load>(load);
  const entries = {
    "../../../playground/experiments/Button/v2/compact.tsx": render,
    "../../../playground/experiments/Dialog/v2/roomy.tsx": render,
  };
  const selection = { Button: "v2/compact", Dialog: "v2/roomy" };
  const sources = {
    "../../../playground/sets/broken.json": "{",
    "../../../playground/sets/compact-v2.json": JSON.stringify(selection),
  };
  const result = discover(entries, sources);
  expect(result.sets).toEqual(new Map([["compact-v2", selection]]));
  expect(result.invalid).toEqual(["sets/broken.json"]);
  expect(render).not.toHaveBeenCalled();

  const removed = discover(
    { "../../../playground/experiments/Button/v2/compact.tsx": render },
    sources,
  );
  expect(removed.sets.size).toBe(0);
  expect(removed.invalid).toContain("sets/compact-v2.json");
});

it.each([
  ["Upper.json", '{"Button":"v2/compact"}'],
  ["compact--v2.json", '{"Button":"v2/compact"}'],
  ["nested/compact.json", '{"Button":"v2/compact"}'],
  ["empty.json", "{}"],
  ["array.json", "[]"],
  ["unknown.json", '{"Unknown":"v2/compact"}'],
  ["missing.json", '{"Button":"v3/compact"}'],
])("reports sets/%s without registering it", (file, raw) => {
  const result = discover(
    { "../../../playground/experiments/Button/v2/compact.tsx": load },
    { [`../../../playground/sets/${file}`]: raw },
  );
  expect(result.sets.size).toBe(0);
  expect(result.invalid).toEqual([`sets/${file}`]);
});

it("orders numbered sets by version and breaks ties by slug", () => {
  const selection = '{"Button":"v2/compact"}';
  const { sets } = loadSets(
    {
      "../../../playground/sets/compact-v10.json": selection,
      "../../../playground/sets/compact-v2.json": selection,
      "../../../playground/sets/compact-v02.json": selection,
    },
    found,
  );
  expect([...sets.keys()]).toEqual(["compact-v02", "compact-v2", "compact-v10"]);
});

it("publishes sets independently and expires a stalled import without changing old snapshots", async () => {
  vi.useFakeTimers();
  try {
    let finish!: (text: string) => void;
    const stalled = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const files = {
      "../../../playground/sets/compact.json": () => stalled,
      "../../../playground/sets/broken.json": async () => {
        throw new Error("404");
      },
      "../../../playground/sets/raised.json": async () => '{"Button":"v2/raised"}',
    };
    let current = loadSets(files, found, (next) => {
      current = next;
    });
    const initial = current;
    expect([...initial.pendingSets]).toEqual(["compact", "broken", "raised"]);
    await vi.advanceTimersByTimeAsync(0);
    expect([...current.pendingSets]).toEqual(["compact"]);
    expect(current.sets.get("raised")).toEqual({ Button: "v2/raised" });
    expect(current.invalid).toEqual(["sets/broken.json"]);
    expect(initial.pendingSets.size).toBe(3);
    expect(initial.sets.size).toBe(0);

    await vi.runAllTimersAsync();
    expect(current.pendingSets.size).toBe(0);
    expect(current.invalid).toContain("sets/compact.json");
    finish('{"Button":"v2/compact"}');
    await vi.advanceTimersByTimeAsync(0);
    expect(current.sets.has("compact")).toBe(false);
  } finally {
    vi.useRealTimers();
  }
});

it("rejects malformed draft JSON", () => {
  expect(() => readDraft("{", found)).toThrow(SyntaxError);
});

it.each([
  "null",
  "[]",
  '{"Button":["v2/compact"]}',
  '{"Button":"v2/Compact"}',
  '{"Button":"v2/missing"}',
  '{"Button":"v2/compact","Dialog":"v2/compact"}',
  '{"Select":"v2/compact"}',
  '{"button":"v2/compact"}',
  '{"constructor":"v2/compact"}',
  '{"__proto__":"v2/compact"}',
  '{"Button":"toString"}',
])("rejects invalid draft %s", (text) => {
  expect(() => readDraft(text, found)).toThrow("draft.json");
});

const Original = () => null;

it("returns the original component unchanged outside preview in Node", () => {
  expect(experiment("Button", Original)).toBe(Original);
});
