// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Experiment } from "../../../types.ts";

export default function Roomy({ Original, props }: Experiment<"Dialog">) {
  return <Original {...props} className={`${props.className ?? ""} pg-dialog-v2-roomy`} />;
}
