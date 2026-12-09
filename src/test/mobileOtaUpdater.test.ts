import "./helpers/testLanguage";
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { parseMobileOtaManifest, verifyMobileOtaManifest } from "../mobile/mobileUpdater";
import { OTA_SIGNING_PUBLIC_KEY, verifyOtaSignature } from "../mobile/otaSignature";
import { readAppOtaPublicKey, signOtaManifest, verifyOtaManifestSignature } from "../../scripts/release/ota-signature.mjs";

function releaseKeyPair() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  return {
    privatePem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    publicBase64: publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("base64"),
  };
}

const FIELDS = {
  version: "2.1.0",
  url: "https://example.com/lyceum.zip",
  checksum: "b".repeat(64),
};

describe("mobile OTA manifest", () => {
  it("accepts a signed HTTPS bundle manifest", () => {
    const { privatePem } = releaseKeyPair();
    expect(parseMobileOtaManifest({ ...FIELDS, signature: signOtaManifest(FIELDS, privatePem) }).version).toBe("2.1.0");
  });

  it("rejects unsigned and insecure bundles", () => {
    const signature = "A".repeat(86) + "==";
    expect(() => parseMobileOtaManifest({ ...FIELDS, url: "http://example.com/lyceum.zip", signature })).toThrow("HTTPS");
    expect(() => parseMobileOtaManifest({ version: FIELDS.version, url: FIELDS.url, signature })).toThrow("checksum");
    expect(() => parseMobileOtaManifest(FIELDS)).toThrow("assinatura");
  });
});

describe("mobile OTA signature", () => {
  it("verifies a manifest signed by the release script", async () => {
    const { privatePem, publicBase64 } = releaseKeyPair();
    const manifest = { ...FIELDS, signature: signOtaManifest(FIELDS, privatePem) };
    await expect(verifyMobileOtaManifest(manifest, publicBase64)).resolves.toMatchObject({ version: "2.1.0" });
  });

  it("refuses a manifest whose url, version or checksum was changed after signing", async () => {
    const { privatePem, publicBase64 } = releaseKeyPair();
    const signature = signOtaManifest(FIELDS, privatePem);
    for (const tampered of [
      { ...FIELDS, url: "https://attacker.example/lyceum.zip" },
      { ...FIELDS, version: "9.9.9" },
      { ...FIELDS, checksum: "c".repeat(64) },
    ]) {
      expect(await verifyOtaSignature(tampered, signature, publicBase64)).toBe(false);
      await expect(verifyMobileOtaManifest({ ...tampered, signature }, publicBase64)).rejects.toThrow("não confere");
    }
  });

  it("refuses a manifest signed with another key", async () => {
    const attacker = releaseKeyPair();
    const signature = signOtaManifest(FIELDS, attacker.privatePem);
    expect(await verifyOtaSignature(FIELDS, signature)).toBe(false);
    expect(await verifyOtaSignature(FIELDS, signature, OTA_SIGNING_PUBLIC_KEY)).toBe(false);
  });

  it("ships a well-formed release public key", () => {
    expect(atob(OTA_SIGNING_PUBLIC_KEY)).toHaveLength(32);
  });
});

describe("release OTA validation", () => {
  it("checks manifests against the key built into the app", () => {
    expect(readAppOtaPublicKey(process.cwd())).toBe(OTA_SIGNING_PUBLIC_KEY);
  });

  it("accepts only intact manifests signed by the matching key", () => {
    const { privatePem, publicBase64 } = releaseKeyPair();
    const manifest = { ...FIELDS, signature: signOtaManifest(FIELDS, privatePem) };
    expect(verifyOtaManifestSignature(manifest, publicBase64)).toBe(true);
    expect(verifyOtaManifestSignature({ ...manifest, version: "9.9.9" }, publicBase64)).toBe(false);
    expect(verifyOtaManifestSignature(FIELDS, publicBase64)).toBe(false);
    expect(verifyOtaManifestSignature(manifest, OTA_SIGNING_PUBLIC_KEY)).toBe(false);
  });
});
