// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { Channel } from "./verify-226-core.js";

function within(promise, label) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("Timed out waiting for " + label)), 25000);
  })]).finally(() => clearTimeout(timer));
}

async function checkOpenSession(mode) {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const size = { cols: 80, rows: 24 };
  const shells = await invoke("local_shells");
  const paths = shells.map((entry) => entry.path);
  const shell = paths.find((path) => /(?:^|[\\/])cmd\.exe$/i.test(path))
    ?? paths.find((path) => /(?:^|[\\/])(?:pwsh|powershell)\.exe$/i.test(path))
    ?? paths.find((path) => /(?:^|\/)(?:sh|bash|zsh)$/.test(path));
  if (!shell) throw new Error("No supported local shell for " + mode);
  const word = mode.toUpperCase();
  const command = /cmd\.exe$/i.test(shell) ? "echo TAU226^" + word
    : /(?:pwsh|powershell)\.exe$/i.test(shell) ? "Write-Output ('TAU226' + '" + word + "')"
    : "printf 'TAU226%s\\n' " + word;
  let sawOutput;
  const output = new Promise((resolve) => { sawOutput = resolve; });
  let sawCursorRequest;
  const cursorRequest = new Promise((resolve) => { sawCursorRequest = resolve; });
  const decoder = new TextDecoder();
  let tail = "";
  const terminal = await invoke("session_open", {
    project: "home", shell, size, folder: null,
    onOutput: new Channel((bytes) => {
      tail = (tail + decoder.decode(new Uint8Array(bytes), { stream: true })).slice(-4096);
      if (tail.includes("\x1b[6n")) sawCursorRequest();
      if (tail.includes("TAU226" + word)) sawOutput();
    }), onExit: new Channel(),
  });
  try {
    if (/\.exe$/i.test(shell)) {
      // A bare receiver stands in for xterm.js when ConPTY requests its initial cursor position.
      await within(cursorRequest, mode + " Windows cursor request");
      await within(invoke("session_write", { id: terminal, data: "\x1b[1;1R" }), mode + " Windows cursor reply");
    }
    const label = "Loopback SSH receiver " + mode;
    const hosts = await invoke("host_save", {
      host: { label, address: "127.0.0.1", settings: { user: "fixture", port: 37470 } },
    });
    const id = hosts.hosts.find((host) => host.label === label).id;
    const attempt = await invoke("host_open_begin", { hostId: id, kind: "shell" });
    let sawPrompt;
    const prompt = new Promise((resolve) => { sawPrompt = resolve; });
    const opened = invoke("host_connect", {
      id, attempt, size, onOutput: new Channel(), onExit: new Channel(), onPrompt: new Channel(sawPrompt),
    }).then(() => "connected", (error) => String(error?.code) + " " + String(error?.message ?? error));
    const request = await within(Promise.race([prompt, opened.then((outcome) => {
      throw new Error("SSH open ended before the host-key prompt: " + outcome);
    })]), mode + " SSH prompt");
    if (request.prompt.kind !== "unknownHostKey" || request.prompt.host !== "127.0.0.1" ||
        request.prompt.port !== 37470) throw new Error("Unexpected SSH prompt on " + mode);
    await within(invoke("session_write", { id: terminal, data: command + "\r" }), mode + " terminal write");
    await within(output, mode + " terminal output");
    const replied = await within(invoke("ssh_prompt_reply", { id: request.id, answer: { kind: "cancel" } }), mode + " prompt reply");
    const outcome = await within(opened, mode + " SSH cancellation");
    if (!replied || !outcome.toLowerCase().includes("cancel")) throw new Error("SSH cancel returned " + outcome);
    return { prompt: true, terminalOutput: true, cancelled: true, windowsCursorReply: /\.exe$/i.test(shell) };
  } finally {
    await within(invoke("session_close", { id: terminal }), mode + " terminal close");
  }
}

async function checkReceivers() {
  const invoke = window.__TAURI_INTERNALS__.invoke;
  const receipt = { marker: "__RECEIVER_ID__", before: false, lost: 0, rejected: false, same: false, csp: false };
  try {
    const address = "http://127.0.0.1:37469/226-csp";
    let violation;
    const observed = new Promise(resolve => { violation = resolve; });
    const listen = event => {
      if (event.effectiveDirective === "connect-src" && event.disposition === "enforce" &&
          new URL(event.blockedURI, location.href).origin === new URL(address).origin) violation(true);
    };
    document.addEventListener("securitypolicyviolation", listen);
    let refused = false;
    try { await fetch(address); } catch (error) { refused = error instanceof TypeError; }
    receipt.csp = refused && await Promise.race([observed, new Promise(resolve => setTimeout(() => resolve(false), 5000))]);
    document.removeEventListener("securitypolicyviolation", listen);

    const before = await invoke("local_home");
    receipt.before = typeof before === "string" && before.length > 0;
    receipt.direct = await checkOpenSession("direct");
    const fetchNormally = window.fetch.bind(window);
    try {
      window.fetch = (input, init) => {
        if (String(input).endsWith("/local_home") && init?.method === "POST") {
          receipt.lost++;
          return Promise.reject(new TypeError("fixture transport unavailable"));
        }
        return fetchNormally(input, init);
      };
      try { await invoke("local_home"); } catch { receipt.rejected = true; }
      receipt.same = before === await invoke("local_home");
    } finally {
      window.fetch = fetchNormally;
    }
    receipt.fallback = await checkOpenSession("fallback");
  } catch (error) {
    receipt.error = String(error?.message ?? error);
  }
  await invoke("clipboard_write_text", { text: JSON.stringify(receipt) });
}
if (document.readyState === "complete") void checkReceivers();
else window.addEventListener("load", checkReceivers, { once: true });
