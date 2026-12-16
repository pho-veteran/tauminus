// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";

import { Button, IconButton, Sheet, TextInput } from "../index.ts";
import {
  AppMark,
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

async function read(name: string) {
  const response = await fetch("/design-catalogue/" + name + ".json");
  if (!response.ok) throw new Error("Unavailable catalogue");
  return response.json();
}

export function useCatalogue() {
  const [data, setData] = useState<Data | null>();
  useEffect(() => {
    void Promise.all([read("inventory"), read("guides")])
      .then(([inventory, guides]: [Omit<Data, "guides">, Guide[]]) => {
        if (!Array.isArray(inventory.records) || !Array.isArray(guides))
          throw new Error("Invalid catalogue");
        setData({ ...inventory, guides });
      })
      .catch(() => setData(null));
  }, []);
  return data;
}

const fork = "https://github.com/pho-veteran/tauminus/blob/";
const lab = fork + "feat/design-system-lab/";
const access = { index: "Index", module: "Module", private: "Private" };

function caseId(entry: Entry, guide?: Guide) {
  if (guide && ["button-disabled", "host-row", "saving"].includes(guide.id)) return guide.id;
  return examples.find((ex) => ex.key === entry.key)?.id;
}
function file(entry: Entry) {
  return entry.key.slice(0, entry.key.lastIndexOf("#"));
}

function Links({ data, entry, guide }: { data: Data; entry: Entry; guide: Guide | undefined }) {
  const blob = fork + data.revision + "/";
  const test = guide?.test ?? entry.tests[0];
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
  if (!catalogue || !entry)
    return <p>{catalogue === undefined ? "Loading references…" : "References unavailable"}</p>;
  return (
    <section className="lab-evidence">
      <h2>{entry.name}</h2>
      <code>
        {file(entry)}:{entry.line}
      </code>
      <p>
        {entry.area} / {access[entry.access]}
      </p>
      <Links data={catalogue} entry={entry} guide={guide} />
      <h3>Inventory</h3>
      <p>
        {entry.example.kind}
        {entry.example.parents.length > 0 && " via " + entry.example.parents.join(", ")}
      </p>
      <p>{entry.example.route ?? "No example route"}</p>
      <p>
        {entry.confidence && entry.confidence + " / "}
        {entry.tests.length || guide ? "Test linked" : "No linked test"}
      </p>
      <p>
        Indexed at <code>{catalogue.revision.slice(0, 12)}</code>
      </p>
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
  route,
  open,
  onClose,
}: {
  catalogue: Data | null | undefined;
  route: string;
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
          <Button onClick={() => location.reload()}>Retry</Button>
        </div>
      )}
      <div className="lab-list" key={showResults ? query + area + scope : "examples"}>
        {showResults && catalogue ? (
          <>
            <div className="lab-row">
              <p role="status">
                {results.length === 0 ? "No matching components" : results.length + " results"}
              </p>
              <Button variant="ghost" size="sm" onClick={clear}>
                {searching ? "Clear filters" : "Examples"}
              </Button>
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
                      {guide || entry.tests.length ? "Test linked" : "No linked test"}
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
          onClick={() => setBrowse(true)}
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
