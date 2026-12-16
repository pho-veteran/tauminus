// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import {
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  rmdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { format } from "oxfmt";
import { SyntaxKind as K } from "typescript/unstable/ast";
import { API, SymbolFlags } from "typescript/unstable/sync";

// Pin the source review independently of commits that only regenerate the catalogue.
const revision = "2fee09b95fa6ab90deaf20aa46d1ec21f00e113f";
const gallery = "design/gallery.tsx";
const index = "design/index.ts";
const galleryTest = "e2e/design-primitives.spec.ts";
const scenarios = "e2e/fixtures/scenarios.ts";
const notes = {
  "design/Button.tsx#Button": {
    access: "index",
    kind: "direct",
    gallery: [
      { label: "Upload", props: { disabled: true, reason: "Connect the host first" } },
      { label: "Saving", props: { busy: true } },
    ],
    terms: ["Upload", "disabled"],
    test: galleryTest,
  },
  "design/Button.tsx#Spinner": {
    kind: "parent",
    parents: ["design/Button.tsx#Button", "design/Pill.tsx#Pill"],
    terms: ["Saving", "busy"],
    test: galleryTest,
  },
  "design/Pill.tsx#Pill": {
    gallery: [{ label: "Saving", props: { tone: "busy" } }],
  },
  "features/hosts/HostTree.tsx#HostRow": {
    access: "private",
    kind: "scenario",
    scenario: "ten-hosts",
    parents: ["features/hosts/HostTree.tsx#HostTree"],
    terms: ["dev-box", "host menu"],
    test: "src/features/hosts/HostTree.test.tsx",
  },
};

export function scan(desktop, reviewed) {
  // Explicit roots keep Frame.tsx and Rail.tsx alongside their .ts siblings.
  const files = globSync(["src/**/*.{ts,tsx}", scenarios], {
    cwd: desktop,
    exclude: ["src/design/lab/**"],
    withFileTypes: true,
  })
    .filter((file) => file.isFile())
    .map((file) => path.join(file.parentPath, file.name));
  const directory = mkdtempSync(path.join(tmpdir(), "tauminus-inventory-"));
  const config = path.join(directory, "tsconfig.json");
  let api;
  try {
    api = new API({ cwd: desktop });
    writeFileSync(
      config,
      JSON.stringify({
        extends: path.join(desktop, "tsconfig.json"),
        files,
        include: [],
      }),
    );
    return catalogue(
      api.updateSnapshot({ openProjects: [config] }).getProject(config),
      desktop,
      reviewed,
    );
  } finally {
    api?.close();
    rmSync(config, { force: true });
    rmdirSync(directory);
  }
}

