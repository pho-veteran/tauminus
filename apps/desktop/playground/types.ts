// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Family } from "../src/design/lab/versions.ts";
import type { ComponentProps } from "react";
import type * as Design from "../src/design/index.ts";
import type { Textarea } from "../src/design/Field.tsx";

type Components = typeof Design & { Textarea: typeof Textarea };

export type Experiment<Name extends Family> = {
  Original: Components[Name];
  props: ComponentProps<Components[Name]>;
};
