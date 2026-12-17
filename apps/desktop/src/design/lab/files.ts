// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Versions } from "./experiment.tsx";

// A missing or unreadable handoff must not block a clean Lab launch.
export const drafts = import.meta.glob<string>("../../../playground/draft.json", {
  query: "?raw",
  import: "default",
});
export const sets = import.meta.glob<string>("../../../playground/sets/*.json", {
  query: "?raw",
  import: "default",
});
export const styles = import.meta.glob<string>("../../../playground/overrides.css", {
  query: "?inline",
  import: "default",
});
// Execute a renderer only in a frame that has selected it.
export const entries = import.meta.glob<{ default?: Versions[string] }>(
  "../../../playground/experiments/**/*.tsx",
);