function role(file) {
  if (file === gallery) return "gallery";
  if (
    file === "design/icons.tsx" ||
    /(^|\/)(lab|bench|benchmarks?|fixtures?|__fixtures__|__tests__|tests?|testing)\//u.test(file) ||
    /(^|\/)(test-support|loading-support)\.tsx?$/u.test(file) ||
    /\.(fixtures?|bench|benchmarks?)\.tsx?$/u.test(file)
  )
    return undefined;
  if (!/^(design|features|app)\//u.test(file) && file !== "main.tsx") return undefined;
  if (/\.(test|spec)\.tsx?$/u.test(file)) return "test";
  return file === "main.tsx" ? "entry" : "app";
}

function compare(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function line(node) {
  return node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1;
}

function declarations(statement, project) {
  if (statement.kind === K.FunctionDeclaration && statement.body) return [statement];
  const candidates =
    statement.kind === K.ExportAssignment
      ? [statement]
      : statement.kind === K.VariableStatement
        ? statement.declarationList.declarations
        : [];
  return candidates.filter((decl) => {
    const value = decl.initializer ?? decl.expression;
    if (!value) return false;
    if (value.kind === K.ArrowFunction || value.kind === K.FunctionExpression) return true;
    if (value.kind !== K.CallExpression) return false;
    const callee = value.expression;
    const binding = project.checker.getSymbolAtLocation(callee)?.declarations[0]?.resolve(project);
    const imported = binding?.kind === K.ImportSpecifier ? binding.propertyName?.text : undefined;
    return ["memo", "forwardRef", "lazy"].includes(imported ?? callee.name?.text ?? callee.text);
  });
}

function reviewedTest(desktop, key, test) {
  const file = typeof test === "string" ? test.replaceAll("\\", "/") : "";
  if (
    !/^(src|e2e)\/.+\.(test|spec)\.tsx?$/u.test(file) ||
    path.posix.normalize(file) !== file ||
    !statSync(path.join(desktop, file), { throwIfNoEntry: false })?.isFile()
  ) {
    throw new Error(key + " invalid test file " + test);
  }
  return "apps/desktop/" + file;
}

function scenarioNames(source) {
  const registry = source?.statements
    .flatMap((s) => s.declarationList?.declarations ?? [])
    .find((decl) => decl.name?.text === "SCENARIOS");
  return registry?.initializer?.properties?.map((prop) => prop.name?.text).filter(Boolean) ?? [];
}

function galleryUse(node) {
  const children = node.kind === K.JsxOpeningElement ? node.parent.children : [];
  const label =
    children.length === 1 && children[0].kind === K.JsxText ? children[0].text.trim() : undefined;
  let props = {};
  for (const attribute of node.attributes.properties) {
    if (attribute.kind === K.JsxSpreadAttribute) {
      // A later spread may override any explicit prop before it.
      props = {};
      continue;
    }
    const value = attribute.initializer?.expression ?? attribute.initializer;
    props[attribute.name.text] =
      value?.kind === K.StringLiteral ? value.text : !value || value.kind === K.TrueKeyword;
  }
  return { label, props };
}

function needsReview(init) {
  while (init?.kind === K.ParenthesizedExpression || init?.kind === K.AsExpression)
    init = init.expression;
  if (init?.kind === K.ElementAccessExpression) return true;
  if (init?.kind !== K.ConditionalExpression) return false;
  return init.whenTrue.kind !== K.StringLiteral || init.whenFalse.kind !== K.StringLiteral;
}

function catalogue(project, desktop, reviewed) {
  const { program, checker } = project;
  const modules = [];
  const entries = new Map();
  const bySymbol = new Map();
  const owners = new Map();
  const review = [];
  const symbolAt = (node) => checker.getSymbolAtLocation(node);
  const target = (symbol) =>
    symbol?.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;

  for (const fileName of project.rootFiles) {
    const file = path.relative(path.join(desktop, "src"), fileName).split(path.sep).join("/");
    const type = role(file);
    if (!type) continue;
    const source = program.getSourceFile(fileName);
    modules.push({ file, type, source });
    if (type !== "app" || !file.endsWith(".tsx")) continue;
    for (const statement of source.statements) {
      for (const decl of declarations(statement, project)) {
        const name = decl.name?.text ?? "default";
        if (decl.name && !/^[A-Z][A-Za-z0-9]*$/u.test(name)) continue;
        const symbol = decl.name
          ? symbolAt(decl.name)
          : checker.getExportsOfModule(symbolAt(source)).find((item) => item.name === "default");
        const key = file + "#" + name;
        if (!symbol || entries.has(key)) throw new Error("Ambiguous component " + key);
        const area = file
          .split("/")
          .slice(0, file.startsWith("features/") ? 2 : 1)
          .join("/");
        const entry = {
          key,
          name,
          area,
          line: line(decl),
          file,
          moduleExports: [],
          indexExports: [],
          callers: new Set(),
          tests: new Set(),
          parents: new Set(),
          gallery: [],
        };
        entries.set(key, entry);
        bySymbol.set(symbol.id, entry);
        owners.set(decl, entry);
      }
    }
  }

  function resolve(binding) {
    let symbol = target(binding);
    const seen = new Set();
    while (symbol && !bySymbol.has(symbol.id) && !seen.has(symbol.id)) {
      seen.add(symbol.id);
      const init = symbol.valueDeclaration?.resolve(project)?.initializer;
      if (init?.kind !== K.Identifier && init?.kind !== K.PropertyAccessExpression) break;
      symbol = target(symbolAt(init.name ?? init));
    }
    return { entry: bySymbol.get(symbol?.id), symbol };
  }

  // TypeScript preserves the original symbol even across a type-only star.
  function runtimeExports(source, seen = new Set()) {
    if (seen.has(source)) return [];
    seen.add(source);
    const module = symbolAt(source);
    if (!module) return [];
    const values = checker.getPropertiesOfType(checker.getTypeAtLocation(source));
    const local = module.getExports();
    const stars = new Set();
    for (const statement of source.statements) {
      if (statement.kind !== K.ExportDeclaration || statement.exportClause || statement.isTypeOnly)
        continue;
      const from = symbolAt(statement.moduleSpecifier)?.valueDeclaration?.resolve(project);
      if (from?.kind !== K.SourceFile) continue;
      for (const value of runtimeExports(from, seen)) stars.add(value.id);
    }
    return values.filter((value) => local.has(value.escapedName) || stars.has(value.id));
  }

  for (const { source, file, type } of modules) {
    const location = "apps/desktop/src/" + file;
    if (file === index || (type === "app" && file.endsWith(".tsx"))) {
      for (const exported of runtimeExports(source)) {
        const { entry } = resolve(exported);
        if (entry?.file === file) entry.moduleExports.push(exported.name);
        if (entry && file === index) entry.indexExports.push(exported.name);
      }
    }

    function visit(node, owner) {
      owner = owners.get(node) ?? owner;
      if (
        node.kind === K.CallExpression &&
        node.expression.kind === K.ImportKeyword &&
        node.arguments[0]?.kind !== K.StringLiteral &&
        type !== "test"
      ) {
        review.push(location + ":" + line(node) + " dynamic import needs review");
      }
      // Root's lazy wrappers select a named export from an awaited module.
      if (
        type === "app" &&
        node.kind === K.CallExpression &&
        node.expression.kind === K.ImportKeyword
      ) {
        const member = node.parent.parent.parent;
        if (node.parent.kind === K.AwaitExpression && member.kind === K.PropertyAccessExpression) {
          resolve(symbolAt(member.name)).entry?.callers.add(location);
        }
      }
      if (node.kind === K.JsxOpeningElement || node.kind === K.JsxSelfClosingElement) {
        const tag = node.tagName;
        if (tag.kind === K.PropertyAccessExpression || /^[A-Z]/u.test(tag.getText())) {
          const { entry, symbol } = resolve(symbolAt(tag.name ?? tag));
          if (entry) {
            if (type === "test") entry.tests.add(location);
            else if (type === "gallery") entry.gallery.push(galleryUse(node));
            else {
              entry.callers.add(location);
              if (owner) entry.parents.add(owner.key);
            }
          } else if (
            type !== "test" &&
            (!symbol || needsReview(symbol.valueDeclaration?.resolve(project)?.initializer))
          ) {
            review.push(location + ":" + line(tag) + " <" + tag.getText() + "> needs review");
          }
        }
      }
      node.forEachChild((child) => visit(child, owner));
    }
    source.forEachChild((node) => visit(node));
  }

  for (const key of Object.keys(reviewed)) {
    if (!entries.has(key))
      throw new Error("orphan review for " + key + " — update the inventory notes");
  }
  const routes = scenarioNames(program.getSourceFile(path.join(desktop, scenarios)));
  const areas = {};
  const records = [];
  for (const key of [...entries.keys()].toSorted(compare)) {
    const entry = entries.get(key);
    const { name, area, file, moduleExports, indexExports } = entry;
    const note = reviewed[key] ?? {};
    for (const expected of note.gallery ?? []) {
      const match = entry.gallery.some(
        ({ label, props }) =>
          label === expected.label &&
          Object.entries(expected.props).every(([prop, value]) => props[prop] === value),
      );
      if (!match)
        throw new Error(
          key +
            " gallery reviewed " +
            JSON.stringify(expected) +
            ", source " +
            JSON.stringify(entry.gallery),
        );
    }
    if (note.scenario !== undefined && (!note.scenario || !routes.includes(note.scenario))) {
      throw new Error(
        key + " scenario reviewed " + note.scenario + ", source " + JSON.stringify(routes),
      );
    }
    const imports = [];
    if (indexExports.length) imports.push("@/" + index);
    if (moduleExports.length) imports.push("@/" + file);
    const access = indexExports.length ? "index" : moduleExports.length ? "module" : "private";
    const parents = [...entry.parents]
      .filter((id) => note.scenario || entries.get(id).gallery.length)
      .toSorted(compare);
    const kind = entry.gallery.length
      ? "direct"
      : parents.length
        ? note.scenario
          ? "scenario"
          : "parent"
        : "unverified";
    const example = {
      kind,
      route: kind === "unverified" ? null : (note.scenario ?? "/design-gallery.html"),
      parents: entry.gallery.length ? [] : parents,
    };
    for (const [field, value] of Object.entries({ access, ...example })) {
      if (field in note && !isDeepStrictEqual(note[field], value)) {
        throw new Error(
          key +
            " " +
            field +
            " reviewed " +
            JSON.stringify(note[field]) +
            ", source " +
            JSON.stringify(value),
        );
      }
    }
    if (note.test !== undefined) entry.tests.add(reviewedTest(desktop, key, note.test));
    records.push({
      key,
      name,
      area,
      line: entry.line,
      access,
      imports,
      moduleExports: moduleExports.toSorted(compare),
      indexExports: indexExports.toSorted(compare),
      callers: [...entry.callers].toSorted(compare),
      tests: [...entry.tests].toSorted(compare),
      example,
      confidence: kind === "unverified" ? "needs review" : "source",
      terms: note.terms ?? [],
    });
    const group = (areas[area] ??= { count: 0, unverified: [] });
    group.count++;
    if (kind === "unverified") group.unverified.push(key);
  }
  return { revision, records, areas, review: review.toSorted(compare) };
}

export function check(previous, current) {
  if (isDeepStrictEqual(previous, current)) return;
  const byKey = new Map(current.records.map((record) => [record.key, record]));
  const orphan = previous.records.find((record) => !byKey.has(record.key));
  const changed = previous.records.find(
    (record) => !isDeepStrictEqual(record, byKey.get(record.key)),
  );
  const reason = orphan ? "stale key " + orphan.key : "stale data " + (changed?.key ?? "");
  throw new Error(reason + " — run pnpm --filter @tauminus/desktop inventory");
}

if (process.argv[1] === import.meta.filename) {
  const file = "design-catalogue/inventory.json";
  const data = scan(process.cwd(), notes);
  if (process.argv.includes("--check")) {
    check(JSON.parse(readFileSync(file, "utf8")), data);
  } else {
    const result = await format(file, JSON.stringify(data), { printWidth: 100 });
    if (result.errors.length) throw new Error(JSON.stringify(result.errors));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, result.code);
  }
  process.stdout.write(data.records.length + " components at " + revision + "\n");
  for (const gap of data.review) process.stdout.write(gap + "\n");
}
