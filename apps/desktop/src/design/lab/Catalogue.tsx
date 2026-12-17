// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";

import { Button, IconButton, Sheet, TextInput } from "../index.ts";
import {
  AppMark,
  ArrowLeft,
  CapturesMark,
  Check,
  ChevronDown,
  Dot,
  FileText,
  Funnel,
  Info,
  Layers,
  Minus,
  Search,
  Server,
  Star,
  TerminalMark,
  Working,
  Warning,
  WindowMaximize,
} from "../icons.tsx";
import { examples } from "./Example.tsx";
import { Choice } from "./Choice.tsx";
import { stories } from "./Stories.tsx";

interface Entry {
  key: string;
  name: string;
  area: string;
  line: number;
  access: "index" | "module" | "private";
  imports: string[];
  terms?: string[];
  confidence?: string;
  callers: string[];
  tests: string[];
  example: {
    kind: "direct" | "parent" | "scenario" | "unverified";
    route: string | null;
    parents: string[];
  };
}
interface Guide {
  id: string;
  key: string;
  title: string;
  terms: string[];
  anchor: string;
  test: string;
}
interface Data {
  revision: string;
  records: Entry[];
  guides: Guide[];
}

function strings(values: unknown) {
  return Array.isArray(values) && values.every((value) => typeof value === "string");
}

function validEntry(entry: Entry) {
  return (
    typeof entry?.key === "string" &&
    entry.key.includes("#") &&
    typeof entry.name === "string" &&
    typeof entry.area === "string" &&
    Number.isSafeInteger(entry.line) &&
    entry.line > 0 &&
    ["index", "module", "private"].includes(entry.access) &&
    strings(entry.imports) &&
    strings(entry.callers) &&
    strings(entry.tests) &&
    (entry.terms === undefined || strings(entry.terms)) &&
    (entry.confidence === undefined || typeof entry.confidence === "string") &&
    ["direct", "parent", "scenario", "unverified"].includes(entry.example?.kind) &&
    (entry.example.route === null || typeof entry.example.route === "string") &&
    strings(entry.example.parents)
  );
}

function validGuide(guide: Guide) {
  return (
    typeof guide?.key === "string" &&
    strings([guide.id, guide.title, guide.anchor, guide.test]) &&
    strings(guide.terms)
  );
}

async function read(name: string) {
  const response = await fetch("/design-catalogue/" + name + ".json");
  if (!response.ok) throw new Error("Unavailable catalogue");
  return response.json();
}

export function useCatalogue(enabled: boolean) {
  const [data, setData] = useState<Data | null>();
  useEffect(() => {
    if (!enabled || data !== undefined) return undefined;
    let active = true;
    void Promise.all([read("inventory"), read("guides")])
      .then(([inventory, guides]: [Omit<Data, "guides">, Guide[]]) => {
        if (
          typeof inventory?.revision !== "string" ||
          !/^[0-9a-f]{40}$/u.test(inventory.revision) ||
          !Array.isArray(inventory.records) ||
          !inventory.records.every(validEntry) ||
          !Array.isArray(guides) ||
          !guides.every(validGuide)
        )
          throw new Error("Invalid catalogue");
        if (active) setData({ ...inventory, guides });
      })
      .catch(() => {
        if (active) setData(null);
      });
    return () => {
      active = false;
    };
  }, [data, enabled]);
  return { catalogue: data, retry: () => setData(undefined) };
}

const fork = "https://github.com/pho-veteran/tauminus/blob/";
const lab = fork + "feat/design-system-lab/";
const access = { index: "Index", module: "Module", private: "Private" };

function caseId(entry: Entry, guide?: Guide) {
  if (guide && ["button-disabled", "host-row", "saving"].includes(guide.id)) return guide.id;
  return examples.find((ex) => ex.key === entry.key)?.id;
}
function references(entry: Entry, guide?: Guide) {
  const story = stories.find((item) => item.key === entry.key);
  const test = guide?.test ?? (story ? "apps/desktop/e2e/design-stories.spec.ts" : entry.tests[0]);
  return { story, test };
}

function file(entry: Entry) {
  return entry.key.slice(0, entry.key.lastIndexOf("#"));
}

function Links({ data, entry, guide }: { data: Data; entry: Entry; guide: Guide | undefined }) {
  const blob = fork + data.revision + "/";
  const { test } = references(entry, guide);
  return (
    <div className="lab-links">
      {guide && (
        <a target="_blank" rel="noreferrer" href={lab + "docs/design.md#" + guide.anchor}>
          Guide
        </a>
      )}
      <a
        target="_blank"
        rel="noreferrer"
        href={blob + "apps/desktop/src/" + file(entry) + "#L" + entry.line}
      >
        Source
      </a>
      {test && (
        <a target="_blank" rel="noreferrer" href={lab + test}>
          Test
        </a>
      )}
      <details>
        <summary>Where used ({entry.callers.length})</summary>
        <p>{entry.imports.join(", ") || "Private to its module"}</p>
        <p>Indexed callers at {data.revision.slice(0, 12)}. Check indirect uses separately.</p>
        {entry.callers.length === 0 && <p>No indexed callers. Inspect the declaring module.</p>}
        {entry.callers.map((path) => (
          <a key={path} target="_blank" rel="noreferrer" href={blob + path}>
            {path}
          </a>
        ))}
      </details>
    </div>
  );
}

