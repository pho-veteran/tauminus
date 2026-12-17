<!--
SPDX-FileCopyrightText: 2026 Tauminus contributors
SPDX-License-Identifier: GPL-3.0-or-later
-->

# File experiments in Design Lab

## Choose a version set

From the repository root, run `pnpm --filter @tauminus/desktop dev:e2e`.
Open [Compact v2 in Studio](http://localhost:1420/design-gallery.html?set=compact-v2#lab/app/studio)
or [Raised v2 in Ten hosts](http://localhost:1420/design-gallery.html?set=raised-v2#lab/app/ten-hosts).
If the server prints another origin, substitute it in the link.

Each link opens **App Preview** with the set already applied. To switch sets,
open **Version set** and choose an option. The selector shows the current
choice. Each named set applies Button and Dialog together. Choose **Original**
to see the unmodified product.

Use **Studio** and **Ten hosts** under **Sample data** to try the same set
in another workspace. Switching samples closes open forms.

| Version set | File                                    | Button       | Dialog     |
| ----------- | --------------------------------------- | ------------ | ---------- |
| Compact v2  | [compact-v2.json](sets/compact-v2.json) | `v2/compact` | `v2/roomy` |
| Compact v3  | [compact-v3.json](sets/compact-v3.json) | `v3/compact` | `v2/roomy` |
| Raised v2   | [raised-v2.json](sets/raised-v2.json)   | `v2/raised`  | `v2/roomy` |

Copy the URL to share the sample and set. Only App Preview reads `?set=`.
Refreshing reopens the set. If the URL also contains `draft=file`, the set
wins and the draft stays empty. An unknown set shows an error and the
original styles. Choose **Original** to clear the error. **Original** and
**My draft** both remove `set` from the URL.

A plain launch starts with an empty draft. Choosing a named set leaves your
draft intact and writes nothing to files or `localStorage`. To make your own
combination, open **Customize** and change a component version. This selects
**My draft**, which appears only while the draft has entries.

## Where files go

```text
apps/desktop/playground/
  README.md
  targets.ts                   supported components and their declaring modules
  types.ts                     Experiment<"Button"> and other component props
  draft.json                   one-time import into My draft
  sets/                        one JSON file per named set
    compact-v2.json
    compact-v3.json
    raised-v2.json
  overrides.css                styles scoped to variant classes
  experiments/
    Button/
      v2/
        compact.tsx
        raised.tsx
      v3/
        compact.tsx
    Dialog/
      v2/
        roomy.tsx
```

To add a named set, save a nonempty map in `playground/sets/<slug>.json`.
Start the slug with a lowercase letter and use lowercase kebab-case.
The menu labels `original.json` and `my-draft.json` as **Original (set)**
and **My draft (set)** so they remain distinct from the built-in choices. List
one existing version per component, as in `compact-v2.json`.

```json
{ "Button": "v2/compact", "Dialog": "v2/roomy" }
```

Keep the shipped components and the catalogue unchanged. The dev server
discovers saved files. Rebuild a static demo to pick up file edits.

Name a file `experiments/<Component>/v<N>/<variant>.tsx`. Match component case
exactly. Start versions at `v1` and skip leading zeros. Start variant names
with a lowercase letter and use lowercase kebab-case, such as `extra-roomy`.
Use a sibling file for another treatment of the same version. Keep an earlier
version by copying it into the next free version directory. The filename
determines the picker label. The function name is local to the module.

| Component directory | Playground route                        |
| ------------------- | --------------------------------------- |
| Button              | `#lab/button` or `#lab/button-disabled` |
| IconButton          | `#lab/icon-button`                      |
| TextInput           | `#lab/text-input`                       |
| Textarea            | `#lab/textarea`                         |
| Field               | `#lab/field`                            |
| Checkbox            | `#lab/checkbox`                         |
| Switch              | `#lab/switch`                           |
| RadioGroup          | `#lab/radio-group`                      |
| Select              | `#lab/select`                           |
| Pill                | `#lab/pill`                             |
| Dialog              | `#lab/dialog`                           |

These are the supported targets. An entry in the search catalogue alone does
not provide a Playground renderer. A directory like `Pill/v1/` can start empty.
Add `quiet.tsx` typed as `Experiment<"Pill">` and the Pill example gains a picker.

## Create a version

1. Check `git status --short` and inspect the experiment folders for untracked
   work. Copy [Button/v2/compact.tsx](experiments/Button/v2/compact.tsx)
   to `experiments/Button/v4/compact.tsx` if v4 is free. Preserve its SPDX header.
2. Change the class to match the new path and default-export a pure renderer.

```tsx
import type { Experiment } from "../../../types.ts";

export default function Compact({ Original, props }: Experiment<"Button">) {
  return <Original {...props} className={`${props.className ?? ""} pg-button-v4-compact`} />;
}
```

3. Add styles to [overrides.css](overrides.css) using the unique class.

```css
.pg-button-v4-compact {
  padding-inline: var(--tm-space-2);
  font-weight: 600;
}
```

Keep `Original` at the root and forward all props, including refs, accessible
labels, disabled reasons, callbacks and children. The renderer is called as a
function. Keep hooks out of it. Avoid global selectors and CSS imports.
All rules in the sheet are available in a frame with an active experiment.

Treat TSX as trusted local code. Use synthetic data and local callbacks only.
Keep secrets, host connections, storage writes and top-level side effects out
of experiments.

## Preview and hand off a draft

1. Use [draft.json](draft.json) for a one-time import. It uses the same
   format as a named set. To try the copy above, replace `v2/compact` with
   `v4/compact` in the draft.
2. Send the paths and the revision or diff with the handoff. Open
   `/design-gallery.html?draft=file#lab/button` for the component or
   `/design-gallery.html?draft=file#lab/app/studio` for the sample workspace.
   The link reads the files served by that checkout. It consumes the query
   once so reloading starts clean. To load the file again, choose
   **Customize → Load file draft**. A successful load replaces your whole
   draft, including radius edits. A malformed JSON file or unknown selection
   leaves the active draft unchanged.
3. For a clean comparison open `/design-gallery.html#lab/button`. Choose
   **Compare → Edit right**. In **Properties → Button version**, try
   **v2 / compact**, **v2 / raised**, **v3 / compact**, then the copy.
   Look for the matching class on Right only. Left stays on **Original**.
   The buttons below the panes change the example's primary, secondary,
   danger or ghost appearance independently.
4. Check keyboard focus and activation. Enable **Disabled** and verify that
   Enter, Space and a click leave the count unchanged. Choose a corner radius
   and **Apply to app preview**. Apply **Dialog version → v2 / roomy** too.
   In both the Lab and App Preview, the accessible description of
   **Customize** should read “2 components in your draft”.
5. In **App Preview → Ten hosts → Add host**, type a sample name. Press F6
   to focus **Version set**. Press Enter to open the list, then Home and
   Enter to choose **Original**. Reopen the list to try **Raised v2**, then
   **My draft**. With the list closed, press F6 again. Check that focus
   returns to the same input and the name is unchanged.

## Reset and verify

- In **Customize**, choosing **Original** in a component picker removes
  just that version. **Revert Button** clears Button's version and radius.
  With only Dialog left, expect “1 component in your draft”.
- In the component editor, **Reset right** also restores the pane's example
  settings and action count.
- **Reset draft** clears the in-memory draft. Check that **Customize** now
  describes “No components in your draft”. All files stay intact. Use `{}`
  for an empty file draft. To retire an experiment, remove its entries from
  drafts and sets, its own file and its scoped rules. Check **Customize**
  for invalid paths and the preview for load errors.

From the repository root, run the checks below. The browser tests use the
checked-in sample renderers and supply their own draft.

```sh
pnpm --filter @tauminus/desktop typecheck
pnpm --filter @tauminus/desktop test src/design/lab/versions.test.ts
pnpm --filter @tauminus/desktop e2e e2e/playground.spec.ts --retries=0
```

Record the paths, steps, results and any unverified states in the
[review handoff](../../../docs/design-review.md#review-handoff).
Get review and explicit approval before promoting an experiment into the product.
