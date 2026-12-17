// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// A session that never opens a file pays nothing for the editor (ADR 0041).
// This builds the app as it ships and reads the chunks: CodeMirror stays out
// of everything the app loads at start, comes in one chunk loaded with
// `import()` on the first open, and each language package comes in a chunk
// of its own that the editor chunk loads with `import()` on first use. The
// merge view that Compare shows loads with `import()` on the first Compare.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";

import type { LRLanguage } from "@codemirror/language";
import { type Rolldown, build, normalizePath, preprocessCSS } from "vite";
import { expect, test } from "vitest";
import { grammarTables } from "../../../scripts/grammar-tables.ts";
import { compareGrants, shippedCommands } from "../../../scripts/bundle-grants.ts";

type Chunk = Rolldown.OutputChunk;

const desktop = join(import.meta.dirname, "../../..");

/** The language packages and the module of each that only its file type needs. */
const LANGUAGES: readonly [string, RegExp][] = [
  ["JavaScript and TypeScript", /@codemirror\/lang-javascript\/dist\/grammar\.js$/u],
  ["Python", /@codemirror\/lang-python\//u],
  ["Rust", /@codemirror\/lang-rust\//u],
  ["Go", /@codemirror\/lang-go\//u],
  ["JSON", /@codemirror\/lang-json\//u],
  ["YAML", /@codemirror\/lang-yaml\//u],
  ["Markdown", /@codemirror\/lang-markdown\/dist\/index\.js$/u],
  ["CSS", /@codemirror\/lang-css\/dist\/index\.js$/u],
  ["HTML", /@codemirror\/lang-html\/dist\/index\.js$/u],
  ["SQL", /@codemirror\/lang-sql\//u],
  ["Shell", /@codemirror\/legacy-modes\/mode\/shell\./u],
  ["TOML", /@codemirror\/legacy-modes\/mode\/toml\./u],
];

const CODEMIRROR = /\/(?:@codemirror|@lezer)\//u;
const EDITOR_CHUNK = /\/src\/features\/editor\/codemirror\.ts$/u;

/** The chunks `roots` load before they run: themselves and their static imports. O(chunks). */
function staticClosure(roots: readonly Chunk[], byFile: ReadonlyMap<string, Chunk>): Set<Chunk> {
  const seen = new Set<Chunk>();
  const queue = [...roots];
  for (let chunk = queue.pop(); chunk; chunk = queue.pop()) {
    if (seen.has(chunk)) continue;
    seen.add(chunk);
    for (const file of chunk.imports) {
      const next = byFile.get(file);
      if (next) queue.push(next);
    }
  }
  return seen;
}

/** Each emitted file is compressed separately and fetched at most once. */
function uncachedBytes(
  closure: ReadonlySet<Pick<Chunk, "code">>,
  cached: ReadonlySet<Pick<Chunk, "code">>,
) {
  let bytes = 0;
  for (const chunk of closure) {
    if (!cached.has(chunk)) bytes += gzipSync(chunk.code, { level: 9 }).byteLength;
  }
  return bytes;
}

test("a cold open can exceed the budget even when both assets fit individually", () => {
  const facade = { code: "export { editor } from './editor.js';" };
  const shared = { code: "export const editor = 'document';" };
  const limit = 75;
  const empty = new Set<Chunk>();
  for (const asset of [facade, shared]) {
    expect(uncachedBytes(new Set([asset]), empty)).toBeLessThan(limit);
  }
  const closure = new Set([facade, shared]);
  expect(uncachedBytes(closure, empty)).toBeGreaterThan(limit);
  expect(uncachedBytes(closure, new Set([shared]))).toBe(uncachedBytes(new Set([facade]), empty));
});

test("other production consumers retain the public language completion exports", async () => {
  // A real package-local importer lets Vite resolve the unmodified dependency.
  const entry = normalizePath(join(desktop, "completion-export-check.ts"));
  const exportsByLanguage = {
    javascript: [
      "completionPath",
      "localCompletionSource",
      "scopeCompletionSource",
      "snippets",
      "typescriptSnippets",
    ],
    css: ["cssCompletionSource", "defineCSSCompletionSource"],
    html: ["htmlCompletionSource", "htmlCompletionSourceWith"],
  };
  const result = await build({
    configFile: false,
    root: desktop,
    logLevel: "silent",
    plugins: [
      grammarTables(),
      {
        name: "completion-export-check",
        enforce: "pre",
        resolveId(id) {
          return normalizePath(id) === entry ? entry : null;
        },
        load(id) {
          return id === entry
            ? Object.entries(exportsByLanguage)
                .map(
                  ([language, names]) =>
                    `export {${names.join(",")}} from '@codemirror/lang-${language}';`,
                )
                .join("\n")
            : null;
        },
      },
    ],
    build: { write: false, lib: { entry, formats: ["es"] } },
  });
  const outputs = Array.isArray(result) ? result : [result];
  const exported = outputs.flatMap((output) =>
    "output" in output
      ? output.output.flatMap((item) => (item.type === "chunk" && item.isEntry ? item.exports : []))
      : [],
  );
  expect(exported.toSorted()).toEqual(Object.values(exportsByLanguage).flat().toSorted());
});

type Grammar = { parser: Pick<LRLanguage["parser"], "parse" | "configure"> };

function assertGrammar(module: unknown): asserts module is Grammar {
  if (
    typeof module !== "object" ||
    module === null ||
    !("parser" in module) ||
    typeof module.parser !== "object" ||
    module.parser === null ||
    !("parse" in module.parser) ||
    typeof module.parser.parse !== "function" ||
    !("configure" in module.parser) ||
    typeof module.parser.configure !== "function"
  )
    throw new Error("Expected a Lezer module exporting a parser");
}

// Enter/leave order retains the hierarchy. Ranges distinguish trees whose node
// names agree but whose tokens cover different text in the editor.
function syntaxNodes(grammar: Grammar, source: string, dialect: string) {
  const nodes: (string | [string, number, number])[] = [];
  let hasError = false;
  const parser = dialect ? grammar.parser.configure({ dialect }) : grammar.parser;
  parser.parse(source).iterate({
    enter(node) {
      hasError ||= node.type.isError;
      nodes.push([node.name, node.from, node.to]);
    },
    leave() {
      nodes.push("/");
    },
  });
  return { nodes, hasError };
}

test.each([
  [
    "javascript",
    "const pattern = /[a-z]+/giu;\nconst chosen = items?.[0] ?? 'none';",
    "function unfinished(a {",
  ],
  [
    "css",
    "@media (min-width: 40em) { .note:hover { color: var(--accent); } }",
    ".note { color: rgb(",
  ],
  [
    "html",
    '<section title="A&amp;B"><!-- note --><strong>café</strong></section>',
    '<span title="open',
  ],
])(
  "the production %s parser matches the original Lezer syntax tree",
  async (language, valid, incomplete) => {
    // Resolve the same installed version that the editor language uses. Load
    // upstream's parser directly so its own decoder provides the reference.
    const require = createRequire(import.meta.url);
    const languageRequire = createRequire(require.resolve(`@codemirror/lang-${language}`));
    const grammar = `@lezer/${language}`;
    const original: unknown = languageRequire(grammar);
    assertGrammar(original);
    const entry = join(dirname(languageRequire.resolve(grammar)), "index.js");
    const built = await build({
      configFile: false,
      root: desktop,
      plugins: [grammarTables()],
      logLevel: "silent",
      build: { write: false, lib: { entry, formats: ["es"] } },
    });
    const outputs = Array.isArray(built) ? built : [built];
    const entries = outputs.flatMap((output) =>
      "output" in output
        ? output.output.filter((item): item is Chunk => item.type === "chunk" && item.isEntry)
        : [],
    );
    expect(entries).toHaveLength(1);
    const chunk = entries[0]!;
    expect(
      chunk.moduleIds.some((id) => id.endsWith("/src/features/editor/grammar-tables.ts")),
    ).toBe(true);
    const url = "data:text/javascript;base64," + Buffer.from(chunk.code).toString("base64");
    const production: unknown = await import(/* @vite-ignore */ url);
    assertGrammar(production);
    const fixtures: [string, string][] = [
      ["", valid],
      ["", incomplete],
    ];
    if (language === "javascript") {
      // @codemirror/lang-javascript selects these dialects for .ts, .jsx and .tsx.
      fixtures.push(
        ["ts", "type Pair<T> = { first: T }; const box: Pair<number> = { first: 1 };"],
        ["jsx", 'const view = <Panel mode="wide">{items.map(render)}</Panel>;'],
        ["jsx ts", "type Props<T> = { value: T }; const view = <Box value={1} />;"],
      );
    }
    for (const [dialect, source] of fixtures) {
      const reference = syntaxNodes(original, source, dialect);
      expect(reference.hasError).toBe(source === incomplete);
      expect(syntaxNodes(production, source, dialect)).toEqual(reference);
    }
  },
);

async function buildFiles(root: string, configFile: string | false) {
  // Inlined constants and CSS @imports can lose their source paths in the output.
  const playground = normalizePath(join(root, "playground")) + "/";
  const playgroundInputs = new Set<string>();
  const result = await build({
    root,
    configFile,
    logLevel: "silent",
    plugins: [
      {
        name: "playground-inputs",
        enforce: "pre",
        transform: {
          order: "pre",
          filter: { id: /\/playground\/|\.css$/u },
          async handler(code, id) {
            if (id.startsWith(playground)) playgroundInputs.add(id);
            if (!id.endsWith(".css") || !code.includes("@import")) return;
            const { deps } = await preprocessCSS(code, id, this.environment.config);
            for (const dep of deps ?? []) {
              const path = normalizePath(dep);
              if (path.startsWith(playground)) playgroundInputs.add(path);
            }
          },
        },
      },
    ],
    build: { write: false },
  });
  const outputs = Array.isArray(result) ? result : [result];
  const files = outputs.flatMap((output) => ("output" in output ? output.output : []));
  return { files, playgroundInputs };
}

// The editor, capabilities and Design Lab checks share one production build.
let bundle: ReturnType<typeof buildFiles> | undefined;
function productionFiles() {
  return (bundle ??= buildFiles(desktop, join(desktop, "vite.config.ts")));
}

async function productionChunks() {
  return (await productionFiles()).files.filter((item): item is Chunk => item.type === "chunk");
}

const DEV_ONLY =
  /(?:^|\/)(?:design-gallery\.html\b|design-catalogue\/|playground\/|e2e\/fixtures\/|src\/design\/(?:gallery\.|lab\/)|src\/ipc\/fake[.-])/u;

function assertNoLab({ files, playgroundInputs }: Awaited<ReturnType<typeof buildFiles>>) {
  for (const file of files) {
    const sources =
      file.type === "chunk"
        ? [file.facadeModuleId ?? "", ...file.moduleIds]
        : file.originalFileNames;
    for (const path of [file.fileName, ...sources]) {
      const id = normalizePath(path);
      if (DEV_ONLY.test(id)) throw new Error(file.fileName + " includes " + id);
    }
    // A CSS @import can leave only a selector or custom property in product CSS.
    if (file.type === "asset" && !/\.(?:html|css)$/u.test(file.fileName)) continue;
    const text = file.type === "chunk" ? file.code : Buffer.from(file.source).toString();
    const match =
      /design-gallery\.html|#lab\b|--lab-[\w-]+|(?:tm-|data-)(?:design-)?lab\b[\w-]*/u.exec(text) ??
      /\bplayground\/[\w./-]+/u.exec(text) ??
      (file.fileName.endsWith(".css") && /\.(?:(?:design-)?lab\b[\w-]*|pg-[\w-]+)/u.exec(text));
    if (match) throw new Error(file.fileName + " includes " + match[0]);
  }
  if (playgroundInputs.size) {
    throw new Error("Production build includes " + [...playgroundInputs].join(", "));
  }
}

test("the desktop release excludes Design Lab, its gallery, playground and fixtures", async () => {
  const release = await productionFiles();
  expect(release.files.some((file) => file.fileName === "index.html")).toBe(true);
  expect(release.files.some((file) => file.fileName.endsWith(".css"))).toBe(true);
  assertNoLab(release);
}, 600_000);

async function buildFixture(sources: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), "tauminus-bundle-"));
  try {
    for (const [path, source] of Object.entries(sources)) {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, source);
    }
    return await buildFiles(root, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const fixtureEntry = '<script type="module" src="./bridge.js"></script>';

test.each([
  ["src/design/lab/preset.js", "export const preset = 1"],
  ["e2e/fixtures/data.js", "export const seed = 1"],
  ["design-catalogue/guides.json", '[{"id":"saving"}]'],
  ["playground/experiments/Button/v2/compact.tsx", "export default () => null"],
  ["playground/draft.json", '{"Button":"v2/compact"}'],
])("the release check names a lazy import of %s", async (path, source) => {
  const release = await buildFixture({
    "index.html": fixtureEntry,
    "bridge.js": `window.load = () => import("./${path}")`,
    [path]: source,
  });
  expect(release.files.some((file) => file.type === "chunk" && file.isDynamicEntry)).toBe(true);
  expect(() => assertNoLab(release)).toThrow(path);
});

test("the release check names an indirectly imported playground helper", async () => {
  const release = await buildFixture({
    "index.html": fixtureEntry,
    "bridge.js": 'import "./panel.js"',
    "panel.js": 'import { radius } from "./playground/helpers/theme/radius.ts"; window.r = radius',
    "playground/helpers/theme/radius.ts": "export const radius = 12",
  });
  expect(() => assertNoLab(release)).toThrow("playground/helpers/theme/radius.ts");
});

test.each([
  [".tm-btn { border-radius: 12px }", "playground/overrides.css"],
  [".pg-button-v2-compact { display: grid }", ".pg-button-v2-compact"],
])("the release check catches an inlined playground rule %s", async (rule, marker) => {
  const release = await buildFixture({
    "index.html": fixtureEntry,
    "bridge.js": 'import "./product.css"',
    "product.css": '@import "./theme.css";',
    "theme.css": '@import "./playground/overrides.css";',
    "playground/overrides.css": rule,
  });
  expect(() => assertNoLab(release)).toThrow(marker);
});

test.each(["src/design/lab/only.css", "playground/overrides.css"])(
  "the release check names %s imported through another module",
  async (path) => {
    const release = await buildFixture({
      "index.html": fixtureEntry,
      "bridge.js": `import "./${path}"`,
      [path]: ".example { display: grid }",
    });
    expect(() => assertNoLab(release)).toThrow(path);
  },
);

test.each([
  [".tm-lab-panel { display: grid }", "tm-lab-panel"],
  [".tm-btn { border-radius: var(--lab-button-radius) }", "--lab-button-radius"],
  [".tm-dialog { border-radius: var(--lab-dialog-radius) }", "--lab-dialog-radius"],
])("the release check names the product CSS that absorbed %s", async (rule, marker) => {
  const release = await buildFixture({
    "index.html": fixtureEntry,
    "bridge.js": 'import "./product.css"',
    "product.css": '@import "./src/design/lab/preview.css"; .tm-btn { display: inline-flex }',
    "src/design/lab/preview.css": rule,
  });
  const css = release.files.find((file) => file.fileName.endsWith(".css"));
  if (!css) throw new Error("Missing emitted stylesheet");
  expect(() => assertNoLab(release)).toThrow(`${css.fileName} includes ${marker}`);
});

test.each(["design-gallery.html", "playground/draft.json"])(
  "the release check names HTML that links to %s",
  async (path) => {
    const release = await buildFixture({
      "index.html": `<a href="/${path}">Gallery</a>`,
    });
    expect(() => assertNoLab(release)).toThrow("index.html includes " + path);
  },
);

test("the main capability grants exactly the commands used by the shipped desktop", async () => {
  const chunks = await productionChunks();
  const maps = chunks.flatMap((chunk) => (chunk.map ? [chunk.map] : []));
  const bindings = readFileSync(join(desktop, "src/ipc/bindings.ts"), "utf8");
  const capability: unknown = JSON.parse(
    readFileSync(join(desktop, "src-tauri/capabilities/main.json"), "utf8"),
  );
  if (!capability || typeof capability !== "object" || !("permissions" in capability))
    throw new Error("Missing main capability permissions");
  const commands = shippedCommands(bindings, maps);
  expect(compareGrants(commands, capability.permissions)).toEqual({
    withoutGrant: [],
    withoutBundledConsumer: [],
  });
}, 600_000);

test("the editor chunk and each language chunk load only on first use", async () => {
  const chunks = await productionChunks();
  const byFile = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const owner = (module: RegExp): Chunk => {
    const found = chunks.filter((chunk) => chunk.moduleIds.some((id) => module.test(id)));
    expect(
      found.map((chunk) => chunk.fileName),
      `chunks holding ${module.source}`,
    ).toHaveLength(1);
    return found[0]!;
  };

  const entries = chunks.filter((chunk) => chunk.isEntry);
  expect(entries.length).toBeGreaterThan(0);
  const startup = staticClosure(entries, byFile);
  const atStart = [...startup].flatMap((chunk) =>
    chunk.moduleIds.filter((id) => CODEMIRROR.test(id) || EDITOR_CHUNK.test(id)),
  );
  expect(atStart).toEqual([]);

  // Follow the actual import target, including a generated facade when its
  // implementation was extracted into a shared chunk.
  function importedRoot(from: Set<Chunk>, module: RegExp) {
    const targets = new Set([...from].flatMap((chunk) => chunk.dynamicImports));
    const found = chunks.filter(
      (chunk) => targets.has(chunk.fileName) && module.test(chunk.facadeModuleId ?? ""),
    );
    expect(found).toHaveLength(1);
    return found[0]!;
  }

  function checkBudget(label: string, closure: Set<Chunk>, cached: Set<Chunk>, limit: number) {
    const bytes = uncachedBytes(closure, cached);
    const passed = bytes < limit;
    const status = passed ? "passed" : "missed";
    process.stdout.write(`${label}: ${bytes} uncached gzip bytes, budget < ${limit} (${status})\n`);
    expect.soft(passed, `${label}: ${bytes} gzip bytes, budget < ${limit}`).toBe(true);
  }

  const store = owner(/\/src\/features\/editor\/editor-store\.ts$/u);
  const editor = importedRoot(new Set([store]), EDITOR_CHUNK);
  const withEditor = staticClosure([editor], byFile);
  expect(withEditor.has(owner(EDITOR_CHUNK))).toBe(true);
  checkBudget("Editor", withEditor, startup, 110_000);
  expect(
    [...withEditor].some((c) => c.moduleIds.some((id) => id.includes("@codemirror/view/"))),
  ).toBe(true);
  // Every editor surface loads the theme and the core it imports, so they
  // ship as one chunk (vite.config.ts) rather than split by lazy importers.
  const core = owner(/\/src\/features\/editor\/theme\.ts$/u);
  expect(withEditor.has(core)).toBe(true);
  for (const module of [
    /@codemirror\/state\//u,
    /@codemirror\/view\//u,
    /@codemirror\/language\//u,
  ]) {
    expect(owner(module).fileName, `chunk holding ${module.source}`).toBe(core.fileName);
  }

  const languageChunks = new Set<Chunk>();
  const cached = new Set([...startup, ...withEditor]);
  const markdownPreview = importedRoot(
    new Set([store]),
    /features\/editor\/markdown-preview\.ts$/u,
  );
  for (const [name, module] of LANGUAGES) {
    const language = owner(module);
    languageChunks.add(language);
    expect(cached.has(language), `${name} before first use`).toBe(false);
    const target = importedRoot(withEditor, module);
    // EditorPane displays the preview automatically on a normal Markdown open.
    const closure = staticClosure(
      name === "Markdown" ? [target, markdownPreview] : [target],
      byFile,
    );
    expect(closure.has(language), `${name} loaded by the editor`).toBe(true);
    checkBudget(name, closure, cached, 75_000);
    if (name !== "Markdown" && name !== "HTML") continue;
    const scriptModule = /@codemirror\/lang-javascript\/dist\/grammar\.js$/u;
    expect(closure.has(owner(scriptModule)), `${name} before a script`).toBe(false);
    const script = importedRoot(closure, scriptModule);
    checkBudget(
      name === "Markdown" ? "Markdown with embedded JavaScript" : "HTML with embedded JavaScript",
      staticClosure([...closure, script], byFile),
      cached,
      75_000,
    );
  }
  expect(languageChunks.size, "one chunk per language").toBe(LANGUAGES.length);

  // The merge view comes with Compare, after a conflict, and with nothing else.
  const compare = owner(/features\/editor\/compare\.ts$/u);
  const merge = owner(/@codemirror\/merge\//u);
  for (const chunk of [compare, merge]) {
    expect(startup.has(chunk), `${chunk.fileName} at start`).toBe(false);
    expect(withEditor.has(chunk), `${chunk.fileName} with the editor chunk`).toBe(false);
  }
  expect(chunks.some((chunk) => chunk.dynamicImports.includes(compare.fileName))).toBe(true);
  expect(staticClosure([compare], byFile).has(merge)).toBe(true);
}, 600_000);
