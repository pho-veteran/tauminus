# Review a desktop UI request

Start with the user's words in the [design guide](design.md). Agree on the
stopping point before editing anything. An explanation needs links, an
experiment stays in the Lab and a proposal needs a decision. Product work
and publication each need explicit approval.

**Cite both the fixture and a separate production caller**, even for a
read-only answer. For a blocked action, give the label, condition and
reason in each. If either use is missing, say what you could not verify.

## Find the owner

1. Record `git rev-parse HEAD` and `git status --short`. Search the task index
   by label or intent. Match the declaration by path and name. Open **Where
   used** and confirm the import in the feature that supplies the state and
   handles the action. An import alone cannot show which states you can reach.
2. For a browser check, follow [setup](../CONTRIBUTING.md#build-and-run)
   through `pnpm install`. From the repository root run
   `pnpm --filter @tauminus/desktop dev:e2e`. Open `/design-gallery.html#lab`
   on the printed local origin. Use only [sample data](../apps/desktop/e2e/README.md#scenarios)
   and local callbacks. Leave the desktop backend off.
3. Try the existing props and compose controls in the feature first. If they
   cannot express the interaction, bring the missing behaviour, supported
   imports and affected callers to review before adding a shared API.

Check [keyboard access, named icons, status text and unavailable actions](plan/requirements.md)
(`24-R1`, `24-R3`, `24-R4`). Keep focus visible and respect reduced motion.
Use [tokens](design.md#tokens) in both themes. `I11` calls for 4.5:1 text
contrast. The [token tests](../apps/desktop/src/app/theme-contrast.test.ts)
check `--tm-dim` at 3:1. Record that distinction and check the rendered pair
before claiming it meets the requirement.

**If a case is missing**, use **Back to search**. Try the deliberately
unknown `#lab/sftp-next-review`. If “Next: review” finds no match, run
`git grep -n "Next: review" -- apps/desktop/src`. Search for `SftpPage`,
open **Inspect record** and follow [the caller](../apps/desktop/src/features/files/SftpPage.tsx) to
`transferReason` and [its test](../apps/desktop/src/features/files/SftpPage.test.tsx).
With both folders ready and distinct, no transfer starting and no selection,
expect “Select files to transfer”. In the 390 × 844 sample workspace, choose
**More → Transfers → New transfer → Next: destination → photos → Next: files**.
Tab to **Next: review**. Try Enter, Space and a tap, then select `notes.txt`
and check that Review becomes available. The desktop view uses two panes.
Mark focus and activation unverified until you exercise that step.
If the guide and app disagree, record both accounts
at the same revision, follow the [reference precedence](design.md#tokens)
and ask the owner to resolve any open decision. Keep the baseline intact.

## Explain why Upload can take focus

Search for “Upload” and open **Button / Explain an unavailable action**
(`button-disabled`). Follow **Source** to
[`design/Button.tsx#Button`](../apps/desktop/src/design/Button.tsx).
The [design index](../apps/desktop/src/design/index.ts) exports it.
The [SSH prompt](../apps/desktop/src/features/ssh/PromptDialog.tsx) has a
private function of the same name.

The [gallery](../apps/desktop/src/design/gallery.tsx) supplies the name
“Upload”, `disabled` and the reason “Connect the host first”. Button sets
`aria-disabled` and leaves native `disabled` off so Tab can reach it.
`aria-describedby` points to a sibling [Reason](../apps/desktop/src/design/reason.tsx),
keeping the name “Upload”. [TooltipLayer](../apps/desktop/src/design/Tooltip.tsx)
reads `data-reason` and shows “Upload. Connect the host first” on keyboard
focus or after a hover. Button's click handler prevents the default and skips
the caller's callback while disabled or busy.

Tab to Upload in `#lab/button-disabled`. Check the name and description in
the browser's accessibility tree. Try Enter, Space and a click. Expect the
action count to stay at zero. The [gallery test](../apps/desktop/e2e/design-primitives.spec.ts)
checks the tooltip. The bare gallery supplies no callback, so use the
[Button test](../apps/desktop/src/design/Button.test.tsx) to verify blocked clicks.

Under **Where used**, open [SftpPage](../apps/desktop/src/features/files/SftpPage.tsx).
`import { Button } from "@/design/Button.tsx"` reaches the same control.
When `source.ready` is false, the compact flow's “Next: destination” gets
“Connect the source to continue”. The feature owns that rule. The fixture
cannot tell you whether a host is connected. Return the links and explanation
only. Recheck `git status --short` against the starting state.

## Try a longer label and compare compact spacing

Open `/design-gallery.html#lab/button-disabled` at 1440 × 900 with a fine
pointer, light system theme and normal motion. Record both widths with
**Fit pane** selected and leave the left preset untouched.

1. On the right, set Label to “Upload selected project files”. Keep Secondary,
   Md, Disabled on, Busy off, the original reason and System motion. Try
   Default then Compact in Light, then repeat in Dark. Move focus to **Reset right**
   without activating it. Tab once to reach the button each time.
   Check label fit, focus, description and the count
   after Enter, Space and a click.
2. Uncheck Disabled on the right and press Enter on the button once. Expect
   counts of 0 left and 1 right. Choose **Reset right** without reloading.
   Compare both labels, reasons, settings and zero counts with the preset.
3. Under Appearance, choose Button `--tm-radius-sm`. Check the right button
   and choose **Apply to app preview**. Open **Dialog** (`#lab/dialog`),
   choose `--tm-radius-xl`, then **Open dialog** on the right. Inspect it,
   press Escape and apply the second choice. Stay in this tab. A link
   reopens a preset and reloading clears the draft.
4. Open **App Preview** (`#lab/app/ten-hosts`) with **Changes (2)**. Check
   Home is selected. Open [Add host](../apps/desktop/src/features/hosts/AddHostDialog.tsx)
   and move from Quick connect to Name. Type “Review box” there.
   Press F6 to reach the toolbar. Check the outline on Original. Switch
   Original → Preview twice with the dialog open. Check computed radii
   against the [tokens](../apps/desktop/src/design/tokens.css) below.
   **Return to workspace** should refocus Name. Check the same input, value,
   sidebar selection and the form's own labels and availability. Do not submit.
5. Press F6, open **Changes (2)** and choose **Revert Button**. Check the
   remaining Dialog choice. Choose **Reset draft**, then **Back to components**.

| Desktop view | Cancel | Dialog |
|---|---|---|
| Original | 6 px | 8 px |
| Preview with both choices | 4 px | 12 px |
| Preview after Revert Button | 6 px | 12 px |
| Reset draft, Changes (0) | 6 px | 8 px |

Report observations and a recommendation only. The [styles](../apps/desktop/src/design/primitives.css)
reach other `.tm-btn` and `.tm-dialog` users too, including the private
prompt buttons. Full-screen dialogs stay square. Because both panes run the
same code, compare separate revisions before proposing a new default.

## Propose a change to Add project on a host

Follow `#lab/host-row` into App Preview. The gallery's dev-box is only a
menu sample. On desktop, press F6 to leave the terminal, then Tab to
**This computer** in Hosts and projects. Move down to dev-box, press Shift+F10,
find “Add project…” and press Escape. Check focus returns to dev-box.
At phone width, open Hosts and choose **More actions for dev-box**.
Find “Add project…” in the sheet. If the Close tooltip is showing, press
Escape to dismiss it first. Escape in the sheet returns to the actions button.

[HostsPanel](../apps/desktop/src/features/hosts/HostsPanel.tsx) supplies
`projectsReady` and opens the project dialog for the chosen host.
[HostTree](../apps/desktop/src/features/hosts/HostTree.tsx) renders private
`features/hosts/HostTree.tsx#HostRow`. It passes a small
[IconButton](../apps/desktop/src/design/Button.tsx) named “Add project on
dev-box” to `Item` through `rowActions` when projects are ready and the host
is present. The plus stays out of the tab order. The row menu provides the
keyboard path.

For extra space beside the plus, propose adjusting its placement in
`HostRow` only. Keep it private. Editing `Item` reaches other tree rows.
Changing a shared IconButton default can reach [Dialog](../apps/desktop/src/design/Dialog.tsx)
Back and Close too. The plus sets `size="sm"` explicitly. A different
default size would miss it.

Before approval, check long host names and touch targets at narrow widths.
For a separately authorised patch, rerun [row actions](../apps/desktop/src/features/hosts/HostTree.test.tsx),
[project readiness](../apps/desktop/src/features/hosts/HostsPanel.test.tsx),
[dialog focus return](../apps/desktop/src/features/hosts/ProjectDialog.test.tsx)
and [keyboard menus](../apps/desktop/e2e/tree-menus.spec.ts). To revert,
undo only the host row layout change and repeat those checks. Stop at the proposal.

## Review handoff

Copy this into the review. Keep sample values synthetic. Mark missing links
or checks **unverified** with the reason and next check. Record failures.

```text
Revision and task | requested stopping point
Declaration key and supported import (or private parent) | owner and affected callers
Fixture link and production caller link | label, condition and reason in each
Guide and case URL | sample data and starting state
Browser and viewport | pane widths, themes, density, motion and token choices
Ordered steps including reset | expected behaviour | actual observations
Source and test links | commands and results | limits and remaining unknowns
Recommendation | decision needed and rollback
```

Ask a reviewer to replay just the handoff. If they need a hint, add the
missing step and repeat it. Share only anonymised findings and corrections.

## Walkthrough findings

In the first Upload walkthrough, the reader found Button and its accessible
description unaided. They identified a production caller only after a
prompt. The [entry point](../CONTRIBUTING.md) and handoff now ask for both
uses explicitly. On a second independent read from CONTRIBUTING.md, the
reader found the fixture and SFTP caller, both reasons, the description
and the blocked-click check without a hint or a file edit.

At 1440 × 900 the independent replay measured two 668 px panes. The longer
label fit on one line in both themes. Compact reduced the button height
from 30 to 26 px. The counts, reset and four radius pairs matched the
steps above. Keep the current defaults until a separate comparison covers
other callers and narrower widths. The replay also revealed a missing
focus outline on F6 and a phone-only route through the host card.

[Design guide](design.md) · [Contributing](../CONTRIBUTING.md)
