// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";
import { Button } from "../index.ts";
import { Undo } from "../icons.tsx";
import { Choice } from "./Choice.tsx";
import { radii, setAppearance, type Draft, type Family, type Radius } from "./draft.ts";
import type { ExampleId } from "./Example.tsx";

function Pane({
  id,
  side,
  appearance,
  onReset,
}: {
  id: ExampleId;
  side: "Left" | "Right";
  appearance: Draft;
  onReset?: (() => void) | undefined;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (doc) setAppearance(doc, appearance);
  }, [appearance]);
  return (
    <section className="lab-pane">
      <div className="lab-row">
        <Button
          variant="ghost"
          icon={<Undo />}
          onClick={() => {
            onReset?.();
            setVersion((n) => n + 1);
          }}
        >
          Reset {side.toLowerCase()}
        </Button>
        <h2 tabIndex={-1}>{side}</h2>
      </div>
      {/* oxlint-disable-next-line react/iframe-missing-sandbox -- Fixed gallery routes run trusted React and need same-origin style access. */}
      <iframe
        ref={frame}
        key={version}
        title={`${side} preview`}
        src={"/design-gallery.html#preview/" + id}
        onLoad={(e) => {
          const doc = e.currentTarget.contentDocument;
          if (doc) setAppearance(doc, appearance);
        }}
      />
    </section>
  );
}

export function Editor({
  id,
  draft,
  apply,
}: {
  id: ExampleId;
  draft: Draft;
  apply: (draft: Draft) => void;
}) {
  const family: Family = id === "dialog" ? "Dialog" : "Button";
  const baseline = family === "Dialog" ? "--tm-radius-lg" : "--tm-radius";
  const [choice, setChoice] = useState<Radius | undefined>();
  const radius = choice ?? draft[family] ?? baseline;
  const edit = id !== "saving";
  const right = edit && radius !== baseline ? { [family]: radius } : {};
  function reset() {
    setChoice(undefined);
    const next = { ...draft };
    delete next[family];
    apply(next);
  }
  return (
    <>
      <div className={"lab-panes lab-" + id}>
        <Pane id={id} side="Left" appearance={{}} />
        <Pane id={id} side="Right" appearance={right} onReset={edit ? reset : undefined} />
      </div>
      {edit && (
        <section className="lab-appearance">
          <div>
            <h2>Appearance</h2>
            <p>Try a radius on the right. Only appearance carries over to the app.</p>
            <p>
              {family === "Button"
                ? "Affects .tm-btn, including toolbar, tunnel and prompt buttons. Icon buttons keep their shape."
                : "Affects .tm-dialog, including Add host, settings and palettes. Full-screen dialogs stay square."}
            </p>
          </div>
          <Choice
            label={family + " corner radius"}
            value={radius}
            values={radii}
            onChange={setChoice}
          />
          <Button
            variant="primary"
            onClick={() => {
              if (radius === baseline) reset();
              else {
                apply({ ...draft, [family]: radius });
                setChoice(undefined);
              }
            }}
          >
            Apply to app preview
          </Button>
        </section>
      )}
    </>
  );
}
