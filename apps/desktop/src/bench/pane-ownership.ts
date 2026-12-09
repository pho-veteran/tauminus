// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

/* oxlint-disable no-underscore-dangle -- xterm 6 and Tauri name these benchmark-only hook points. */
import type { TerminalController } from "@/features/terminal/controller.ts";

declare global {
  interface Window {
    tauminusBenchPaneOwnership?: boolean;
  }
}

type Pane = Pick<TerminalController, "terminal" | "benchmarkChannel" | "sessionId">;
type Envelope = { index: number; message?: ArrayBuffer };
type Method = (...args: unknown[]) => unknown;
type Core = {
  _writeBuffer: { _innerWrite: Method };
  _renderService: {
    _renderDebouncer: { refresh: Method };
    _renderer: { value: { renderRows: Method } };
  };
};

/** Milliseconds relative to input, on the JS monotonic clock. The detail on a
 * render is the first request for that render and on a frame its nominal timestamp. */
export type Span = [
  kind: "parse" | "render" | "delivery" | "frame" | "invoke",
  pane: number,
  from: number,
  to: number,
  detail?: number | null,
  bytes?: number,
];
export type Work = { spans: Span[]; dropped: number; queued: (number | null)[] };
type Active = { start: number; work: Work };
const LIMIT = 256;

function add(active: Active, span: Span) {
  if (active.work.spans.length < LIMIT) active.work.spans.push(span);
  else active.work.dropped++;
}

export function recordPanes(panes: readonly Pane[]) {
  if (!window.tauminusBenchPaneOwnership) return undefined;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Tauri owns this callback registry; each channel is checked before replacement.
  const native = window as unknown as {
    __TAURI_INTERNALS__: { callbacks: Map<number, (e: Envelope) => void> };
  };
  const registry = native.__TAURI_INTERNALS__.callbacks;
  const restore: (() => void)[] = [];
  const queued: (number | undefined)[] = Array(panes.length).fill(undefined);
  let active: Active | undefined;
  function wrap<K extends string>(
    owner: Record<K, Method>,
    name: K,
    replace: (original: Method) => Method,
  ) {
    const original = owner[name];
    const own = Object.hasOwn(owner, name);
    if (typeof original !== "function") throw new Error("Missing xterm benchmark method " + name);
    owner[name] = replace(original);
    restore.push(() => {
      if (own) owner[name] = original;
      else Reflect.deleteProperty(owner, name);
    });
  }
  for (const [i, pane] of panes.entries()) {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Pinned xterm internals; wrap checks each callable and the browser test exercises it.
    const core = (pane.terminal as unknown as { _core: Core })._core;
    const renderer = core._renderService._renderer.value;
    wrap(
      core._writeBuffer,
      "_innerWrite",
      (original) =>
        function (this: unknown, ...args) {
          const a = active;
          if (!a) return original.apply(this, args);
          const start = performance.now() - a.start;
          try {
            return original.apply(this, args);
          } finally {
            add(a, ["parse", i, start, performance.now() - a.start]);
          }
        },
    );
    wrap(
      core._renderService._renderDebouncer,
      "refresh",
      (original) =>
        function (this: unknown, ...args) {
          queued[i] ??= performance.now();
          return original.apply(this, args);
        },
    );
    wrap(
      renderer,
      "renderRows",
      (original) =>
        function (this: unknown, ...args) {
          const requested = queued[i];
          queued[i] = undefined;
          const a = active;
          if (!a) return original.apply(this, args);
          const start = performance.now() - a.start;
          try {
            return original.apply(this, args);
          } finally {
            add(a, [
              "render",
              i,
              start,
              performance.now() - a.start,
              requested === undefined ? null : requested - a.start,
            ]);
          }
        },
    );
    const channel = pane.benchmarkChannel;
    const original = channel === undefined ? undefined : registry.get(channel);
    if (channel === undefined || !original) throw new Error("Missing terminal output channel");
    registry.set(channel, (envelope) => {
      const a = active;
      if (!a) return original(envelope);
      const start = performance.now() - a.start;
      try {
        original(envelope);
      } finally {
        add(a, [
          "delivery",
          i,
          start,
          performance.now() - a.start,
          envelope.index,
          envelope.message?.byteLength ?? 0,
        ]);
      }
    });
    restore.push(() => {
      registry.set(channel, original);
    });
  }
  const quiet = panes.at(-1);
  window.tauminusBenchWriting = (id, data) => {
    const a = active;
    if (a && id === quiet?.sessionId && (data === "X" || data === "Y")) {
      const at = performance.now() - a.start;
      add(a, ["invoke", panes.length - 1, at, at]);
    }
  };
  return {
    begin(start: number) {
      active = {
        start,
        work: {
          spans: [],
          dropped: 0,
          queued: queued.map((t) => (t === undefined ? null : t - start)),
        },
      };
    },
    frame(nominal: number, entered: number) {
      if (active)
        add(active, [
          "frame",
          -1,
          entered - active.start,
          entered - active.start,
          nominal - active.start,
        ]);
    },
    finish() {
      const work = active?.work;
      active = undefined;
      return work;
    },
    dispose() {
      active = undefined;
      for (const fn of restore.toReversed()) fn();
      delete window.tauminusBenchWriting;
    },
  };
}