export function Evidence({ catalogue, id }: { catalogue: Data | null | undefined; id: string }) {
  const entry = catalogue?.records.find((row) => row.key === id);
  const guide = catalogue?.guides.find((row) => row.key === id);
  if (catalogue === undefined)
    return (
      <p className="lab-evidence" role="status">
        Loading references…
      </p>
    );
  if (catalogue === null)
    return (
      <p className="lab-evidence" role="status">
        References unavailable. Choose Retry in Components.
      </p>
    );
  if (!entry)
    return (
      <p className="lab-evidence" role="status">
        No references for this component.
      </p>
    );
  const { story, test } = references(entry, guide);
  return (
    <section className="lab-evidence">
      <h2>{entry.name}</h2>
      <code>
        {file(entry)}:{entry.line}
      </code>
      <p>
        {entry.area} / {access[entry.access]}
      </p>
      {story && (
        <p>
          Lab example <code>#lab/{story.id}</code>
        </p>
      )}
      <Links data={catalogue} entry={entry} guide={guide} />
      <p>{test ? "Test linked" : "No linked test"}</p>
      <h3>Inventory</h3>
      <p>
        Indexed at <code>{catalogue.revision.slice(0, 12)}</code>
      </p>
      <p>
        {entry.example.kind}
        {entry.example.parents.length > 0 && " via " + entry.example.parents.join(", ")}
      </p>
      {(entry.example.route || !story) && <p>{entry.example.route ?? "No example route"}</p>}
      {entry.confidence && <p>{entry.confidence}</p>}
    </section>
  );
}

export const hostStory = {
  id: "host-row",
  title: "HostRow",
  group: "Scenarios",
  key: "features/hosts/HostTree.tsx#HostRow",
} as const;
const menu = [...examples, hostStory];
const icons = {
  button: Minus,
  "icon-button": Star,
  "text-input": TerminalMark,
  textarea: FileText,
  select: ChevronDown,
  checkbox: Check,
  switch: WindowMaximize,
  "radio-group": Dot,
  field: CapturesMark,
  dialog: AppMark,
  pill: Info,
  "button-disabled": Warning,
  saving: Working,
  "host-row": Server,
};

