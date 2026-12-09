// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { type IBufferCell, type IBufferLine, Terminal } from "@xterm/xterm";
import { expect, it } from "vitest";

const write = (term: Terminal, bytes: string) =>
  new Promise<void>((resolve) => term.write(bytes, resolve));

// xterm 6 exposes these underline attributes on each returned cell.
type UnderlineCell = IBufferCell & { getUnderlineStyle(): number; getUnderlineColor(): number };
const hasUnderlineDetails = (cell: IBufferCell): cell is UnderlineCell =>
  "getUnderlineStyle" in cell &&
  typeof cell.getUnderlineStyle === "function" &&
  "getUnderlineColor" in cell &&
  typeof cell.getUnderlineColor === "function";

function cellAt(line: IBufferLine, col: number): UnderlineCell {
  const cell = line.getCell(col);
  if (!cell || !hasUnderlineDetails(cell)) throw new Error("Missing xterm cell attributes");
  return cell;
}

it("preserves graphemes and extended cell attributes when history is recycled and reflowed", async () => {
  const term = new Terminal({ allowProposedApi: true, cols: 8, rows: 3, scrollback: 4 });
  try {
    await write(term, "one\r\ntwo\r\nthree\r\nfour\r\nfive\r\nsix\r\nseven\r\neight\r\n");
    await write(term, "\x1b[4:3;58:2::1:2:3mA\u0301BCDEFGHIJ\x1b[0m\r\nordinary\r\n");
    const lines = () =>
      Array.from({ length: term.buffer.active.length }, (_, i) => term.buffer.active.getLine(i)!);
    const styled = () =>
      lines().flatMap((row) =>
        Array.from({ length: row.length }, (_, i) => cellAt(row, i)).filter(
          (cell) => cell.getChars() === "A\u0301",
        ),
      );
    expect(styled()).toHaveLength(1);
    expect(styled()[0]!.getUnderlineStyle()).toBe(3);
    expect(styled()[0]!.getUnderlineColor()).toBe(0x010203);
    term.resize(5, 3);
    expect(styled()).toHaveLength(1);
    expect(styled()[0]!.getUnderlineStyle()).toBe(3);
    expect(styled()[0]!.getUnderlineColor()).toBe(0x010203);
    await write(term, "\x1b[?1049hQ\u0301\x1b[?1049l");
    expect(styled()).toHaveLength(1);
    await write(term, "\r\n1\r\n2\r\n3\r\n4\r\n5\r\n6\r\n7\r\n8");
    expect(styled()).toHaveLength(0);
    for (const row of lines()) {
      const cell = cellAt(row, 0);
      expect(cell.getUnderlineStyle()).toBe(0);
    }
  } finally {
    term.dispose();
  }
});

// The public row wraps a BufferLine but exposes no allocation counters.
function metadata(line: IBufferLine | undefined, key: "_combined" | "_extendedAttrs"): object {
  if (!line || !("_line" in line)) throw new Error("Missing xterm buffer row");
  const raw = line["_line"];
  if (!raw || typeof raw !== "object") throw new Error("Invalid xterm buffer row");
  const table: unknown = Reflect.get(raw, key);
  if (!table || typeof table !== "object") throw new Error("Missing row metadata");
  return table;
}

it("allocates cell metadata only for rows that use it", async () => {
  const term = new Terminal({ allowProposedApi: true, cols: 10, rows: 3, scrollback: 5 });
  try {
    await write(term, "one\r\ntwo");
    const first = term.buffer.active.getLine(0);
    const second = term.buffer.active.getLine(1);
    const plain = term.buffer.active.getLine(2);
    expect(metadata(first, "_combined")).toBe(metadata(plain, "_combined"));
    expect(metadata(second, "_extendedAttrs")).toBe(metadata(plain, "_extendedAttrs"));
    await write(term, "\x1b[H\x1b[4:3;58:2::1:2:3mA\u0301\x1b[2;1HB\u0308\x1b[0m");
    expect(metadata(first, "_combined")).not.toBe(metadata(second, "_combined"));
    expect(Reflect.get(metadata(first, "_combined"), 0)).toBe("A\u0301");
    expect(Reflect.get(metadata(second, "_combined"), 0)).toBe("B\u0308");
    expect(metadata(first, "_extendedAttrs")).not.toBe(metadata(second, "_extendedAttrs"));
    expect(metadata(plain, "_combined")).toEqual({});
    expect(metadata(plain, "_extendedAttrs")).toEqual({});
  } finally {
    term.dispose();
  }
});
