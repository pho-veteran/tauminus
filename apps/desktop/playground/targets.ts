// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

// Each key is the module that declares these public components.
export const targets = {
  Button: ["Button", "IconButton"],
  Controls: ["Checkbox", "Switch", "RadioGroup"],
  Dialog: ["Dialog"],
  Field: ["Field", "TextInput", "Textarea"],
  Pill: ["Pill"],
  Select: ["Select"],
} as const;
