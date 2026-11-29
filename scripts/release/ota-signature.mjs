import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";

// Keep in sync with src/mobile/otaSignature.ts: both sides must build exactly
// the same bytes for a signature to verify.
export function otaSignedMessage({ version, url, checksum }) {
  return `lyceum-mobile-ota:v1\n${version}\n${url}\n${checksum.toLowerCase()}`;
}

/** Ed25519 signature (base64) of the manifest fields, with a PKCS#8 PEM key. */
export function signOtaManifest(manifest, privateKeyPem) {
  const key = createPrivateKey(privateKeyPem);
  if (key.asymmetricKeyType !== "ed25519") {
    throw new Error(`MOBILE_OTA_SIGNING_KEY must be an Ed25519 key, got ${key.asymmetricKeyType}`);
  }
  return sign(null, Buffer.from(otaSignedMessage(manifest), "utf8"), key).toString("base64");
}

// DER prefix that turns a raw 32-byte Ed25519 public key into SubjectPublicKeyInfo.
const ED25519_SPKI_PREFIX = Buffer.from("302a300506032b6570032100", "hex");

/** The public key phones trust, read from the app source so the two never drift. */
export function readAppOtaPublicKey(rootDir) {
  const source = readFileSync(path.join(rootDir, "src", "mobile", "otaSignature.ts"), "utf8");
  const match = source.match(/OTA_SIGNING_PUBLIC_KEY = "([A-Za-z0-9+/=]+)"/);
  if (!match) throw new Error("OTA_SIGNING_PUBLIC_KEY was not found in src/mobile/otaSignature.ts");
  return match[1];
}

export function verifyOtaManifestSignature(manifest, publicKeyBase64) {
  if (typeof manifest.signature !== "string") return false;
  const key = createPublicKey({
    key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(publicKeyBase64, "base64")]),
    format: "der",
    type: "spki",
  });
  return verify(null, Buffer.from(otaSignedMessage(manifest), "utf8"), key, Buffer.from(manifest.signature, "base64"));
}
