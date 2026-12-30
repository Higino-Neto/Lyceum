// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { identifyDevice, linuxVolumeKey } from "./device-identity";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "lyceum-identity-"));
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe.skipIf(process.platform === "win32")("the identity of a device on Linux", () => {
  const usb = path.join(root, "devices", "usb1", "1-2");
  const block = path.join(usb, "1-2:1.0", "host6", "block", "sdb", "sdb1");
  const places = { mountInfo: path.join(root, "mountinfo"), sysBlock: path.join(root, "dev"), uuids: path.join(root, "uuids") };
  fs.mkdirSync(block, { recursive: true });
  fs.mkdirSync(places.sysBlock);
  fs.mkdirSync(places.uuids);
  fs.symlinkSync(block, path.join(places.sysBlock, "8:17"));
  fs.writeFileSync(path.join(root, "sdb1"), "");
  fs.symlinkSync(path.join(root, "sdb1"), path.join(places.uuids, "1234-ABCD"));
  fs.writeFileSync(places.mountInfo, [
    "22 1 0:21 / / rw - btrfs /dev/nvme0n1p6 rw",
    `90 22 8:17 / /run/media/ana/Meu\\040Kindle rw,nosuid shared:51 - vfat ${path.join(root, "sdb1")} rw`,
    `91 22 0:99 / /run/media/ana/Outro rw - vfat ${path.join(root, "sdb1")} rw`,
  ].join("\n"));

  it("is the serial number of the USB device, whatever its folder", () => {
    fs.writeFileSync(path.join(usb, "idVendor"), "1949\n");
    fs.writeFileSync(path.join(usb, "idProduct"), "0004\n");
    fs.writeFileSync(path.join(usb, "serial"), "G000AB\n");
    expect(linuxVolumeKey("/run/media/ana/Meu Kindle", places)).toBe("usb:1949:0004:G000AB");
  });

  it("is the volume when there is no serial number", () => {
    expect(linuxVolumeKey("/run/media/ana/Outro", places)).toBe("volume:1234-ABCD");
    expect(linuxVolumeKey("/run/media/ana/Nada", places)).toBeNull();
  });
});

describe("the identity of a device", () => {
  it("comes from the file of a Kobo, and says nothing of the serial number", () => {
    const [one, other] = ["a", "b"].map((name) => path.join(root, name));
    for (const folder of [one!, other!]) {
      fs.mkdirSync(path.join(folder, ".kobo"), { recursive: true });
      fs.writeFileSync(path.join(folder, ".kobo", "version"), "N418000000,4.1.15,4.38,4.1.15,4.1.15,0000");
    }
    expect(identifyDevice(one!, "kobo")).toBe(identifyDevice(other!, "kobo"));
    expect(identifyDevice(one!, "kobo")).toMatch(/^[a-f0-9]{40}$/);
  });
});
