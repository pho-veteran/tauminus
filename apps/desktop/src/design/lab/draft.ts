// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

export const radii = [
  "--tm-radius-xs",
  "--tm-radius-sm",
  "--tm-radius",
  "--tm-radius-lg",
  "--tm-radius-xl",
] as const;
export type Radius = (typeof radii)[number];
export type Family = "Button" | "Dialog";
export type Draft = Partial<Record<Family, Radius>>;

export function setAppearance(doc: Document, draft: Draft) {
  const root = doc.documentElement;
  // An iframe can have a Document before its parser creates the root. onLoad reapplies the draft.
  if (!root) return;
  for (const family of ["Button", "Dialog"] as const) {
    const value = draft[family];
    const name = `--lab-${family.toLowerCase()}-radius`;
    if (value && radii.includes(value)) root.style.setProperty(name, `var(${value})`);
    else root.style.removeProperty(name);
  }
}
