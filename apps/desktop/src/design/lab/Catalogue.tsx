// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";

import { Button, TextInput } from "../index.ts";
import { Search } from "../icons.tsx";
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
const access = { index: "Index", module: "Module", private: "Private" };
const dialogKey = "design/Dialog.tsx#Dialog";
function caseId(entry: Entry, guide?: Guide) {
  if (entry.key === dialogKey) return "dialog";
  if (guide && ["button-disabled", "host-row", "saving"].includes(guide.id)) return guide.id;
  return undefined;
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
        <a
          target="_blank"
          rel="noreferrer"
          href={fork + "feat/design-system-lab/docs/design.md#" + guide.anchor}
        >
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
        <a target="_blank" rel="noreferrer" href={blob + test}>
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
  const guide = catalogue?.guides.find((row) => row.id === id);
  const entry = catalogue?.records.find(
    (row) => row.key === (id === "dialog" ? dialogKey : guide?.key),
  );
  return catalogue && entry ? (
    <Links data={catalogue} entry={entry} guide={guide} />
  ) : (
    <span>{catalogue === undefined ? "Loading references…" : "References unavailable"}</span>
  );
}

export function Catalogue({ catalogue }: { catalogue: Data | null | undefined }) {
  const [query, setQuery] = useState("");
  const [area, setArea] = useState("all areas");
  const [scope, setScope] = useState("all access");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  if (catalogue === null)
    return (
      <section className="lab-message">
        <p role="alert">
          Could not load the catalogue. Check inventory.json and guides.json in design-catalogue.
        </p>
        <Button onClick={() => location.reload()}>Retry</Button>
      </section>
    );
  const records = catalogue?.records ?? [];
  const areas = [...new Set(records.map((row) => row.area))].toSorted();
  const words = query.trim().toLowerCase().replaceAll("\\", "/").split(/\s+/u);
  const results = records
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
  return (
    <>
      <div className="lab-row">
        <h1>Components</h1>
        {catalogue && <code>{catalogue.revision.slice(0, 12)}</code>}
      </div>
      <div className="lab-filters">
        <div className="lab-search">
          <Search />
          <TextInput
            ref={input}
            type="search"
            aria-label="Search components"
            placeholder="Search by task, name or path"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <Choice label="Area" value={area} values={["all areas", ...areas]} onChange={setArea} />
        <Choice
          label="Access"
          value={scope}
          values={["all access", "index", "module", "private"]}
          onChange={setScope}
        />
        <Button
          onClick={() => {
            setQuery("");
            setScope("all access");
            setArea("all areas");
            input.current?.focus();
          }}
        >
          Clear filters
        </Button>
      </div>
      <p role="status">
        {!catalogue
          ? "Loading catalogue…"
          : results.length === 0
            ? "No matching components"
            : results.length + " results"}
      </p>
      {catalogue && (
        <ul className="lab-results" aria-label="Results">
          {results.map(({ entry, guide, id }) => (
            <li key={entry.key}>
              <div>
                {id ? (
                  <a href={"#lab/" + id}>
                    <strong>{entry.name}</strong>
                    {guide && " / " + guide.title}
                  </a>
                ) : (
                  <strong>{entry.name}</strong>
                )}
                <code>{file(entry)}</code>
              </div>
              <div>
                {entry.area} / {access[entry.access]}
                <p>{id ? "Lab / " + id : (entry.example.route ?? "No example route")}</p>
              </div>
              <div>
                {entry.example.kind}
                {entry.example.parents.length > 0 && " via " + entry.example.parents.join(", ")}
                <p>
                  {entry.confidence && entry.confidence + " / "}
                  {entry.tests.length || guide ? "Test linked" : "No linked test"}
                </p>
              </div>
              {id ? (
                <Links data={catalogue} entry={entry} guide={guide} />
              ) : (
                <details>
                  <summary>Inspect record</summary>
                  <p>
                    Open the source and check the caller or parent before changing this component.
                  </p>
                  <Links data={catalogue} entry={entry} guide={guide} />
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
