// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Experiment } from "../../../types.ts";

export default function Compact({ Original, props }: Experiment<"Button">) {
  return <Original {...props} className={`${props.className ?? ""} pg-button-v3-compact`} />;
}
