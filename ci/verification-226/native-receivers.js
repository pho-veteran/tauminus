// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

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
  } catch (error) {
    receipt.error = error?.name ?? "receiver error";
  }
  await invoke("clipboard_write_text", { text: JSON.stringify(receipt) });
}
if (document.readyState === "complete") void checkReceivers();
else window.addEventListener("load", checkReceivers, { once: true });
