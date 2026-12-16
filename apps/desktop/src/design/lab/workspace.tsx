// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { Button } from "../index.ts";
import { ArrowLeft } from "../icons.tsx";
import { setAppearance, type Draft } from "./draft.ts";

function sampleStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value);
    },
    removeItem: (key) => {
      values.delete(key);
    },
    clear: () => values.clear(),
  };
}

function Instructions() {
  return (
    <section className="lab-message">
      <h1>Start App Preview with sample data</h1>
      <p>
        Run <code>pnpm --filter @tauminus/desktop dev:e2e</code> and open{" "}
        <code>
          /design-gallery.html#lab/app/{location.hash.endsWith("/studio") ? "studio" : "ten-hosts"}
        </code>{" "}
        on that server.
      </p>
      <a href="#lab" target="_top">
        Back to components
      </a>
    </section>
  );
}

export async function mountWorkspace(root: HTMLElement) {
  if (import.meta.env.MODE !== "e2e") {
    createRoot(root).render(<Instructions />);
    return;
  }
  try {
    // The fake clients read both stores during module initialization.
    for (const name of ["localStorage", "sessionStorage"]) {
      Object.defineProperty(window, name, { value: sampleStorage() });
    }
    const { TEN_HOSTS } = await import("../../../e2e/fixtures/data.ts");
    if (!TEN_HOSTS?.hosts.some((host) => host.id === "dev-box"))
      throw new Error("Missing sample hosts");
    if (location.hash === "#preview/studio") {
      const { prepareStudio } = await import("../../../e2e/fixtures/studio.ts");
      await prepareStudio();
    } else globalThis.tauminusSeed = TEN_HOSTS;
    await import("../../main.tsx");
  } catch {
    createRoot(root).render(
      <section className="lab-message">
        <p role="alert">Could not load the sample workspace.</p>
        <p>Check that the e2e server and the sample fixtures are available, then retry.</p>
        <Button onClick={() => location.reload()}>Retry</Button>
      </section>,
    );
  }
}

export function Workspace({
  studio,
  draft,
  back,
  children,
}: {
  studio: boolean;
  draft: Draft;
  back: string;
  children: React.ReactNode;
}) {
  const [preview, setPreview] = useState(true);
  const frame = useRef<HTMLIFrameElement>(null);
  const original = useRef<HTMLButtonElement>(null);
  const previous = useRef<HTMLElement | null>(null);

  function apply() {
    const doc = frame.current?.contentDocument;
    if (doc) setAppearance(doc, preview ? draft : {});
  }

  const resume = useCallback(() => {
    if (previous.current?.isConnected) previous.current.focus();
    else frame.current?.contentWindow?.focus();
  }, []);

  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (doc) setAppearance(doc, preview ? draft : {});
  }, [preview, draft]);

  useEffect(() => {
    const returnKey = (e: KeyboardEvent) => {
      if (e.key === "F6") {
        e.preventDefault();
        resume();
      }
    };
    window.addEventListener("keydown", returnKey);
    original.current?.focus();
    return () => window.removeEventListener("keydown", returnKey);
  }, [resume]);

  if (import.meta.env.MODE !== "e2e") return <Instructions />;
  return (
    <main className="lab-workspace">
      <header className="lab-bar">
        <a href={back} aria-label="Back to components">
          <ArrowLeft />
          <span>Back to components</span>
        </a>
        <strong>Sample data</strong>
        <div className="lab-toggle" role="group" aria-label="Sample workspace">
          <Button
            aria-pressed={studio}
            onClick={() => {
              location.hash = "#lab/app/studio";
            }}
          >
            Studio
          </Button>
          <Button
            aria-pressed={!studio}
            onClick={() => {
              location.hash = "#lab/app/ten-hosts";
            }}
          >
            Ten hosts
          </Button>
        </div>
        <div className="lab-toggle" role="group" aria-label="Appearance">
          <Button ref={original} aria-pressed={!preview} onClick={() => setPreview(false)}>
            Original
          </Button>
          <Button aria-pressed={preview} onClick={() => setPreview(true)}>
            Preview
          </Button>
        </div>
        {children}
        <Button variant="ghost" kbd="F6" aria-label="Return to workspace" onClick={resume}>
          Return to workspace
        </Button>
      </header>
      {/* oxlint-disable-next-line react/iframe-missing-sandbox -- The local e2e entry needs scripts and same-origin focus and style access. */}
      <iframe
        ref={frame}
        className="lab-app"
        title="App Preview"
        key={studio ? "studio" : "ten-hosts"}
        src={
          studio ? "/design-gallery.html#preview/studio" : "/design-gallery.html#preview/ten-hosts"
        }
        onLoad={() => {
          apply();
          const doc = frame.current?.contentDocument;
          previous.current = null;
          doc?.addEventListener("focusin", () => {
            previous.current = doc.querySelector<HTMLElement>(":focus");
          });
          frame.current?.contentWindow?.addEventListener(
            "keydown",
            (e) => {
              if (e.key === "F6") {
                e.preventDefault();
                e.stopPropagation();
                original.current?.focus();
              }
            },
            true,
          );
        }}
      />
    </main>
  );
}
