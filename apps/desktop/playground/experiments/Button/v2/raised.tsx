// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Experiment } from "../../../types.ts";

export default function Raised({ Original, props }: Experiment<"Button">) {
  return <Original {...props} className={`${props.className ?? ""} pg-button-v2-raised`} />;
}
