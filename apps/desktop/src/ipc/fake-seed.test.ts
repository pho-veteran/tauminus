// SPDX-FileCopyrightText: 2026 Tauminus contributors
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, describe, expect, it } from "vitest";

import { HOSTS, PROJECTS, TEN_HOSTS } from "../../e2e/fixtures/data.ts";
import { FakeInventory } from "./fake-preflight.ts";
import { fakeHosts } from "./fake-hosts.ts";
import { fakeSeededProjects, setFakeHosts } from "./fake-seed.ts";

afterEach(() => {
  globalThis.tauminusSeed = undefined;
});

describe("a seeded fake", () => {
  it("keeps each sample OS on recheck without seeding unrelated capabilities or hosts", async () => {
    const inventory = new FakeInventory();
    inventory.seedSystem("ci", "Linux", "x86_64", "6.1", "debian");
    inventory.seedSystem("mac", "Darwin", "arm64", "24.5.0", null);
    const before = await inventory.get("ci");
    expect(before.probes.map((p) => p.group)).toEqual(["os"]);
    expect(before.tmuxControl.enabled).toBe(false);
    expect((await inventory.get("other")).probes).toEqual([]);
    inventory.failChecksWith = "offline";
    await inventory.run("ci");
    inventory.failChecksWith = undefined;
    const refreshed = await inventory.run("ci");
    expect(refreshed.probes[0]?.data[0]).toMatchObject({
      name: "Linux",
      distroId: "debian",
      observedMs: inventory.now,
    });
    expect((await inventory.run("mac")).probes[0]?.data[0]).toMatchObject({
      name: "Darwin",
      path: "arm64",
      distroId: null,
    });
    inventory.reset();
    expect((await inventory.get("ci")).probes).toEqual([]);
    expect((await inventory.run("ci")).probes[0]?.data[0]?.distroId).toBe("ubuntu");
  });
  it("only accepts the saved sample destination when the fixture opts in", async () => {
    const host = HOSTS.find((row) => row.id === "dev-box")!;
    const check = (input: typeof host) =>
      fakeHosts().test(input, null, null, async () => ({ kind: "cancel" }));
    globalThis.tauminusSeed = TEN_HOSTS;
    await expect(check(host)).rejects.toThrow("could not resolve");
    globalThis.tauminusSeed = { ...TEN_HOSTS, appPreview: true };
    await expect(check(host)).resolves.toEqual({ kind: "connected" });
    await expect(check({ ...host, id: "different" })).rejects.toThrow("could not resolve");
    await expect(check({ ...host, address: "elsewhere.test" })).rejects.toThrow(
      "could not resolve",
    );
    await expect(check({ ...host, settings: { port: 3300 } })).rejects.toThrow("could not resolve");
  });

  it("checks the preview's current default, inherited and edited login", async () => {
    const host = HOSTS.find((row) => row.id === "dev-box")!;
    globalThis.tauminusSeed = { ...TEN_HOSTS, appPreview: true };
    const hosts = fakeHosts();
    setFakeHosts(hosts);
    const inventory = new FakeInventory();
    const account = async () =>
      (await inventory.run(host.id)).probes.find((p) => p.group === "access")?.data[0]?.name;
    await hosts.saveHost({ ...host, settings: {} });
    expect.soft(await account()).toBe("me");
    await hosts.saveGroup({ id: "development", name: "Development", settings: { user: "team" } });
    expect.soft(await account()).toBe("team");
    await hosts.saveHost({ ...host, settings: { user: "reviewer" } });
    expect.soft(await account()).toBe("reviewer");
  });

  it("leaves repeated checks in the ordinary ten-hosts fixture unchanged", async () => {
    globalThis.tauminusSeed = TEN_HOSTS;
    const inventory = new FakeInventory();
    const account = async () =>
      (await inventory.run("dev-box")).probes.find((p) => p.group === "access")?.data[0]?.name;
    expect(await account()).toBe("dev");
    expect(await account()).toBe("dev");
  });

  it("keeps Windows and the chosen shell after a new local preview check", async () => {
    const inventory = new FakeInventory();
    inventory.seedSystem(null, "Windows", "x86_64", "11", null);
    await inventory.run(null);
    const cmd = inventory.localShells()?.find((s) => s.name === "cmd");
    expect(cmd?.path).toBe(String.raw`C:\Windows\System32\cmd.exe`);
    await inventory.setDefaultShell(null, cmd!.path);
    const checked = await inventory.run(null);
    expect(checked.tmuxControl.enabled).toBe(false);
    expect(checked.tmuxControl.reason).toContain("POSIX");
    expect(inventory.launchShell(null)).toBe(cmd!.path);
    inventory.reset();
    await inventory.run(null);
    expect(inventory.launchShell(null)).toBe("/bin/bash");
  });

  it("starts empty with no seed, as every spec expects", async () => {
    const view = await fakeHosts().list();
    expect(view.hosts).toEqual([]);
    expect(view.groups).toEqual([]);
    const projects = await (await fakeSeededProjects()).list();
    expect(projects.map((project) => project.name)).toEqual(["Home"]);
  });

  it("lists the reference's saved hosts and groups", async () => {
    globalThis.tauminusSeed = TEN_HOSTS;
    const view = await fakeHosts().list();
    expect(view.hosts.map((host) => host.label)).toEqual(
      HOSTS.map((host) => host.label).toSorted(),
    );
    expect(view.groups.map((group) => group.name).toSorted()).toEqual([
      "Development",
      "Edge",
      "Home lab",
      "Production",
    ]);
    expect(view.hosts.find((host) => host.label === "prod-web")?.tags).toContain("prod");
    expect(view.hosts.find((host) => host.label === "dev-box")?.target?.destination.user).toBe(
      "vinh",
    );
  });

  it("lists the reference's 17 projects, Home first", async () => {
    globalThis.tauminusSeed = TEN_HOSTS;
    const projects = await (await fakeSeededProjects()).list();
    expect(projects).toHaveLength(PROJECTS.length + 1);
    expect(projects[0]?.name).toBe("Home");
    expect(projects[0]?.path).toBe("C:\\Users\\vinh");
    expect(projects.map((project) => project.name)).toContain("customer-portal-billing-migration");
  });
});
