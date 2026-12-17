// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { createElement, isValidElement, useSyncExternalStore } from "react";
import { targets } from "../../../playground/targets.ts";
import { showVersions, type Versions } from "./experiment.tsx";
import * as files from "./files.ts";

export const families = Object.values(targets).flat();
export type Family = (typeof families)[number];
export type Selection = Partial<Record<Family, string>>;

export function isFamily(value: string): value is Family {
  return families.some((name) => name === value);
}

type Experiments = Map<Family, Map<string, (typeof files.entries)[string]>>;
type SetState = {
  sets: Map<string, Selection>;
  pendingSets: ReadonlySet<string>;
  invalid: string[];
};

const versionOrder = new Intl.Collator("en", { numeric: true });

export function discover(entries: typeof files.entries, sources: Record<string, string> = {}) {
  const found: Experiments = new Map();
  const invalid: string[] = [];
  for (const path of Object.keys(entries).toSorted(versionOrder.compare)) {
    const file = path.replace(/^(\.\.\/){3}playground\/experiments\//u, "");
    const match = /^(\w+)\/(v[1-9]\d*\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*)\.tsx$/u.exec(file);
    const family = match?.[1];
    const version = match?.[2];
    const load = entries[path];
    if (!family || !isFamily(family) || !version || !load) {
      invalid.push(file);
      continue;
    }
    const variants = found.get(family) ?? new Map<string, typeof load>();
    variants.set(version, load);
    found.set(family, variants);
  }
  const result = loadSets(sources, found);
  return { found, sets: result.sets, invalid: invalid.concat(result.invalid) };
}

export function loadSets(
  sources: Record<string, string | (() => Promise<string>)>,
  found: Experiments,
  update?: (next: SetState) => void,
): SetState {
  const sets = new Map<string, Selection>();
  const pending = new Set<string>();
  const invalid: string[] = [];
  function snapshot(): SetState {
    return {
      sets: new Map(
        [...sets].toSorted(([a], [b]) => versionOrder.compare(a, b) || a.localeCompare(b, "en")),
      ),
      pendingSets: new Set(pending),
      invalid: [...invalid],
    };
  }
  for (const [path, source] of Object.entries(sources)) {
    const file = path.replace(/^(\.\.\/){3}playground\//u, "");
    const slug = /^sets\/([a-z][a-z0-9]*(?:-[a-z0-9]+)*)\.json$/u.exec(file)?.[1];
    if (!slug) {
      invalid.push(file);
      continue;
    }
    const register = (text?: string) => {
      try {
        const selection = text && readDraft(text, found);
        if (selection && Object.keys(selection).length) {
          sets.set(slug, selection);
          return;
        }
      } catch {
        // Keep the other sets available while a file is being edited.
      }
      invalid.push(file);
    };
    if (typeof source === "string") {
      register(source);
      continue;
    }
    pending.add(slug);
    const settle = (text?: string) => {
      if (!pending.delete(slug)) return;
      clearTimeout(timer);
      register(text);
      update?.(snapshot());
    };
    const timer = setTimeout(settle, 5_000);
    void source().then(settle, () => settle());
  }
  return snapshot();
}

export const versionLabel = (id: string) => id.replace("/", " / ");

function index(source: typeof files) {
  const enabled = import.meta.env.MODE === "e2e";
  const { found, invalid } = discover(enabled ? source.entries : {});
  const topLevel = enabled && window === window.top && !location.hash.startsWith("#preview/");
  const state = loadSets(topLevel ? source.sets : {}, found, (next) => {
    // A hot update replaces the experiment index even if old imports are still pending.
    if (registry.found !== found) return;
    registry = { ...registry, ...next, invalid: invalid.concat(next.invalid) };
    for (const notify of listeners) notify();
  });
  return {
    found,
    ...state,
    invalid: invalid.concat(state.invalid),
    drafts: source.drafts,
    styles: source.styles,
  };
}
let registry = index(files);
const listeners = new Set<() => void>();
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
export function useVersions() {
  return useSyncExternalStore(subscribe, () => registry);
}

function isSource(value: unknown): value is typeof files {
  return Boolean(
    value &&
    typeof value === "object" &&
    "entries" in value &&
    "sets" in value &&
    "styles" in value &&
    "drafts" in value,
  );
}

if (import.meta.hot) {
  import.meta.hot.accept("./files.ts", (next) => {
    if (!isSource(next)) return;
    registry = index(next);
    for (const notify of listeners) notify();
    window.dispatchEvent(new Event("lab-versions"));
  });
}

export async function loadDraft() {
  const load = Object.values(registry.drafts)[0];
  const text = await load?.().catch(() => undefined);
  if (text === undefined) throw new Error("Could not load playground/draft.json.");
  return readDraft(text);
}

export function readDraft(text: string, found = registry.found): Selection {
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("Expected a component map in draft.json.");
  const result: Selection = {};
  for (const [key, id] of Object.entries(parsed)) {
    if (!isFamily(key) || typeof id !== "string" || !found.get(key)?.has(id))
      throw new Error(`Unknown experiment in draft.json (${key} / ${String(id)}).`);
    result[key] = id;
  }
  return result;
}

export type PreviewFrame = Element & { versions?: Selection; report?: (message: string) => void };
let css = "";
const active: Versions = {};
const requested = new Map<Family, (typeof files.entries)[string]>();
const errors = new Map<Family, string>();

function publish() {
  const sheet = document.querySelector("style[data-lab-overrides]");
  if (Object.keys(active).length) {
    const style = sheet ?? document.createElement("style");
    if (!sheet) {
      style.setAttribute("data-lab-overrides", "");
      document.head.append(style);
    }
    if (style.textContent !== css) style.textContent = css;
  } else sheet?.remove();
  showVersions({ ...active });
  const frame: PreviewFrame | null = window.frameElement;
  const pending = Array.from(requested.keys()).filter(
    (family) => !active[family] && !errors.has(family),
  );
  frame?.report?.(
    errors.size
      ? "Showing Original. Check the file and default export for " +
          [...errors.values()].join(", ") +
          "."
      : pending.length
        ? "Loading " + pending.join(", ") + "…"
        : "",
  );
}

export function display(selected: Selection) {
  for (const family of families) {
    const id = selected[family];
    const load = id ? registry.found.get(family)?.get(id) : undefined;
    if (load && requested.get(family) === load) continue;
    requested.delete(family);
    delete active[family];
    errors.delete(family);
    if (!id) continue;
    if (!load) {
      errors.set(family, family + "/" + id);
      continue;
    }
    requested.set(family, load);
    function fail() {
      if (requested.get(family) !== load) return;
      delete active[family];
      errors.set(family, family + "/" + id);
      publish();
    }
    // A late import must never restore a reverted choice or delay another family.
    void Promise.all([load(), Object.values(registry.styles)[0]?.()]).then(
      ([{ default: render }, styles]) => {
        if (requested.get(family) !== load) return;
        css = styles ?? "";
        if (typeof render !== "function") {
          fail();
          return;
        }
        active[family] = (input) => {
          try {
            const element = render(input);
            if (isValidElement(element) && element.type === input.Original) return element;
          } catch {
            // A broken experiment must not unmount the workspace.
          }
          queueMicrotask(fail);
          return createElement(input.Original, input.props);
        };
        publish();
      },
      fail,
    );
  }
  publish();
}
