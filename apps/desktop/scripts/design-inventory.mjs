// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import {
  existsSync,
  globSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  rmdirSync,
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
const notes = {
  "design/Button.tsx#Button": {
    access: "index",
    kind: "direct",
    terms: ["Upload", "disabled"],
    test: galleryTest,
  },
  "design/Button.tsx#Spinner": {
    kind: "parent",
    parents: ["design/Button.tsx#Button", "design/Pill.tsx#Pill"],
    terms: ["Saving", "busy"],
    test: galleryTest,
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
  const files = globSync("src/**/*.{ts,tsx}", { cwd: desktop, exclude: ["src/design/lab/**"] });
  const directory = mkdtempSync(path.join(tmpdir(), "tauminus-inventory-"));
  const config = path.join(directory, "tsconfig.json");
  const api = new API({ cwd: desktop });
  try {
    writeFileSync(
      config,
      JSON.stringify({
        extends: path.join(desktop, "tsconfig.json"),
        files: files.map((file) => path.resolve(desktop, file)),
        include: [],
      }),
    );
    return catalogue(
      api.updateSnapshot({ openProjects: [config] }).getProject(config),
      desktop,
      reviewed,
    );
  } finally {
    api.close();
    rmSync(config, { force: true });
    rmdirSync(directory);
  }
}

function role(file) {
  if (file === gallery) return "gallery";
  if (
    file === "design/icons.tsx" ||
    /(^|\/)(lab|fixtures?|__fixtures__|__tests__|tests?|testing)\//u.test(file) ||
    /(^|\/)(test-support|loading-support)\.tsx?$/u.test(file) ||
    /\.fixture\.tsx?$/u.test(file)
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
          direct: false,
        };
        entries.set(key, entry);
        bySymbol.set(symbol.id, entry);
        owners.set(decl, entry);
      }
    }
  }

  function resolve(node) {
    let symbol = target(symbolAt(node.name ?? node));
    const seen = new Set();
    while (symbol && !bySymbol.has(symbol.id) && !seen.has(symbol.id)) {
      seen.add(symbol.id);
      const init = symbol.valueDeclaration?.resolve(project)?.initializer;
      if (init?.kind !== K.Identifier && init?.kind !== K.PropertyAccessExpression) break;
      symbol = target(symbolAt(init.name ?? init));
    }
    return { entry: bySymbol.get(symbol?.id), symbol };
  }

  for (const { source, file, type } of modules) {
    const location = "apps/desktop/src/" + file;
    if (file === index || (type === "app" && file.endsWith(".tsx"))) {
      for (const exported of checker.getExportsOfModule(symbolAt(source))) {
        const decl = exported.declarations[0]?.resolve(project);
        if (decl?.isTypeOnly || decl?.parent?.parent?.isTypeOnly) continue;
        const entry = bySymbol.get(target(exported).id);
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
          resolve(member).entry?.callers.add(location);
        }
      }
      if (node.kind === K.JsxOpeningElement || node.kind === K.JsxSelfClosingElement) {
        const tag = node.tagName;
        if (/^[A-Z]/u.test(tag.getText())) {
          const { entry, symbol } = resolve(tag);
          if (entry) {
            if (type === "test") entry.tests.add(location);
            else if (type === "gallery") entry.direct = true;
            else {
              entry.callers.add(location);
              if (owner) entry.parents.add(owner.key);
            }
          } else if (
            type !== "test" &&
            (!symbol ||
              symbol.valueDeclaration?.resolve(project)?.initializer?.kind ===
                K.ElementAccessExpression)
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
  const areas = {};
  const records = [];
  for (const key of [...entries.keys()].toSorted(compare)) {
    const entry = entries.get(key);
    const { name, area, file, moduleExports, indexExports } = entry;
    const note = reviewed[key] ?? {};
    const imports = [];
    if (indexExports.length) imports.push("@/" + index);
    if (moduleExports.length) imports.push("@/" + file);
    const access = indexExports.length ? "index" : moduleExports.length ? "module" : "private";
    const parents = [...entry.parents]
      .filter((id) => note.scenario || entries.get(id).direct)
      .toSorted(compare);
    const kind = entry.direct
      ? "direct"
      : parents.length
        ? note.scenario
          ? "scenario"
          : "parent"
        : "unverified";
    const example = {
      kind,
      route: kind === "unverified" ? null : (note.scenario ?? "/design-gallery.html"),
      parents: entry.direct ? [] : parents,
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
    if (note.test) {
      if (!existsSync(path.join(desktop, note.test)))
        throw new Error(key + " missing test " + note.test);
      entry.tests.add("apps/desktop/" + note.test);
    }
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

if (import.meta.main) {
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
