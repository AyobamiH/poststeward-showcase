import { mkdir, writeFile, readFile, appendFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { reviewedDistribution } from "./distribution-reconcile.mjs";

const app = "https://app.poststeward.com";
const staging = "https://poststeward-staging.woeinvests.workers.dev";
const repository = "AyobamiH/poststeward";
const publicOrigins = ["https://poststeward.com", "https://www.poststeward.com"];
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const defaultOutput = new URL("../public/", import.meta.url);

async function boundedBytes(response) {
  if (!response.ok) throw new Error(`Release source returned HTTP ${response.status}`);
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 128 * 1024) throw new Error("Release source exceeds 128 KiB");
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks);
}
const getBytes = (send, url) => send(url, {
  redirect: "error", signal: AbortSignal.timeout(15000),
  headers: { "Cache-Control": "no-cache", "User-Agent": "poststeward-distribution" },
}).then(boundedBytes);

function manifestFrom(bytes, channel) {
  const manifest = JSON.parse(bytes.toString("utf8"));
  if (manifest.schema_version !== 1 || manifest.product !== "poststeward" || manifest.channel !== channel ||
      !/^[a-f0-9]{40}$/.test(manifest.revision) || !/^[a-f0-9]{64}$/.test(manifest.runtime_tree_sha256) ||
      manifest.archive !== `https://github.com/${repository}/archive/${manifest.revision}.tar.gz` ||
      !Number.isFinite(Date.parse(manifest.expires_at)) || Date.parse(manifest.expires_at) <= Date.now())
    throw new Error(`Invalid ${channel} runtime metadata`);
  return manifest;
}

function pinsFrom({ expected, expectedBeta, expectedTree, expectedBetaTree }) {
  return reviewedDistribution({
    POSTSTEWARD_RELEASE_REVISION: expected,
    POSTSTEWARD_BETA_REVISION: expectedBeta,
    POSTSTEWARD_RELEASE_TREE: expectedTree,
    POSTSTEWARD_BETA_TREE: expectedBetaTree,
  });
}

function assertPins(assets, mode, pins) {
  if (!["reviewed", "preserve"].includes(mode)) throw new Error("Unknown distribution admission mode");
  if (mode === "reviewed" && !pins) throw new Error("Independently reviewed revisions and runtime digests are required");
  if (pins) {
    const stable = manifestFrom(assets["releases/stable.json"], "stable");
    const beta = manifestFrom(assets["releases/beta.json"], "beta");
    if (stable.revision !== pins.stable || stable.runtime_tree_sha256 !== pins.stableTree)
      throw new Error("Stable metadata does not match the independently reviewed revision and runtime digest");
    if (beta.revision !== pins.beta || beta.runtime_tree_sha256 !== pins.betaTree)
      throw new Error("Staged beta changed after independent release verification");
  }
}

async function comparePublished(assets, origins, send) {
  if (!Array.isArray(origins) || !origins.length) throw new Error("Expected distribution origins required");
  for (const origin of origins) {
    const parsed = new URL(origin);
    if (parsed.protocol !== "https:" || parsed.origin !== origin) throw new Error("Invalid distribution origin");
    for (const [path, expected] of Object.entries(assets)) {
      if (!(await getBytes(send, `${origin}/${path}`)).equals(expected))
        throw new Error(`Published ${path} differs from the prepared immutable snapshot at ${origin}`);
    }
  }
}
function hashes(assets) {
  return { installerSha: digest(assets["install.sh"]), stableManifestSha: digest(assets["releases/stable.json"]),
    betaManifestSha: digest(assets["releases/beta.json"]) };
}
async function readPrepared(output) {
  const assets = {};
  for (const path of ["install.sh", "releases/stable.json", "releases/beta.json"])
    assets[path] = await readFile(new URL(path, output));
  manifestFrom(assets["releases/stable.json"], "stable");
  manifestFrom(assets["releases/beta.json"], "beta");
  return assets;
}

