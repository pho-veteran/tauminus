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

function linksIn(markdown) {
  const links = new Set();
  void marked.walkTokens(marked.lexer(markdown), (token) => {
    if (token.type === "link") links.add(token.href);
  });
  return links;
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
      const range = /^L([1-9]\d*)(?:-L([1-9]\d*))?$/u.exec(fragment);
      const end = Number(range?.[2] ?? range?.[1]);
      assert.ok(
        range && Number(range[1]) <= end && end <= source.trimEnd().split("\n").length,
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
  const keys = new Set(inventory.records.map(({ key }) => key));
  const ids = new Set();
  const used = new Set();
  const links = linksIn(design);
  assert.ok(entries.length, "No design guides");
  for (const { id, key, title, terms, anchor, test } of entries) {
    assert.ok(!ids.has(id), `duplicate case ID ${id}`);
    ids.add(id);
    assert.ok(!used.has(key), `${id}: duplicate guide for ${key}`);
    used.add(key);
    assert.ok(keys.has(key), `${id}: stale key ${key}`);
    assert.ok(
      Array.isArray(terms) && terms.length && terms.every((t) => typeof t === "string" && t.trim()),
      `${id}: invalid terms`,
    );
    const parts = design.split(anchorTag(anchor));
    assert.ok(
      parts.length === 2 && links.has("#" + anchor),
      `${id}: missing or duplicate anchor ${anchor}`,
    );
    const section = parts[1].split(/\n(?:<a name=|## )/u)[0];
    assert.ok(
      section.includes(`### ${title}\n`) && section.includes("`" + id + "`"),
      `${id}: check title and case ID at ${anchor}`,
    );
    const files = new Set([...linksIn(section)].map((href) => href.split("#")[0]));
    const module = key.split("#")[0];
    assert.ok(
      section.includes("`" + key + "`") && files.has(`../apps/desktop/src/${module}`),
      `${id}: missing source for ${key}`,
    );
    assert.ok(
      /\.(?:test|spec)\.tsx?$/u.test(test) && files.has(`../${test}`),
      `${id}: missing test link ${test}`,
    );
  }
  checkLinks(design, links);
  return links.size;
}

if (import.meta.main) {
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