export function Catalogue({
  catalogue,
  onRetry,
  route,
  returnTo,
  open,
  onClose,
}: {
  catalogue: Data | null | undefined;
  onRetry: () => void;
  route: string;
  returnTo: string | undefined;
  open: boolean;
  onClose: () => void;
}) {
  const [filters, setFilters] = useState(false);
  const [browse, setBrowse] = useState(false);
  const [query, setQuery] = useState("");
  const [area, setArea] = useState("all areas");
  const [scope, setScope] = useState("all access");
  const input = useRef<HTMLInputElement>(null);

  const searching = query.trim() !== "" || area !== "all areas" || scope !== "all access";
  const showResults = searching || browse;
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);
  const records = catalogue?.records ?? [];
  const areas = [...new Set(records.map((row) => row.area))].toSorted();
  const words = query.trim().toLowerCase().replaceAll("\\", "/").split(/\s+/u);
  const results = !showResults
    ? []
    : records
        .flatMap((entry) => {
          if (
            (area !== "all areas" && area !== entry.area) ||
            (scope !== "all access" && scope !== entry.access)
          )
            return [];
          const guide = catalogue?.guides.find((row) => row.key === entry.key);
          const text = [
            entry.area,
            entry.name,
            examples.find((ex) => ex.key === entry.key)?.title,
            "apps/desktop/src/" + entry.key,
            ...(entry.terms ?? []),
            guide?.title,
            ...(guide?.terms ?? []),
          ]
            .join(" ")
            .toLowerCase();
          return words.every((word) => text.includes(word))
            ? [{ entry, guide, id: caseId(entry, guide) }]
            : [];
        })
        .toSorted((a, b) => Number(!!b.id) - Number(!!a.id));

  function clear() {
    setQuery("");
    setArea("all areas");
    setScope("all access");
    setBrowse(false);
    setFilters(false);
    input.current?.focus();
  }
  const contents = (
    <nav
      className="lab-sidebar"
      aria-label="Components"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || !["ArrowDown", "ArrowUp", "Enter"].includes(e.key)) return;
        if (showResults && !catalogue) return;
        const links = Array.from(
          e.currentTarget.querySelectorAll<HTMLAnchorElement>(".lab-list a"),
        );
        const i = links.findIndex((link) => link === e.target);
        if (e.target !== input.current && i < 0) return;
        if (e.key === "Enter") {
          if (e.target === input.current && results.length > 0) {
            e.preventDefault();
            links[0]?.click();
          }
          return;
        }
        e.preventDefault();
        if (e.key === "ArrowDown") (links[i + 1] ?? input.current)?.focus();
        else if (i === 0) input.current?.focus();
        else links.at(i < 0 ? -1 : i - 1)?.focus();
      }}
    >
      {open && <h2>Components</h2>}
      <div className="lab-row lab-find">
        <div className="lab-search">
          <Search />
          <TextInput
            ref={input}
            data-autofocus
            type="search"
            aria-label="Search components"
            placeholder="Search components"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-keyshortcuts="/"
          />
          {!query && <kbd aria-hidden="true">/</kbd>}
        </div>
        <IconButton
          icon={<Funnel />}
          label="Filters"
          aria-expanded={filters}
          pressed={filters}
          onClick={() => setFilters(!filters)}
        />
      </div>
      {filters && (
        <div className="lab-filters">
          <Choice label="Area" value={area} values={["all areas", ...areas]} onChange={setArea} />
          <Choice
            label="Access"
            value={scope}
            values={["all access", "index", "module", "private"]}
            onChange={setScope}
          />
        </div>
      )}
      {catalogue === undefined && (
        <p role="status" className="lab-filters">
          Loading catalogue…
        </p>
      )}
      {catalogue === null && (
        <div className="lab-filters">
          <p role="alert">
            Could not load the catalogue. Check inventory.json and guides.json in design-catalogue.
          </p>
          <Button
            onClick={() => {
              input.current?.focus();
              onRetry();
            }}
          >
            Retry
          </Button>
        </div>
      )}
      {showResults && catalogue && (
        <Button
          className="lab-inventory"
          icon={<ArrowLeft />}
          onClick={() => {
            clear();
            if (returnTo) {
              onClose();
              location.hash = returnTo;
            }
          }}
        >
          Back to playground
        </Button>
      )}
      <div className="lab-list" key={showResults ? query + area + scope : "examples"}>
        {showResults && catalogue ? (
          <>
            <div className="lab-row">
              <p role="status">
                {results.length === 0
                  ? "No matching components"
                  : results.length === 1
                    ? "1 result"
                    : results.length + " results"}
              </p>
              {searching && (
                <Button variant="ghost" size="sm" onClick={clear}>
                  Clear filters
                </Button>
              )}
            </div>
            <ul className="lab-results" aria-label="Results">
              {results.map(({ entry, guide, id }, index) => {
                const href = id ? "#lab/" + id : "#lab/record/" + encodeURIComponent(entry.key);
                return (
                  <li key={entry.key}>
                    <a
                      href={href}
                      aria-describedby={"lab-meta-" + index}
                      onClick={onClose}
                      aria-current={route === href ? "page" : undefined}
                    >
                      <strong>{entry.name}</strong>
                      <span>{id ? "Playground" : access[entry.access]}</span>
                      <code>{file(entry)}</code>
                    </a>
                    <small id={"lab-meta-" + index}>
                      {id && access[entry.access] + " / "}
                      {id ?? entry.example.route ?? "No route"} /{" "}
                      {references(entry, guide).test ? "Test linked" : "No linked test"}
                    </small>
                  </li>
                );
              })}
            </ul>
          </>
        ) : showResults && catalogue === undefined ? null : (
          ["Actions", "Inputs", "Feedback", "Scenarios"].map((group) => (
            <section key={group}>
              <h3>{group}</h3>
              {menu
                .filter((entry) => entry.group === group)
                .map(({ id, title }) => {
                  const Icon = icons[id];
                  const active = route === "#lab/" + id || (route === "#lab" && id === "button");
                  return (
                    <a
                      key={id}
                      href={"#lab/" + id}
                      aria-current={active ? "page" : undefined}
                      onClick={onClose}
                    >
                      <Icon />
                      {title}
                    </a>
                  );
                })}
            </section>
          ))
        )}
      </div>
      {catalogue && !showResults && (
        <Button
          className="lab-inventory"
          variant="ghost"
          icon={<Layers />}
          onClick={() => {
            setBrowse(true);
            input.current?.focus();
          }}
        >
          All components ({records.length})
        </Button>
      )}
    </nav>
  );
  return open ? (
    <Sheet className="lab-drawer" label="Components" onClose={onClose}>
      {contents}
    </Sheet>
  ) : (
    contents
  );
}
