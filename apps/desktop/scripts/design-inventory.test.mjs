// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { check, scan } from "./design-inventory.mjs";

function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), "tauminus-inventory-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (file, text) => {
    const target = path.join(cwd, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  };
  write(
    "tsconfig.json",
    '{"compilerOptions":{"jsx":"preserve","module":"esnext","moduleResolution":"bundler","types":[]}}',
  );
  return { cwd, write, read: (notes = {}) => scan(cwd, notes) };
}

await test("keeps declarations distinct through wrappers, re-exports and a gallery-only consumer", (t) => {
  const { cwd, write, read } = fixture(t);
  write("src/design/Panel.ts", "export const SIZE = 4;");
  write(
    "src/design/Panel.tsx",
    [
      'import { memo as wrap, forwardRef } from "react";',
      "export const Dot = forwardRef(() => <i />);",
      "export default function Button() { return <Dot />; }",
      "export const Panel = wrap(() => <Button />);",
      "export const Field = () => <input />;",
      "export type Model = string;",
    ].join("\n"),
  );
  write(
    "src/design/public.ts",
    'export { default as Save, Panel, type Model } from "./Panel.tsx";',
  );
  write(
    "src/design/index.ts",
    'export * from "./public.ts"; export type { Field } from "./Panel.tsx";',
  );
  write(
    "src/design/gallery.tsx",
    [
      'import { Save as Upload } from "./index.ts";',
      'import * as UI from "./index.ts";',
      "const Link = Upload;",
      "function Gallery() { return <><Link>Upload</Link><UI.Panel /></>; }",
    ].join("\n"),
  );
  write(
    "src/features/ssh/Prompt.tsx",
    "function Button() { return <button />; }\nexport function Prompt() { return <Button />; }",
  );
  write("src/design/Panel.test.tsx", 'import Action from "./Panel.tsx"; void <Action />;');
  for (const file of ["lab/Preview", "fixtures/Example", "icons", "test-support"]) {
    write(
      "src/design/" + file + ".tsx",
      'import Action from "./Panel.tsx"; export function Extra() { return <Action />; }',
    );
  }
  const inventory = read();
  assert.deepEqual(read(), inventory);
  assert.equal(JSON.stringify(inventory).includes(cwd), false);
  const byKey = Object.fromEntries(inventory.records.map((record) => [record.key, record]));
  assert.deepEqual(Object.keys(byKey), [
    "design/Panel.tsx#Button",
    "design/Panel.tsx#Dot",
    "design/Panel.tsx#Field",
    "design/Panel.tsx#Panel",
    "features/ssh/Prompt.tsx#Button",
    "features/ssh/Prompt.tsx#Prompt",
  ]);
  const button = byKey["design/Panel.tsx#Button"];
  assert.equal(button.line, 3);
  assert.equal(button.access, "index");
  assert.deepEqual(button.imports, ["@/design/index.ts", "@/design/Panel.tsx"]);
  assert.deepEqual(button.moduleExports, ["default"]);
  assert.deepEqual(button.indexExports, ["Save"]);
  assert.deepEqual(button.callers, ["apps/desktop/src/design/Panel.tsx"]);
  assert.deepEqual(button.tests, ["apps/desktop/src/design/Panel.test.tsx"]);
  assert.equal(button.example.kind, "direct");
  assert.equal(byKey["design/Panel.tsx#Panel"].example.kind, "direct");
  assert.deepEqual(byKey["design/Panel.tsx#Panel"].callers, []);
  assert.equal(byKey["design/Panel.tsx#Field"].access, "module");
  assert.deepEqual(byKey["design/Panel.tsx#Dot"].example, {
    kind: "parent",
    route: "/design-gallery.html",
    parents: [button.key],
  });
  const local = byKey["features/ssh/Prompt.tsx#Button"];
  assert.equal(local.access, "private");
  assert.deepEqual(local.imports, []);
  assert.equal(local.example.kind, "unverified");
  assert.deepEqual(local.callers, ["apps/desktop/src/features/ssh/Prompt.tsx"]);
  assert.deepEqual(inventory.areas["features/ssh"].unverified, [
    local.key,
    "features/ssh/Prompt.tsx#Prompt",
  ]);
});

await test("reports the stale key on rename and both sides of a reviewed disagreement", (t) => {
  const { write, read } = fixture(t);
  const key = "design/Old.tsx#Old";
  write("src/design/Old.tsx", "export function Old() { return <div />; }");
  const before = read();
  assert.throws(() => read({ [key]: { access: "index" } }), /Old\.tsx#Old.*index.*module/u);
  write("src/design/Old.tsx", "export function New() { return <div />; }");
  assert.throws(() => check(before, read()), /stale key design\/Old\.tsx#Old.*inventory/u);
  assert.throws(() => read({ [key]: { access: "module" } }), /orphan.*design\/Old\.tsx#Old/u);
});

await test("leaves an unresolved component lookup and dynamic import for review", (t) => {
  const { write, read } = fixture(t);
  write("src/design/Box.tsx", "export function Box() { return <div />; }");
  write(
    "src/app/App.tsx",
    [
      'import * as widgets from "../design/Box.tsx";',
      "const Dynamic = widgets[name];",
      "void import(file);",
      "export function App() { return <Dynamic />; }",
    ].join("\n"),
  );
  const inventory = read();
  assert.deepEqual(inventory.review, [
    "apps/desktop/src/app/App.tsx:3 dynamic import needs review",
    "apps/desktop/src/app/App.tsx:4 <Dynamic> needs review",
  ]);
  assert.equal(inventory.records.find((r) => r.name === "Box").confidence, "needs review");
});

await test("tracks anonymous defaults, named lazy imports and scenario parents by symbol", (t) => {
  const { write, read } = fixture(t);
  write("src/features/chat/Inbox.tsx", "export default function () { return <div />; }");
  write(
    "src/features/chat/Chat.tsx",
    [
      'import Inbox from "./Inbox.tsx";',
      "const NO_SUBSCRIBE = () => () => undefined;",
      "function Row() { return <Inbox />; }",
      "export function Chat() { return <Row />; }",
    ].join("\n"),
  );
  write(
    "src/app/Main.tsx",
    [
      'import { lazy } from "react";',
      'const Window = lazy(async () => ({ default: (await import("../features/chat/Chat.tsx")).Chat }));',
      "export default () => <Window />;",
    ].join("\n"),
  );
  const key = "features/chat/Chat.tsx#Row";
  const parent = "features/chat/Chat.tsx#Chat";
  const { records } = read({ [key]: { scenario: "chat", parents: [parent], access: "private" } });
  const byKey = Object.fromEntries(records.map((r) => [r.key, r]));
  assert.equal(records.length, 5);
  assert.deepEqual(byKey[key].example, { kind: "scenario", route: "chat", parents: [parent] });
  assert.deepEqual(byKey[parent].callers, ["apps/desktop/src/app/Main.tsx"]);
  assert.deepEqual(byKey["app/Main.tsx#default"].moduleExports, ["default"]);
  assert.deepEqual(byKey["features/chat/Inbox.tsx#default"].callers, [
    "apps/desktop/src/features/chat/Chat.tsx",
  ]);
});
