// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { useLayoutEffect, useRef, useState } from "react";
import { Button, Checkbox, Field, IconButton, TextInput } from "../index.ts";
import { Eye, Preferences, SourceView, SplitPane, Undo } from "../icons.tsx";
import { Choice, VersionChoice } from "./Choice.tsx";
import { radii, setAppearance, type Draft, type Edit } from "./draft.ts";
import { defaults, type examples, type LabFrame, type Settings } from "./Example.tsx";
import { useVersions, isFamily, versionLabel } from "./versions.ts";
import { StoryControls } from "./Stories.tsx";

type Side = "Left" | "Right";

function Pane({
  id,
  side,
  settings,
  appearance,
  report,
  reset,
  active,
  compare,
  select,
}: {
  id: string;
  side: Side;
  settings: Settings;
  appearance: Draft;
  report: ((message: string) => void) | undefined;
  reset: () => void;
  active: boolean;
  compare: boolean;
  select: () => void;
}) {
  const frame = useRef<LabFrame>(null);
  const [pixels, setPixels] = useState(0);
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(() => setPixels(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    element.settings = settings;
    if (element.contentDocument) setAppearance(element.contentDocument, appearance, report);
    element.contentWindow?.dispatchEvent(new Event("lab-update"));
  }, [settings, appearance, report]);
  useLayoutEffect(() => {
    if (compare && active && (id === "dialog" || id === "select")) {
      const canvas = frame.current?.closest(".lab-canvas");
      const pane = frame.current?.closest(".lab-pane");
      if (canvas && pane && canvas.scrollHeight > canvas.clientHeight) {
        const top = canvas.querySelector(".lab-heading")?.getBoundingClientRect().bottom ?? 0;
        canvas.scrollTop += pane.getBoundingClientRect().top - top;
      }
    }
  }, [active, compare, id]);
  const name = side.toLowerCase();
  return (
    <section
      aria-label={side + " pane"}
      className="lab-pane"
      data-active={active}
      hidden={!compare && side === "Left"}
    >
      <div className="lab-pane-bar">
        {compare && (
          <Button variant="ghost" size="sm" aria-pressed={active} onClick={select}>
            Edit {name}
          </Button>
        )}
        {compare && (
          <span className="lab-version">
            {versionLabel(Object.values(appearance)[0]?.version || "Original")}
          </span>
        )}
        <span className="lab-size">{pixels} px</span>
        <IconButton
          label={"Reset " + name}
          icon={<Undo />}
          data-tip={
            side === "Right" && Object.keys(appearance).length
              ? "Reset right and restore the original appearance"
              : undefined
          }
          onClick={() => {
            reset();
            frame.current?.contentWindow?.dispatchEvent(new Event("lab-reset"));
          }}
        />
      </div>
      {/* oxlint-disable-next-line react/iframe-missing-sandbox -- Trusted gallery documents share the inspector's settings and focus. */}
      <iframe
        ref={frame}
        title={`${side} preview`}
        src={"/design-gallery.html#preview/" + id}
        width={settings.width === "fit pane" ? "100%" : parseInt(settings.width, 10)}
        onLoad={(e) => {
          const doc = e.currentTarget.contentDocument;
          if (!doc) return;
          setAppearance(doc, appearance, report);
          doc.addEventListener("pointerdown", select);
          doc.addEventListener("focusin", select);
        }}
      />
    </section>
  );
}

const variants = ["primary", "secondary", "danger", "ghost"] as const;
function ButtonControls({
  value,
  change,
}: {
  value: Settings;
  change: (patch: Partial<Settings>) => void;
}) {
  return (
    <>
      <Field label="Label" className="lab-full">
        {(props) => (
          <TextInput
            {...props}
            value={value.label}
            placeholder="Upload"
            onChange={(e) => change({ label: e.target.value })}
          />
        )}
      </Field>
      <Choice
        label="Size"
        value={value.size}
        values={["md", "sm"] as const}
        onChange={(size) => change({ size })}
      />
      <Checkbox
        label="Icon"
        checked={value.icon}
        onChange={(e) => change({ icon: e.target.checked })}
      />
      <div className="lab-row lab-full">
        <Checkbox
          label="Disabled"
          checked={value.disabled}
          onChange={(e) => change({ disabled: e.target.checked })}
        />
        <Checkbox
          label="Busy"
          checked={value.busy}
          onChange={(e) => change({ busy: e.target.checked })}
        />
      </div>
      {value.disabled && (
        <Field label="Reason" className="lab-full">
          {(props) => (
            <TextInput
              {...props}
              value={value.reason}
              placeholder="Connect the host first"
              onChange={(e) => change({ reason: e.target.value })}
            />
          )}
        </Field>
      )}
    </>
  );
}

