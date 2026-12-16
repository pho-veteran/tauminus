// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import guides from "../design-catalogue/guides.json" with { type: "json" };
import inventory from "../design-catalogue/inventory.json" with { type: "json" };
import { checkGuides } from "./check-design-guides.mjs";

const design = readFileSync(new URL("../../../docs/design.md", import.meta.url), "utf8");
const [upload, saving, host] = guides;

await test("the CLI runs the check and reports the inventory revision", () => {
  const script = fileURLToPath(new URL("./check-design-guides.mjs", import.meta.url));
  const output = execFileSync(process.execPath, [script], { encoding: "utf8" });
  assert.ok(output.startsWith(`${guides.length} guides, `));
  assert.ok(output.trimEnd().endsWith(`at ${inventory.revision}`));
});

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

await test("Add project finds the private host row by its action label", () => {
  const matches = guides.filter(({ terms }) => terms.includes("Add project"));
  assert.deepEqual(
    matches.map(({ id }) => id),
    ["host-row"],
  );
});

for (const { guide, label, range, other } of [
  { guide: upload, label: "Upload · disabled", range: "#L43-L106", other: "#L108-L165" },
  { guide: saving, label: "Saving · reduced motion", range: "#L9-L39", other: "#L43-L106" },
  { guide: host, label: "dev-box · row actions", range: "#L1235-L1302", other: "#L992-L1075" },
]) {
  void test(`${guide.id} rejects a task link to a different valid anchor`, () => {
    const link = `[${label}](#${guide.anchor})`;
    for (const target of [guide === saving ? upload.anchor : saving.anchor, "tokens"]) {
      const wrong = design.replace(link, `[${label}](#${target})`);
      assert.throws(
        () => checkGuides(guides, inventory, wrong),
        new RegExp(guide.id + ".*task", "u"),
      );
    }
  });

  void test(`${guide.id} requires a link covering its declaration line`, () => {
    const file = "../apps/desktop/src/" + guide.key.split("#")[0];
    for (const target of ["", file, file + other]) {
      const wrong = design.replace(file + range, target);
      assert.throws(
        () => checkGuides(guides, inventory, wrong),
        new RegExp(guide.id + ".*declaration", "u"),
      );
    }
  });
}

await test("a stale declaration names the case and the missing key", () => {
  const records = inventory.records.filter(({ key }) => key !== upload.key);
  assert.throws(
    () => checkGuides(guides, { ...inventory, records }, design),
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
    () => checkGuides([{ ...upload, key }, saving, host], inventory, design),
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
