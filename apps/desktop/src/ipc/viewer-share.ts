// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { Channel, invoke, isTauri } from "@tauri-apps/api/core";

export type ViewerStatus = {
  configured: boolean;
  signedIn: boolean;
  canInvite: boolean;
  canWatch: boolean;
  issued: { invitation: string; expiresAt: number } | null;
};
export type ViewerFrame = { kind: "bytes"; data: number[] } | { kind: "ended" };
export const viewerShares = {
  async status(session?: number): Promise<ViewerStatus> {
    if (isTauri()) return invoke("viewer_share_status", { session: session ?? null });
    return { configured: false, signedIn: false, canInvite: false, canWatch: false, issued: null };
  },
  signIn: () => invoke<{ verificationUri: string; userCode: string }>("viewer_share_sign_in"),
  pollSignIn: () => invoke<boolean>("viewer_share_poll_sign_in"),
  issue: (session: number, viewer: string, lifetime: number) =>
    invoke<{ invitation: string; expiresAt: number }>("viewer_share_issue", {
      session,
      viewer,
      lifetime,
    }),
  withdraw: (invitation: string) => invoke<void>("viewer_share_withdraw", { invitation }),
  join(invitation: string, consume: (frame: ViewerFrame) => void) {
    const frames = new Channel<ViewerFrame>();
    frames.onmessage = consume;
    return invoke<{ connected: boolean }>("viewer_share_join", { invitation, frames });
  },
  leave: (invitation: string) => invoke<void>("viewer_share_leave", { invitation }),
};
