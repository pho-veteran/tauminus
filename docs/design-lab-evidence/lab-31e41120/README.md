# Design Lab review at 31e41120

[Integration commit](https://github.com/pho-veteran/tauminus/commit/31e41120dcfd99a6bf97140b6e24afdb67c71876) · [Playground](https://github.com/pho-veteran/tauminus/pull/14) · [Studio systems](https://github.com/pho-veteran/tauminus/pull/15) · [Recovery](https://github.com/pho-veteran/tauminus/pull/16) · [Host details and startup focus](https://github.com/pho-veteran/tauminus/pull/17)

Browser evidence with synthetic data. Windows, Chromium 159.0.8154.6, device scale 1. The phone uses an emulated touch viewport. The Lab and Studio captures use the assembled e2e build. The separate product comparison below uses the ordinary browser workspace.

## Playground and App Preview

[![Studio with host icons, four agent panes and files](studio-light.png)](studio-light.png)

The 11 rows represent Windows, macOS, Ubuntu, Debian, Alpine Linux and Raspberry Pi OS. In Studio, `dev-box`, `gpu-lab` and `staging` use Ubuntu. `ci-runner-02`, `db-replica` and `prod-web` use Debian. The initial project has four visible agent terminals. The full seed has six agents, 17 projects and five terminal tabs. The phone Hosts capture shows a scrolled portion of the list.

| View | Desktop | Phone |
| --- | --- | --- |
| Studio | [Light](studio-light.png) · [Dark](studio-dark.png) | [Hosts](systems-phone.png) |
| Button | [Playground](playground.png) | [Compare](phone-compare.png) |
| Upload with Compact on the right | [Compare](desktop-compare.png) | [Compare](phone-compare.png) |
| Textarea | [Evidence](desktop-evidence.png) | [Evidence](phone-evidence.png) |
| Ten hosts, Add host | [Original](desktop-original.png) · [Preview](desktop-preview.png) | [Original](phone-original.png) · [Preview](phone-preview.png) |

The same Add host form and Name field retained “Review box” through the toolbar switches. Desktop dialog corners changed from 8 to 12 px and Cancel from 6 to 4 px. The phone dialog stayed square at 0 px. See the [replay instructions](https://github.com/pho-veteran/tauminus/blob/31e41120dcfd99a6bf97140b6e24afdb67c71876/docs/design-review.md).

## Check the sample data

Under **Host settings**, use **Check environment**. The [Ubuntu dev-box](checked-dev-box.png) shows the four tools from Search review. The [Debian runner](checked-ci-runner-02.png) uses the ci account. [This computer](checked-this-computer.png) has Windows shells and reports tmux as unsupported. All 21 rows across both samples retained their own system marks and accounts on a fresh check.

In **Changes**, open [the Ranking patch](ranking-diff.png) in Synapse. Choose Embeddings to inspect NLP’s recall change from 0.91 to 0.94. Build opens the clean pipelines project. These in-memory fixtures show the initial changes and support index operations. Request revert acknowledges the response. It does not rewrite the file.

## Product comparison

[Baseline](https://github.com/pho-veteran/tauminus/commit/2fee09b95fa6ab90deaf20aa46d1ec21f00e113f) and [candidate](https://github.com/pho-veteran/tauminus/commit/31e41120dcfd99a6bf97140b6e24afdb67c71876) used the ordinary ten-hosts seed. The first run matched the baseline byte for byte on both phones and dark desktop. Light desktop had eleven edge pixels with a maximum difference of 6 levels out of 255. The 58 capture tests produced 94 browser images. Native desktop rendering and physical phones remain unverified.

| View | Baseline | Integrated | Different pixels |
| --- | --- | --- | --- |
| 1440 × 900 dark | [Before](../before/ten-hosts-desktop-dark.png) | [After](../after-31e41120/ten-hosts-desktop-dark.png) | 0 |
| 1440 × 900 light | [Before](../before/ten-hosts-desktop-light.png) | [After](../after-31e41120/ten-hosts-desktop-light.png) | 11 |
| 390 × 844 dark | [Before](../before/ten-hosts-phone-dark.png) | [After](../after-31e41120/ten-hosts-phone-dark.png) | 0 |
| 390 × 844 light | [Before](../before/ten-hosts-phone-light.png) | [After](../after-31e41120/ten-hosts-phone-light.png) | 0 |

The same running Chromium page reproduced both light desktop hashes when a temporary cover was removed from different parts of the sidebar. A four-case repeat kept the phone pairs identical and the light desktop result unchanged. The [second dark capture](dark-repeat.png) differed from the baseline in 126 pixels. Changing the sidebar repaint area and pausing the 1,000 ms terminal cursor animation at 650 ms reproduced this repeat byte for byte. The cursor spans 119 of those pixels and the other seven are sidebar edges. These diagnostics ran separately from the unmodified capture suite.

## Browser checks

The integrated selection passed 181/181 with retries disabled. The hosted selection passed 81/81. A separate run of Orca 48.6 with Chromium 149 on Alpine Linux announced “Upload button grayed” and “Connect the host first” on both sides. It announced “Actions 1” once for the enabled right side and returned to the typed Name after F6. The production scan covered 321 files and found no Lab markers. The [verification guide](https://github.com/pho-veteran/tauminus/blob/31e41120dcfd99a6bf97140b6e24afdb67c71876/docs/design-verification.md) describes the reproduction steps.

This record covers [#1](https://github.com/pho-veteran/tauminus/issues/1) and its five deliveries. The human newcomer exercise, the product contrast decision and required checks are separate from screenshot parity.
