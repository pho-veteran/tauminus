// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

/** Read the active product CSS at the current viewport without modifying a rule. */
export function phoneSelectorCounts() {
  const counts = { declared: 0, active: 0 };
  function visit(rules: CSSRuleList, active: boolean) {
    for (const rule of rules) {
      if (
        rule instanceof CSSStyleRule &&
        rule.selectorText.includes(":root:has(.tm-phone-frame)")
      ) {
        counts.declared++;
        if (active) counts.active++;
      } else if (rule instanceof CSSMediaRule) {
        visit(rule.cssRules, active && matchMedia(rule.media.mediaText).matches);
      } else if (rule instanceof CSSGroupingRule) visit(rule.cssRules, active);
      else if (rule instanceof CSSImportRule && rule.styleSheet) {
        visit(
          rule.styleSheet.cssRules,
          active && (!rule.media.length || matchMedia(rule.media.mediaText).matches),
        );
      }
    }
  }
  for (const sheet of document.styleSheets) visit(sheet.cssRules, !sheet.disabled);
  return counts;
}
