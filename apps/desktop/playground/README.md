<!--
SPDX-FileCopyrightText: 2026 Tauminus contributors
SPDX-License-Identifier: GPL-3.0-or-later
-->

# File experiments in Design Lab

An agent can add a component version, choose a draft and hand off a preview by
editing files here. Keep the shipped components and the catalogue unchanged.

## Where files go

```text
apps/desktop/playground/
  README.md
  targets.ts                   supported components and their declaring modules
  types.ts                     Experiment<"Button"> and other component props
  draft.json                   one selection per component for a handoff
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

From the repository root, run `pnpm --filter @tauminus/desktop dev:e2e`.
Use the printed origin for the paths below. The dev server discovers saved
files. A static demo needs a new build to pick up file edits.

1. Set [draft.json](draft.json) to the choices to review. The checked-in
   example combines Button and Dialog. For the copy above, replace
   `v2/compact` with `v4/compact`.

   ```json
   { "Button": "v2/compact", "Dialog": "v2/roomy" }
   ```

2. Send the paths and the revision or diff with the handoff. Open
   `/design-gallery.html?draft=file#lab/button` for the component or
   `/design-gallery.html?draft=file#lab/app/studio` for the sample workspace.
   The link reads the files served by that checkout. It consumes the query
   once so reloading starts clean. To load the file again, choose
   **Changes → Load file draft**. A successful load replaces all applied
   choices, including radius edits. A malformed JSON file or unknown selection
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
   **Changes (2)** counts components.
5. In **App Preview → Ten hosts → Add host**, type a sample name. Press F6.
   Open **Changes** to switch versions directly. Press Escape to close the
   list, then the panel. Switch **Original** and **Preview** and check that
   the same input keeps its value. Press F6 to return to it.

## Reset and verify

- **Original** in the workspace temporarily hides every change. **Preview**
  brings them back. The component picker’s **Original** removes just that version.
- **Revert Button** clears Button's version and radius. **Reset right** also
  restores that pane's example settings and action count.
- **Reset draft** clears applied changes in memory. It keeps the experiment
  files and `draft.json`. Use `{}` for an empty file draft. To retire an
  experiment, remove its draft entry, its own file and its scoped rules.
  Check **Changes** for invalid paths and the preview for load errors.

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
