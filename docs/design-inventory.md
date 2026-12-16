# Desktop component inventory

Start with [inventory.json](../apps/desktop/design-catalogue/inventory.json).
Search for a label such as `Upload`, then use the full `key` to find its declaration.
The part before `#` is relative to [src](../apps/desktop/src/). The line helps you
jump to a declaration and can change without changing its identity.

| Task | Key | Where to look |
| --- | --- | --- |
| Why is Upload unavailable? | `design/Button.tsx#Button` | [Gallery](../apps/desktop/src/design/gallery.tsx#L46-L58) → [Button](../apps/desktop/src/design/Button.tsx#L63-L111) → [Reason](../apps/desktop/src/design/reason.tsx#L9). Compare [Signing in](../apps/desktop/src/features/hosts/AddHostDialog.tsx#L556) and the [tooltip test](../apps/desktop/e2e/design-primitives.spec.ts#L231-L249). |
| Which busy mark does Saving use? | `design/Button.tsx#Spinner` | [Button](../apps/desktop/src/design/Button.tsx#L99) and [Pill](../apps/desktop/src/design/Pill.tsx#L29) render it. Check both [motion settings](../apps/desktop/e2e/design-primitives.spec.ts#L35-L70). |
| Where is the host menu? | `features/hosts/HostTree.tsx#HostRow` | [HostTree](../apps/desktop/src/features/hosts/HostTree.tsx#L659) owns this private row. Use [ten-hosts](../apps/desktop/e2e/fixtures/scenarios.ts#L82), open the sidebar and focus dev-box. See the [tree tests](../apps/desktop/src/features/hosts/HostTree.test.tsx#L385). |

The [SSH prompt Button](../apps/desktop/src/features/ssh/PromptDialog.tsx#L291)
is private. The shared [Field](../apps/desktop/src/design/Field.tsx#L25) also
has namesakes in [host editing](../apps/desktop/src/features/hosts/HostEditForm.tsx#L1044),
[sync](../apps/desktop/src/features/sync/SyncSettings.tsx#L672) and
[keys](../apps/desktop/src/features/vault/KeysPage.tsx#L940). Start a local fix
in its owner. For shared changes, inspect every caller and check
[the tokens](design.md#tokens), [control names and disabled reasons](design.md#primitives)
against [I11](plan/requirements.md#L761) and [24-R3 and 24-R4](plan/requirements.md#L583-L584).

## Rebuild and check

From the repository root with [desktop dependencies](../CONTRIBUTING.md#build-and-run)
installed, rebuild with one command.

```sh
pnpm --filter @tauminus/desktop inventory
```

Run `pnpm --filter @tauminus/desktop check:inventory` to compare the checked-in
data with the working tree without writing. Use
`pnpm --filter @tauminus/desktop test:inventory` for synthetic fixtures plus
the same check. If a key goes stale, check its callers, update the keyed notes
and any linked guides, then regenerate. The [scanner](../apps/desktop/scripts/design-inventory.mjs)
pins the **reviewed source** revision. Update the pin and the counts below when
reviewing a different source snapshot. A commit that only regenerates the file
does not change the pin.

## Reading the evidence

- `area` gives ownership. A feature module export stays feature-owned.
  `imports` lists module specifiers, with the design index first if available.
  `indexExports` and `moduleExports` give the actual exported names, including
  aliases and `default`. Private records have no import. Only runtime paths
  through re-exports count. A type-only star does not expose a component.
- `callers` lists distinct repository paths with a resolved opening JSX tag,
  including the declaring file for local composition. It also includes the
  named exports selected by the lazy imports in [Root](../apps/desktop/src/app/Root.tsx#L96-L106).
  `tests` lists JSX test consumers and specifically linked tests. Reviewed
  links must point to existing `.test.ts`, `.test.tsx`, `.spec.ts` or
  `.spec.tsx` files under `src` or `e2e` in the desktop package. Output uses
  repository-relative paths with forward slashes.
  An empty list means no match in this search.
- `direct` means a gallery tag. `parent` means a component one JSX edge below a
  direct example. `parents` contains keys. Both use `/design-gallery.html`
  on `pnpm --filter @tauminus/desktop dev:e2e`. A `scenario` route is a
  [fixture name](../apps/desktop/e2e/README.md), with its parent checked in source.
  `unverified` has a null route. Open a caller and identify the input or action
  that reaches it before adding an example.
- `confidence: "source"` describes a static link. A conditional branch may
  never run for the example's props. For instance, the gallery's Upload
  supplies a reason, while its Switch does not. Record actual interactions
  and test outcomes separately with the revision and environment.
  `needs review` flags missing examples and unresolved lookups. The keyed
  notes keep free-form search terms separate from evidence. Upload and
  Saving must match the label and props together on the intended gallery
  element. Scenario names must be keys in the [fixture registry](../apps/desktop/e2e/fixtures/scenarios.ts).
  A conflicting expectation reports the key and both values.

## Search boundary

The scanner loads TypeScript with explicit roots so same-name `.ts` and
`.tsx` files coexist. It inventories top-level TSX functions, function or
arrow bindings, and `memo`, `forwardRef` and `lazy` bindings under
`src/design`, `src/app` and `src/features`. Names start with a capital
letter and contain letters and digits. Anonymous defaults use `#default`.
TypeScript symbols connect renamed imports, namespace members and re-exports
to one definition. A simple value alias adds no declaration. A named wrapper
has its own declaration. Context objects, classes, hooks, types and constants
are outside this rule.

The gallery supplies examples only. The app entry supplies callers only.
Test and spec files supply test paths only. The scanner skips fixture and
benchmark directories and file suffixes (`fixture`, `fixtures`, `bench`,
`benchmark` and `benchmarks`). Test helper directories, test-support and
loading-support modules, the icon adapter, `src/design/lab` and other
source trees supply no declarations or callers. The scanner reads local source without importing application code.
The production entry has no dependency on this inventory.

The scanner flags indexed and conditional component choices for review
even when one candidate also has a direct example. A choice between two
literal HTML tags needs no component lookup. The search stops at callbacks
passed as values and arbitrary factories. See `review` for the seven
computed icon lookups at this revision in Palette, AgentStatusIcon,
TransferQueue, HostToolsDialog, FileIcon and PhoneTerminal (two). Follow each lookup table with the actual key before
drawing a conclusion about usage.

## Counts at `2fee09b9`

The 22 design exports split into 15 direct gallery examples, two via
parents (Spinner and Reason) and five with callers but no gallery route.
Check those five in context.

| Export | Example caller and next check |
| --- | --- |
| BrandMark | [HostTree](../apps/desktop/src/features/hosts/HostTree.tsx#L1217) — compare a known OS with its fallback. |
| AgentIcon | [TabStrip](../apps/desktop/src/features/workspace/TabStrip.tsx#L563) — compare an agent with and without a mark. |
| ShellIcon | [TabStrip](../apps/desktop/src/features/workspace/TabStrip.tsx#L567) — compare a recognised shell with the generic terminal. |
| Textarea | Import from `@/design/Field.tsx`. Inspect the [commit draft](../apps/desktop/src/features/hosts/TaskCommitDraft.tsx#L35) with multiline input. |
| WindowedRows | [Palette](../apps/desktop/src/app/Palette.tsx#L298) — move keyboard selection across the [100-row boundary](../apps/desktop/src/design/WindowedRows.tsx#L17). |

Three private design declarations bring the design count to 25. Choice and
ToastItem have gallery parents. RowChunk needs a long list. Across all areas,
362 declarations have 15 direct routes, four parent routes, one scenario and
342 unverified examples. Each `areas[area].unverified` array lists the exact
keys to check in that area.

| Area | Declarations | Unverified |
| --- | ---: | ---: |
| app | 27 | 27 |
| design | 25 | 6 |
| features/agents | 12 | 12 |
| features/command-output | 1 | 1 |
| features/editor | 8 | 8 |
| features/files | 9 | 9 |
| features/forwards | 5 | 5 |
| features/history | 5 | 5 |
| features/hosts | 87 | 86 |
| features/inspector | 9 | 9 |
| features/lifecycle | 1 | 1 |
| features/mobile | 20 | 20 |
| features/preview | 4 | 4 |
| features/recording | 6 | 6 |
| features/serial | 1 | 1 |
| features/settings-dialog | 33 | 33 |
| features/sidebar | 5 | 5 |
| features/snippets | 6 | 6 |
| features/ssh | 6 | 6 |
| features/start | 3 | 3 |
| features/sync | 9 | 9 |
| features/terminal | 11 | 11 |
| features/triggers | 7 | 7 |
| features/updates | 6 | 6 |
| features/vault | 19 | 19 |
| features/workspace | 37 | 37 |
