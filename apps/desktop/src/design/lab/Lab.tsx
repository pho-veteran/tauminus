// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import {
  Activity,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { applyTheme } from "@/app/theme.ts";
import { Button, IconButton, TooltipLayer } from "../index.ts";
import { ArrowLeft, FileCode, Layers, PanelLeft, PaneLayout } from "../icons.tsx";
import { Catalogue, Evidence, hostStory, useCatalogue } from "./Catalogue.tsx";
import { VersionChoice } from "./Choice.tsx";
import { fromFile, type Draft } from "./draft.ts";
import {
  display,
  families,
  useVersions,
  loadDraft,
  versionLabel,
  type PreviewFrame,
} from "./versions.ts";
import { Editor } from "./Editor.tsx";
import { defaults, Example, examples, type Settings } from "./Example.tsx";
import { mountWorkspace, Workspace } from "./workspace.tsx";
import "./lab.css";
import "./preview.css";

const appRoute = "#lab/app/studio";
const tenHosts = "#lab/app/ten-hosts";

const experiments = import.meta.env.MODE === "e2e";

function readSet() {
  if (!experiments || (location.hash !== appRoute && location.hash !== tenHosts)) return null;
  const slug = new URL(location.href).searchParams.get("set");
  return slug === "" ? "(empty)" : slug;
}

async function fileDraft() {
  try {
    return { draft: fromFile(await loadDraft()), error: "" };
  } catch (error) {
    return {
      draft: {},
      error:
        error instanceof SyntaxError ? "Invalid JSON in playground/draft.json." : String(error),
    };
  }
}

function Changes({
  draft,
  choice,
  update,
  app,
  problem,
  setProblem,
}: {
  draft: Draft;
  choice: string | null;
  update: (next: Draft, replace?: boolean) => void;
  app: boolean;
  problem: string;
  setProblem: (message: string) => void;
}) {
  const [expanded, setExpanded] = useState(Boolean(problem));
  const changes = useRef<HTMLButtonElement>(null);
  const { invalid, found } = useVersions();
  const count = Object.keys(draft).length;
  const selection = useMemo(() => ({ draft, choice }), [draft, choice]);
  const [loadingDraft, setLoadingDraft] = useState<typeof selection>();
  const loading = loadingDraft === selection;
  const latest = useRef<typeof selection | null>(selection);
  useLayoutEffect(() => {
    latest.current = selection;
    return () => {
      latest.current = null;
    };
  }, [selection]);
  useEffect(() => {
    if (problem) changes.current?.focus();
  }, [problem]);
  async function load() {
    setLoadingDraft(selection);
    const next = await fileDraft();
    if (latest.current !== selection) return;
    setLoadingDraft(undefined);
    if (!next.error) update(next.draft, true);
    setProblem(next.error);
  }
  return (
    <>
      <div
        className="lab-draft"
        role="group"
        aria-label="Draft changes"
        onBlur={(event) => {
          // The project's Select moves focus to a portalled listbox while open.
          if (
            event.relatedTarget?.id &&
            event.target.getAttribute("aria-controls") === event.relatedTarget.id
          )
            return;
          if (!event.currentTarget.contains(event.relatedTarget)) {
            setExpanded(false);
            setProblem("");
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setProblem("");
            setExpanded(false);
            changes.current?.focus();
          }
          if (event.key === "F6") {
            setProblem("");
            setExpanded(false);
          }
        }}
      >
        <Button
          icon={<Layers />}
          variant="ghost"
          ref={changes}
          aria-label="Customize"
          aria-description={
            count === 1
              ? "1 component in your draft"
              : (count || "No") + " components in your draft"
          }
          aria-expanded={expanded}
          onClick={() => {
            setExpanded(!expanded);
            setProblem("");
          }}
        >
          Customize
        </Button>
        {expanded && (
          <section aria-label="Applied changes" className="lab-changes" tabIndex={-1}>
            {families.map(
              (family) =>
                draft[family] && (
                  <div className="lab-row" key={family}>
                    <strong>{family}</strong>
                    {draft[family]?.version && <code>{versionLabel(draft[family].version)}</code>}
                    {draft[family]?.radius && <code>{draft[family].radius}</code>}
                    <Button
                      size="sm"
                      onClick={() => {
                        changes.current?.focus();
                        const next = { ...draft };
                        delete next[family];
                        update(next);
                      }}
                    >
                      Revert {family}
                    </Button>
                  </div>
                ),
            )}
            {!count && (
              <p>
                {experiments
                  ? "Select a component version or change a corner radius to start a draft."
                  : "Choose a radius in Button or Dialog to start a draft."}
              </p>
            )}
            {app && found.size > 0 && (
              <div className="lab-picker">
                {families.map((family) => (
                  <VersionChoice
                    key={family}
                    family={family}
                    value={draft[family]?.version ?? ""}
                    onChange={(version) => {
                      const next = { ...draft };
                      const radius = draft[family]?.radius;
                      if (version) next[family] = { ...draft[family], version };
                      else if (radius) next[family] = { radius };
                      else delete next[family];
                      update(next);
                    }}
                  />
                ))}
              </div>
            )}
            {experiments && (
              <p>
                Load <code>playground/draft.json</code> to replace this draft. Reset keeps your
                files.
              </p>
            )}
            {invalid.length > 0 && (
              <p role="alert">Check experiment paths in {invalid.join(", ")}.</p>
            )}
            {problem && <p role="alert">{problem}</p>}
            <div className="lab-row">
              {experiments && (
                <Button
                  variant="secondary"
                  disabled={loading}
                  reason="Loading draft"
                  onClick={() => {
                    void load();
                  }}
                >
                  Load file draft
                </Button>
              )}
              <Button
                variant="ghost"
                disabled={!count && !loading}
                reason="The draft is empty"
                onClick={() => update({}, true)}
              >
                Reset draft
              </Button>
            </div>
          </section>
        )}
      </div>
    </>
  );
}

