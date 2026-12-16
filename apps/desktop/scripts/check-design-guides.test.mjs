// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import guides from "../design-catalogue/guides.json" with { type: "json" };
import { checkGuides } from "./check-design-guides.mjs";

const design = readFileSync(new URL("../../../docs/design.md", import.meta.url), "utf8");
const records = guides.map(({ key }) => ({ key }));
const inventory = { revision: "2fee09b9", records };
const [upload, saving, host] = guides;

await test("the task index reaches all three cases and their evidence", () => {
  assert.deepEqual(
    guides.map(({ id }) => id),
    ["button-disabled", "saving", "host-row"],
  );
  for (const word of ["upload", "disabled", "unavailable action"]) {
    assert.ok(upload.terms.some((term) => term.toLowerCase() === word));
  }
  checkGuides(guides, inventory, design);
});

await test("a stale declaration names the case and the missing key", () => {
  assert.throws(
    () => checkGuides(guides, { ...inventory, records: records.slice(1) }, design),
    /button-disabled.*stale key design\/Button\.tsx#Button/u,
  );
});

await test("duplicate cases and declarations identify the conflicting entry", () => {
  assert.throws(
    () => checkGuides([upload, { ...saving, id: upload.id }, host], inventory, design),
    /duplicate.*button-disabled/u,
  );
  assert.throws(
    () => checkGuides([upload, { ...saving, key: upload.key }, host], inventory, design),
    /saving.*duplicate.*Button\.tsx#Button/u,
  );
});

await test("a different Button or another case's test cannot serve as Upload evidence", () => {
  const key = "features/ssh/PromptDialog.tsx#Button";
  assert.throws(
    () =>
      checkGuides(
        [{ ...upload, key }, saving, host],
        { ...inventory, records: [...records, { key }] },
        design,
      ),
    /button-disabled.*PromptDialog/u,
  );
  for (const path of [host.test, upload.test.slice(0, -3), "apps/desktop/src/design/Button.tsx"]) {
    assert.throws(
      () => checkGuides([{ ...upload, test: path }, saving, host], inventory, design),
      /button-disabled.*test link/u,
    );
  }
});

await test("missing anchors, files and invalid line ranges fail with the target", () => {
  for (const [before, after, error] of [
    ['<a name="host-row"></a>', "", /host-row/u],
    ["#tokens)", "#missing)", /#missing/u],
    ["SftpPage.tsx", "Missing.tsx", /Missing\.tsx/u],
    ["design-gallery.html)", "missing.html)", /missing\.html/u],
    ["#L155-L173", "#L155-L90000", /#L155-L90000/u],
  ]) {
    assert.throws(() => checkGuides(guides, inventory, design.replace(before, after)), error);
  }
});

await test("the evidence revision and search terms must match the guide contract", () => {
  assert.throws(
    () => checkGuides(guides, { ...inventory, revision: "deadbeef" }, design),
    /deadbeef/u,
  );
  assert.throws(
    () => checkGuides([{ ...upload, terms: [" "] }], inventory, design),
    /button-disabled.*terms/u,
  );
});
