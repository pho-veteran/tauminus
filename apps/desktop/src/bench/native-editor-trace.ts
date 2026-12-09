// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later
import type { EditorView } from "@codemirror/view";
import { frameWindow, painted } from "./editor.tsx";

type RedrawTarget = Parameters<typeof frameWindow>[1];

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
interface NodeEvidence {
  before: number;
  after: number;
  glyph: string;
  visible: boolean;
}
declare global {
  interface Window {
    native224Probe?: boolean;
    native224Renderer?: "auto" | "dom";
    native224ScopedPhone?: boolean;
    native224Redraws?: Record<"key" | "span", Awaited<ReturnType<typeof frameWindow>>>;
    native224Nodes?: Node[];
    native224Edits?: NodeEvidence[];
  }
}

async function handshake(stage: "ready" | "complete") {
  await new Promise<void>((resolve, reject) => {
    const name = "native224-ack-" + stage;
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      window.removeEventListener(name, done);
      reject(new Error("Native WebView2 did not acknowledge " + stage));
    }, 45_000);
    window.addEventListener(name, done, { once: true });
    document.title = "native224-" + stage;
  });
}

function textAt(line: HTMLElement, offset: number) {
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    const length = node.textContent?.length ?? 0;
    if (offset < length) return { node, offset };
    offset -= length;
  }
  throw new Error("Missing rendered text at the edit offset");
}

async function trial(
  line: () => HTMLElement,
  count: number,
  base: number,
  control: boolean,
  apply: (glyph: string) => boolean,
  matches: (expected: string) => boolean,
  terminal?: RedrawTarget,
) {
  const nodes = window.native224Nodes!;
  const edits = window.native224Edits!;
  const keep = (node: Node) => {
    const found = nodes.indexOf(node);
    return found >= 0 ? found : nodes.push(node) - 1;
  };
  return frameWindow(async () => {
    for (let i = 0; i < count; i++) {
      // oxlint-disable-next-line no-await-in-loop -- reproduce the normal gated cadence
      await pause(37 + (i % 13));
      const offset = control ? 0 : i;
      const glyph = control ? String(i % 10) : "x";
      const expected = control ? glyph : "x".repeat(i + 1) + "line 1";
      const before = keep(textAt(line(), offset).node);
      const mark = (stage: string) => performance.mark("native224/" + (base + i) + "/" + stage);
      mark("input");
      if (!apply(glyph)) throw new Error("Native glyph input failed");
      mark(matches(expected) ? "return-match" : "return-pending");
      requestAnimationFrame(() => mark(matches(expected) ? "raf-match" : "raf-pending"));
      let seen = false;
      // oxlint-disable-next-line no-await-in-loop -- each row describes a single rendered update
      await painted(() => {
        const ready = matches(expected);
        if (ready && !seen) {
          mark("expected");
          seen = true;
        }
        return ready;
      });
      mark("after");
      const host = line();
      const at = textAt(host, offset);
      const range = document.createRange();
      range.setStart(at.node, at.offset);
      range.setEnd(at.node, at.offset + 1);
      if (range.toString() !== glyph) throw new Error("The measured character does not match");
      const rect = range.getBoundingClientRect();
      const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      edits.push({
        before,
        after: keep(at.node),
        glyph,
        visible: rect.width > 0 && host.contains(top),
      });
    }
  }, terminal);
}

async function run(
  line: () => HTMLElement,
  apply: (value: string) => boolean,
  matches: (value: string) => boolean,
  parent: HTMLElement,
  count: number,
  terminal?: RedrawTarget,
) {
  window.native224Nodes = [];
  window.native224Edits = [];
  await handshake("ready");
  try {
    const key = await trial(line, count, 0, false, apply, matches, terminal);
    const marker = document.createElement("span");
    Object.assign(marker.style, { position: "absolute", top: "0", right: "0", zIndex: "20" });
    const value = document.createTextNode("-");
    marker.append(value);
    parent.append(marker);
    try {
      await painted(() => marker.isConnected);
      const span = await trial(
        () => marker,
        count,
        count,
        true,
        (glyph) => {
          value.data = glyph;
          return true;
        },
        (expected) => marker.textContent === expected,
        terminal,
      );
      window.native224Redraws = { key, span };
    } finally {
      marker.remove();
    }
  } finally {
    await pause(250);
    await handshake("complete");
    delete window.native224Nodes;
    delete window.native224Edits;
    delete window.native224Redraws;
  }
}

export async function traceEditor(
  view: EditorView,
  line: () => HTMLElement | null,
  neighbour: HTMLElement,
  announce: () => void,
  terminal: RedrawTarget,
) {
  const rect = neighbour.getBoundingClientRect();
  if (
    !neighbour.contains(
      document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2),
    )
  )
    throw new Error("The neighbouring terminal is not visible during tracing");
  if (!view.hasFocus || view.state.doc.lines !== 50_000 || line()?.textContent !== "line 1")
    throw new Error("The reopened editor does not have the focused benchmark fixture");
  await painted(() => !!view.dom.querySelector(".cm-cursor-primary"));
  const current = () => {
    const element = line();
    if (!element) throw new Error("Missing visible editor line");
    return element;
  };
  announce();
  await run(
    current,
    (glyph) => document.execCommand("insertText", false, glyph),
    (expected) => view.state.doc.line(1).text === expected && current().textContent === expected,
    view.dom.parentElement!,
    100,
    terminal,
  );
}

export async function preflight() {
  const host = document.createElement("main");
  Object.assign(host.style, {
    position: "fixed",
    inset: "0",
    zIndex: "9999",
    background: "white",
    color: "black",
  });
  const line = document.createElement("div");
  line.contentEditable = "true";
  line.textContent = "line 1";
  host.append(line);
  document.body.append(host);
  line.focus();
  const selection = window.getSelection();
  selection?.collapse(line.firstChild, 0);
  await run(
    () => line,
    (glyph) => document.execCommand("insertText", false, glyph),
    (expected) => line.textContent === expected,
    host,
    8,
  );
}