function exampleAt(page: string) {
  return examples.find(({ id }) => page === "#lab/" + id || (page === "#lab" && id === "button"));
}

function Lab({ initial }: { initial: Awaited<ReturnType<typeof fileDraft>> }) {
  const [route, setRoute] = useState(location.hash);
  const [draft, setDraft] = useState<Draft>(initial.draft);
  // A named set is a view of the sample. Keep the editable draft independent.
  const [choice, setChoice] = useState<string | null>(readSet);
  const choose = useCallback((next: string | null) => {
    const url = new URL(location.href);
    if (next) url.searchParams.set("set", next);
    else url.searchParams.delete("set");
    history.replaceState(next === "" ? "lab-original" : null, "", url);
    setChoice(next);
  }, []);
  const [problem, setProblem] = useState(initial.error);
  const [reset, setReset] = useState(0);
  const [back, setBack] = useState("");
  const [open, setOpen] = useState(false);
  const [playground, setPlayground] = useState("");
  const [catalogueKey, setCatalogueKey] = useState(0);
  const app = route === appRoute || route === tenHosts;
  const { catalogue, retry } = useCatalogue(!app || Boolean(back));
  const page = app ? back : route;
  const selected = exampleAt(page);
  const isRecord = page.startsWith("#lab/record/");
  const editor = isRecord ? exampleAt(playground) : selected;
  const returnTo = playground || "#lab";
  const record = isRecord
    ? catalogue?.records.find((row) => page === "#lab/record/" + encodeURIComponent(row.key))
    : undefined;
  const host = page === "#lab/host-row";
  const title = selected?.title ?? (host ? "HostRow / Host actions" : record?.name);
  const shell = useRef<HTMLElement>(null);

  useEffect(() => {
    function navigate(event: Event) {
      // Let the component drawer close and restore focus before focusing the next heading.
      if (
        event.type === "popstate" &&
        !app &&
        location.hash !== appRoute &&
        location.hash !== tenHosts
      )
        return;
      if (location.hash === "#lab" || location.hash.startsWith("#lab/")) {
        if (exampleAt(route) || route === "#lab/host-row") setPlayground(route);
        if (location.hash !== appRoute && location.hash !== tenHosts) {
          if (new URL(location.href).searchParams.has("set")) choose(null);
          else setChoice(null);
        } else setChoice(readSet() ?? (history.state === "lab-original" ? "" : null));
        setRoute(location.hash);
      } else location.reload();
    }
    function find(event: KeyboardEvent) {
      if (
        event.key !== "/" ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.defaultPrevented ||
        event.isComposing ||
        shell.current?.hidden ||
        document.querySelector('[aria-modal="true"],[role="listbox"]') ||
        (event.target instanceof HTMLElement &&
          event.target.closest("input,textarea,[contenteditable]"))
      )
        return;
      event.preventDefault();
      if (wide.matches)
        shell.current?.querySelector<HTMLInputElement>("input[type=search]")?.select();
      else setOpen(true);
    }
    const wide = matchMedia("(min-width: 1120px)");
    const close = () => setOpen(false);
    window.addEventListener("keydown", find);
    // Back and Forward can change both the query and the hash without firing hashchange.
    window.addEventListener("popstate", navigate);
    window.addEventListener("hashchange", navigate);
    wide.addEventListener("change", close);
    return () => {
      window.removeEventListener("keydown", find);
      window.removeEventListener("popstate", navigate);
      window.removeEventListener("hashchange", navigate);
      wide.removeEventListener("change", close);
    };
  }, [app, choose, route]);
  useLayoutEffect(() => {
    document.title = app ? "App Preview" : (title ?? "Components") + " | Design Lab";
  }, [app, title]);
  useLayoutEffect(() => {
    if (!app) {
      shell.current?.scrollTo(0, 0);
      if (page === "#lab" && matchMedia("(min-width: 1120px)").matches)
        shell.current?.querySelector<HTMLInputElement>("input[type=search]")?.focus();
      else shell.current?.querySelector("h1")?.focus();
    }
  }, [app, page]);

  // Keep the focused change action mounted when only the sample frame switches.
  const changes = (
    <Changes
      key={app ? "workspace" : route}
      draft={draft}
      choice={choice}
      update={(next, replace) => {
        if (app) choose(null);
        setDraft(next);
        if (replace) setReset((revision) => revision + 1);
        setProblem("");
      }}
      app={app}
      problem={problem}
      setProblem={setProblem}
    />
  );
  return (
    <>
      <TooltipLayer />
      {app && (
        <Workspace
          studio={route === appRoute}
          switchSample={(studio) => {
            const next = studio ? appRoute : tenHosts;
            if (next === route) return;
            history.pushState(history.state, "", next);
            setRoute(next);
          }}
          draft={draft}
          back={back || "#lab"}
          choice={choice}
          choose={choose}
        >
          {changes}
        </Workspace>
      )}
      <main className="lab-shell" ref={shell} hidden={app}>
        <header className="lab-bar">
          <IconButton
            className="lab-menu"
            label="Components"
            icon={<PanelLeft />}
            aria-expanded={open}
            onClick={() => setOpen(true)}
          />
          <a className="lab-brand" href="#lab">
            <img alt="" src="/brand/tauminus-mark.svg" />
            Design Lab
          </a>
          <div className="lab-crumb">
            <FileCode />
            <code>{(selected?.key ?? (host ? hostStory.key : record?.key))?.split("#")[0]}</code>
          </div>
          {!app && changes}
          <a className="lab-launch" href={appRoute} onClick={() => setBack(route)}>
            <PaneLayout /> App Preview
          </a>
        </header>
        <Catalogue
          key={catalogueKey}
          catalogue={catalogue}
          returnTo={isRecord ? returnTo : undefined}
          onRetry={retry}
          route={page}
          open={open}
          onClose={() => setOpen(false)}
        />
        {!(app && !back) && !selected && (
          <div key={page} className="lab-message">
            <h1 tabIndex={-1}>
              {title ??
                (isRecord && !catalogue
                  ? catalogue === undefined
                    ? "Loading…"
                    : "Catalogue unavailable"
                  : "Unknown case")}
            </h1>
            {isRecord && (
              <a
                className="lab-return"
                href={returnTo}
                onClick={() => setCatalogueKey((key) => key + 1)}
              >
                <ArrowLeft /> Back to playground
              </a>
            )}
            {host ? (
              <>
                <h2>Find dev-box in the sample workspace</h2>
                <p>
                  On desktop, press F6 to leave the terminal. Tab to This computer in Hosts and
                  projects, then use Down to reach dev-box. Press Shift+F10 for its actions and
                  Escape to return focus to the host.
                </p>
                <p>
                  On a phone, open Hosts and choose More actions for dev-box. Find Add project… and
                  press Escape to return focus to the actions button. If a tooltip is visible,
                  Escape dismisses it first.
                </p>
                <p>HostRow is private to HostTree. The gallery menu is a separate example.</p>
                <a href={tenHosts} onClick={() => setBack(route)}>
                  Open ten-hosts workspace
                </a>
                <Evidence catalogue={catalogue} id={hostStory.key} />
              </>
            ) : record ? (
              <>
                <p>
                  Open the source and check the caller or parent before changing this component.
                </p>
                <Evidence catalogue={catalogue} id={record.key} />
              </>
            ) : isRecord && !catalogue ? (
              catalogue === null && <p role="status">Choose Retry in Components.</p>
            ) : (
              <>
                <p role="alert">This example is unavailable. It may have moved or been removed.</p>
                <a
                  href="#lab"
                  onClick={() => {
                    if (matchMedia("(max-width: 1119px)").matches) setOpen(true);
                  }}
                >
                  Back to search
                </a>
              </>
            )}
          </div>
        )}
        {editor && (
          <Activity mode={isRecord ? "hidden" : "visible"}>
            <Editor
              key={editor.id}
              example={editor}
              draft={draft}
              apply={setDraft}
              reset={reset}
              evidence={<Evidence catalogue={catalogue} id={editor.key} />}
            />
          </Activity>
        )}
      </main>
    </>
  );
}

