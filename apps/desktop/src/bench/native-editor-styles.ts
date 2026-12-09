// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

/** Switch the five shipped phone-frame selectors before starting the workload. */
export function comparePhoneSelectors(scoped: boolean) {
  const original = ":root:has(.tm-phone-frame)";
  const replacement = ":root[data-phone-frame]";
  const counts = { original: 0, scoped: 0 };
  function visit(rules: CSSRuleList) {
    for (const rule of rules) {
      if (rule instanceof CSSStyleRule && rule.selectorText.includes(original)) {
        if (scoped) rule.selectorText = rule.selectorText.replaceAll(original, replacement);
        if (rule.selectorText.includes(original)) counts.original++;
        else if (rule.selectorText.includes(replacement)) counts.scoped++;
      } else if (rule instanceof CSSGroupingRule) visit(rule.cssRules);
      else if (rule instanceof CSSImportRule && rule.styleSheet) visit(rule.styleSheet.cssRules);
    }
  }
  for (const sheet of document.styleSheets) visit(sheet.cssRules);
  if (counts.original !== (scoped ? 0 : 5) || counts.scoped !== (scoped ? 5 : 0))
    throw new Error("Could not select all five phone-frame rules");
  return counts;
}
