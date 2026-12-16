// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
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
  write("e2e/fixtures/scenarios.ts", "export const SCENARIOS = { chat: {} };");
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

await test("only runtime paths through star barrels expose components", (t) => {
  const { write, read } = fixture(t);
  write("src/design/Control.tsx", "export function Control() { return null; }");
  write("src/design/Other.tsx", "export function Other() { return null; }");
  write("src/design/types.ts", 'export type * from "./Control.tsx";');
  write("src/design/barrel.ts", 'export * from "./types.ts"; export * from "./Other.tsx";');
  write("src/design/index.ts", 'export type * from "./Control.tsx";');
  assert.equal(read().records[0].access, "module");
  write("src/design/index.ts", 'export * from "./barrel.ts";');
  const [control, other] = read().records;
  assert.deepEqual(control.indexExports, []);
  assert.deepEqual(other.indexExports, ["Other"]);
  write("src/design/index.ts", 'export { Control as Hidden } from "./barrel.ts";');
  assert.equal(read().records[0].access, "module");
});

await test("plain, parenthesized and typed aliases preserve public names and gallery use", (t) => {
  const { write, read } = fixture(t);
  write("src/design/index.ts", 'export { Save as Upload } from "./Action.tsx";');
  write("src/design/gallery.tsx", 'import { Upload } from "./index.ts"; void <Upload />;');
  for (const expression of [
    "Original",
    "(Original)",
    "Original satisfies typeof Original",
    "(Original as typeof Original)!",
  ]) {
    write(
      "src/design/Action.tsx",
      "function Original(){return null} export const Save = " + expression + ";",
    );
    const { records } = read();
    assert.equal(records.length, 1);
    assert.equal(records[0].key, "design/Action.tsx#Original");
    assert.deepEqual(records[0].moduleExports, ["Save"], expression);
    assert.deepEqual(records[0].indexExports, ["Upload"], expression);
    assert.equal(records[0].example.kind, "direct", expression);
  }
});

await test("assertions around dynamic selections keep the JSX review locations", (t) => {
  const { write, read } = fixture(t);
  write(
    "tsconfig.json",
    '{"compilerOptions":{"jsx":"preserve","module":"esnext","moduleResolution":"bundler","types":[],"strict":true,"noUncheckedIndexedAccess":true}}',
  );
  write("src/design/Pair.tsx", "export function X(){return null} export function Y(){return null}");
  write(
    "src/app/Main.tsx",
    [
      'import { X, Y } from "../design/Pair.tsx";',
      "const widgets: Record<string, typeof X> = { X, Y };",
      "export function Main({name, flag}: {name: string, flag: boolean}) {",
      "  const ByName = widgets[name]!;",
      "  const ByFlag = (flag ? X : Y) satisfies typeof X;",
      "  return <><ByName /><ByFlag /></>;",
      "}",
    ].join("\n"),
  );
  const { records, review } = read();
  assert.deepEqual(review, [
    "apps/desktop/src/app/Main.tsx:6 <ByFlag> needs review",
    "apps/desktop/src/app/Main.tsx:6 <ByName> needs review",
  ]);
  for (const record of records) assert.deepEqual(record.callers, []);
});

await test("lowercase namespaces resolve and conditional choices remain visible for review", (t) => {
  const { write, read } = fixture(t);
  write("src/design/Pair.tsx", "export function X(){return null} export function Y(){return null}");
  write("src/design/gallery.tsx", 'import * as ui from "./Pair.tsx"; void <ui.X />;');
  write(
    "src/app/Main.tsx",
    [
      'import * as ui from "../design/Pair.tsx";',
      "export function Main({flag}: {flag: boolean}) {",
      "  const Current = flag ? ui.X : ui.Y;",
      '  const Region = flag ? "main" : "div";',
      "  return <Region><ui.Y /><Current /></Region>;",
      "}",
    ].join("\n"),
  );
  const { records, review } = read();
  const x = records.find((r) => r.key === "design/Pair.tsx#X");
  const y = records.find((r) => r.key === "design/Pair.tsx#Y");
  assert.equal(x.example.kind, "direct");
  assert.deepEqual(x.callers, []);
  assert.deepEqual(y.callers, ["apps/desktop/src/app/Main.tsx"]);
  assert.deepEqual(review, ["apps/desktop/src/app/Main.tsx:5 <Current> needs review"]);
});

