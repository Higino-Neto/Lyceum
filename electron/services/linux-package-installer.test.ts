import { describe, expect, it } from "vitest";
import { buildInstallCommand, versionSatisfies } from "./linux-package-installer";

const only = (...names: string[]) => (name: string) => (names.includes(name) ? `/usr/bin/${name}` : null);

describe("buildInstallCommand", () => {
  const file = "/home/u/.cache/lyceum-updater/pending/Lyceum 1.20.0.rpm";

  it("prefers dnf for rpm and passes the path as a single argument (no shell)", () => {
    expect(buildInstallCommand("rpm", file, only("dnf", "rpm"))).toEqual(["/usr/bin/dnf", "install", "-y", "--nogpgcheck", file]);
  });

  it("falls back to zypper, then rpm", () => {
    expect(buildInstallCommand("rpm", file, only("zypper"))?.[0]).toBe("/usr/bin/zypper");
    expect(buildInstallCommand("rpm", file, only("rpm"))).toEqual(["/usr/bin/rpm", "-Uvh", "--replacepkgs", "--replacefiles", file]);
  });

  it("uses apt-get for deb, dpkg as last resort, and null when nothing exists", () => {
    expect(buildInstallCommand("deb", "/tmp/l.deb", only("apt-get", "dpkg"))?.[0]).toBe("/usr/bin/apt-get");
    expect(buildInstallCommand("deb", "/tmp/l.deb", only("dpkg"))).toEqual(["/usr/bin/dpkg", "-i", "/tmp/l.deb"]);
    expect(buildInstallCommand("deb", "/tmp/l.deb", only())).toBeNull();
  });
});

describe("versionSatisfies", () => {
  it("accepts the package release suffix and rejects other versions", () => {
    expect(versionSatisfies("1.20.0", "1.20.0")).toBe(true);
    expect(versionSatisfies("1.20.0-1", "1.20.0")).toBe(true);
    expect(versionSatisfies("1.19.0", "1.20.0")).toBe(false);
    expect(versionSatisfies("1.20.01", "1.20.0")).toBe(false);
    expect(versionSatisfies(null, "1.20.0")).toBe(false);
  });
});
