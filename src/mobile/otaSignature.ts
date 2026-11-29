import { verifyAsync } from "@noble/ed25519";

/**
 * Public half of the key that signs mobile OTA bundles in the Release workflow
 * (secret MOBILE_OTA_SIGNING_KEY). A bundle is installed only when its manifest
 * signature matches, so a tampered manifest or release asset cannot push code
 * to phones. Rotating the key requires shipping a new APK with the new value.
 */
export const OTA_SIGNING_PUBLIC_KEY = "fPww8Se1JAx2qT6Ovi5hVJ5D9HRBqpUbX/mekjRld8o=";

export interface SignedOtaFields {
  version: string;
  url: string;
  checksum: string;
}

// Keep in sync with scripts/release/ota-signature.mjs.
export function otaSignedMessage({ version, url, checksum }: SignedOtaFields): string {
  return `lyceum-mobile-ota:v1\n${version}\n${url}\n${checksum.toLowerCase()}`;
}

function decodeBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export async function verifyOtaSignature(
  fields: SignedOtaFields,
  signature: string,
  publicKey: string = OTA_SIGNING_PUBLIC_KEY,
): Promise<boolean> {
  try {
    const signatureBytes = decodeBase64(signature);
    const keyBytes = decodeBase64(publicKey);
    if (signatureBytes.length !== 64 || keyBytes.length !== 32) return false;
    return await verifyAsync(signatureBytes, new TextEncoder().encode(otaSignedMessage(fields)), keyBytes);
  } catch {
    return false;
  }
}