export function mountLab(root: HTMLElement) {
  const hash = location.hash;
  if (hash.startsWith("#preview/")) {
    window.addEventListener("hashchange", () => location.reload());
    const frame: PreviewFrame | null = window.frameElement;
    const refresh = () => {
      display(frame?.versions ?? {});
    };
    window.addEventListener("lab-versions", refresh);
    refresh();
  }
  if (hash === "#preview/ten-hosts" || hash === "#preview/studio") {
    void mountWorkspace(root);
    return;
  }
  const example = examples.find(({ id }) => hash === "#preview/" + id);
  const view = createRoot(root);
  if (example) {
    // Replace the old control before a fast Tab can focus it and lose focus on unmount.
    let version = 0;
    const render = () => {
      const owner: (Element & { settings?: Settings }) | null = window.frameElement;
      const settings = owner?.settings ?? defaults(example.id);
      const html = document.documentElement;
      applyTheme(html, settings.theme);
      html.dataset["motion"] = settings.motion;
      html.dataset["density"] = settings.density;
      view.render(<Example key={version} id={example.id} settings={settings} />);
    };
    // Commit inspector changes before the next activation can reach a stale button.
    window.addEventListener("lab-update", () => flushSync(render));
    window.addEventListener("lab-reset", () => {
      version++;
      flushSync(render);
    });
    render();
  } else if (window !== window.top || hash.startsWith("#preview/"))
    view.render(
      <p role="alert">
        Preview unavailable.{" "}
        <a href="#lab" target="_top">
          Back to search
        </a>
      </p>,
    );
  else {
    const url = new URL(location.href);
    const load = experiments && url.searchParams.get("draft") === "file";
    if (load) {
      // Consume a handoff link once. Reload still starts with an empty draft.
      url.searchParams.delete("draft");
      history.replaceState(history.state, "", url);
    }
    if (load) {
      if (readSet()) {
        view.render(<Lab initial={{ draft: {}, error: "" }} />);
        return;
      }
      view.render(
        <p className="lab-message" role="status">
          Loading draft…
        </p>,
      );
      void fileDraft().then((initial) => view.render(<Lab initial={initial} />));
    } else view.render(<Lab initial={{ draft: {}, error: "" }} />);
  }
}
