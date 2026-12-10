// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import "@/app/styles.css";
import { afterEach, expect, it, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
import { viewerShares, type ViewerFrame } from "@/ipc/viewer-share.ts";
import { ViewerShareDialog } from "./ViewerShareDialog.tsx";

const ticket = "ab".repeat(32);
const viewer = "cd".repeat(16);
const invitation = { invitation: ticket, expiresAt: 2_000_000_000 };
const status = { configured: true, canInvite: true, canWatch: true, signedIn: true, issued: null };
afterEach(() => vi.restoreAllMocks());

it("signs in with a device code and keeps the owner's share when the dialog closes", async () => {
  const getStatus = vi
    .spyOn(viewerShares, "status")
    .mockResolvedValue({ ...status, signedIn: false });
  vi.spyOn(viewerShares, "signIn").mockResolvedValue({
    verificationUri: "https://issuer.example/login",
    userCode: "KQTK",
  });
  vi.spyOn(viewerShares, "pollSignIn").mockResolvedValue(true);
  vi.spyOn(viewerShares, "issue").mockResolvedValue(invitation);
  const withdraw = vi.spyOn(viewerShares, "withdraw").mockResolvedValue(undefined);
  const view = await render(<ViewerShareDialog session={7} joining={false} onClose={() => {}} />);
  await page.getByRole("button", { name: "Sign in to your team" }).click();
  await expect.element(page.getByText("KQTK")).toBeVisible();
  await page.getByLabelText("Viewer device ID").fill(viewer);
  await page.getByRole("button", { name: "Create viewer invitation" }).click();
  await expect.element(page.getByLabelText("Viewer invitation")).toHaveValue(ticket);
  await view.unmount();
  expect(withdraw).not.toHaveBeenCalled();

  getStatus.mockResolvedValue({ ...status, issued: invitation });
  const close = vi.fn<() => void>();
  await render(<ViewerShareDialog session={7} joining={false} onClose={close} />);
  await page.getByRole("button", { name: "Stop sharing" }).click();
  expect(withdraw).toHaveBeenCalledWith(ticket);
  expect(close).toHaveBeenCalledOnce();
});

it("waits for host admission, renders live bytes in xterm, and releases the view", async () => {
  vi.spyOn(viewerShares, "status").mockResolvedValue(status);
  let receive: ((frame: ViewerFrame) => void) | undefined;
  vi.spyOn(viewerShares, "join")
    .mockResolvedValueOnce({ connected: false })
    .mockImplementation(async (_code, consumer) => {
      receive = consumer;
      return { connected: true };
    });
  const leave = vi.spyOn(viewerShares, "leave").mockResolvedValue(undefined);
  const view = await render(<ViewerShareDialog session={undefined} joining onClose={() => {}} />);
  await page.getByLabelText("Invitation code").fill(ticket);
  await page.getByRole("button", { name: "Watch session" }).click();
  await expect.element(page.getByText("Waiting for the original host…")).toBeVisible();
  await vi.waitFor(() => expect(receive).toBeTypeOf("function"), { timeout: 4000 });
  receive?.({ kind: "bytes", data: [...new TextEncoder().encode("owner output\r\n")] });
  await expect.element(page.getByText("Watching · read only")).toBeVisible();
  const terminal = document.querySelector('[aria-label="Read-only shared terminal"]');
  await vi.waitFor(() => expect(terminal?.textContent).toContain("owner output"));
  expect(terminal?.querySelector("textarea")?.readOnly).toBe(true);
  receive?.({ kind: "ended" });
  await expect.element(page.getByText("The shared session ended.")).toBeVisible();
  await view.unmount();
  expect(leave).toHaveBeenCalledWith(ticket);
});

it("shows the refusal when membership or the invitation has expired", async () => {
  vi.spyOn(viewerShares, "status").mockResolvedValue(status);
  vi.spyOn(viewerShares, "join").mockRejectedValue(
    "The invitation is unavailable or this account and device no longer have access",
  );
  vi.spyOn(viewerShares, "leave").mockResolvedValue(undefined);
  await render(<ViewerShareDialog session={undefined} joining onClose={() => {}} />);
  await page.getByLabelText("Invitation code").fill(ticket);
  await page.getByRole("button", { name: "Watch session" }).click();
  await expect
    .element(
      page.getByText(
        "The invitation is unavailable or this account and device no longer have access",
      ),
    )
    .toBeVisible();
});
