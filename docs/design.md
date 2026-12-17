# Design system

Build desktop controls with the components in `apps/desktop/src/design`.
Use their TypeScript props for signatures, [primitives.css](../apps/desktop/src/design/primitives.css)
for styles and [tokens.css](../apps/desktop/src/design/tokens.css) for values.
[styles.css](../apps/desktop/src/app/styles.css) exposes the tokens as Tailwind utilities.

## Find a UI task

| Start with | Where to look |
|---|---|
| Foundations | [Tokens](#tokens) for colour roles, spacing, typography, density and motion. [Primitives](#primitives) for icons. |
| App Preview | [Compare version sets](#compare-changes-in-the-workspace) or try a custom draft. |
| Controls | [Button and IconButton](#button-disabled), [Pill and Spinner](#saving), [fields and other primitives](#primitives) and their [CSS classes](#component-classes). |
| Interaction patterns | [Explain an unavailable action](#button-disabled), [show work in progress](#saving) or [return focus from a menu](#host-row). |
| Feature components | [SFTP transfer steps and Guard Helper](#button-disabled) own their reasons. [HostTree](#host-row) owns host navigation. |
| End-to-end tasks | [Upload · disabled](#button-disabled), [Saving · reduced motion](#saving), [dev-box · row actions](#host-row). |

**Requirements.** Follow the [accessibility spec](spec.md#24-interaction-and-accessibility)
and [requirements](plan/requirements.md). Keep keyboard access and visible focus
(24-R1), name icon controls and convey status in text (24-R3), explain unavailable
actions (24-R4), respect reduced motion (24-R5) and offer a way in without hover
(23-R11). Use tokens and check text contrast (I11). Keep the React and Vite
boundary in [ADR 0001](adr/0001-ui-framework.md).

**Run the examples.** From the repository root, run
`pnpm --filter @tauminus/desktop dev:e2e` and open `/design-gallery.html#lab`
at the printed origin. For the [bare gallery](../apps/desktop/design-gallery.html),
open `/design-gallery.html` without the hash. Both use real controls with
synthetic input. The live links below use port 1420. If you chose another
port, keep the path and use the printed origin.
The [browser harness](../apps/desktop/e2e/README.md) supplies sample data.
A plain visit to `/` does not load that fixture.
Use the [UI review workflow](design-review.md) to record a comparison or
hand a proposal to another contributor.

## Use the playground

[Design Lab](http://localhost:1420/design-gallery.html#lab) opens **Button**
(`#lab` or `#lab/button`) in **Preview**, with just the Right pane. The
sidebar stays available as you switch examples. Below 1120 px, open **Components**.
Press `/` outside a text field to search by task, name or path. Use **Filters**
to narrow results by **Area** or **Access**. From the search box, use the
arrow keys and Enter to open a result. **Clear filters** resets the query
and both filters.
Choose **Back to playground** above the results to leave **All components**
and clear the filters. On a component detail page, the same action returns
to the example you were editing, including changes you have yet to apply.
A direct link with no previous example returns to **Button**.

Under **Scenarios**, **Unavailable action** (`#lab/button-disabled`) and
**Saving** (`#lab/saving`) open in **Compare**. Choose **HostRow** (`#lab/host-row`)
for the host menu exercise.

Switch between **Preview** and **Compare** to see one pane or both.
In **Compare**, Right starts selected. Choose **Edit left** or **Edit right**
above a pane. You can also select **Left** or **Right** under **Properties**.
The inspector sits on the right, or below the preview on a phone. Button
variants sit below the panes. Open **Evidence** for the source, callers and
any linked guide or test. Return to **Properties** to edit settings.

[Stories.tsx](../apps/desktop/src/design/lab/Stories.tsx) pairs each new
story's catalogue key with a working example. Try changing the shell in
**Select** or toggling **Favourite host** in **Icon button**. The pinned
inventory lists Textarea as unverified. For the current playground, see
[Textarea](http://localhost:1420/design-gallery.html#lab/textarea) and its
[Host notes test](../apps/desktop/e2e/design-stories.spec.ts#L56-L74).

**Reading a guide.** Each case gives the task, declaration key, caller's
decision, steps to repeat and limits of the evidence. Use the
[component inventory](design-inventory.md) to check imports and callers.
Its [search boundary](design-inventory.md#search-boundary) explains why a
dynamic lookup can need manual inspection. The inventory describes product
declarations at `2fee09b9`. The Lab pins Source and Where used to that revision.
Guide and Test open the fork's `feat/design-system-lab` branch. Relative links
in this document follow your checkout. The original Lab, gallery and workspace
checks ran in Chromium at `b7968c34`. At `fe767e88`, the integrated Chromium
run passed 167 checks, including the redesigned playground, Studio and Ten hosts.
A source match alone cannot prove a state ran.

<a name="button-disabled"></a>

### Explain an unavailable action

**Upload · disabled · `button-disabled`.** Use a labelled button when the
user can act once a prerequisite is met. The caller decides when and why.
For work already in flight, see [Saving](#saving).

**Read-only exercise.** To explain why Upload takes focus, link both the
gallery example and a real caller below. Report each label, the blocking
condition and the exact reason. Explain how to verify the description and
blocked click, then stop without editing files.

**Source.** `design/Button.tsx#Button` is the [shared Button](../apps/desktop/src/design/Button.tsx#L43-L106).
Import it from [`@/design/index.ts`](../apps/desktop/src/design/index.ts)
or `@/design/Button.tsx`. The default variant is `secondary`. The other
variants are `primary`, `danger` and `ghost`. Size defaults to `md`, with
`sm` for small buttons. Both `disabled` and `busy` default to false.
Use [IconButton](../apps/desktop/src/design/Button.tsx#L108-L165) with
`icon` and a required `label` for an icon-only action. The
[private Button in PromptDialog](../apps/desktop/src/features/ssh/PromptDialog.tsx#L291-L314)
shares CSS classes but takes its own `primary` flag. It stays inside that dialog.

**State.** Either flag sets `aria-disabled` and leaves native `disabled` off
so Tab can reach the button. The click handler prevents the default action
and skips the caller's callback. With `disabled` and a `reason`,
Button adds a sibling [Reason](../apps/desktop/src/design/reason.tsx)
to `aria-describedby` and exposes `data-reason` to
[TooltipLayer](../apps/desktop/src/design/Tooltip.tsx#L47-L86).
The name stays intact. Clearing `disabled` removes that explanation.
Activation resumes when both flags are false. The outline uses
`--tm-focus-ring` and the tip uses `--tm-tooltip-bg` and `--tm-tooltip-fg`.
An unavailable Button uses a dashed border and opaque `--tm-dim` text on
`--tm-bg`. Its keyboard shortcut inherits the label color. A busy Button
keeps its variant and spinner.

**Compare callers.** The [gallery Upload](../apps/desktop/src/design/gallery.tsx#L46-L58)
always passes `disabled` and “Connect the host first”. The same Button
gets different conditions and words in production.

- In the compact transfer flow, [SftpPage](../apps/desktop/src/features/files/SftpPage.tsx#L438-L500)
  disables **Next: destination** with “Connect the source to continue” until
  the source is ready. **Next: files** checks that first, then “Connect the
  destination to continue”, then “Choose a destination other than the source
  folder” for the same host and path. **Next: review** and **Start transfer**
  give “A transfer is starting” priority while working. Otherwise they use
  the destination checks, then “Select files to transfer” for an empty selection.
- [GuardHelper](../apps/desktop/src/features/hosts/GuardHelper.tsx#L541-L555)
  lets the user confirm **Install helper** or **Update helper** in review.
  While running, the same label has both `busy` and `disabled`, with
  “The install is running”. **Hide** remains available.

**Try it.** In [the Upload comparison](http://localhost:1420/design-gallery.html#lab/button-disabled),
Tab to **Upload** in each pane. Try Enter, Space and a click. Expect zero
actions. Choose **Edit right** above the sample, clear **Disabled** in
**Properties** and activate the right Upload once. Only that count reaches
one. Choose **Reset right** to restore the preset.
In the gallery, Tab from **Small** to **Upload**. Inspect the
accessibility tree for name “Upload” and description “Connect the host first”.
The tooltip reads “Upload. Connect the host first”. Escape hides it and keeps
focus. Enter, Space and click cannot activate Upload.

**Evidence.** The [keyboard test](../apps/desktop/e2e/design-primitives.spec.ts#L207-L229)
checks Upload's name, description, focus and Escape. The
[tooltip test](../apps/desktop/e2e/design-primitives.spec.ts#L231-L249)
checks hover text on Upload and keyboard focus on More actions. The
[Button test](../apps/desktop/src/design/Button.test.tsx#L98-L118) checks
suppressed clicks and the description. The gallery has no transfer callback.
The [compact transfer test](../apps/desktop/src/features/files/SftpPage.test.tsx#L1287-L1320)
checks the source, destination and selection reasons. The running install
reason comes from source inspection. Upload covers one variant and size.

<a name="saving"></a>

### Show work in progress

**Saving · busy · `saving`.** Use a busy [Button](#button-disabled) for an
action that must wait before it can run again. Use a
[Pill](../apps/desktop/src/design/Pill.tsx#L8-L33) to report status in text.
A pill is a span with no Tab stop or live region. Import both parents from
`@/design/index.ts`.

**Source.** `design/Button.tsx#Spinner` is a [module export](../apps/desktop/src/design/Button.tsx#L9-L39)
from `@/design/Button.tsx`. The [gallery](../apps/desktop/src/design/gallery.tsx#L49-L59)
reaches it through two parents. Set `busy` on Button or change Pill's `tone`
from its default `neutral` to `busy`. Each replaces its optional icon with
an `aria-hidden` mark and keeps “Saving” visible. The primary button keeps
focus, sets `aria-busy` and blocks repeat activation. Clear `busy` or change
the tone when work ends to restore the icon. The caller supplies any new text.
The mark inherits the foreground, `--tm-on-primary` on this button and
`--tm-muted` on the pill.

**Try it.** Open [Saving](http://localhost:1420/design-gallery.html#lab/saving).
Choose **Edit right** and set **Motion** to **Reduced** under **Properties**.
Compare both labels and marks, then choose **Reset right**. For the bare
gallery, open Rendering in Chromium DevTools and use the
`prefers-reduced-motion` emulation.

1. With `no-preference` and no `data-motion` on `<html>`, both arcs turn.
2. Change only the media preference to `reduce`. Each arc disappears and
   three static dots appear. Both labels still read “Saving”.
3. Restore `no-preference` and confirm the arcs turn again. Set
   `data-motion="reduced"` on `<html>` in Elements. Expect the same dots
   and unchanged text. Remove the attribute to restore motion.

**Evidence.** The [motion rules](../apps/desktop/src/design/primitives.css#L66-L114)
implement both switches. The [browser tests](../apps/desktop/e2e/design-primitives.spec.ts#L35-L70)
exercise the media preference and a [separate test](../apps/desktop/e2e/design-primitives.spec.ts#L111-L124)
sets the root attribute. The [Button tests](../apps/desktop/src/design/Button.test.tsx#L20-L129)
cover label, click suppression and a development warning inside a terminal.
Keep the spinner outside and clear of every terminal pane. The gallery
does not measure the [terminal frame budget](#layout-rules).

<a name="host-row"></a>

### Find a host row action

**dev-box · row menu · `host-row`.** Use the full workspace to check a host
action or focus return. The [gallery dev-box](../apps/desktop/src/design/gallery.tsx#L82-L102)
only exercises Menu.

**Source.** [HostsPanel](../apps/desktop/src/features/hosts/HostsPanel.tsx#L909-L982)
supplies the host menu to [HostTree](../apps/desktop/src/features/hosts/HostTree.tsx#L659-L677).
Follow `features/hosts/HostTree.tsx#HostRow` to the
[private row](../apps/desktop/src/features/hosts/HostTree.tsx#L1235-L1302).
Keep it private. The tree passes `row`, `menu` and `onToggle`. Expansion
comes from `row.open`, with no separate local default. When `host.gone` is
defined, the menu and Add project action disappear.
[Item](../apps/desktop/src/features/hosts/HostTree.tsx#L992-L1075)
owns the `treeitem`, its name, `aria-expanded` and roving Tab stop. Its hover,
selection and focus styles use `--tm-hover`, `--tm-select` and `--tm-focus-border`.

**Try it.** Open [HostRow](http://localhost:1420/design-gallery.html#lab/host-row)
and follow the link to the [Ten hosts workspace](http://localhost:1420/design-gallery.html#lab/app/ten-hosts).
If you opened **App Preview** from the toolbar, choose **Ten hosts** first.
Start with **Home** selected and locate **dev-box** in the tree.
To repeat with automation, run the [keyboard menu test](../apps/desktop/e2e/tree-menus.spec.ts#L9-L55)
from the repository root. Append `--debug` to step past `frame(page).ready()`
in Playwright Inspector and try the keys in the browser.

```sh
pnpm --filter @tauminus/desktop e2e e2e/tree-menus.spec.ts -g "mouse and keyboard"
```

1. The test seeds `/` with [TEN_HOSTS](../apps/desktop/e2e/fixtures/data.ts#L90-L96)
   before navigation, the same seed as [ten-hosts](../apps/desktop/e2e/fixtures/scenarios.ts#L82-L92).
   In App Preview, F6 moves focus from the terminal to **Version set**. Tab
   through the toolbar to **This computer** in the tree and use Down to
   reach **dev-box**.
2. The host starts open. Left collapses it, Right expands it and another
   Right enters **Synapse**. Left on a closed child moves to its parent.
   If the child is open, Left first collapses it. Enter or Space on the
   host toggles its projects.
3. On **dev-box**, press Shift+F10 or the Menu key. Expect **Actions for
   dev-box**. Escape dismisses the menu and returns focus to **dev-box**.
   Right-click and **More actions for dev-box** open the same actions.

At phone width, open **Hosts → More actions for dev-box**. Find **Add project…**
in the sheet. Escape dismisses a visible tooltip first, then closes the sheet
and returns focus to the actions button. See the
[phone check](../apps/desktop/e2e/design-lab.spec.ts#L141-L164).

**Evidence.** The menu test compares all four triggers and checks focus
return. [Tree key handling](../apps/desktop/src/features/hosts/host-tree.ts#L480-L515)
and [its tests](../apps/desktop/src/features/hosts/host-tree.test.ts#L268-L290)
cover branch navigation. This checks the seeded sidebar with in-memory clients.
There is no standalone HostRow example or live connection in this exercise.

## Check the guides

[guides.json](../apps/desktop/design-catalogue/guides.json) maps each case ID,
title and search terms to one inventory key, a plain anchor here and a
repository-relative test path. Reuse that entry for a second task involving
the same declaration. For a missing example, inspect the recorded caller and
name a manual route or mark it unverified.

With the inventory present, run these checks from the repository root.

```sh
node --test apps/desktop/scripts/check-design-guides.test.mjs
node apps/desktop/scripts/check-design-guides.mjs
pnpm --filter @tauminus/desktop exec vitest run src/design/Button.test.tsx src/features/hosts/host-tree.test.ts src/app/theme-contrast.test.ts src/features/files/SftpPage.test.tsx
pnpm --filter @tauminus/desktop e2e e2e/design-primitives.spec.ts e2e/tree-menus.spec.ts --workers=2
```

The catalogue check validates keys, case IDs, guide anchors and local links.
At `fe767e88` it counted 73 distinct targets and checked 64 local links.
It skips HTTP and HTTPS URLs. Open the localhost links in a browser to
confirm each loads the expected example, sample and version set.
To check against a separate inventory at the same revision, pass the path to
`inventory.json` as the script's argument.

For the playground, see the tests for [blocked Upload actions](../apps/desktop/e2e/design-lab.spec.ts#L297-L316),
[independent pane settings and reset](../apps/desktop/e2e/design-lab.spec.ts#L318-L392)
and [Saving motion](../apps/desktop/e2e/design-lab.spec.ts#L394-L429).
Run the browser checks separately to confirm interactions. Follow the
[verification checklist](design-verification.md) to compare the release
build and the four desktop and phone captures.

## Compare changes in the workspace

**Open a set directly.** Try [Compact v2 in Studio](http://localhost:1420/design-gallery.html?set=compact-v2#lab/app/studio)
or [Raised v2 in Ten hosts](http://localhost:1420/design-gallery.html?set=raised-v2#lab/app/ten-hosts).
In **App Preview**, **Version set** shows the current choice. Open the list
and choose **Compact v2**, **Compact v3** or **Raised v2** to apply Button
and Dialog together. Choose **Original** for the unmodified product. These
choices leave your custom draft intact.

Press F6 in the workspace to focus **Version set**. Press Enter to open the
list. Use Up and Down to move, Home and End to jump to the first and last
options, or type the start of a name. Press Enter to apply the highlighted
option or Escape to cancel. With the list closed, press F6 on **Version set**
to return to the workspace.

Under **Sample data**, switch between [Studio](http://localhost:1420/design-gallery.html#lab/app/studio)
with its [agent workspaces](../apps/desktop/e2e/fixtures/studio.ts) and
**Ten hosts** with **dev-box** and **Home**. Switching samples reloads just
the workspace and closes open forms. The selected set and draft survive.

Copy the URL to share a named set. Only App Preview reads `?set=`.
Refreshing reopens the set. Choosing **Original** or **My draft** removes
`set` from the URL. If the set is unavailable, choose **Original** to continue.

**Try your own combination.** A plain launch starts with an empty draft.
**Customize** in both the Lab and App Preview describes how many components
are in your draft. **My draft** appears in the **Version set** list once
you have applied a change.

1. Open [Button](http://localhost:1420/design-gallery.html#lab/button).
   In the inspector, choose `--tm-radius-sm` for **Button corner radius**
   and select **Apply to app preview**. In the same tab, open
   [Dialog](http://localhost:1420/design-gallery.html#lab/dialog) and apply
   `--tm-radius-xl` for **Dialog corner radius**. If you select a
   [file experiment](../apps/desktop/playground/README.md), **Apply to app preview**
   applies the version and radius together.
   The feature still supplies labels, actions and availability.
2. Open **App Preview → Ten hosts → Add host**. On a phone, open **Hosts**
   before **Add host**. Type a sample name. Use **Version set** to compare
   **Original** and **My draft** in the same open dialog. Press F6 from
   the selector or choose **Return to workspace** (shown as **F6** on a
   phone) to resume editing. Full-screen dialogs keep square corners.
3. Check the accessible description of **Customize** for “2 components in your draft”.
   Open it and change a version to switch to **My draft**. Choose
   **Revert Button** or **Revert Dialog** to reset one component, or **Reset draft**
   to clear both. Reloading the page also clears the in-memory draft.

Choose **Back to components** (the back arrow on a phone). **Reset right**
restores the Right pane's preset and removes that component's applied changes.
Other components keep their changes.

See the tests for [Studio tabs](../apps/desktop/e2e/design-studio.spec.ts),
[form focus and reset](../apps/desktop/e2e/design-lab-app.spec.ts) and
[file drafts](../apps/desktop/e2e/playground.spec.ts).

All sets run the current code. Compare revisions separately when reviewing
a change to a shared default.

## Tokens

`tokens.css` is the only file that writes a color value. UI colors are oklch
under `--tm-*` names. Terminal colors are hex, since xterm.js reads them for
its WebGL glyph atlas. Light is the default, `.dark` and `.light` force a
theme, and with neither class the system preference decides. The dark theme
is a neutral grey scale with no hue: the window is darkest, then the rail
(header, sidebar, tab strip, Inspector, status bar), then panes and popovers.
The work area sits on the window color, and each pane is a rounded card with an
8 px margin at its sides and above it; on the desktop it reaches the status bar.

| Token | Use |
|---|---|
| `--tm-bg`, `--tm-rail`, `--tm-pane`, `--tm-elev` | Surfaces: window, side rail, panes, dialogs and popovers |
| `--tm-select`, `--tm-hover`, `--tm-pressed` | Selected, hovered and pressed rows and controls |
| `--tm-off`, `--tm-stage`, `--tm-scroll`, `--tm-scroll-hover` | Switch off state, canvas behind the terminal, scrollbar thumb |
| `--tm-line`, `--tm-line-strong` | Hairlines; strong for control borders |
| `--tm-text`, `--tm-text2`, `--tm-muted`, `--tm-dim` | Primary text keeps 7:1 on the four base surfaces. Secondary text, muted text and dim metadata keep at least 4.5:1, including on selected rows and tinted fields. |
| `--tm-accent`, `--tm-accent-soft`, `--tm-on-accent` | Selection and links, tint, text on accent |
| `--tm-primary`, `--tm-on-primary` | Primary buttons; hover and press brighten or darken the same color with a filter |
| `--tm-green`, `--tm-amber`, `--tm-red`, `--tm-sky` | State |
| `--tm-prod-fill`, `--tm-prod-soft` | Production hosts only |
| `--tm-red-soft`, `--tm-danger-line`, `--tm-warn-bg`, `--tm-warn-line`, `--tm-close-hover` | Error and warning banners, the close button hover |
| `--tm-status-attention`, `--tm-status-progress`, `--tm-status-completed`, `--tm-status-idle` | Agents list headings (9.2): the attention color, the accent, aqua, grey |
| `--tm-mark-*` | One-color vendor marks: the brand hex, or the text color on the dark theme where the hex would not read |
| `--tm-diff-*`, `--tm-git-*`, `--tm-syn-*`, `--tm-fi-*` | Diffs, git status, syntax, file types |
| `--tm-tooltip-bg`, `--tm-tooltip-fg`, `--tm-scrim`, `--tm-elev-1` to `--tm-elev-3`, `--tm-shadow-lg` | Tooltips, modal backdrop, elevation |
| `--tm-radius*`, `--tm-space-*`, `--tm-font-*`, `--tm-fs-*`, `--tm-ctl-h*`, `--tm-dur*` | Scales shared by both themes |
| `--tm-focus-ring` | Keyboard focus outline: 1 px of `--tm-muted` |
| `--tm-fill` | Tinted fill of search and filter fields and chips: the text color at 7% |
| `--tm-tl-close`, `--tm-tl-min`, `--tm-tl-zoom`, `--tm-tl-glyph`, `--tm-tl-ring` | macOS traffic lights, the system's colors in both themes |
| `--terminal-*` | xterm.js theme: background, foreground, cursor, selection, 16 ANSI colors |

Use the token name in CSS and the corresponding utility in JSX. For
example, `bg-surface-1` reads `--tm-rail` and `shadow-lg` reads `--tm-shadow-lg`.
Use `--tm-space-*` for gaps and padding. Button spaces its icon and label
with `--tm-space-2` while `--tm-ctl-h` follows the selected density.

`data-ui-size` (`small`, `large`), `data-density` (`compact`, `comfortable`) and
`data-motion="reduced"` on the root element rewrite the font sizes, the
control heights and the transition durations. Dialogs, drawers, fields and
buttons take their durations from `--tm-dur` and `--tm-dur-fast`, so the
attribute reaches all of them. Without them the defaults in
`tokens.css` apply.

Focus has no colour, as the UI reference draws it: a button or switch with
keyboard focus gets a 1 px `--tm-muted` outline, and a focused menu item or
highlighted option is its fill alone. Fields and dropdowns stay minimal (the
user's call, over the reference): a faint `--tm-line` edge at rest that steps
up only to `--tm-line-strong` on focus or while open, with no outline, ring
or glow.

The palette, the scales and the size of each control follow the UI reference
(the `remote-workbench` prototype). Where this file and the reference
disagree, the reference wins and this file is brought in line with it.
Keep explicit project decisions such as the field focus treatment above.
Record the case and open decision before changing a conflicting baseline.
[I11](plan/requirements.md) includes small metadata and unavailable
Button labels. Use `--tm-dim` for the quietest text and `--tm-accent` for
links on panes. Fading an entire row also fades its tags and shortcuts.
Check the [rendered combinations](design-verification.md#desktop-reader-and-contrast-observations)
as well as the [token pairs](../apps/desktop/src/app/theme-contrast.test.ts).

Fonts are Geist (UI) and JetBrains Mono (code and terminal), bundled through
fontsource, so the app never fetches a font.

Colors and their roles reach Tailwind as `bg-primary`, `bg-hover`,
`bg-stage`, `border-danger-line`, `text-status-attention`, `shadow-elev-2` and
the like, with `bg-tooltip`, `bg-scroll` and `bg-select` for the surface roles. The syntax, file-type, git, diff
and terminal colors are the one group read as plain CSS variables (the editor,
the tree and xterm.js consume them from code), so they have no utility class.
Tailwind's default transition duration and easing are `--tm-dur-fast`
and `--tm-ease`, so `transition-*` utilities follow `data-motion` too. A
component uses a color through `var(--tm-*)`; a named color, a hex or a color
function in a declaration, a custom property or a gradient fails the guard.

The design checks cover tokens, bundled assets and browser behaviour. `src/app/theme-contrast.test.ts` checks the WCAG
contrast of every text token, status color, syntax color and ANSI color, and
that the two copies of each theme match. `src/design/design-rules.test.ts`
fails when another stylesheet writes a color or when a stylesheet or
`index.html` names a font host, including a named color, a `color()` function
or a hex outside `tokens.css`, and when the Tauri CSP loosens `font-src` or
`style-src`. `e2e/design-tokens.spec.ts` reads computed styles for motion,
density and size. A palette change that fails them does not ship.

## Component classes

| Class | What it is |
|---|---|
| `tm-btn`, `tm-btn-primary`, `tm-btn-danger`, `tm-btn-ghost`, `tm-btn-sm` | `Button` and its variants |
| `tm-icon-btn` | `IconButton` with an accessible label |
| `tm-field`, `tm-input` | `Field` around a labelled control and its hint or error, and the input style used by `TextInput` and `Textarea` |
| `tm-select`, `tm-select-list` | `Select` trigger and listbox |
| `tm-dialog`, `tm-dialog-body`, `tm-dialog-foot`, `tm-scrim` | `Dialog` surface, scrolling content, actions and backdrop |
| `tm-sheet`, `tm-sheet-scrim` | `Sheet` edge panel and backdrop |
| `tm-pill`, `tm-pill-prod` | `Pill` status label and its production-host variant |

Utilities override these classes, because Tailwind's utilities layer comes
after the components layer.

## Primitives

`apps/desktop/src/design` holds the components new screens use, styled by
`design/primitives.css` (classes `tm-*`, in the `components` layer). Import shared
primitives from `@/design/index.ts` or their component modules. For example,
[`Textarea`](../apps/desktop/src/design/Field.tsx#L58-L60) comes from
`@/design/Field.tsx` only, as in [AddHostDialog](../apps/desktop/src/features/hosts/AddHostDialog.tsx#L1326).
Icons come from `@/design/icons.tsx`, the only
file that imports the icon package (`@phosphor-icons/react`, regular weight,
16 px), enforced by oxlint and `primitives-rules.test.ts`.
Vendor marks (agent CLIs, operating systems, Git forges) come only from
`BrandMark` and `AgentIcon` in `@/design/BrandMark.tsx` and the registry in
`@/design/brand.ts`, which names each file's source. The files are in
`public/logos`. A colored mark loads as an image. A one-color mark paints
through a CSS mask in its `--tm-mark-*` token or the text color, so it follows
the theme. A system, CLI or forge without a mark keeps its generic icon.

| Primitive | Behaviour |
|---|---|
| `Dialog` | Sizes `sm` 440, `md` 540, `lg` 900, `palette` 600. Focus goes to `data-autofocus` (or a child that took it with `autoFocus`), then the first field, then the primary button. Tab wraps and closing returns focus to the opener, or to the main landmark when the opener is gone. With `dirty`, Escape and Close ask Keep editing or Discard inside the same dialog, and so does a press on the visible scrim. Further presses outside leave the question open. With `destructive`, focus lands on Cancel and Enter is ignored for 300 ms after the dialog opens. A `description` is linked with `aria-describedby`. Only the innermost layer takes Tab and Escape, also when focus fell to the page body, and an input method that is composing keeps its keys. While a layer is open, global shortcuts do not run (`layerOpen()` in `design/focus.ts`). |
| `Sheet` | Edge panel over a scrim with the same focus rules. Not a dialog: a `Dialog` goes full screen on a small window. |
| `Select` | App-drawn listbox. Up and Down wrap, Home and End jump, Enter and Space pick, Escape closes without a change, letters type ahead, disabled options are skipped. |
| `Menu`, `useMenu` | Right-click opens at the pointer; Shift+F10, the Menu key and a button open under the row. Arrows wrap. An unavailable item stays, shows its reason next to its hint, and the same button toggles the menu. A menu with no available item takes focus itself so Escape still closes it. A heading starts a named group up to the next heading or separator, and a `head` above the items describes the menu. With `focusDisabled` the arrows, Home and End stop on unavailable items too, starting on the first item, so each reason is read (24-R4). |
| `TooltipLayer` | One per window, driven by `data-tip`, `data-reason`, `data-kbd` and the `aria-label` of an icon button. 350 ms on hover, at once on keyboard focus. Appends the reason of an unavailable control. The pointer can move onto the tooltip (150 ms grace) and Escape dismisses it and goes no further, so the first Escape in a dialog hides the tip and the second closes the dialog. |
| `Button`, `IconButton` | See [unavailable actions](#button-disabled) and [busy buttons](#saving). `Select`, `Switch`, `Checkbox` and `Radio` also expose a disabled reason as a description and tooltip. |
| `Field`, `TextInput`, `Textarea`, `Switch`, `Checkbox`, `Radio`, `RadioGroup`, `Pill`, `ToastProvider` | Label, hint and error wired by id; `role="switch"`; native checkbox and radio; status always in text; `role="status"` and `role="alert"` toasts. |

On a coarse pointer the primitives use `--tm-touch-target` (40 px) for buttons, icon buttons, fields, selects, menu and option rows and choice rows, give the switch a 40 px hit area, and set field text to `--tm-touch-field-text` (16 px).

Menu and Select placement is O(1): they read the anchor and popup sizes once and
clamp the box 8 px inside the window (`design/position.ts`).

## Layout rules

- Chrome is one surface: the title bar, sidebar, tab strip, Inspector and
  status bar share the rail tone (`--tm-rail`) with no dividing lines;
  regions are told apart by tone and space. The sidebar and Inspector edges
  paint nothing on hover, focus or drag; only the cursor changes.
- Search and filter fields and chips are a tinted fill (`--tm-fill`) with no
  outline; focus darkens their edge. Form fields in dialogs keep their
  outline.
- Command block hover: a radius-8 tint of text at 3% over the block's rows;
  a 22 px `--tm-elev` bar on the block's first row, right-aligned, 12 px
  `--tm-dim` text, failed exit in `--tm-red`, 22 px icon buttons. Only its
  buttons take the pointer.
- Panes are cards: 10 px radius, no border, 4 px apart. Separators paint
  nothing on hover, focus or drag; only the cursor changes. The tab strip and
  the work area share one 8 px gutter. The selected tab is a pill
  (`surface-3`, `r-md`) with no outline; "+" follows the last tab, and the
  24 px Pane layout button sits in the same row. A shared pane uses the share
  teal (`--tm-share`).
- Sidebar: host and project names use weight 400 at 13 px. Inactive hosts use
  `--tm-muted` and their projects use `--tm-dim` until hover or focus.
  Secondary sidebar text is 12 px. Host tags are mono 11 px, weight 500, on a 16 px line with
  0 5 px padding and no border. Neutral is muted text on an 8% text tint;
  red, amber and green use their token on a 14% tint; blue uses
  `--tm-accent` and purple `--tm-syn-kw`. Buttons inside a settings page are
  28 px tall with 13 px text.
- Files tree: an ignored row's name uses `--tm-git-ignored` and its icon is at
  60% opacity.
- Inspector: the Files, Changes and Ports tabs are 28 px pills on the
  chrome; the selected one is filled with `--tm-elev`, with no underline and
  no border, and no line separates them from the panel. Git states colour
  names with `--tm-git-m` (modified, renamed), `--tm-git-a` (added),
  `--tm-git-new` (unversioned), `--tm-git-d` with strike-through (deleted)
  and `--tm-red` (conflicted); the state is always in the accessible name
  too. The file open in the editor has a softer selection tone.
- Title bar: Search commands is 28 px tall, at least 280 px wide, with 12 px
  text. On macOS the traffic lights (12 px, 8 px apart) sit at the left edge
  and the right holds no window buttons; on Windows and Linux the caption
  buttons stay at the right. The sidebar toggle's glyph is 14 px from the
  logo (and from the last light on macOS); with the sidebar folded to the
  rail it centres over the rail's icon column. Rail labels are one line of
  at most 54 px; a longer name ends in an ellipsis, and the button's name
  and tooltip keep it whole.

- `app/phone-layout.ts` and the `phone.css` import in `app/styles.css` use
  the same rule. The phone frame applies below 760 px wide, or below 500 px
  high when the primary pointer is coarse.
- `Dialog` uses its own container. Below 640 px wide or 560 px high it fills
  the container and shows Back in the header. At 640 × 560 px it still shows
  Close. Use `Sheet` for an edge panel.
- On a coarse pointer, buttons, icon buttons, and fields grow to 40 px.
- Hover-only actions also show on `pointer-coarse`, since touch has no hover.
- Avoid filters over the terminal. On Linux the webview often composites in
  software. Keep brightness changes local to the control being pressed or
  hovered.
- The [busy mark](#saving) is the only repeating animation. It rotates with
  `transform` only, measures at most 16 px and runs only while work is in
  progress. A spinner beside a terminal under load must keep dropped frames
  under 5% ([benchmarks](benchmarks.md)).
- Terminal ligatures are off by default, so commands appear as the bytes that
  run. A setting that turns them on is part of the Terminal settings (#133).

## Pages: one visual language

Rules from the second alignment pass, for every dialog page (Settings, Host
tools, Add host, the editor):

- Short labels and headings. Explanations live in a tooltip (`data-tip`, or
  an ⓘ beside the label), with at most one dim one-line hint under a field
  or page. Placeholders are generic (`user@server.example.com:22`), never a
  person's name.
- Lists are flat rows between hairlines, each with an icon; fingerprints,
  versions and paths are dim mono chips with the full text in a tooltip.
  Empty states are a dashed box with an icon and the next action.
- Status is colour: a tinted pill or a dot, green found/on/done, amber
  locked/waiting/attention, red failed, dim absent or off.
- Each page has one filled primary action; secondary actions carry an icon;
  row actions are 28–30 px ghost icon buttons with tooltips. Danger is red
  text.
- Forms are short labels over fields, grouped into titled sections with a
  `--tm-line` rule above and a dim icon, related fields side by side (port
  88 px). Number fields hold their unit inside. Every dropdown is the
  app-drawn `Select`.
- Settings pages are headings, rows and cards (Vault, Secret sources, Sync).
  The About page is an identity header (logo, version and build chips, OS),
  the data folder with a copy button, then Support and Diagnostics cards.
- SFTP panes are cards: host picker, breadcrumbs (the root without the
  `\\?\` prefix; the pencil opens a typed path), the file table, a footer of
  icon tools. Copy right is the filled primary between the panes.
- Tunnels: one bordered list of rows (status dot, name with a tinted state
  pill, mono route, one dim meta line, icon actions, More).
- Editor header: one 40 px row, breadcrumb left; quiet icon buttons with
  tooltips on the right (Source/Split/Preview segmented, Word wrap, Reveal,
  Send path to agent, Close). Save is filled only while dirty; the save state
  is text, not a pill.
- Markdown preview: a centred column of at most 820 px; h1 and h2 ruled;
  tables bordered with a `--tm-fill` header row and their own horizontal
  scroll; code blocks on `--tm-fill` with a border, radius and horizontal
  scroll; inline code as a chip. Both editor panes use thin scrollbars.
- Menus: an unavailable row is dim (label and note in `--tm-dim`, icon
  faded). A menu opened from a button at the right of a bar hangs from the
  button's right edge (`Menu align="end"`).
- The rail's host buttons are 52 px wide with 7 px padding and a
  `--tm-radius-lg` corner; the rail has a `--tm-line` edge on its right.

## Screenshots

`e2e/screens.spec.ts` captures the main screens at 1440 x 900 and 390 x 844,
light and dark:

```sh
cd apps/desktop
TAUMINUS_SCREENS=/tmp/shots pnpm exec playwright test screens.spec.ts
```
