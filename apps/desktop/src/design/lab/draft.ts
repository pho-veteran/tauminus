// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { isFamily, type Family, type Selection, type PreviewFrame } from "./versions.ts";

export const radii = [
  "--tm-radius-xs",
  "--tm-radius-sm",
  "--tm-radius",
  "--tm-radius-lg",
  "--tm-radius-xl",
] as const;
type Radius = (typeof radii)[number];
export type Edit = { radius?: Radius; version?: string };
export type Draft = Partial<Record<Family, Edit>>;

export function fromFile(versions: Selection): Draft {
  return Object.fromEntries(Object.entries(versions).map(([key, version]) => [key, { version }]));
}

export function setAppearance(doc: Document, draft: Draft, report?: (message: string) => void) {
  const root = doc.documentElement;
  // An iframe can have a Document before its parser creates the root. onLoad reapplies the draft.
  if (!root) return;
  for (const family of ["Button", "Dialog"] as const) {
    const value = draft[family]?.radius;
    const name = `--lab-${family.toLowerCase()}-radius`;
    if (value && radii.includes(value)) root.style.setProperty(name, `var(${value})`);
    else root.style.removeProperty(name);
  }
  const target = doc.defaultView;
  if (target) {
    const versions: Selection = {};
    for (const [family, edit] of Object.entries(draft)) {
      if (isFamily(family) && edit.version) versions[family] = edit.version;
    }
    // Vite can finish loading the document before the Lab chunk has mounted.
    const frame: PreviewFrame | null = target.frameElement;
    if (frame) {
      frame.versions = versions;
      if (report) frame.report = report;
    }
    target.dispatchEvent(new Event("lab-versions"));
  }
}
