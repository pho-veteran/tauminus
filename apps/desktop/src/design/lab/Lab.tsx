// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { applyTheme } from "@/app/theme.ts";
import { Button, IconButton, TooltipLayer } from "../index.ts";
import { FileCode, Layers, PanelLeft, PaneLayout } from "../icons.tsx";
import { Catalogue, Evidence, hostStory, useCatalogue } from "./Catalogue.tsx";
import type { Draft } from "./draft.ts";
import { Editor } from "./Editor.tsx";
import { defaults, Example, examples, type Settings } from "./Example.tsx";
import { mountWorkspace, Workspace } from "./workspace.tsx";
import "./lab.css";
import "./preview.css";

const appRoute = "#lab/app/studio";
const tenHosts = "#lab/app/ten-hosts";

function Changes({ draft, update }: { draft: Draft; update: (next: Draft) => void }) {
  const [expanded, setExpanded] = useState(false);
  const changes = useRef<HTMLButtonElement>(null);
  const count = Object.keys(draft).length;
  return (
    <>
      <div
        className="lab-draft"
        role="group"
        aria-label="Draft changes"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setExpanded(false);
            changes.current?.focus();
          }
          if (event.key === "F6") setExpanded(false);
        }}
      >
        <Button
          icon={<Layers />}
          variant="ghost"
          ref={changes}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          Changes ({count})
        </Button>
        {expanded && (
          <section aria-label="Applied changes" className="lab-changes" tabIndex={-1}>
            {(["Button", "Dialog"] as const).map(
              (family) =>
                draft[family] && (
                  <div className="lab-row" key={family}>
                    <span>{family} corner radius</span>
                    <code>{draft[family]}</code>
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
            {!count && <p>Choose a radius in Button or Dialog to start a draft.</p>}
            <p>Only corner radii carry over. Reloading clears the draft.</p>
            <Button
              variant="ghost"
              disabled={!count}
              reason="The draft is empty"
              onClick={() => update({})}
            >
              Reset draft
            </Button>
          </section>
        )}
      </div>
    </>
  );
}

function Lab() {
  const [route, setRoute] = useState(location.hash);
  const [draft, setDraft] = useState<Draft>({});
  const [back, setBack] = useState("");
  const [open, setOpen] = useState(false);
  const { catalogue, retry } = useCatalogue();
  const app = route === appRoute || route === tenHosts;
  const page = app ? back : route;
  const selected = examples.find(
    ({ id }) => page === "#lab/" + id || (page === "#lab" && id === "button"),
  );
  const isRecord = page.startsWith("#lab/record/");
  const record = isRecord
    ? catalogue?.records.find((row) => page === "#lab/record/" + encodeURIComponent(row.key))
    : undefined;
  const host = page === "#lab/host-row";
  const title = selected?.title ?? (host ? "HostRow / Host actions" : record?.name);
  const shell = useRef<HTMLElement>(null);

  useEffect(() => {
    function navigate() {
      if (location.hash === "#lab" || location.hash.startsWith("#lab/")) {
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
    window.addEventListener("hashchange", navigate);
    wide.addEventListener("change", close);
    return () => {
      window.removeEventListener("keydown", find);
      window.removeEventListener("hashchange", navigate);
      wide.removeEventListener("change", close);
    };
  }, []);
  useLayoutEffect(() => {
    document.title = app ? "App Preview" : (title ?? "Components") + " | Design Lab";
  }, [app, title]);
  useLayoutEffect(() => {
    if (!app) {
      if (page === "#lab" && matchMedia("(min-width: 1120px)").matches)
        shell.current?.querySelector<HTMLInputElement>("input[type=search]")?.focus();
      else shell.current?.querySelector("h1")?.focus();
    }
  }, [app, page]);

  // Keep the focused change action mounted when only the sample frame switches.
  const changes = <Changes key={app ? "workspace" : route} draft={draft} update={setDraft} />;
  return (
    <>
      <TooltipLayer />
      {app && (
        <Workspace studio={route === appRoute} draft={draft} back={back || "#lab"}>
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
          catalogue={catalogue}
          onRetry={retry}
          route={page}
          open={open}
          onClose={() => setOpen(false)}
        />
        {app && !back ? null : selected ? (
          <Editor
            key={selected.id}
            example={selected}
            draft={draft}
            apply={setDraft}
            evidence={<Evidence catalogue={catalogue} id={selected.key} />}
          />
        ) : (
          <div key={page} className="lab-message">
            <h1 tabIndex={-1}>
              {title ??
                (isRecord && !catalogue
                  ? catalogue === undefined
                    ? "Loading…"
                    : "Catalogue unavailable"
                  : "Unknown case")}
            </h1>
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
      </main>
    </>
  );
}

export function mountLab(root: HTMLElement) {
  const hash = location.hash;
  if (hash.startsWith("#preview/")) {
    window.addEventListener("hashchange", () => location.reload());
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
  else view.render(<Lab />);
}
