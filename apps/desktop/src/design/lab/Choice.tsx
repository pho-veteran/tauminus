// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { Field, Select } from "../index.ts";

export function Choice<T extends string>({
  label,
  value,
  values,
  onChange,
}: {
  label: string;
  value: T;
  values: readonly T[];
  onChange: (next: T) => void;
}) {
  return (
    <Field label={label}>
      {(props) => (
        <Select
          {...props}
          describeValue
          value={value}
          options={values.map((item) => ({
            value: item,
            label: item.charAt(0).toUpperCase() + item.slice(1),
          }))}
          onChange={(next) => {
            const item = values.find((option) => option === next);
            if (item) onChange(item);
          }}
        />
      )}
    </Field>
  );
}
