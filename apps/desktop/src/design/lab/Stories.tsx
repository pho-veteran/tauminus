// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { useId, useState } from "react";

import { Textarea } from "../Field.tsx";
import { Star } from "../icons.tsx";
import {
  Checkbox,
  Field,
  IconButton,
  Pill,
  Radio,
  RadioGroup,
  Select,
  Switch,
  TextInput,
} from "../index.ts";
import type { PillTone } from "../Pill.tsx";
import { Choice } from "./Choice.tsx";

export const stories = [
  { id: "text-input", title: "Text input", group: "Inputs", key: "design/Field.tsx#TextInput" },
  { id: "textarea", title: "Textarea", group: "Inputs", key: "design/Field.tsx#Textarea" },
  { id: "select", title: "Select", group: "Inputs", key: "design/Select.tsx#Select" },
  { id: "checkbox", title: "Checkbox", group: "Inputs", key: "design/Controls.tsx#Checkbox" },
  { id: "switch", title: "Switch", group: "Inputs", key: "design/Controls.tsx#Switch" },
  {
    id: "radio-group",
    title: "Radio group",
    group: "Inputs",
    key: "design/Controls.tsx#RadioGroup",
  },
  { id: "field", title: "Field", group: "Inputs", key: "design/Field.tsx#Field" },
  {
    id: "icon-button",
    title: "Icon button",
    group: "Actions",
    key: "design/Button.tsx#IconButton",
  },
  { id: "pill", title: "Pill", group: "Feedback", key: "design/Pill.tsx#Pill" },
] as const;

export type StoryOptions = {
  disabled?: boolean;
  reason?: string;
  label?: string;
  placeholder?: string;
  error?: string;
  tone?: PillTone;
};

type StoryProps = { id: string; options: StoryOptions };

const labels: Record<string, string> = {
  checkbox: "Restore tabs on startup",
  switch: "Show hidden files",
  field: "Host name",
  "icon-button": "Favourite host",
  pill: "Connected",
};
const address = "build.example.com";

export function StoryControls({
  id,
  options,
  change,
}: StoryProps & { change: (next: StoryOptions) => void }) {
  if (!stories.some((story) => story.id === id)) return null;

  function text(key: "label" | "placeholder" | "error" | "reason", name: string, fallback = "") {
    return (
      <Field label={name} className={id === "pill" ? "" : "lab-full"}>
        {(control) => (
          <TextInput
            {...control}
            value={options[key] ?? fallback}
            onChange={(e) => change({ ...options, [key]: e.target.value })}
          />
        )}
      </Field>
    );
  }

  const input = id === "text-input" || id === "textarea";
  return (
    <>
      {labels[id] && text("label", "Label", labels[id])}
      {input && text("placeholder", "Placeholder", id === "text-input" ? address : "")}
      {id === "field" && text("error", "Error")}
      {id === "pill" ? (
        <Choice
          label="Tone"
          value={options.tone ?? "ok"}
          values={["neutral", "ok", "warn", "err", "prod", "busy"] as const}
          onChange={(tone) => change({ ...options, tone })}
        />
      ) : (
        <Checkbox
          className="lab-full"
          label="Disabled"
          checked={options.disabled ?? false}
          onChange={(e) => change({ ...options, disabled: e.target.checked })}
        />
      )}
      {options.disabled && !input && id !== "field" && id !== "pill" && text("reason", "Reason")}
    </>
  );
}

export function Story({ id, options }: StoryProps) {
  const [shell, setShell] = useState("bash");
  const [showHidden, setShowHidden] = useState(false);
  const [favourite, setFavourite] = useState(false);
  const target = useId();
  const label = options.label?.trim() || labels[id] || "";
  const disabled = options.disabled ?? false;
  const availability = { disabled, reason: options.reason?.trim() ?? "" };

  switch (id) {
    case "text-input":
      return (
        <TextInput
          aria-label="Host address"
          placeholder={options.placeholder ?? address}
          disabled={disabled}
        />
      );
    case "textarea":
      return (
        <Textarea
          aria-label="Host notes"
          defaultValue="Builds the nightly releases."
          placeholder={options.placeholder}
          disabled={disabled}
        />
      );
    case "select":
      return (
        <Select
          {...availability}
          aria-label="Shell"
          describeValue
          value={shell}
          onChange={setShell}
          options={[
            { value: "bash", label: "Bash" },
            { value: "zsh", label: "Zsh" },
            { value: "pwsh", label: "PowerShell" },
          ]}
        />
      );
    case "checkbox":
      return <Checkbox {...availability} label={label} />;
    case "switch":
      return (
        <Switch {...availability} label={label} checked={showHidden} onChange={setShowHidden} />
      );
    case "radio-group":
      return (
        <RadioGroup label="Open terminal in">
          <Radio {...availability} name={target} value="tab" label="New tab" defaultChecked />
          <Radio {...availability} name={target} value="split" label="Split pane" />
        </RadioGroup>
      );
    case "field":
      return (
        <Field label={label} hint="Shown in the sidebar" error={options.error?.trim()}>
          {(control) => <TextInput {...control} defaultValue="Build server" disabled={disabled} />}
        </Field>
      );
    case "icon-button":
      return (
        <IconButton
          {...availability}
          label={label}
          icon={<Star weight={favourite ? "fill" : "regular"} />}
          pressed={favourite}
          onClick={() => setFavourite(!favourite)}
        />
      );
    case "pill":
      return <Pill tone={options.tone ?? "ok"}>{label}</Pill>;
    default:
      return null;
  }
}
