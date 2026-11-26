import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  findTemplatePath,
  resolvePackageRoot,
  resolveTemplatePath,
} from "../src/core/pathResolver.js";

describe("pathResolver", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(
      tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
    );
  });

  it("resolves the NetForge package root containing bundled templates", () => {
    const pkgRoot = resolvePackageRoot();
    const expectedTemplate = path.join(
      pkgRoot,
      "templates",
      "mikrotik",
      "vlan_trunk.njk"
    );

    expect(findTemplatePath("templates/mikrotik/vlan_trunk.njk", pkgRoot)).toBe(
      expectedTemplate
    );
  });

  it("falls back to bundled templates when invoked from outside the package root", async () => {
    const externalDir = await mkdtemp(path.join(os.tmpdir(), "netforge-cwd-"));
    tempDirs.push(externalDir);

    const resolvedWithPrefix = resolveTemplatePath(
      "templates/cisco/vlan_access.njk",
      externalDir
    );
    const resolvedWithoutPrefix = resolveTemplatePath(
      "mikrotik/isp_pppoe.njk",
      externalDir
    );

    expect(resolvedWithPrefix).toBe(
      path.join(resolvePackageRoot(), "templates", "cisco", "vlan_access.njk")
    );
    expect(resolvedWithoutPrefix).toBe(
      path.join(resolvePackageRoot(), "templates", "mikrotik", "isp_pppoe.njk")
    );
  });

  it("prioritizes user project templates over bundled package templates", async () => {
    const customProjectDir = await mkdtemp(
      path.join(os.tmpdir(), "netforge-custom-")
    );
    tempDirs.push(customProjectDir);

    const customTemplate = path.join(
      customProjectDir,
      "templates",
      "cisco",
      "vlan_access.njk"
    );
    await mkdir(path.dirname(customTemplate), { recursive: true });
    await writeFile(customTemplate, "! custom template", "utf-8");

    const resolved = resolveTemplatePath(
      "templates/cisco/vlan_access.njk",
      customProjectDir
    );

    expect(resolved).toBe(customTemplate);
  });

  it("returns null or throws when template does not exist in cwd or package bundle", async () => {
    const externalDir = await mkdtemp(path.join(os.tmpdir(), "netforge-miss-"));
    tempDirs.push(externalDir);

    expect(
      findTemplatePath("templates/cisco/does_not_exist.njk", externalDir)
    ).toBeNull();
    expect(() =>
      resolveTemplatePath("templates/cisco/does_not_exist.njk", externalDir)
    ).toThrow(/File template tidak ditemukan/);
  });
});
