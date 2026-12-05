// Points the store packages (Flathub manifest, snapcraft.yaml) at a version's
// .deb on GitHub Releases and makes sure the AppStream metainfo lists it.
//
//   node scripts/release/update-store-manifests.mjs [version] [--note "text"] [--date YYYY-MM-DD]
//
// Before tagging, run it to add the <release> entry (the .deb does not exist
// yet, so the manifests are left alone). After the GitHub release is
// published, run it again (the "Stores" workflow does) to fill in url/sha256.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { assertStableVersion, readProductVersion, rootDir } from "./release-config.mjs";

const OWNER = "Higino-Neto";
const REPO = "Lyceum";
const METAINFO = path.join(rootDir, "packaging/linux/io.github.Higino_Neto.Lyceum.metainfo.xml");
const FLATPAK = path.join(rootDir, "packaging/flatpak/io.github.Higino_Neto.Lyceum.deb.yml");
const SNAP = path.join(rootDir, "packaging/snap/snapcraft.yaml");

function parseArgs(argv) {
  const args = { version: null, note: null, date: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--note") args.note = argv[++i];
    else if (argv[i] === "--date") args.date = argv[++i];
    else if (!args.version) args.version = argv[i].replace(/^v/, "");
  }
  return args;
}

function escapeXml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function addMetainfoRelease(xml, version, date, note) {
  if (xml.includes(`<release version="${version}"`)) return xml;
  const entry = [
    `    <release version="${version}" date="${date}">`,
    "      <description>",
    `        <p>${escapeXml(note)}</p>`,
    "      </description>",
    "    </release>",
  ].join("\n");
  if (!xml.includes("  <releases>\n")) throw new Error("metainfo has no <releases> block");
  return xml.replace("  <releases>\n", `  <releases>\n${entry}\n`);
}

export function pointFlatpakAt(yaml, url, sha256) {
  const next = yaml
    .replace(/(\n\s+url: )https:\/\/github\.com\/[^\n]+Linux-x86_64\.deb/, `$1${url}`)
    // The .deb is the manifest's only checksummed source.
    .replace(/(\n\s+sha256: )[0-9a-f]{64}/, `$1${sha256}`);
  if (!next.includes(url) || !next.includes(sha256)) throw new Error("Could not update the Flathub manifest");
  return next;
}

export function pointSnapAt(yaml, version, url, sha256) {
  const next = yaml
    .replace(/^version: '[^']*'/m, `version: '${version}'`)
    .replace(/(\n\s+source: )https:\/\/github\.com\/[^\n]+\.deb/, `$1${url}`)
    .replace(/(source-checksum: sha256\/)[0-9a-f]{64}/, `$1${sha256}`);
  if (!next.includes(url) || !next.includes(sha256)) throw new Error("Could not update snapcraft.yaml");
  return next;
}

async function findDebAsset(version) {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "lyceum-release-script" };
  if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GH_TOKEN || process.env.GITHUB_TOKEN}`;
  }
  const response = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/releases/tags/v${version}`, { headers });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for release v${version}`);
  const release = await response.json();
  const name = `Lyceum-${version}-Linux-x86_64.deb`;
  const asset = release.assets?.find((entry) => entry.name === name);
  if (!asset) return null;
  const sha256 = /^sha256:([0-9a-f]{64})$/.exec(asset.digest ?? "")?.[1];
  if (!sha256) throw new Error(`${name} has no sha256 digest on GitHub`);
  return { url: asset.browser_download_url, sha256 };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const version = args.version || readProductVersion();
  assertStableVersion(version);
  const date = args.date || new Date().toISOString().slice(0, 10);
  const note = args.note || `Lyceum ${version}. See the full release notes on GitHub.`;

  const metainfo = readFileSync(METAINFO, "utf8");
  const nextMetainfo = addMetainfoRelease(metainfo, version, date, note);
  if (nextMetainfo !== metainfo) {
    writeFileSync(METAINFO, nextMetainfo);
    console.log(`metainfo: added release ${version} (${date})`);
  } else {
    console.log(`metainfo: release ${version} already listed`);
  }

  const deb = await findDebAsset(version);
  if (!deb) {
    console.log(`GitHub release v${version} has no .deb yet; manifests left unchanged.`);
    return;
  }
  writeFileSync(FLATPAK, pointFlatpakAt(readFileSync(FLATPAK, "utf8"), deb.url, deb.sha256));
  writeFileSync(SNAP, pointSnapAt(readFileSync(SNAP, "utf8"), version, deb.url, deb.sha256));
  console.log(`flatpak + snap: now point at ${deb.url}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
