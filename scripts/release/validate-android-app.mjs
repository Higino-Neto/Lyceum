/**
 * Checks the Android app that waits in the draft of the release: it is built and signed outside of
 * this workflow, so that its signing key never leaves the computer of who publishes it.
 *   node scripts/release/validate-android-app.mjs <folder> <release version>
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { ANDROID_APK, ANDROID_FEED, checkAndroidFeed } from "./android-app.mjs";

const PACKAGE = "com.higino.lyceum.app";
/** Phones only update to an app signed with the same key. */
const CERTIFICATE = "231022bc3b020506d62889bcbe40a2985fcf6a0dae83a80675144dbed961868e";

const folder = path.resolve(process.argv[2] ?? "");
const apk = path.join(folder, ANDROID_APK);
const feed = JSON.parse(readFileSync(path.join(folder, ANDROID_FEED), "utf8"));
const bytes = readFileSync(apk);
checkAndroidFeed(feed, process.argv[3], { size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });

const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || `${process.env.HOME}/Android/Sdk`;
const builds = path.join(sdk, "build-tools");
const newest = existsSync(builds) && readdirSync(builds).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).at(-1);
if (!newest) throw new Error("The Android build tools are missing");
const run = (tool, ...args) => execFileSync(path.join(builds, newest, tool), args, { encoding: "utf8" });

const signers = [...run("apksigner", "verify", "--print-certs", apk).matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})/g)].map((match) => match[1]);
if (signers.length === 0 || signers.some((signer) => signer !== CERTIFICATE)) throw new Error("The APK is not signed with the key of Lyceum");
const badging = run("aapt2", "dump", "badging", apk);
const expected = `package: name='${PACKAGE}' versionCode='${feed.versionCode}' versionName='${feed.version}'`;
if (!badging.startsWith(expected)) throw new Error(`The APK is not the ${feed.version} of the feed: ${badging.split("\n")[0]}`);
console.log(`Android app ${feed.version} is signed and ready for release ${process.argv[3]}`);
