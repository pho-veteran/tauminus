// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { posix } from "node:path";

import { marked } from "marked";

import guides from "../design-catalogue/guides.json" with { type: "json" };

const root = new URL("../../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
const anchorTag = (name) => `<a name="${name}"></a>`;

function linksIn(tokens) {
  const links = new Set();
  void marked.walkTokens(tokens, (token) => {
    if (token.type === "link") links.add(token.href);
  });
  return links;
}

function lineRange(fragment) {
  const match = /^L([1-9]\d*)(?:-L([1-9]\d*))?$/u.exec(fragment);
  return match && { start: Number(match[1]), end: Number(match[2] ?? match[1]) };
}

function checkLinks(design, links) {
  for (const href of links) {
    if (/^https?:/u.test(href)) continue;
    const [path, fragment] = href.split("#");
    const file = posix.join("docs", path);
    assert.ok(
      !file.startsWith("../") && !path.includes("\\") && !path.includes("%"),
      `Invalid path: ${href}`,
    );
    const source = path ? read(file) : design;
    if (!fragment) continue;
    if (!path || file.endsWith(".md")) {
      const headings = source.matchAll(/^#+ (.+)$/gmu);
      const found = headings.some(
        ([, title]) => title.toLowerCase().replaceAll(" ", "-") === fragment,
      );
      assert.ok(found || source.includes(anchorTag(fragment)), `Broken anchor: ${href}`);
    } else {
      const range = lineRange(fragment);
      assert.ok(
        range && range.start <= range.end && range.end <= source.trimEnd().split("\n").length,
        `Broken line link: ${href}`,
      );
    }
  }
}

export function checkGuides(entries, inventory, design) {
  const revision = inventory.revision.slice(0, 8);
  assert.ok(
    design.includes("`" + revision + "`"),
    `Check guide revision against ${inventory.revision}`,
  );
  const records = new Map(inventory.records.map((record) => [record.key, record]));
  const ids = new Set();
  const used = new Set();
  const tokens = marked.lexer(design);
  const links = linksIn(tokens);
  const rows = tokens.flatMap((token) => (token.type === "table" ? token.rows : []));
  const tasks = rows.find(([label]) => label.text === "End-to-end tasks")?.[1]?.tokens ?? [];
  assert.ok(entries.length, "No design guides");
  for (const { id, key, title, terms, anchor, test } of entries) {
    assert.ok(!ids.has(id), `duplicate case ID ${id}`);
    ids.add(id);
    assert.ok(!used.has(key), `${id}: duplicate guide for ${key}`);
    used.add(key);
    const record = records.get(key);
    assert.ok(record, `${id}: stale key ${key}`);
    assert.ok(
      Array.isArray(terms) && terms.length && terms.every((t) => typeof t === "string" && t.trim()),
      `${id}: invalid terms`,
    );
    const matches = tasks.filter(
      (token) => token.type === "link" && terms.includes(token.text.split(" · ")[0]),
    );
    assert.ok(
      matches.length === 1 && matches[0].href === "#" + anchor,
      `${id}: expected task link to #${anchor}`,
    );
    const parts = design.split(anchorTag(anchor));
    assert.ok(parts.length === 2, `${id}: missing or duplicate anchor ${anchor}`);
    const section = parts[1].split(/\n(?:<a name=|## )/u)[0];
    assert.ok(
      section.includes(`### ${title}\n`) && section.includes("`" + id + "`"),
      `${id}: check title and case ID at ${anchor}`,
    );
    const targets = [...linksIn(marked.lexer(section))].map((href) => href.split("#"));
    const source = "../apps/desktop/src/" + key.split("#")[0];
    const linked = targets.some(([file, fragment]) => {
      if (file !== source) return false;
      const range = lineRange(fragment);
      return range && range.start <= record.line && record.line <= range.end;
    });
    assert.ok(
      section.includes("`" + key + "`") && linked,
      `${id}: missing declaration link for ${key} at line ${record.line}`,
    );
    assert.ok(
      /\.(?:test|spec)\.tsx?$/u.test(test) && targets.some(([file]) => file === `../${test}`),
      `${id}: missing test link ${test}`,
    );
  }
  checkLinks(design, links);
  return links.size;
}

if (process.argv[1] === import.meta.filename) {
  try {
    const file = process.argv[2] ?? new URL("apps/desktop/design-catalogue/inventory.json", root);
    const inventory = JSON.parse(readFileSync(file, "utf8"));
    const design = read("docs/design.md").replaceAll("\r\n", "\n");
    const links = checkGuides(guides, inventory, design);
    process.stdout.write(`${guides.length} guides, ${links} links at ${inventory.revision}\n`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
