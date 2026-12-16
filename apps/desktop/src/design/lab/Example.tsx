// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { useLayoutEffect, useState } from "react";

import { applyTheme, type ThemePreference } from "@/app/theme.ts";
import { Button, Checkbox, Dialog, Field, Pill, TextInput, TooltipLayer } from "../index.ts";
import { Choice } from "./Choice.tsx";

export const examples = ["button-disabled", "saving", "dialog"] as const;
export type ExampleId = (typeof examples)[number];

function Display() {
  const [theme, setTheme] = useState<ThemePreference>("light");
  const [density, setDensity] = useState("default");
  const [motion, setMotion] = useState("system");
  const [width, setWidth] = useState("fit pane");
  const [pixels, setPixels] = useState(innerWidth);
  const [reduced, setReduced] = useState(matchMedia("(prefers-reduced-motion: reduce)").matches);
  useLayoutEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(media.matches);
    const measure = () => setPixels(innerWidth);
    media.addEventListener("change", update);
    window.addEventListener("resize", measure);
    return () => {
      media.removeEventListener("change", update);
      window.removeEventListener("resize", measure);
    };
  }, []);
  useLayoutEffect(() => {
    const root = document.documentElement;
    applyTheme(root, theme);
    root.dataset["density"] = density;
    root.dataset["motion"] = motion;
    window.frameElement?.setAttribute(
      "width",
      width === "fit pane" ? "100%" : (width.split(" ")[0] ?? ""),
    );
  }, [theme, density, motion, width]);

  return (
    <section className="lab-controls">
      <div className="lab-row lab-full">
        <h3>Display</h3>
        <span>
          {pixels} px, {reduced || motion === "reduced" ? "reduced" : "normal"} motion
        </span>
      </div>
      <Choice label="Theme" value={theme} values={["light", "dark"] as const} onChange={setTheme} />
      <Choice
        label="Density"
        value={density}
        values={["default", "compact", "comfortable"]}
        onChange={setDensity}
      />
      <Choice
        label="Width"
        value={width}
        values={["fit pane", "320 px", "390 px", "640 px"]}
        onChange={setWidth}
      />
      <Choice label="Motion" value={motion} values={["system", "reduced"]} onChange={setMotion} />
    </section>
  );
}

function Upload({ saving }: { saving: boolean }) {
  const [actions, setActions] = useState(0);
  const [busy, setBusy] = useState(saving);
  const [disabled, setDisabled] = useState(!saving);
  const [label, setLabel] = useState(saving ? "Saving" : "Upload");
  const [reason, setReason] = useState("Connect the host first");
  const effectiveReason = reason.trim() || "Connect the host first";
  const [variant, setVariant] = useState<"primary" | "secondary" | "danger" | "ghost">(
    saving ? "primary" : "secondary",
  );
  const [size, setSize] = useState<"sm" | "md">("md");
  return (
    <>
      <div className="lab-stage">
        <Button
          variant={variant}
          size={size}
          disabled={disabled}
          busy={busy}
          reason={effectiveReason}
          onClick={() => setActions((n) => n + 1)}
        >
          {label.trim() || "Upload"}
        </Button>
        {saving && <Pill tone="busy">Saving</Pill>}
        <output aria-label="Actions">
          <span aria-hidden="true">Actions </span>
          {actions}
        </output>
        {disabled && (
          <p className="lab-reason" aria-hidden="true">
            {effectiveReason}
          </p>
        )}
      </div>
      {saving ? (
        <p className="lab-note">Button and Pill each render Spinner while saving.</p>
      ) : (
        <section className="lab-controls">
          <div className="lab-row lab-full">
            <h3>Example state</h3>
            <Checkbox
              label="Disabled"
              checked={disabled}
              onChange={(e) => setDisabled(e.target.checked)}
            />
            <Checkbox label="Busy" checked={busy} onChange={(e) => setBusy(e.target.checked)} />
          </div>
          <Field label="Label">
            {(p) => (
              <TextInput
                {...p}
                value={label}
                placeholder="Upload"
                onChange={(e) => setLabel(e.target.value)}
              />
            )}
          </Field>
          <Field label="Reason">
            {(p) => (
              <TextInput
                {...p}
                value={reason}
                placeholder="Connect the host first"
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          <Choice
            label="Variant"
            value={variant}
            values={["primary", "secondary", "danger", "ghost"] as const}
            onChange={setVariant}
          />
          <Choice label="Size" value={size} values={["md", "sm"] as const} onChange={setSize} />
        </section>
      )}
    </>
  );
}

function DialogExample() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="lab-stage">
        <Button onClick={() => setOpen(true)}>Open dialog</Button>
      </div>
      <p className="lab-note">
        Below 640 × 560 px the dialog fills the frame and keeps square corners.
      </p>
      {open && (
        <Dialog
          title="Sample dialog"
          onClose={() => setOpen(false)}
          footer={<Button onClick={() => setOpen(false)}>Done</Button>}
        >
          <Field label="Sample name">{(p) => <TextInput {...p} />}</Field>
        </Dialog>
      )}
    </>
  );
}

export function Example({ id }: { id: ExampleId }) {
  return (
    <main className="lab-example">
      <TooltipLayer />
      {id === "dialog" ? <DialogExample /> : <Upload saving={id === "saving"} />}
      <Display />
    </main>
  );
}
