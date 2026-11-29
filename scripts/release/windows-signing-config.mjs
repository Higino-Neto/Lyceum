import { appendFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// Chooses the electron-builder config for Windows packages. When the Azure
// Trusted Signing secrets are present, writes a config that extends the base
// one with azureSignOptions so the installer and app are code-signed; without
// them, release builds stay unsigned exactly as before.
//
// Required to sign (GitHub secrets/vars):
//   AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET   service principal
//   AZURE_SIGNING_ENDPOINT          e.g. https://eus.codesigning.azure.net/
//   AZURE_SIGNING_ACCOUNT           Trusted Signing account name
//   AZURE_SIGNING_PROFILE           certificate profile name
//   AZURE_SIGNING_PUBLISHER         certificate subject CN, e.g. "Higino Neto"

const baseConfig = process.argv[2] || "electron-builder.json5";
const required = [
  "AZURE_TENANT_ID",
  "AZURE_CLIENT_ID",
  "AZURE_CLIENT_SECRET",
  "AZURE_SIGNING_ENDPOINT",
  "AZURE_SIGNING_ACCOUNT",
  "AZURE_SIGNING_PROFILE",
  "AZURE_SIGNING_PUBLISHER",
];
const missing = required.filter((name) => !process.env[name]?.trim());

let config = baseConfig;
if (missing.length === 0) {
  config = path.join(path.dirname(baseConfig), "electron-builder.signed.json");
  writeFileSync(config, `${JSON.stringify({
    extends: `./${path.basename(baseConfig)}`,
    win: {
      azureSignOptions: {
        publisherName: process.env.AZURE_SIGNING_PUBLISHER.trim(),
        endpoint: process.env.AZURE_SIGNING_ENDPOINT.trim(),
        codeSigningAccountName: process.env.AZURE_SIGNING_ACCOUNT.trim(),
        certificateProfileName: process.env.AZURE_SIGNING_PROFILE.trim(),
      },
    },
  }, null, 2)}\n`);
  console.log(`Windows code signing enabled (${config})`);
} else if (missing.length === required.length) {
  console.log("Windows code signing not configured; packages will be unsigned.");
} else {
  // A half-configured signer is a mistake worth failing on, not silently skipping.
  throw new Error(`Windows code signing is partly configured; missing ${missing.join(", ")}`);
}

if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `LYCEUM_BUILDER_CONFIG=${config}\n`);