await test("reviewed gallery facts must appear together on the resolved component", (t) => {
  const { write, read } = fixture(t);
  const key = "design/Button.tsx#Button";
  const notes = {
    [key]: {
      terms: ["free search words"],
      gallery: [{ label: "Upload", props: { disabled: true, reason: "Connect first" } }],
    },
  };
  write("src/design/Button.tsx", "export function Button() { return null; }");
  const gallery = (jsx) =>
    write("src/design/gallery.tsx", 'import { Button as Action } from "./Button.tsx"; void ' + jsx);
  gallery('<Action disabled reason="Connect first"> Upload </Action>;');
  assert.deepEqual(read(notes).records[0].terms, ["free search words"]);
  gallery('<Action disabled={true} reason={"Connect first"}>Upload</Action>;');
  assert.equal(read(notes).records[0].example.kind, "direct");
  for (const jsx of [
    '<Action disabled reason="Connect first">Save</Action>;',
    "<Action>Upload</Action>;",
    '<><Action disabled reason="Connect first">Save</Action><Action disabled>Upload</Action></>;',
    '<Action disabled={false} reason="Connect first">Upload</Action>;',
    '<Action disabled reason="Different">Upload</Action>;',
    '<Action disabled reason="Connect first" {...props}>Upload</Action>;',
    '<><Action disabled reason="Connect first" />Upload</>;',
  ]) {
    gallery(jsx);
    assert.throws(() => read(notes), /Button\.tsx#Button.*gallery.*Upload.*source/u);
  }
});

await test("a scenario must exist in the fixture registry", (t) => {
  const { write, read } = fixture(t);
  write(
    "src/features/hosts/Tree.tsx",
    "function Row(){return null} export function Tree(){return <Row />}",
  );
  write(
    "e2e/fixtures/scenarios.ts",
    'export const SCENARIOS = { "ten-hosts": { label: "not-a-real-fixture" } };',
  );
  const key = "features/hosts/Tree.tsx#Row";
  assert.throws(
    () => read({ [key]: { scenario: "not-a-real-fixture" } }),
    /Tree\.tsx#Row.*not-a-real-fixture.*ten-hosts/u,
  );
});

await test("only canonical test file paths survive reviewed links and helper files stay excluded", (t) => {
  const { write, read } = fixture(t);
  const key = "design/X.tsx#X";
  write("src/design/X.tsx", "export function X(){return null}");
  write("src/design/X.test.tsx", "export {};");
  write("src/design/fake.test.tsx/file.ts", "export {};");
  write("package.json", "{}");
  for (const name of ["benchmarks/Bench", "bench/Bench", "Y.fixtures", "Y.bench", "Y.benchmark"]) {
    write(
      "src/design/" + name + ".tsx",
      'import {X} from "./X.tsx"; export function Helper(){return <X />}',
    );
  }
  const { records } = read({ [key]: { test: "src\\design\\X.test.tsx" } });
  assert.deepEqual(
    records.map((r) => r.key),
    [key],
  );
  assert.deepEqual(records[0].callers, []);
  assert.deepEqual(records[0].tests, ["apps/desktop/src/design/X.test.tsx"]);
  for (const invalid of [
    "src/design",
    "src/design/fake.test.tsx",
    "src/design/X.tsx",
    "src/design/Missing.test.tsx",
    "../desktop/package.json",
    "src/design/../design/X.test.tsx",
    "C:\\src\\design\\X.test.tsx",
  ]) {
    assert.throws(() => read({ [key]: { test: invalid } }), /X\.tsx#X.*test/u);
  }
});

await test("the CLI writes the inventory and rejects a stale --check without overwriting it", (t) => {
  const { cwd, write } = fixture(t);
  for (const file of [
    "src/design/Button.tsx",
    "src/design/Pill.tsx",
    "src/design/index.ts",
    "src/design/gallery.tsx",
    "src/features/hosts/HostTree.tsx",
    "src/features/hosts/HostTree.test.tsx",
    "e2e/design-primitives.spec.ts",
    "e2e/fixtures/scenarios.ts",
  ]) {
    write(file, readFileSync(new URL("../" + file, import.meta.url)));
  }
  const script = fileURLToPath(new URL("./design-inventory.mjs", import.meta.url));
  const run = (...args) =>
    spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8" });
  const generated = run();
  assert.equal(generated.status, 0, generated.stderr);
  assert.match(generated.stdout, /^\d+ components at [a-f0-9]{40}/u);
  const file = "design-catalogue/inventory.json";
  const inventory = JSON.parse(readFileSync(path.join(cwd, file), "utf8"));
  inventory.records.push({ key: "design/Removed.tsx#Removed" });
  const stale = JSON.stringify(inventory);
  write(file, stale);
  const checked = run("--check");
  assert.equal(checked.status, 1, checked.stderr);
  assert.match(checked.stderr, /stale key design\/Removed\.tsx#Removed/u);
  assert.equal(readFileSync(path.join(cwd, file), "utf8"), stale);
});
