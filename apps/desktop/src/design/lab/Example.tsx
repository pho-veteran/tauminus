// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState } from "react";
import type { ThemePreference } from "@/app/theme.ts";
import { Button, Dialog, Field, Pill, TextInput, TooltipLayer } from "../index.ts";
import { Upload } from "../icons.tsx";
import { stories, Story, type StoryOptions } from "./Stories.tsx";

export const examples = [
  { id: "button", title: "Button", group: "Actions", key: "design/Button.tsx#Button" },
  ...stories,
  { id: "dialog", title: "Dialog", group: "Feedback", key: "design/Dialog.tsx#Dialog" },
  {
    id: "button-disabled",
    title: "Unavailable action",
    group: "Scenarios",
    key: "design/Button.tsx#Button",
  },
  { id: "saving", title: "Saving", group: "Scenarios", key: "design/Button.tsx#Spinner" },
] as const;
type ExampleId = (typeof examples)[number]["id"];

export interface Settings {
  theme: ThemePreference;
  density: string;
  motion: string;
  width: string;
  label: string;
  disabled: boolean;
  busy: boolean;
  reason: string;
  variant: "primary" | "secondary" | "danger" | "ghost";
  size: "md" | "sm";
  icon: boolean;
  options: StoryOptions;
}

export function defaults(id: ExampleId): Settings {
  return {
    theme: "light",
    density: "default",
    motion: "system",
    width: "fit pane",
    label: "Upload",
    disabled: id === "button-disabled",
    busy: false,
    reason: "Connect the host first",
    variant: id === "button-disabled" ? "secondary" : "primary",
    size: "md",
    icon: id === "button",
    options: {},
  };
}

// The frame may finish importing the gallery after the inspector's first edit.
export type LabFrame = HTMLIFrameElement & { settings?: Settings };

function ButtonExample({ settings }: { settings: Settings }) {
  const [actions, setActions] = useState(0);
  const { label, disabled, busy, icon, reason, variant, size } = settings;
  const explanation = reason.trim() || "Connect the host first";
  return (
    <>
      <Button
        variant={variant}
        size={size}
        disabled={disabled}
        busy={busy}
        icon={icon && <Upload />}
        reason={explanation}
        onClick={() => setActions((n) => n + 1)}
      >
        {label.trim() || "Upload"}
      </Button>
      {disabled && (
        <p className="lab-reason" aria-hidden="true">
          {explanation}
        </p>
      )}
      <output aria-label="Actions">
        <span aria-hidden="true">Actions </span>
        {actions}
      </output>
    </>
  );
}

function DialogExample() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open dialog</Button>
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

export function Example({ id, settings }: { id: ExampleId; settings: Settings }) {
  return (
    <main className="lab-example">
      <TooltipLayer />
      <div className={"lab-stage lab-" + id}>
        {id === "dialog" ? (
          <DialogExample />
        ) : id === "saving" ? (
          <>
            <Button variant="primary" busy>
              Saving
            </Button>
            <Pill tone="busy">Saving</Pill>
          </>
        ) : id === "button" || id === "button-disabled" ? (
          <ButtonExample settings={settings} />
        ) : (
          <Story id={id} options={settings.options} />
        )}
      </div>
    </main>
  );
}
