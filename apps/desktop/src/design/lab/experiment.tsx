// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { createElement, useSyncExternalStore, type ComponentType, type ReactNode } from "react";

type Render = (input: { Original: ComponentType<object>; props: object }) => ReactNode;
export type Versions = Record<string, Render>;

let active: Versions = {};
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function showVersions(next: Versions) {
  active = next;
  for (const notify of listeners) notify();
}

// Keep the same React boundary and the same Original child through comparisons.
// A renderer is a pure render callback, not a replacement component type.
export function experiment(name: string, Original: ComponentType<object>) {
  if (typeof location === "undefined" || !location.hash.startsWith("#preview/")) return Original;
  return function Version(props: object) {
    const render = useSyncExternalStore(subscribe, () => active[name]);
    return render ? render({ Original, props }) : createElement(Original, props);
  };
}
