// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Plugin } from "vite";
import { targets } from "../playground/targets.ts";

// Intercept the declaring modules so index and direct imports resolve to the same
// control. The preview hook is inert in the normal e2e window. No release transform.
export function playground(): Plugin {
  return {
    name: "tauminus-playground",
    enforce: "pre",
    apply: (_, env) => env.mode === "e2e",
    hotUpdate({ type, file, modules }) {
      // A previously removed file can linger as an orphan and force a full reload.
      if (type === "create" && file.includes("/playground/experiments/"))
        return modules.filter((item) => item.file !== file || item.importers.size > 0);
      return undefined;
    },
    transform(code, id) {
      const module = /\/src\/design\/(\w+)\.tsx$/u.exec(id)?.[1];
      const names = Object.entries(targets).find(([file]) => file === module)?.[1];
      if (!names) return null;
      for (const name of names) {
        const declaration = `export function ${name}(`;
        if (!code.includes(declaration))
          this.error(`Missing playground component ${name} in ${id}`);
        code = code.replace(declaration, `function Original${name}(`);
        code += `\nexport const ${name} = experiment("${name}", Original${name});\n`;
      }
      return 'import { experiment } from "./lab/experiment.tsx";\n' + code;
    },
  };
}
