// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { expect, it } from "vitest";

import { experiment } from "./experiment.tsx";
import { discover, readDraft, versionLabel } from "./versions.ts";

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
