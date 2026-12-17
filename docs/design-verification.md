# Verify Design Lab and desktop parity

Use this checklist for [DS-05](https://github.com/pho-veteran/tauminus/issues/6).
Copy the [review matrix](#review-matrix) into the closing review for
[the epic](https://github.com/pho-veteran/tauminus/issues/1). Keep it open while a
required demonstration is missing, a check fails or a difference remains unexplained.

Use [23-R1, 23-R11 and I9](plan/requirements.md) for device layouts, touch and
keyboard visibility. Check 24-R1 through 24-R4 for keyboard access, dialog
focus, names, non-colour status cues and unavailable actions. Check I11 against
the measured token contrasts below.

## Record the run

- [ ] Record the previous product SHA, candidate SHA and clean status with
  `git rev-parse HEAD` and `git status --short` in each checkout. The original
  reference is `2fee09b95fa6ab90deaf20aa46d1ec21f00e113f`. If unrelated work
  landed, compare against the candidate's immediate base too and explain the drift.
- [ ] Use the same OS, browser build, fonts, zoom, device scale and motion
  preference for both runs. Record them with the seed, viewport, theme, density,
  commands and results. Follow [setup](../CONTRIBUTING.md#build-and-run) in each
  checkout. Run the commands below from the repository root in PowerShell.
- [ ] Use the [browser harness](../apps/desktop/e2e/README.md) with synthetic
  data only. Keep retries at zero. Stop any previous server on the selected port
  before switching revisions so Playwright starts the right checkout.

## Run the checks

```powershell
$env:TAUMINUS_E2E_PORT = '15326'
pnpm --filter @tauminus/desktop test:exports
pnpm --filter @tauminus/desktop test
pnpm --filter @tauminus/desktop e2e e2e/design-primitives.spec.ts e2e/tree-menus.spec.ts e2e/scenarios.spec.ts --workers=3 --retries=0
pnpm --filter @tauminus/desktop e2e 'e2e/design-lab.*\.spec\.ts' e2e/design-studio.spec.ts e2e/design-stories.spec.ts e2e/playground.spec.ts --workers=3 --retries=0
pnpm --filter @tauminus/desktop build
```

On the integrated candidate, [check the guides](design.md#check-the-guides)
and follow the [inventory guide](design-inventory.md).
Run `pnpm --filter @tauminus/desktop check:inventory` before regenerating with
`pnpm --filter @tauminus/desktop inventory` so a rewrite cannot hide stale data.
Check the diff in a clean checkout. Record both commands and the Lab spec names
that ran. An empty test selection or a skipped capture gives no evidence.

### Walk the three cases

Start `pnpm --filter @tauminus/desktop dev:e2e --port 15326` and open
`/design-gallery.html#lab`. Record keyboard order, visible focus, names,
descriptions and the focus target after each reset. Repeat the main path with
a screen reader and record its version, the browser and what it announced.

- [ ] **Navigation.** Check that `#lab` and `#lab/button` open **Button** in
  **Preview** with only Right visible. Switch to **Compare**. Check that
  the inspector starts on Right. Use **Edit left** and **Edit right** to
  change each side independently. Check the inspector position on desktop
  (right) and phone (below the preview). Switch examples with a search
  active. On a phone, open **Components**. Narrow results with **Filters**
  and clear them. Try a [story](../apps/desktop/src/design/lab/Stories.tsx)
  such as **Select** in the preview.
- [ ] **Lookup.** Follow **Unavailable action** (`#lab/button-disabled`),
  **Saving** (`#lab/saving`) and **HostRow** (`#lab/host-row`) from guide
  to example and back. Open **Evidence** in the inspector for runnable
  cases. Match each source, caller and test to its inventory key.
  Distinguish the shared Button from the private PromptDialog Button. Check
  the **Textarea** story (`#lab/textarea`) and match **Host notes** to
  `design/Field.tsx#Textarea`. Review the limits of caller discovery. Open
  an unknown case and use **Back to search**. For an empty result use
  **Clear filters**. If the catalogue fails to load, choose **Retry** in
  **Components**. Check that search regains focus and retains the query,
  filters and applied changes.
  Return to **Properties** to edit a runnable example.
- [ ] **Upload.** Open **Unavailable action** and check that it starts in
  **Compare**. Tab to each Upload. Its name is “Upload” and its description is
  “Connect the host first”. Check the tooltip and zero actions after Enter,
  Space and a pointer attempt. Choose **Edit right**, clear **Disabled**
  in the inspector and activate the right Upload once. Expect right 1,
  left 0. Enable **Busy** and check that repeated activation keeps the count.
  Change width, theme and density independently. Try **Reset right** and
  check that Left stays unchanged. Reset Left and compare with a fresh load.
- [ ] **Saving.** Check that **Compare** opens with Button and Pill showing
  the same text and a turning arc of at most 16 px. Check the static mark
  with OS reduced motion. Restore normal motion and set **Motion** to
  **Reduced** in the inspector for Right alone. Check that Left still turns.
- [ ] **HostRow.** In **App Preview**, choose **Ten hosts**. With Home
  selected under **This computer**, press F6 to focus **Version set**. Tab
  through the toolbar to This computer, then use Down to reach dev-box
  without changing the Home selection. Use Left to hide cloudops-copilot
  and Right to restore it. Open the menu with Shift+F10 and press Escape
  to return focus to dev-box. Verify Home still has `aria-selected="true"`.
  Check for off-origin requests and sockets from startup through dismissal.
  Repeat through the HostRow link.

### Check App Preview separately

- [ ] Start at `/design-gallery.html#lab`. Check **Customize** in the Lab
  and in **App Preview**. Expect the accessible description
  “No components in your draft”. Check that the **Sample data** group
  contains **Studio** and **Ten hosts**. From the workspace, press F6.
  Expect focus on a single button named **Version set**. Its visible text
  and accessible description should both be “Original”.
- [ ] Open **Version set**. Check that the listbox starts with **Original**
  selected, followed by **Compact v2**, **Compact v3** and **Raised v2** in
  slug order. Check that **My draft** and a standalone **Preview** button
  are absent. Use Down and Up to move the highlight. Press End to reach
  **Raised v2**, Home to return to **Original**, then type `ra` to highlight
  **Raised v2** again. Press Escape. Focus should return to **Version set**
  with **Original** unchanged. Press F6 to return to the workspace.
- [ ] Open `/design-gallery.html?set=compact-v2#lab/app/studio` and
  `/design-gallery.html?set=raised-v2#lab/app/ten-hosts` separately. Each
  should open the requested sample with the named set active. Open
  **Version set** and choose **Compact v3**. Check that the button keeps
  its accessible name. Its text and description should now read “Compact v3”.
  Compare Button and Dialog with the [set files](../apps/desktop/playground/README.md#choose-a-version-set).
  Switch samples and refresh. Check that the new sample and selected set
  survive in the URL, the draft stays empty and selecting a set writes
  nothing to files or `localStorage`.
- [ ] Select **Original**. Check baseline styles and removal of `set`.
  Try an unknown slug. Expect an alert and the original styles. Select
  **Original** to clear the alert and the query parameter. Confirm that
  `?set=compact-v2#lab/button` leaves the component example unchanged.
  In App Preview, try `?set=raised-v2&draft=file` before the hash. Only
  the named set should load. Try `?draft=file` alone, then refresh and
  check that the file loaded only once.
- [ ] Start fresh in the Lab. In the inspector, use **Apply to app preview**
  for Button `--tm-radius-sm`, then Dialog `--tm-radius-xl` in the same tab.
  Check that **Customize** describes “1 component in your draft”, then
  “2 components in your draft”. Open **App Preview**. Check that **Studio**
  (`#lab/app/studio`) starts with the
  [seeded agent workspaces](../apps/desktop/e2e/fixtures/studio.ts). Select
  **Query log** on desktop and switch between **Original** and **My draft**.
  Check that the tab and its content survive. On a phone, open **Agents**,
  select **NLP on gpu-lab**, then open **More → Files**. Look for
  `metrics.json` and return to **Hosts**.
- [ ] Choose **Ten hosts** (`#lab/app/ten-hosts`), then **Studio** to switch
  back. Check that only the workspace reloads and **My draft** stays
  selected. Return to **Ten hosts** and choose **Compact v3**. Check that
  **Customize** still describes “2 components in your draft”. Select
  **My draft**. Confirm that both radii return and `set` leaves the URL.
- [ ] On desktop, leave Home selected, focus dev-box, then open
  Add host and type `Sample machine` in Name. Press F6 to focus **Version set**.
  Press Enter to open the list. Check that **My draft** is selected just
  after **Original**. Press Home and Enter to choose **Original**. Reopen
  the list, move down to **My draft** and press Enter. Press F6 from the
  closed selector to return to Name. Repeat the round trip. Compare computed
  radii to the token values and check that the same dialog DOM node, input
  value, selected Home project and app instance survive.
- [ ] Try **Return to workspace** as an alternative to the second F6. Edit
  the name, then use **Customize → Revert Button**. Confirm that Dialog
  remains and the description reads “1 component in your draft”. Choose
  **Raised v2**, then set **Customize → Button version** to **v2 / compact**.
  Check that **My draft** becomes active with two components and the
  Dialog radius intact. Use **Reset draft**. Check baseline styles, the absence of
  **My draft** and the description “No components in your draft”.
  Choose **Back to components**, reapply both radii and use **Reset right**
  on Button. Check that only the Dialog radius remains. Reload the page and
  open a clean app with no draft or changed preferences. Check that no native
  client, real host or off-origin service was used. Keep preview screenshots
  separate from the product pairs.

### Check the original UI and release

- [ ] Open bare `/design-gallery.html`. Tab through Saving, Plain, Small and
  Upload. Confirm the Upload reason and focus outline. Escape dismisses the
  tooltip and keeps focus on Upload. Tab moves to More actions. On the long
  menu, use Shift+F10, End and Escape. Action 20 must scroll into view and
  focus must return to the opener.
- [ ] With OS reduced motion off, set `data-motion="reduced"` on the
  document root. Both Button and Pill replace their arc with a static mark
  and keep the exact label “Saving”.
- [ ] Open md. Measure the [scrim](../apps/desktop/src/design/dialog-viewport.ts)
  by `clientWidth` and `clientHeight`. Expect a 540 px dialog with Close at
  640 × 560 and full size with Back at 639 × 560 and 640 × 559. At each size
  type `web-1`, check Tab wraps, press Escape and activate Keep editing.
  Check text and focus, then Escape, Tab and Discard. Focus returns to Open md.
- [ ] Repeat at phone width and in landscape. Check keyboard access without
  hover, 40 px coarse targets, visible fields and reachable actions with the
  software keyboard. Record device, native webview and input methods actually
  exercised. Mark any limits of desktop Chromium emulation.
- [ ] Verify [I11](plan/requirements.md) with the
  [guide](design.md#tokens) and [contrast tests](../apps/desktop/src/app/theme-contrast.test.ts).
  Require 7:1 for `--tm-text` and at least 4.5:1 for `--tm-text2`,
  `--tm-muted` and `--tm-dim` on the window, rail, pane and elevated surfaces.
  Check dim text on selection, hover and press fills too. Compare System
  under both OS preferences with explicit Light and Dark.
- [ ] Run `pnpm --filter @tauminus/desktop test src/features/editor/bundle.test.ts`
  to isolate the [release checks](../apps/desktop/src/features/editor/bundle.test.ts).
  Inspect all production chunks including lazy imports, HTML and CSS for the
  gallery entry, Lab modules, fixtures, catalogue and scoped styles. Confirm
  the negative builds identify the offending module or asset. Check the
  [CI fake-shell guard](../.github/workflows/ci.yml) separately. After the
  production build, `rg -l -F 'command not found' apps/desktop/dist/assets`
  should return no matches (exit 1).

## Compare the product

Run once per revision with a fresh absolute directory. The
[screen suite](../apps/desktop/e2e/screens.spec.ts) starts at 1440 × 900,
boots `ten-hosts` and shows the sidebar. For phone width it resizes to
390 × 844 and opens Hosts. It writes PNGs for human review.

```powershell
$env:TAUMINUS_SCREENS = Join-Path ([IO.Path]::GetTempPath()) ("ten-hosts-" + (git rev-parse HEAD) + "-" + [guid]::NewGuid())
pnpm --filter @tauminus/desktop e2e e2e/screens.spec.ts --workers=3 --retries=0 --grep 'ten-hosts '
Get-ChildItem -LiteralPath $env:TAUMINUS_SCREENS -Filter 'ten-hosts-*.png' | Select-Object Name, Length
```

Confirm four nonempty images per revision. Attach the following browser pairs
in order, link both images and explain every visible difference. Correct and
recapture unintended changes before closing.

| PNG stem | Before | After | Difference and disposition |
| --- | --- | --- | --- |
| ten-hosts-desktop-dark | | | |
| ten-hosts-desktop-light | | | |
| ten-hosts-phone-dark | | | |
| ten-hosts-phone-light | | | |

## Desktop reader and contrast observations

The [integrated playground at 4319918e](https://github.com/pho-veteran/tauminus/tree/4319918e873060f5b685d2d55f5fc4896196b169)
ran in e2e mode on loopback with its bundled catalogue. This keyboard run
used Orca 48.6, AT-SPI 2.58.3 and Chromium 149.0.7827.53 on Alpine Linux.
Each step recorded the focused element separately from Orca's speech output.

| Path | Observed result |
| --- | --- |
| Upload | From the heading, Tab reached Preview, Compare, Edit left, Reset left and Upload. The next three stops were Edit right, Reset right and Upload. Both buttons announced “Upload button grayed” and “Connect the host first”. |
| Right pane | After the variants, Tab reached Properties, Evidence, Left, Right, Label, Size, Icon and Disabled. Space cleared Disabled. Shift+Tab back to the right Upload and Enter produced one “Actions 1” announcement. Left stayed at zero. |
| Reset | Shift+Tab reached Reset right. Enter kept focus on Reset right, the counts returned to zero and Tab reached the unavailable Upload again. |
| Saving | Orca read “Saving button grayed”. Down reached “Saving” for the adjacent Pill. The separate browser checks cover motion. |
| HostRow | F6 reached Original from Terminal input. Tab reached This computer. Down moved through the expanded tree to dev-box, with Home still selected. Left and Right changed the row's expanded state. The speech log skipped intermediate rows. Shift+F10 announced “Actions for dev-box menu”. Escape restored focus and Orca read “dev-box”. |
| Add host | Ctrl+Shift+O opened Quick connect. Four Tabs reached Name. After typing “Sample machine”, F6, Enter, Tab, Enter and F6 returned to the same input. Orca read “Name entry Sample machine”. |

The reader run used an empty draft and a virtual display. A separate browser
check verified the two radii together. Native webviews, physical touch input
and on-screen keyboards remain unverified.

In Chromium 159 at the same revision, the dark **Primary** variant selector
measured 4.58:1 at rest, 4.20:1 on hover and 4.41:1 on press. The
[Lab checks](../apps/desktop/e2e/design-lab.spec.ts) require the unfiltered
text and background token pair and an underline for both **Primary** and
**Apply to app preview** on hover and press. Verify the actual colors in
both themes. Include placeholders, the empty draft, selected results and
the **F6** hint. Account for opacity and filters on ancestors.

I11 applies to dim metadata and unavailable Button text. Check the actual
**Upload** label in the gallery and in `#lab/button-disabled`. In the
`ten-hosts` workspace check the Inspector filter at rest and on focus,
the project path, inactive host rows and the shortcut in Search commands.
At 390 × 844 open Hosts and check the search hint and **Add project** on
build-mac. Use the unrounded ratios for the 4.5:1 threshold.

Chromium 159 on Windows produced these ratios against the base at
`f4c178ea`. The values include the background fills and opacity of the
ancestors. Upload gave the same results in System and the explicit palettes.

| Rendered text | Light before | Light after | Dark before | Dark after |
| --- | ---: | ---: | ---: | ---: |
| Upload, unavailable | 3.30 | 6.10 | 4.55 | 6.86 |
| Filter files | 3.83 | 5.02 | 3.93 | 5.84 |
| Filter files, focused | 3.54 | 4.63 | 3.55 | 5.28 |
| Inactive project, pipelines | 3.90 | 5.77 | 5.18 | 6.69 |
| Add project, phone | 5.61 | 6.03 | 3.99 | 9.08 |

## Review matrix

Link the completed delivery PRs alongside the issues. For each row include
the observed result, evidence link, platform limits and any unverified claim.
Separate source inspection, browser observations and human review.

| Epic criterion | Delivery | Revision and command or steps | Result and evidence | Gaps or decision |
| --- | --- | --- | --- | --- |
| Find | [DS-01](https://github.com/pho-veteran/tauminus/issues/2) | | | |
| Understand | [DS-02](https://github.com/pho-veteran/tauminus/issues/3) | | | |
| Try and check context | [DS-03](https://github.com/pho-veteran/tauminus/issues/4) | | | |
| See the whole app | DS-03 | | | |
| Hand off, independent contributor and coding agent outcomes | [DS-04](https://github.com/pho-veteran/tauminus/issues/5) | | | |
| Protect the app, original UI and release | [DS-05](https://github.com/pho-veteran/tauminus/issues/6) | | | |
| Protect the app, four browser pairs | DS-05 | | | |
| Closure, five linked deliveries and discrepancy decisions | [Epic](https://github.com/pho-veteran/tauminus/issues/1) | | | |
