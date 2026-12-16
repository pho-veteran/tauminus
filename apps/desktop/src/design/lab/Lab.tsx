// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { Button, TooltipLayer } from "../index.ts";
import { ArrowLeft, PaneLayout } from "../icons.tsx";
import { Catalogue, Evidence, useCatalogue } from "./Catalogue.tsx";
import type { Draft } from "./draft.ts";
import { Editor } from "./Editor.tsx";
import { Example, examples } from "./Example.tsx";
import { mountWorkspace, Workspace } from "./workspace.tsx";
import "./lab.css";
import "./preview.css";

const appRoute = "#lab/app/ten-hosts";
const titles = {
  "button-disabled": "Button / Unavailable",
  saving: "Spinner / Saving",
  dialog: "Dialog / Corner radius",
  "host-row": "HostRow / Host actions",
};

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
        <Button ref={changes} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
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
            {!count && <p>Choose a radius in the editor and apply it here.</p>}
            <p>Reloading clears the draft. Behaviour and layout changes are unavailable.</p>
          </section>
        )}
      </div>
      <Button
        variant="ghost"
        disabled={!count}
        reason="The draft is empty"
        onClick={() => update({})}
      >
        Reset draft
      </Button>
    </>
  );
}

function Lab() {
  const [route, setRoute] = useState(location.hash);
  const [draft, setDraft] = useState<Draft>({});
  const [back, setBack] = useState("#lab");
  const catalogue = useCatalogue();
  const heading = useRef<HTMLHeadingElement>(null);
  const example = examples.find((id) => route === "#lab/" + id);
  const selected = route === "#lab/host-row" ? "host-row" : example;
  useEffect(() => {
    const navigate = () => {
      if (location.hash === "#lab" || location.hash.startsWith("#lab/")) setRoute(location.hash);
      else location.reload();
    };
    window.addEventListener("hashchange", navigate);
    return () => window.removeEventListener("hashchange", navigate);
  }, []);
  useLayoutEffect(() => {
    if (route !== "#lab") heading.current?.focus();
    document.title =
      route === appRoute
        ? "App Preview"
        : selected
          ? titles[selected] + " | Design Lab"
          : "Design Lab";
  }, [route, selected]);

  const changes = <Changes key={route} draft={draft} update={setDraft} />;
  if (route === appRoute)
    return (
      <>
        <TooltipLayer />
        <Workspace back={back} draft={draft}>
          {changes}
        </Workspace>
      </>
    );
  return (
    <main className="lab-shell">
      <TooltipLayer />
      <header className="lab-bar">
        <a className="lab-brand" href="#lab">
          Design Lab
        </a>
        {selected && (
          <a href="#lab">
            <ArrowLeft />
            Search components
          </a>
        )}
        <a
          href="#lab/button-disabled"
          aria-current={selected === "button-disabled" ? "page" : undefined}
        >
          Button
        </a>
        <a href="#lab/saving" aria-current={selected === "saving" ? "page" : undefined}>
          Saving
        </a>
        <a href="#lab/dialog" aria-current={selected === "dialog" ? "page" : undefined}>
          Dialog
        </a>
        <a href="#lab/host-row" aria-current={selected === "host-row" ? "page" : undefined}>
          HostRow
        </a>
        {changes}
        <a
          className="lab-launch"
          href={appRoute}
          onClick={() => setBack(selected ? route : "#lab")}
        >
          <PaneLayout />
          App Preview
        </a>
      </header>
      <div className="lab-body" key={route}>
        {route === "#lab" ? (
          <Catalogue catalogue={catalogue} />
        ) : selected ? (
          <>
            <div className="lab-row">
              <h1 tabIndex={-1} ref={heading}>
                {titles[selected]}
              </h1>
              <Evidence catalogue={catalogue} id={selected} />
            </div>
            {example ? (
              <Editor key={example} id={example} draft={draft} apply={setDraft} />
            ) : (
              <section className="lab-message">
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
                <a href={appRoute} onClick={() => setBack(route)}>
                  Open ten-hosts workspace
                </a>
              </section>
            )}
          </>
        ) : (
          <section className="lab-message">
            <h1 tabIndex={-1} ref={heading}>
              Unknown case
            </h1>
            <p role="alert">This example is unavailable. It may have moved or been removed.</p>
            <a href="#lab">Back to search</a>
          </section>
        )}
      </div>
    </main>
  );
}

export function mountLab(root: HTMLElement) {
  const hash = location.hash;
  if (hash.startsWith("#preview/")) {
    window.addEventListener("hashchange", () => location.reload());
  }
  if (hash === "#preview/ten-hosts") {
    void mountWorkspace(root);
    return;
  }
  const example = examples.find((id) => hash === "#preview/" + id);
  const view = createRoot(root);
  if (example) {
    // Replace the old control before a fast Tab can focus it and lose focus on unmount.
    let version = 0;
    const render = () => view.render(<Example key={version++} id={example} />);
    window.addEventListener("lab-reset", () => flushSync(render));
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
