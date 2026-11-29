import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { signOtaManifest } from "./release/ota-signature.mjs";

const root = process.cwd();
const packageJson = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const version = process.env.MOBILE_RELEASE_VERSION || packageJson.version;
if (version !== packageJson.version) {
  throw new Error(`MOBILE_RELEASE_VERSION ${version} does not match package.json ${packageJson.version}`);
}
const appId = "com.higino.lyceum.mobile";
const artifactDir = path.join(root, "release-mobile");
const zipName = `Lyceum-${version}-Android-OTA.zip`;
const manifestName = "lyceum-mobile-ota.json";
const zipPath = path.join(artifactDir, zipName);
const manifestPath = path.join(artifactDir, manifestName);

mkdirSync(artifactDir, { recursive: true });

const capgoBin = path.join(root, "node_modules", "@capgo", "cli", "dist", "index.js");

const output = execFileSync(
  process.execPath,
  [
    capgoBin,
    "bundle",
    "zip",
    appId,
    "--path",
    "dist-mobile",
    "--bundle",
    version,
    "--name",
    zipName,
    "--json",
  ],
  { cwd: root, encoding: "utf8" },
);

const jsonStart = output.indexOf("{");
const jsonEnd = output.lastIndexOf("}");
if (jsonStart < 0 || jsonEnd < jsonStart) {
  throw new Error(`Could not parse Capgo CLI output:\n${output}`);
}

const result = JSON.parse(output.slice(jsonStart, jsonEnd + 1));
const generatedPath = path.resolve(root, result.path || zipName);
if (generatedPath !== zipPath) {
  try {
    renameSync(generatedPath, zipPath);
  } catch {
    copyFileSync(generatedPath, zipPath);
  }
}

const releaseBaseUrl = `https://github.com/Higino-Neto/Lyceum/releases/download/v${version}`;
const manifest = {
  version,
  url: `${releaseBaseUrl}/${zipName}`,
  checksum: result.checksum,
  size: result.size,
  notes: `Lyceum Mobile ${version}`,
};

// Phones install a bundle only when this signature matches the public key in
// src/mobile/otaSignature.ts. Release builds must sign; local builds may skip.
const signingKey = process.env.MOBILE_OTA_SIGNING_KEY?.trim();
if (signingKey) {
  manifest.signature = signOtaManifest(manifest, signingKey);
} else if (process.env.CI) {
  throw new Error("MOBILE_OTA_SIGNING_KEY is required to publish a mobile OTA bundle");
} else {
  console.warn("[prepare-mobile-ota] MOBILE_OTA_SIGNING_KEY is not set; the manifest is unsigned and phones will refuse it.");
}

writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(JSON.stringify({ ...manifest, zipPath, manifestPath }, null, 2));