async function readApplicationSources(send) {
  const get = url => getBytes(send, url);
  const health = JSON.parse((await get(app + "/health")).toString("utf8"));
  const assets = {};
  const manifests = [];
  for (const [channel, origin] of [["stable", app], ["beta", staging]]) {
    const path = "releases/" + channel + ".json";
    assets[path] = await get(origin + "/" + path);
    const manifest = manifestFrom(assets[path], channel);
    const observed = channel === "stable" ? health : JSON.parse((await get(origin + "/health")).toString("utf8"));
    if (observed.status !== "ok" || observed.release !== manifest.revision)
      throw new Error(`${channel} metadata does not match its live release`);
    manifests.push(manifest);
  }
  const revision = manifests[0].revision;
  const source = JSON.parse((await get(`https://api.github.com/repos/${repository}/contents/public/install.sh?ref=${revision}`)).toString("utf8"));
  if (source.encoding !== "base64" || source.type !== "file") throw new Error("Canonical installer source is unavailable");
  const installer = Buffer.from(source.content.replaceAll("\n", ""), "base64");
  const text = installer.toString("utf8");
  if (!text.startsWith("#!/usr/bin/env bash\n") || !text.includes("https://app.poststeward.com") ||
      !text.includes("runtime_tree_sha256") || installer.length > 64 * 1024)
    throw new Error("Canonical installer identity is invalid");
  if (!(await get(app + "/install.sh")).equals(installer)) throw new Error("Deployed installer differs from the canonical release");
  assets["install.sh"] = installer;
  return {assets, manifests, revision};
}

export async function verifyPreparedDistribution({ send = fetch, output = defaultOutput,
  mode, pins, expectedHashes, origins, confirm = false } = {}) {
  const assets = await readPrepared(output);
  assertPins(assets, mode, pins);
  const actual = hashes(assets);
  if (!expectedHashes || Object.entries(actual).some(([name, value]) => expectedHashes[name] !== value))
    throw new Error("Prepared distribution bytes changed after admission");
  const {assets: live} = await readApplicationSources(send);
  for (const [path, bytes] of Object.entries(assets)) {
    if (!bytes.equals(live[path])) throw new Error("Live application changed after preparation: " + path);
  }
  if (confirm) await comparePublished(assets, origins, send);
  else if (mode === "preserve") await comparePublished(assets, publicOrigins, send);
  return actual;
}

export async function syncRuntimeRelease({ send = fetch, output = defaultOutput,
  expected = process.env.POSTSTEWARD_RELEASE_REVISION, expectedBeta = process.env.POSTSTEWARD_BETA_REVISION,
  expectedTree = process.env.POSTSTEWARD_RELEASE_TREE, expectedBetaTree = process.env.POSTSTEWARD_BETA_TREE,
  mode = process.env.POSTSTEWARD_DISTRIBUTION_MODE || "reviewed" } = {}) {
  const pins = pinsFrom({ expected, expectedBeta, expectedTree, expectedBetaTree });
  if (mode === "reviewed" && !pins) throw new Error("Independently reviewed revisions and runtime digests are required");
  if (!["reviewed", "preserve"].includes(mode)) throw new Error("Unknown distribution admission mode");
  const {assets, manifests, revision} = await readApplicationSources(send);
  assertPins(assets, mode, pins);
  // Site-only pushes may retain already published bytes, never silently promote
  // a different runtime identity. New identities require independently reviewed pins.
  if (mode === "preserve") await comparePublished(assets, publicOrigins, send);
  await mkdir(new URL("releases/", output), { recursive: true });
  for (const [path, bytes] of Object.entries(assets)) await writeFile(new URL(path, output), bytes);
  return { revision, channels: manifests.map(value => value.channel), applicationOrigin: app, ...hashes(assets) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const command = process.argv[2] || "prepare";
  if (command === "prepare") {
    const result = await syncRuntimeRelease();
    console.log("POSTSTEWARD_DISTRIBUTION " + JSON.stringify(result));
    if (process.env.GITHUB_OUTPUT)
      await appendFile(process.env.GITHUB_OUTPUT, `installer_sha=${result.installerSha}\nstable_manifest_sha=${result.stableManifestSha}\nbeta_manifest_sha=${result.betaManifestSha}\n`);
  } else if (["admit", "confirm"].includes(command)) {
    const result = await verifyPreparedDistribution({
      mode: process.env.POSTSTEWARD_DISTRIBUTION_MODE || "reviewed",
      pins: reviewedDistribution(),
      expectedHashes: { installerSha: process.env.POSTSTEWARD_PREPARED_INSTALLER_SHA,
        stableManifestSha: process.env.POSTSTEWARD_PREPARED_STABLE_SHA,
        betaManifestSha: process.env.POSTSTEWARD_PREPARED_BETA_SHA },
      origins: (process.env.SHOWCASE_ORIGINS || "").split(",").filter(Boolean),
      confirm: command === "confirm",
    });
    console.log("POSTSTEWARD_DISTRIBUTION_BYTES " + JSON.stringify(result));
  } else throw new Error("Unknown distribution command");
}
