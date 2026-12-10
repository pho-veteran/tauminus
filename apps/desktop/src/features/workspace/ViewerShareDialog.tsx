// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { Button } from "@/design/Button.tsx";
import { Dialog } from "@/design/Dialog.tsx";
import { Field } from "@/design/Field.tsx";
import { tauriLinks } from "@/ipc/links.ts";
import { viewerShares } from "@/ipc/viewer-share.ts";

export function ViewerShareDialog({
  session,
  joining,
  onClose,
}: {
  session: number | undefined;
  joining: boolean;
  onClose: () => void;
}) {
  const [signedIn, setSignedIn] = useState(false);
  const [signIn, setSignIn] = useState<{ verificationUri: string; userCode: string }>();
  const [value, setValue] = useState("");
  const [lifetime, setLifetime] = useState(900);
  const [issued, setIssued] = useState<{ invitation: string; expiresAt: number }>();
  const [joiningTicket, setJoiningTicket] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [ended, setEnded] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    void viewerShares
      .status(session)
      .then((s) => {
        if (mounted.current) {
          setSignedIn(s.signedIn);
          setIssued(joining ? undefined : (s.issued ?? undefined));
        }
      })
      .catch((e) => {
        if (mounted.current) setMessage(String(e));
      });
    return () => {
      mounted.current = false;
    };
  }, [session, joining]);
  useEffect(() => {
    if (!signIn || signedIn) return undefined;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        if (await viewerShares.pollSignIn()) {
          if (!disposed) {
            setSignedIn(true);
            setSignIn(undefined);
            setMessage("");
          }
        } else if (!disposed) timer = setTimeout(() => void poll(), 1000);
      } catch (e) {
        if (!disposed) {
          setSignIn(undefined);
          setMessage(String(e));
        }
      }
    }
    timer = setTimeout(() => void poll(), 1000);
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [signIn, signedIn]);
  useEffect(() => {
    if (!joiningTicket || !host.current) return undefined;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const terminal = new Terminal({
      disableStdin: true,
      screenReaderMode: true,
      convertEol: false,
      scrollback: 2000,
      cols: 80,
      rows: 24,
    });
    terminal.open(host.current);
    async function connect() {
      try {
        const state = await viewerShares.join(joiningTicket, (frame) => {
          if (disposed) return;
          if (frame.kind === "bytes") {
            terminal.write(new Uint8Array(frame.data));
            setMessage("Watching · read only");
          } else {
            setEnded(true);
            setMessage("The shared session ended.");
          }
        });
        if (disposed) {
          if (state.connected) void viewerShares.leave(joiningTicket).catch(() => {});
        } else if (!state.connected) timer = setTimeout(() => void connect(), 1000);
      } catch (e) {
        if (!disposed) {
          setEnded(true);
          setMessage(String(e));
        }
      }
    }
    void connect();
    return () => {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      terminal.dispose();
      void viewerShares.leave(joiningTicket).catch(() => {});
    };
  }, [joiningTicket]);
  async function begin() {
    setBusy(true);
    setMessage("");
    try {
      const login = await viewerShares.signIn();
      if (mounted.current) setSignIn(login);
    } catch (e) {
      if (mounted.current) setMessage(String(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  async function issue() {
    if (session === undefined) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await viewerShares.issue(session, value.trim(), lifetime);
      if (mounted.current) setIssued(result);
    } catch (e) {
      if (mounted.current) setMessage(String(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  async function stop() {
    if (!issued) return;
    setBusy(true);
    try {
      await viewerShares.withdraw(issued.invitation);
      if (mounted.current) onClose();
    } catch (e) {
      if (mounted.current) setMessage(String(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  }
  return (
    <Dialog
      title={joining ? "Join shared session" : "Share session"}
      size={joiningTicket ? "lg" : "md"}
      onClose={onClose}
    >
      <div className="grid gap-3">
        {!signedIn ? (
          signIn ? (
            <p>
              Open{" "}
              <Button
                onClick={() =>
                  void tauriLinks.open(signIn.verificationUri).catch((e) => setMessage(String(e)))
                }
              >
                {signIn.verificationUri}
              </Button>{" "}
              and enter <strong>{signIn.userCode}</strong>.
            </p>
          ) : (
            <Button onClick={() => void begin()} disabled={busy}>
              Sign in to your team
            </Button>
          )
        ) : issued ? (
          <>
            <Field label="Viewer invitation">
              {(control) => (
                <input
                  {...control}
                  className="tm-input"
                  readOnly
                  value={issued.invitation}
                  onFocus={(e) => e.currentTarget.select()}
                />
              )}
            </Field>
            <p>
              Share this code with the invited member. You can close this dialog and keep working.
              Viewing ends at {new Date(issued.expiresAt * 1000).toLocaleTimeString()}.
            </p>
            <Button disabled={busy} onClick={() => void stop()}>
              Stop sharing
            </Button>
          </>
        ) : joiningTicket ? (
          <>
            <div
              ref={host}
              aria-label="Read-only shared terminal"
              className="max-h-[55vh] overflow-auto"
            />
            <Button onClick={onClose}>{ended ? "Close" : "Leave session"}</Button>
          </>
        ) : (
          <>
            <Field label={joining ? "Invitation code" : "Viewer device ID"}>
              {(control) => (
                <input
                  {...control}
                  className="tm-input"
                  value={value}
                  onChange={(e) => setValue(e.currentTarget.value)}
                />
              )}
            </Field>
            {!joining && (
              <Field label="Invitation expires after">
                {(control) => (
                  <select
                    {...control}
                    value={lifetime}
                    onChange={(e) => setLifetime(Number(e.currentTarget.value))}
                  >
                    <option value={60}>1 minute</option>
                    <option value={900}>15 minutes</option>
                    <option value={3600}>1 hour</option>
                  </select>
                )}
              </Field>
            )}
            <Button
              disabled={
                busy || !(joining ? /^[a-f0-9]{64}$/iu : /^[a-f0-9]{32}$/iu).test(value.trim())
              }
              onClick={() => {
                if (joining) {
                  setMessage("Waiting for the original host…");
                  setJoiningTicket(value.trim());
                } else void issue();
              }}
            >
              {joining ? "Watch session" : "Create viewer invitation"}
            </Button>
          </>
        )}
        {message && <output>{message}</output>}
        {signedIn && message === "Your team sign-in expired" && (
          <Button
            onClick={() => {
              setSignedIn(false);
              setEnded(false);
              setJoiningTicket("");
              setMessage("");
            }}
          >
            Sign in again
          </Button>
        )}
      </div>
    </Dialog>
  );
}
