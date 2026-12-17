# Review a desktop UI request

Start with the user's words in the [design guide](design.md). Agree on the
stopping point before editing anything. An explanation needs links, an
experiment stays in the Lab and a proposal needs a decision. Product work
and publication each need explicit approval.
For a [file experiment](../apps/desktop/playground/README.md), record both
version paths in the review handoff. For a named set, include the full
App Preview URL so a reviewer can open the same sample and set in one click.

**Cite both the fixture and a separate production caller**, even for a
read-only answer. For a blocked action, give the label, condition and
reason in each. If either use is missing, say what you could not verify.

## Find the owner

1. Record `git rev-parse HEAD` and `git status --short`. Search the task index
   by label or intent. Match the declaration by path and name. Confirm the
   import in the feature that supplies the state and handles the action.
   An import alone cannot show which states you can reach.
2. For a browser check, follow [setup](../CONTRIBUTING.md#build-and-run)
   through `pnpm install`. From the repository root run
   `pnpm --filter @tauminus/desktop dev:e2e`. Open `/design-gallery.html#lab`
   on the printed local origin. Use only [sample data](../apps/desktop/e2e/README.md#scenarios)
   and local callbacks. Leave the desktop backend off.
3. The [playground](design.md#use-the-playground) opens **Button** in
   **Preview**. Search the sidebar by task, name or path. Use **Filters**
   to narrow the list. On a phone, open **Components** to reach search.
   For a runnable example, open **Evidence** in the inspector and expand
   **Where used** to find callers.
4. Try the existing props and compose controls in the feature first. If they
   cannot express the interaction, bring the missing behaviour, supported
   imports and affected callers to review before adding a shared API.

Check [keyboard access, named icons, status text and unavailable actions](plan/requirements.md)
(`24-R1`, `24-R3`, `24-R4`). Keep focus visible and respect reduced motion.
Use [tokens](design.md#tokens) in both themes. I11 requires at least 4.5:1
for dim metadata, placeholders and unavailable Button labels. Run the
[token tests](../apps/desktop/src/app/theme-contrast.test.ts) and check
[rendered text](design-verification.md#desktop-reader-and-contrast-observations)
with the actual background, including focus fills and ancestor opacity.

**If a case is missing**, choose **Back to search**. Try this with the
unknown case `#lab/sftp-next-review`.
Use **Clear filters** to remove any previous query and filters. If the
catalogue fails to load, check `inventory.json` and `guides.json` and choose
**Retry** in **Components**. Focus returns to search. Your query, filters and
draft stay in place.
For a workspace load error, **Retry** inside App Preview reloads only the sample.

If “Next: review” finds no match, run
`git grep -n "Next: review" -- apps/desktop/src`. Search for `SftpPage`,
inspect its catalogue record and follow
[the caller](../apps/desktop/src/features/files/SftpPage.tsx) to `transferReason`
and [its test](../apps/desktop/src/features/files/SftpPage.test.tsx).
With both folders ready and distinct, no transfer starting and no selection,
expect “Select files to transfer”. In **Ten hosts** at 390 × 844, choose
**More → Transfers → New transfer → Next: destination → photos → Next: files**.
Tab to **Next: review**. Try Enter, Space and a tap, then select `notes.txt`
and check that Review becomes available. The desktop view uses two panes.
Mark focus and activation unverified until you exercise that step.
If the guide and app disagree, record both accounts
at the same revision, follow the [reference precedence](design.md#tokens)
and ask the owner to resolve any open decision. Keep the baseline intact.

## Explain why Upload can take focus

Search for “Upload” and choose **Button Playground design/Button.tsx**.
That [search result](../apps/desktop/e2e/design-lab.spec.ts#L47-L96) opens
**Unavailable action** (`#lab/button-disabled`). In the inspector, open
**Evidence** and follow **Source** to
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

Under **Evidence → Where used**, open [SftpPage](../apps/desktop/src/features/files/SftpPage.tsx).
`import { Button } from "@/design/Button.tsx"` reaches the same control.
When `source.ready` is false, the compact flow's “Next: destination” gets
“Connect the source to continue”. The feature owns that rule. The fixture
cannot tell you whether a host is connected. Return the links and explanation
only. Recheck `git status --short` against the starting state.

## Compare named sets in App Preview

Open [Compact v2 in Studio](http://localhost:1420/design-gallery.html?set=compact-v2#lab/app/studio)
or [Raised v2 in Ten hosts](http://localhost:1420/design-gallery.html?set=raised-v2#lab/app/ten-hosts)
on the dev server. Substitute the printed origin if needed. Under **Sample data**,
choose **Ten hosts** and open **Add host**. Open **Version set** and choose
**Compact v2**. Reopen the list to try **Compact v3** and **Raised v2**.
Compare button spacing and shadow in the same open form. All three use the
roomy Dialog. Choose **Original** to compare both controls with the product.
Reselect the set under review before copying the URL.

## Try a longer label and compare compact spacing

Open `/design-gallery.html#lab/button-disabled` at 1440 × 900 with a fine
pointer, light system theme and normal motion. **Compare** opens with
Right selected. Record both widths with **Fit pane** selected. Leave the
left preset untouched. Use the inspector for settings and the previews
for interaction. Wait for both Upload buttons before testing keyboard focus.
If the frame was still loading, return to **Edit right** and repeat the two
Tab presses.

1. Choose **Edit right** above the pane. In **Properties**, set **Label**
   to “Upload selected project files”.
   Keep Secondary, Md, Disabled on, Busy off, the original reason and System
   motion. Try Default then Compact in Light, then repeat in Dark. For each
   combination, click **Edit right** and press Tab twice, through **Reset right**
   to the preview button. Check label fit, focus, description and the count
   after Enter, Space and a click.
2. Clear **Disabled** in the inspector and press Enter on the right button
   once. Expect counts of 0 left and 1 right. Choose **Reset right** without
   reloading. Compare both labels, reasons, settings and zero counts with
   the preset.
3. If the Upload search is still active, choose **Clear filters**. Open
   **Actions → Button** (`#lab/button`). It opens **Preview** with only the
   Right pane visible. Set **Button corner radius** to `--tm-radius-sm`.
   Check the button there and choose **Apply to app preview**.
   In the same tab, open **Dialog** (`#lab/dialog`). Set **Dialog corner radius**
   to `--tm-radius-xl`, then choose **Open dialog** in the preview. Inspect
   it, press Escape and apply the second choice. Reloading the page clears the draft.
4. Open **App Preview** (`#lab/app/studio`). Check that **Studio** shows
   four agent panes. Look for Ubuntu on **dev-box**, Debian on **ci-runner-02**,
   Alpine Linux on **edge-ams-1**, macOS on **build-mac** and Raspberry Pi OS
   on **pi-lab**. Choose **Ten hosts** (`#lab/app/ten-hosts`). The same hosts
   should keep their OS icons. On a phone, open **Hosts** first. Scroll
   within the host list to see the remaining rows.
   Only the workspace reloads. Check that **My draft** is selected and
   **Customize** has the description “2 components in your draft”. Check
   the **Home** selection under **This computer**. Open [Add host](../apps/desktop/src/features/hosts/AddHostDialog.tsx)
   and press Tab four times from **Quick connect** to **Name**. Type “Review box”.
   Tabbing past blank **Host name or IP** and **User name** fields can trigger
   validation independently of the appearance settings. Let the login lookup
   finish before comparing the form. Its temporary key-file hint can disappear
   even if you leave focus on Name.
   Press F6. Check that **Version set** has a visible focus outline and
   shows **My draft**. Press Enter, Home and Enter to choose **Original**.
   Reopen the list, type `my` and press Enter to restore **My draft**.
   Press F6 from the selector to refocus Name. Repeat the comparison,
   using **Return to workspace** for the last step. Compare the computed
   radii with the [token values](../apps/desktop/src/design/tokens.css)
   below. Check the same input, value, sidebar selection and the form's own
   labels and availability. Do not submit.
5. Press F6, open **Customize** and choose **Revert Button**. Check the
   remaining Dialog choice and the description “1 component in your draft”.
   Choose **Reset draft**. Expect “No components in your draft” and check
   that **My draft** disappears.
   Use **Studio** to return to the agent sample or **Back to components**
   to resume editing components.

| Desktop view | Cancel | Dialog |
|---|---|---|
| Original | 6 px | 8 px |
| My draft with both choices | 4 px | 12 px |
| My draft after Revert Button | 6 px | 12 px |
| Original after Reset draft | 6 px | 8 px |

Report observations and a recommendation only. The [styles](../apps/desktop/src/design/primitives.css)
reach other `.tm-btn` and `.tm-dialog` users too, including the private
prompt buttons. Full-screen dialogs stay square. Because both panes run the
same code, compare separate revisions before proposing a new default.

## Propose a change to Add project on a host

Open **HostRow** (`#lab/host-row`) and follow its link to **Ten hosts**.
The gallery's dev-box is only a menu sample. On desktop, press F6 to move
from the terminal to **Version set**. Tab through the toolbar to **This computer**
in Hosts and projects. Move down to dev-box, press Shift+F10, find
“Add project…” and press Escape. Check that focus returns to dev-box.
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
Guide and case URL | workspace sample, version set URL or draft choices and starting state
Browser and viewport | Preview or Compare, side edited and pane widths
Theme, density, motion and token choices
Ordered steps including reset | expected behaviour | actual observations
Source and test links | commands and results | limits and remaining unknowns
Recommendation | decision needed and rollback
```

Ask a reviewer to replay just the handoff. If they need a hint, add the
missing step and repeat it. Share only anonymised findings and corrections.

## Walkthrough findings

Record your observations before opening the [earlier reviews](https://github.com/pho-veteran/tauminus/pull/10).
That record separates the independent source reading, browser replay and
outstanding newcomer exercise. Use the [comparison images](https://github.com/pho-veteran/tauminus/blob/b4d0f7b3f6edf4ff9aee32005af91df14729b87d/docs/design-lab-evidence/lab-31e41120/README.md)
to check the workspace and both appearance settings after the replay.

[Design guide](design.md) · [Contributing](../CONTRIBUTING.md)