export function Editor({
  example,
  draft,
  reset,
  apply,
  evidence,
}: {
  example: (typeof examples)[number];
  draft: Draft;
  reset: number;
  apply: (draft: Draft) => void;
  evidence: React.ReactNode;
}) {
  const { id, title } = example;
  const button = id === "button" || id === "button-disabled";
  const [compare, setCompare] = useState(id === "button-disabled" || id === "saving");
  const [notice, setNotice] = useState("");
  const [target, setTarget] = useState<Side>("Right");
  const [showEvidence, setShowEvidence] = useState(false);
  const [panes, setPanes] = useState(() => ({ Left: defaults(id), Right: defaults(id) }));
  const side = compare ? target : "Right";
  const value = panes[side];
  const change = (patch: Partial<Settings>) =>
    setPanes({ ...panes, [side]: { ...value, ...patch } });
  const key = button ? "Button" : (example.key.split("#")[1] ?? "");
  const family = isFamily(key) ? key : undefined;
  const { found } = useVersions();
  const versions = family && found.get(family);
  const baseline = family === "Dialog" ? "--tm-radius-lg" : "--tm-radius";
  const applied = family ? draft[family] : undefined;
  const [choice, setChoice] = useState<{ base: Edit | undefined; reset: number; edit: Edit }>();
  const current =
    choice && choice.reset === reset && choice.base === applied ? choice.edit : applied;
  function tryEdit(edit: Edit) {
    setChoice({ base: applied, reset, edit: { ...current, ...edit } });
  }
  const radius = current?.radius ?? baseline;
  const version = current?.version ?? "";
  const edit = button || id === "dialog";
  const dirty = radius !== (applied?.radius ?? baseline) || version !== (applied?.version ?? "");
  const right: Draft = family && current ? { [family]: current } : {};
  function save(next?: Edit) {
    if (!family) return;
    const updated = { ...draft };
    if (!next?.version && (!next?.radius || next.radius === baseline)) delete updated[family];
    else
      updated[family] = {
        ...(next.radius && next.radius !== baseline && { radius: next.radius }),
        ...(next.version && { version: next.version }),
      };
    apply(updated);
    setChoice(undefined);
  }

  return (
    <>
      <section className={"lab-canvas lab-" + id}>
        <header className="lab-heading">
          <h1 tabIndex={-1}>{title}</h1>
          <div className="lab-toggle" role="group" aria-label="View">
            <Button icon={<Eye />} aria-pressed={!compare} onClick={() => setCompare(false)}>
              Preview
            </Button>
            <Button icon={<SplitPane />} aria-pressed={compare} onClick={() => setCompare(true)}>
              Compare
            </Button>
          </div>
        </header>
        <div className="lab-panes" data-compare={compare}>
          {(["Left", "Right"] as const).map((name) => (
            <Pane
              key={name}
              side={name}
              id={id}
              active={side === name}
              compare={compare}
              select={() => setTarget(name)}
              settings={panes[name]}
              appearance={name === "Right" ? right : {}}
              report={name === "Right" ? setNotice : undefined}
              reset={() => {
                setPanes({ ...panes, [name]: defaults(id) });
                if (name === "Right") save();
              }}
            />
          ))}
        </div>
        {button && (
          <section className="lab-variants" aria-label="Button variants">
            <h2>Variants</h2>
            <div>
              {variants.map((variant) => (
                <Button
                  key={variant}
                  variant={variant}
                  aria-pressed={value.variant === variant}
                  onClick={() => change({ variant })}
                >
                  {variant.charAt(0).toUpperCase() + variant.slice(1)}
                </Button>
              ))}
            </div>
          </section>
        )}
        {id === "dialog" && (
          <p className="lab-note">
            Below 640 × 560 px the dialog fills the frame and keeps square corners.
          </p>
        )}
        {id === "saving" && (
          <p className="lab-note">
            Button and Pill keep their labels when reduced motion replaces the spinner with three
            dots.
          </p>
        )}
      </section>
      <aside className="lab-inspector" aria-label="Inspector">
        <div className="lab-tabs">
          <Button
            icon={<Preferences />}
            variant="ghost"
            aria-pressed={!showEvidence}
            onClick={() => setShowEvidence(false)}
          >
            Properties
          </Button>
          <Button
            icon={<SourceView />}
            variant="ghost"
            aria-pressed={showEvidence}
            onClick={() => setShowEvidence(true)}
          >
            Evidence
          </Button>
        </div>
        {showEvidence ? (
          evidence
        ) : (
          <div className="lab-properties">
            {compare && (
              <div className="lab-toggle" role="group" aria-label="Edit preview">
                {(["Left", "Right"] as const).map((name) => (
                  <Button key={name} aria-pressed={side === name} onClick={() => setTarget(name)}>
                    {name}
                  </Button>
                ))}
              </div>
            )}
            {family && (edit || versions || version) && (
              <section className="lab-appearance">
                <h2>Appearance</h2>
                {side === "Left" ? (
                  <p>Left keeps the original component. Select Right to try changes.</p>
                ) : (
                  <>
                    <VersionChoice
                      family={family}
                      value={version}
                      onChange={(option) => tryEdit({ version: option })}
                    />
                    {edit && (
                      <Choice
                        label={family + " corner radius"}
                        value={radius}
                        values={radii}
                        onChange={(option) => tryEdit({ radius: option })}
                      />
                    )}
                    {notice && (
                      <p role={notice.startsWith("Loading") ? "status" : "alert"}>{notice}</p>
                    )}
                    <p role="status">
                      {dirty ? "Unapplied. " : ""}App Preview uses{" "}
                      <code>{applied?.version ? versionLabel(applied.version) : "Original"}</code>
                      {edit && (
                        <>
                          {" "}
                          with <code>{applied?.radius ?? baseline}</code>
                        </>
                      )}
                      {applied && ". Reset right removes this change."}
                    </p>
                    <Button
                      variant="primary"
                      disabled={
                        Boolean(notice) || !dirty || Boolean(version && !versions?.has(version))
                      }
                      reason={
                        notice ||
                        (version && !versions?.has(version)
                          ? "Choose an available version"
                          : edit
                            ? "Choose a different version or radius first"
                            : "Choose a different version first")
                      }
                      onClick={() => save(current)}
                    >
                      Apply to app preview
                    </Button>
                    {edit && (
                      <p>
                        {button
                          ? "Changes toolbar, tunnel and prompt buttons. Icon buttons keep their shape."
                          : "Changes Add host, settings and palettes. Full-screen dialogs stay square."}
                      </p>
                    )}
                  </>
                )}
              </section>
            )}
            {id !== "dialog" && id !== "saving" && (
              <section className="lab-controls">
                <h2 className="lab-full">Example state</h2>
                {button ? (
                  <ButtonControls value={value} change={change} />
                ) : (
                  <StoryControls
                    id={id}
                    options={value.options}
                    change={(options) => change({ options })}
                  />
                )}
              </section>
            )}
            <section className="lab-controls">
              <h2 className="lab-full">Display</h2>
              <Choice
                label="Theme"
                value={value.theme}
                values={["light", "dark", "system"] as const}
                onChange={(theme) => change({ theme })}
              />
              <Choice
                label="Density"
                value={value.density}
                values={["default", "compact", "comfortable"]}
                onChange={(density) => change({ density })}
              />
              <Choice
                label="Width"
                value={value.width}
                values={["fit pane", "320 px", "390 px", "640 px"]}
                onChange={(width) => change({ width })}
              />
              <Choice
                label="Motion"
                value={value.motion}
                values={["system", "reduced"]}
                onChange={(motion) => change({ motion })}
              />
            </section>
          </div>
        )}
      </aside>
    </>
  );
}
