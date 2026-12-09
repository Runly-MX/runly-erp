#!/usr/bin/env node
import { configureContent } from './lib/content-config.mjs';
import { backupEnvFile, assertTrustedProxiesEnv, ensureTrustedProxiesDefault } from "./lib/trusted-proxies.mjs";
import { withRunlyEnvAliases, canonicalizeRunlyEnvText, mergeRunlyEnvText, preserveEnvAssignments, syncMissingEnvFile } from "./lib/env-compat.mjs";
import { resolveDevKitDir } from './lib/devkit-installer.mjs';
import { configureOffice, checkOfficeRuntime, OFFICE_ENV_KEYS, parseOfficeEnv } from "./lib/office-config.mjs";
import { configureFirebase, preserveFirebaseEnv } from "./lib/firebase-config.mjs";
import { resolveInstanceIdentity, renderInstanceIdentityEnv } from "./lib/instance-identity.mjs";
import { resolveSupabaseSecrets, resolveSupabasePorts, assessSupabaseSecurityPosture } from "./lib/supabase-selfhosted-config.mjs";

import crypto from "node:crypto";
import { lookup } from "node:dns/promises";
import fs from "node:fs/promises";
import fsSync from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import {
  buildLiveKitFirewallHint,
  getLiveKitComposeProfiles,
  renderEgressConfig,
  renderLiveKitConfig,
  renderManagedCaddyfile,
  resolveLiveKitConfig,
  toLiveKitHttpUrl,
} from "./lib/livekit-config.mjs";
import { collectPublicHttpsHosts, configureHairpinNat, HAIRPIN_OVERRIDE_FILENAME, LINUX_HOST_NETWORK_SERVICES, probePublicHealth } from "./lib/hairpin-nat.mjs";
import { waitForApiHealth, resolveApiHealthUrl } from "./lib/api-health.mjs";
import { prepareAndVerifyNotesStorage, probeNotesStorage } from "./lib/notes-storage-gate.mjs";
import { autoSetupWebsiteDomains } from "./lib/website-domains-auto.mjs";
import { reportGamesProxy } from "./lib/games-proxy.mjs";
import { buildTranscriberDatabaseUrl, generateTranscriberPassword } from "./lib/transcriber-db.mjs";
import { resolveBackupConfig, getBackupComposeProfiles } from "./lib/backup-config.mjs";
import { createStudioDatabaseRunner, prepareStudioRealtimeOwner, inspectStudioRealtimeFailure, assertStudioMigrationsUnblocked } from './lib/studio-realtime-db.mjs';
import { prepareExternalStudioRealtime } from './lib/studio-realtime-external.mjs';
import { applyStoredImageSelections, acquireInstallerDeployment, verifyRuntimeImages, getUserComposeOverrides, moduleIsolationComposeArgs, resolveComposeMigrationNetwork } from './lib/installer-runtime.mjs';

const argv = new Set(process.argv.slice(2));
const skipComposeUp = argv.has("--skip-compose-up");
const skipDevKit = argv.has("--skip-dev-kit");
const skipPull = argv.has("--skip-pull");
const docsOnly = argv.has("--docs-only");
const devSupabaseCli = argv.has("--dev-supabase-cli");
const isWindows = process.platform === "win32";
const npxCommand = "npx";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const installerDir = __dirname;
applyStoredImageSelections({ cwd: installerDir, mode: 'local' });
const composeFile = path.resolve(__dirname, "docker-compose.yml");
const linuxComposeOverride = path.resolve(__dirname, "docker-compose.linux.yml");
const hairpinComposeOverride = path.resolve(__dirname, HAIRPIN_OVERRIDE_FILENAME);
// Public hostnames the router fails to loop back (see lib/hairpin-nat.mjs).
let hairpinHosts = [];
const supabaseComposeFile = path.resolve(__dirname, "supabase", "docker-compose.supabase.yml");
const localEnvFile = path.resolve(__dirname, ".env.local");
const supabaseWorkdir = path.resolve(__dirname, ".supabase-local");
const supabaseConfig = path.resolve(supabaseWorkdir, "supabase", "config.toml");
const devKitDir = resolveDevKitDir(path.resolve(__dirname, "custom-modules"));
const liveKitConfigFile = path.resolve(__dirname, "livekit", "livekit.yaml");
const liveKitEgressConfigFile = path.resolve(__dirname, "livekit", "egress.yaml");
const liveKitCaddyFile = path.resolve(__dirname, "livekit", "Caddyfile");
const legacyLiveKitExternalProxyFile = path.resolve(__dirname, "livekit", "reverse-proxy.nginx.conf");

// Docker Desktop (Windows/macOS) injects host.docker.internal automatically.
// Linux Docker Engine does not — we handle it via --add-host for docker run and
// via docker-compose.linux.yml override for compose services.
const isLinux = process.platform === "linux";
const addHostArgs = isLinux ? ["--add-host", "host.docker.internal:host-gateway"] : [];
// Reassigned once in main() after the Supabase mode is known — see
// resolveSupabaseMode(). Every docker-compose invocation happens after that
// point, so this stays a single source of truth for the rest of the run.
let composeFiles = isLinux && fsSync.existsSync(linuxComposeOverride)
  ? ["-f", composeFile, "-f", linuxComposeOverride]
  : ["-f", composeFile];

// Decides which Supabase stack this run manages. Once RUNLY_SUPABASE_MODE is
// recorded in .env.local, that stored value always wins over the
// --dev-supabase-cli flag — switching modes on an EXISTING install is a
// deliberate, documented migration (see README.md), never a side effect of
// forgetting/adding a flag on a routine re-run.
function resolveSupabaseMode(existingEnvContent) {
  const stored = parseEnvValue(existingEnvContent, "RUNLY_SUPABASE_MODE");
  if (stored) return stored;
  if (devSupabaseCli) return "cli-dev";
  // Upgrade-safety: an install created before this feature existed has a
  // CLI-managed Supabase workdir and no recorded mode — keep it on cli-dev
  // rather than silently standing up a second, self-hosted Supabase stack
  // alongside the one it already has.
  if (fsSync.existsSync(supabaseConfig)) return "cli-dev";
  return "selfhosted";
}

const docsRepoOwner = (process.env.RUNLY_DOCS_REPO_OWNER ?? process.env.ATLAS_DOCS_REPO_OWNER) ?? "Runly-MX";
const docsRepoName = (process.env.RUNLY_DOCS_REPO_NAME ?? process.env.ATLAS_DOCS_REPO_NAME) ?? "runly-erp";
const docsRepoRef = (process.env.RUNLY_DOCS_REPO_REF ?? process.env.ATLAS_DOCS_REPO_REF) ?? "main";
const docsRawBase =
  (process.env.RUNLY_DOCS_RAW_BASE ?? process.env.ATLAS_DOCS_RAW_BASE) ??
  `https://raw.githubusercontent.com/${docsRepoOwner}/${docsRepoName}/${docsRepoRef}`;
const DEVKIT_EXPORT_REPO_PATH = "infra/installer/devkit-export";

const apiImage =
  (process.env.RUNLY_API_LOCAL_IMAGE ?? process.env.ATLAS_API_LOCAL_IMAGE) ?? "raulbellosom/runlyerp:api-latest";
const workerImage =
  (process.env.RUNLY_WORKER_LOCAL_IMAGE ?? process.env.ATLAS_WORKER_LOCAL_IMAGE) ??
  "raulbellosom/runlyerp:worker-latest";
const webImage =
  (process.env.RUNLY_WEB_LOCAL_IMAGE ?? process.env.ATLAS_WEB_LOCAL_IMAGE) ?? "raulbellosom/runlyerp:web-latest";
const liveKitImage = process.env.LIVEKIT_IMAGE ?? "livekit/livekit-server:v1.12.0";
const liveKitRedisImage = process.env.LIVEKIT_REDIS_IMAGE ?? "redis:7-alpine";
const liveKitCaddyImage = process.env.LIVEKIT_CADDY_IMAGE ?? "caddy:2-alpine";
const liveKitEgressImage = process.env.LIVEKIT_EGRESS_IMAGE ?? "livekit/egress:v1.9.0";
const transcriberImage =
  (process.env.RUNLY_TRANSCRIBER_IMAGE ?? "raulbellosom/runlyerp:transcriber-latest");
const ttsImage =
  (process.env.RUNLY_TTS_IMAGE ?? "raulbellosom/runlyerp:tts-latest");
const dwgImage = process.env.RUNLY_DWG_IMAGE ?? "raulbellosom/runlyerp:dwg-latest";
const backupImage =
  (process.env.RUNLY_BACKUP_IMAGE ?? "raulbellosom/runlyerp:backup-latest");

// Kept in sync with infra/installer/supabase/docker-compose.supabase.yml —
// see VENDORED_FROM.md for the pinned upstream release these come from.
const SELF_HOSTED_SUPABASE_IMAGES = [
  "supabase/postgres:17.6.1.136",
  "supabase/gotrue:v2.189.0",
  "postgrest/postgrest:v14.12",
  "supabase/realtime:v2.102.3",
  "supabase/storage-api:v1.60.4",
  "supabase/postgres-meta:v0.96.6",
  "supabase/studio:2026.08.03-sha-022b374",
  "kong:3.9.3",
];
// Everything the app actually needs at runtime — migrate/seed and the
// Runly profile must wait for these before proceeding.
const SELF_HOSTED_SUPABASE_REQUIRED_SERVICES = [
  "supabase-db", "supabase-auth", "supabase-rest", "supabase-realtime", "supabase-storage", "supabase-kong",
];
// Admin-only (Studio needs Meta); slow to start and never blocks the app.
const SELF_HOSTED_SUPABASE_BEST_EFFORT_SERVICES = ["supabase-meta", "supabase-studio"];

const fallbackApiImage = "raulbellosom/runlyerp:api-latest";
const fallbackWorkerImage = "raulbellosom/runlyerp:worker-latest";
const fallbackWebImage = "raulbellosom/runlyerp:web-latest";

function run(command, args, { cwd = installerDir, env = process.env } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: "inherit",
    shell: isWindows,
  });
  if (result.error) {
    throw new Error(`${command} ${args.join(" ")} failed: ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status}`);
  }
}

function capture(command, args, { cwd = installerDir, env = process.env } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: "pipe",
    encoding: "utf8",
    shell: isWindows,
  });
  if (result.error) {
    throw new Error(`${command} ${args.join(" ")} failed: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const stderr = (result.stderr ?? "").trim();
    throw new Error(
      `${command} ${args.join(" ")} failed with exit code ${result.status}${stderr ? `: ${stderr}` : ""}`
    );
  }
  return result.stdout ?? "";
}

async function exists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function tryRun(command, args, { cwd = installerDir, env = process.env } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: "inherit",
    shell: isWindows,
  });
  if (result.error) return false;
  return result.status === 0;
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function parseEnvValue(content, key) {
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx < 1) continue;
    if (trimmed.slice(0, eqIdx).trim() !== key) continue;
    const raw = trimmed.slice(eqIdx + 1);
    if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
      return raw.slice(1, -1);
    }
    return raw;
  }
  return undefined;
}

// Host-port / bind / identity vars that Docker Compose needs for ${VAR}
// interpolation of docker-compose.yml itself. Compose only reads these from
// the shell environment or the auto-loaded ".env" file — never from
// .env.local (that file is only injected into containers via env_file:) — so
// any value stored in .env.local must be mirrored into ".env" to take effect.
const COMPOSE_INTERPOLATION_KEYS = [
  "RUNLY_COMPOSE_PROJECT_NAME", "RUNLY_CONTAINER_PREFIX",
  "RUNLY_API_HOST_PORT", "RUNLY_WEB_HOST_PORT", "RUNLY_COLLABORA_HOST_PORT", "RUNLY_PUBLIC_BIND_ADDR",
  "LIVEKIT_HTTP_HOST_PORT", "LIVEKIT_RTC_TCP_PORT", "LIVEKIT_RTC_UDP_PORT", "LIVEKIT_REDIS_PORT",
  "LIVEKIT_TLS_HTTP_PORT", "LIVEKIT_TLS_HTTPS_PORT",
  // docker-compose.yml's runly-tts deploy.resources.limits also interpolates
  // these two — omitting them here silently reset a manually-raised
  // TTS_MEMORY_LIMIT back to the compose file's 512m default on every
  // update-local.sh run (the Piper synthesis container was getting
  // OOM-killed mid-request on long "leer en voz alta" replies).
  "TTS_CPU_LIMIT", "TTS_MEMORY_LIMIT",
  // runly-dwg deploy.resources.limits, same reason as the TTS pair above.
  "DWG_CPU_LIMIT", "DWG_MEMORY_LIMIT",
];

function composeInterpolationEnvLines(existingEnvContent) {
  return COMPOSE_INTERPOLATION_KEYS
    .map((key) => [key, process.env[key] ?? parseEnvValue(existingEnvContent, key)])
    .filter(([, value]) => value !== undefined && value !== "")
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
}

// Resolves this installation's identity before any docker/supabase command
// runs, and exports it so every subsequent `docker compose` invocation in
// this process (they all default env: process.env) targets the right
// project and container names.
async function resolveIdentity() {
  let existingEnvContent = "";
  try { existingEnvContent = await fs.readFile(localEnvFile, "utf8"); } catch { /* first run */ }
  const identity = resolveInstanceIdentity(existingEnvContent);
  process.env.RUNLY_COMPOSE_PROJECT_NAME = identity.projectName;
  process.env.RUNLY_CONTAINER_PREFIX = identity.containerPrefix;
  return identity;
}

// The shipped .supabase-local/supabase/config.toml ships with a fixed
// project_id ("supabase-local"), which the Supabase CLI uses to name its own
// containers/volumes/network — a second local install (a separate copy of
// this installer directory) would otherwise collide on those Supabase
// resources even though Runly's own containers are isolated. Only rewrite it
// while it still holds the shipped default, so an admin's own customization
// is never clobbered, and so re-runs are idempotent.
async function adoptSupabaseProjectId(instanceId) {
  let content;
  try { content = await fs.readFile(supabaseConfig, "utf8"); } catch { return; }
  const current = /^project_id\s*=\s*"([^"]*)"/m.exec(content)?.[1];
  if (!current || current !== "supabase-local") return;
  const updated = content.replace(/^project_id\s*=\s*".*"$/m, `project_id = "supabase-${instanceId}"`);
  await fs.writeFile(supabaseConfig, updated, "utf8");
}

function pullWithRetry(image, label, retries = 3, delayMs = 5000) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    console.log(`[setup-local] Pulling ${label} (attempt ${attempt}/${retries})...`);
    const ok = tryRun("docker", ["pull", image]);
    if (ok) return image;
    if (attempt < retries) {
      console.warn(`[setup-local] Pull failed, retrying in ${delayMs / 1000}s...`);
      sleep(delayMs);
    }
  }
  throw new Error(`Could not pull ${label} image (${image}) after ${retries} attempts. Check your network and try again, or run with --skip-pull if the image is already local.`);
}

function getDevKitManifestRepoPath() {
  return `${DEVKIT_EXPORT_REPO_PATH}/manifest.json`;
}

async function downloadTextFile(url) {
  const response = await fetch(url, {
    headers: { "User-Agent": "runlyerp-installer" },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} fetching ${url}`);
  }
  return response.text();
}

async function downloadDevKitSnapshot({ devKitDir, docsRawBase }) {
  const manifestUrl = `${docsRawBase}/${getDevKitManifestRepoPath()}`;
  const manifestSource = await downloadTextFile(manifestUrl);
  const manifest = JSON.parse(manifestSource);
  const files = Array.isArray(manifest?.files) ? manifest.files : [];

  if (!files.length) {
    throw new Error("Dev Kit manifest does not contain any files.");
  }

  await fs.mkdir(devKitDir, { recursive: true });
  const downloadedFiles = [];
  const failedFiles = [];

  for (const relativePath of files) {
    const url = `${docsRawBase}/${DEVKIT_EXPORT_REPO_PATH}/${relativePath}`;
    const destination = path.resolve(devKitDir, relativePath);
    try {
      const content = await downloadTextFile(url);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, content, "utf8");
      downloadedFiles.push(relativePath);
    } catch (error) {
      failedFiles.push({ relativePath, error });
    }
  }

  return { manifest, downloadedFiles, failedFiles };
}

async function downloadDevKit() {
  if (skipDevKit) {
    console.log("[5/8] Skipping Dev Kit download (--skip-dev-kit).");
    return;
  }

  if (typeof fetch !== "function") {
    console.warn("[setup-local] Dev Kit skipped: this Node.js runtime does not provide global fetch().");
    return;
  }

  await fs.mkdir(devKitDir, { recursive: true });
  const { downloadedFiles, failedFiles } = await downloadDevKitSnapshot({
    devKitDir,
    docsRawBase,
  });

  if (failedFiles.length > 0) {
    console.warn(
      `[setup-local] Dev Kit downloaded with warnings (${downloadedFiles.length} ok, ${failedFiles.length} failed).`
    );
    for (const item of failedFiles) {
      console.warn(`  - ${item.relativePath}: ${item.error.message}`);
    }
    return;
  }

  console.log(
    `[5/8] Dev Kit ready at ${devKitDir} (${downloadedFiles.length} files).`
  );
}

function replaceUrlHost(urlValue, targetHost) {
  if (!urlValue) return urlValue;
  try {
    const url = new URL(urlValue);
    if (["127.0.0.1", "localhost", "host.docker.internal"].includes(url.hostname)) {
      url.hostname = targetHost;
      return url.toString().replace(/\/$/, "");
    }
  } catch {
    return urlValue;
  }
  return urlValue;
}

function parseSupabaseStatusEnv(statusOutput) {
  const envMap = new Map();
  const lines = statusOutput.split(/\r?\n/).map((line) => line.trim());
  for (const line of lines) {
    const match = /^([A-Z0-9_]+)="(.*)"$/.exec(line);
    if (match) {
      envMap.set(match[1], match[2]);
    }
  }
  return envMap;
}

async function writeLiveKitArtifacts(config) {
  await fs.mkdir(path.dirname(liveKitConfigFile), { recursive: true });
  if (config.mode !== "embedded") {
    await Promise.all([
      fs.rm(liveKitConfigFile, { force: true }),
      // recursive: true also cleans up the directory Docker auto-creates at
      // this bind-mount source path when the file didn't exist yet the
      // first time `docker compose --profile livekit-egress up` ran.
      fs.rm(liveKitEgressConfigFile, { force: true, recursive: true }),
      fs.rm(liveKitCaddyFile, { force: true }),
      fs.rm(legacyLiveKitExternalProxyFile, { force: true }),
    ]);
    return;
  }

  await fs.writeFile(
    liveKitConfigFile,
    renderLiveKitConfig({
      ...config,
      isLinux,
      httpPort: process.env.LIVEKIT_HTTP_HOST_PORT,
      rtcTcpPort: process.env.LIVEKIT_RTC_TCP_PORT,
      rtcUdpPort: process.env.LIVEKIT_RTC_UDP_PORT,
      redisPort: process.env.LIVEKIT_REDIS_PORT,
    }),
    { encoding: "utf8", mode: 0o600 },
  );
  try { await fs.chmod(liveKitConfigFile, 0o600); } catch { /* Windows does not apply POSIX modes. */ }

  if (config.recordingEnabled) {
    // A stray directory here (see the recursive:true comment below) would
    // make writeFile fail with EISDIR too, so clear it first.
    await fs.rm(liveKitEgressConfigFile, { force: true, recursive: true });
    await fs.writeFile(
      liveKitEgressConfigFile,
      renderEgressConfig({
        apiKey: config.apiKey,
        apiSecret: config.apiSecret,
        isLinux,
        httpPort: process.env.LIVEKIT_HTTP_HOST_PORT,
        redisPort: process.env.LIVEKIT_REDIS_PORT,
      }),
      // 0644, unlike livekit.yaml's 0600: the egress container runs its
      // process as a non-root user (livekit-server's does not), so a
      // root-owned 0600 bind mount reads as EACCES from inside it — see the
      // docker-compose.yml egress service comment.
      { encoding: "utf8", mode: 0o644 },
    );
    try { await fs.chmod(liveKitEgressConfigFile, 0o644); } catch { /* Windows does not apply POSIX modes. */ }
  } else {
    // recursive: true also cleans up the directory Docker auto-creates at
    // this bind-mount source path when the file didn't exist yet the first
    // time `docker compose --profile livekit-egress up` ran.
    await fs.rm(liveKitEgressConfigFile, { force: true, recursive: true });
  }

  if (config.managedTls) {
    await fs.writeFile(
      liveKitCaddyFile,
      renderManagedCaddyfile({ domain: config.domain, isLinux }),
      { encoding: "utf8", mode: 0o600 },
    );
    try { await fs.chmod(liveKitCaddyFile, 0o600); } catch { /* Windows does not apply POSIX modes. */ }
    await fs.rm(legacyLiveKitExternalProxyFile, { force: true });
  } else if (config.domain && config.tlsMode === "external") {
    await Promise.all([
      fs.rm(liveKitCaddyFile, { force: true }),
      fs.rm(legacyLiveKitExternalProxyFile, { force: true }),
    ]);
    console.log(
      `  External TLS: Runly will not modify the host reverse proxy; proxy ${config.domain} to 127.0.0.1:7880.`,
    );
  } else {
    await Promise.all([
      fs.rm(liveKitCaddyFile, { force: true }),
      fs.rm(legacyLiveKitExternalProxyFile, { force: true }),
    ]);
  }
}

function removeInactiveLiveKitServices(config) {
  const composeArgs = [
    "compose",
    ...composeFiles,
    "--profile", "livekit",
    "--profile", "livekit-tls",
    "--profile", "livekit-egress",
    "rm", "--stop", "--force",
  ];
  if (config.mode !== "embedded") {
    tryRun("docker", [...composeArgs, "livekit-caddy", "livekit", "livekit-redis", "egress"]);
  } else {
    if (!config.managedTls) tryRun("docker", [...composeArgs, "livekit-caddy"]);
    if (!config.recordingEnabled) tryRun("docker", [...composeArgs, "egress"]);
  }
}

// Mismo patron que removeInactiveLiveKitServices: si TRANSCRIPTION_MODE pasa
// de "local" a "disabled" en una re-ejecucion, el contenedor no debe seguir
// corriendo. El rol de PostgreSQL de minimo privilegio NO se elimina
// automaticamente aqui (dropTranscriberRole es una accion mas sensible,
// pensada para ejecutarse deliberadamente vía --drop, no como efecto
// colateral silencioso de cambiar una variable de entorno).
function removeInactiveTranscriptionServices(transcriptionMode) {
  if (transcriptionMode === "local") return;
  tryRun("docker", [
    "compose", ...composeFiles,
    "--profile", "transcription-local",
    "rm", "--stop", "--force", "runly-transcriber-local",
  ]);
}

// Same pattern as removeInactiveTranscriptionServices, but a single service
// (no "-local"/"-external" split — runly-tts is stateless and shared by both
// setup scripts, see its comment in docker-compose.yml).
function removeInactiveMiraiTtsServices(miraiTtsMode) {
  if (miraiTtsMode === "local") return;
  tryRun("docker", [
    "compose", ...composeFiles,
    "--profile", "mirai-tts",
    "rm", "--stop", "--force", "runly-tts",
  ]);
}

// Same single-service pattern for the DWG converter (runly-dwg, stateless).
function removeInactiveDwgConverter(dwgMode) {
  if (dwgMode === "local") return;
  tryRun("docker", [
    "compose", ...composeFiles,
    "--profile", "dwg-converter",
    "rm", "--stop", "--force", "runly-dwg",
  ]);
}

// Same pattern as removeInactiveTranscriptionServices: stop and remove the
// container if BACKUP_MODE goes from "enabled" back to "disabled".
function removeInactiveBackupServices(backupMode) {
  if (backupMode === "enabled") return;
  tryRun("docker", [
    "compose", ...composeFiles,
    "--profile", "backup-local",
    "rm", "--stop", "--force", "runly-backup-local",
  ]);
}

async function validateLiveKitDns(config) {
  if (!config.domain) return;
  const addresses = await lookup(config.domain, { all: true });
  if (!addresses.length) throw new Error(`LIVEKIT_DOMAIN did not resolve: ${config.domain}`);
  console.log(`  LiveKit DNS: ${config.domain} -> ${addresses.map((item) => item.address).join(", ")}`);
}

function tryCapture(command, args, { cwd = installerDir, env = process.env } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    stdio: "pipe",
    encoding: "utf8",
    shell: isWindows,
  });
  return {
    ok: !result.error && result.status === 0,
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim(),
  };
}

async function validateLiveKitRuntime(config) {
  if (config.mode === "disabled") return;
  const containerPrefix = process.env.RUNLY_CONTAINER_PREFIX || "runly";

  console.log("[LiveKit] Validating runtime...");
  if (config.mode === "embedded") {
    const redisPort = isLinux ? (process.env.LIVEKIT_REDIS_PORT || "6380") : "6379";
    let redis = { ok: false, output: "Redis is not ready." };
    for (let attempt = 1; attempt <= 24; attempt += 1) {
      redis = tryCapture("docker", [
        "exec", `${containerPrefix}-livekit-redis`, "redis-cli", "-p", redisPort, "ping",
      ]);
      if (redis.ok && /PONG/i.test(redis.output)) break;
      await new Promise((resolve) => setTimeout(resolve, 2_500));
    }
    if (!redis.ok || !/PONG/i.test(redis.output)) {
      throw new Error(`LiveKit Redis health check failed: ${redis.output || "no response"}`);
    }
    console.log("  Redis: PONG");
  }

  const apiContainer = `${containerPrefix}-api-local`;
  let smokeResult = { ok: false, output: "API container is not ready." };
  for (let attempt = 1; attempt <= 24; attempt += 1) {
    smokeResult = tryCapture("docker", [
      "exec",
      apiContainer,
      "node",
      "apps/api/src/scripts/livekit-smoke.js",
    ]);
    if (smokeResult.ok) break;
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
  if (!smokeResult.ok) {
    const firewallHint = buildLiveKitFirewallHint({
      isLinux,
      mode: config.mode,
      smokeOutput: smokeResult.output,
      apiContainer,
      internalUrl: config.internalUrl,
      runCommand: tryCapture,
    });
    throw new Error(
      `API-to-LiveKit smoke test failed: ${smokeResult.output}`
      + (firewallHint ? `\n\n${firewallHint}` : ""),
    );
  }
  console.log("  API -> LiveKit: temporary room created and deleted");

  if (/^wss:\/\//i.test(config.publicUrl)) {
    const healthUrl = `${toLiveKitHttpUrl(config.publicUrl).replace(/\/$/, "")}/`;
    let lastError = "no response";
    for (let attempt = 1; attempt <= 24; attempt += 1) {
      try {
        const response = await probePublicHealth(healthUrl, hairpinHosts);
        if (response.ok && response.status >= 200 && response.status < 300) {
          console.log(`  Public TLS/WSS: ${config.publicUrl}`);
          return;
        }
        lastError = response.ok ? `HTTP ${response.status}` : response.error;
      } catch (error) {
        lastError = error.message;
      }
      await new Promise((resolve) => setTimeout(resolve, 5_000));
    }
    throw new Error(`Public LiveKit TLS validation failed for ${config.publicUrl}: ${lastError}`);
  }
}

// supabaseInput is either { mode: "cli-dev", envMap } (Supabase CLI's own
// `supabase status -o env` output) or { mode: "selfhosted" } (secrets/ports
// are generated/persisted here, the same way LiveKit/Office config is).
async function resolveSupabaseView(supabaseInput, existingEnvContent) {
  if (supabaseInput.mode === "cli-dev") {
    const envMap = supabaseInput.envMap;
    const requiredKeys = ["API_URL", "ANON_KEY", "SERVICE_ROLE_KEY", "JWT_SECRET", "DB_URL"];
    const missing = requiredKeys.filter((key) => !envMap.get(key));
    if (missing.length > 0) {
      throw new Error(`Could not read required Supabase variables from status output: ${missing.join(", ")}`);
    }
    return {
      mode: "cli-dev",
      anonKey: envMap.get("ANON_KEY"),
      serviceRoleKey: envMap.get("SERVICE_ROLE_KEY"),
      jwtSecret: envMap.get("JWT_SECRET"),
      internalUrl: replaceUrlHost(envMap.get("API_URL"), "host.docker.internal"),
      dbUrl: replaceUrlHost(envMap.get("DB_URL"), "host.docker.internal"),
      defaultPublicUrl: replaceUrlHost(envMap.get("API_URL"), "localhost"),
    };
  }

  const existingParsed = parseOfficeEnv(existingEnvContent);
  const secrets = resolveSupabaseSecrets(existingParsed);
  const ports = await resolveSupabasePorts(existingParsed);
  return {
    mode: "selfhosted",
    anonKey: secrets.SUPABASE_ANON_KEY,
    serviceRoleKey: secrets.SUPABASE_SERVICE_ROLE_KEY,
    jwtSecret: secrets.SUPABASE_JWT_SECRET,
    internalUrl: "http://supabase-kong:8000",
    dbUrl: `postgresql://postgres:${secrets.SUPABASE_POSTGRES_PASSWORD}@supabase-db:5432/postgres`,
    defaultPublicUrl: `http://localhost:${ports.kongPort}`,
    secrets,
    ports,
  };
}

// Renders the extra installer-managed vars docker-compose.supabase.yml needs
// for ${VAR} interpolation (POSTGRES_PASSWORD, Realtime/Meta keys, ports,
// SMTP passthrough...). Returned separately from the main .env.local template
// because these lines only exist in selfhosted mode.
// Without SMTP, account confirmation is forced on — GoTrue cannot send a
// confirmation email, so requiring one would make signup impossible.
function resolveMailerAutoconfirm(fromLocalEnv) {
  return fromLocalEnv("RUNLY_SUPABASE_SMTP_HOST")
    ? (fromLocalEnv("RUNLY_SUPABASE_MAILER_AUTOCONFIRM") || "false")
    : "true";
}

function renderSelfHostedSupabaseEnv(supabase, fromLocalEnv, mailerAutoconfirm) {
  if (supabase.mode !== "selfhosted") return "RUNLY_SUPABASE_MODE=cli-dev\n";
  return [
    "# ── Self-hosted Supabase (installer-managed; do not hand-edit) ──────────────",
    "RUNLY_SUPABASE_MODE=selfhosted",
    `SUPABASE_POSTGRES_PASSWORD=${supabase.secrets.SUPABASE_POSTGRES_PASSWORD}`,
    `RUNLY_SUPABASE_SECRET_KEY_BASE=${supabase.secrets.RUNLY_SUPABASE_SECRET_KEY_BASE}`,
    `RUNLY_SUPABASE_REALTIME_DB_ENC_KEY=${supabase.secrets.RUNLY_SUPABASE_REALTIME_DB_ENC_KEY}`,
    `RUNLY_SUPABASE_META_CRYPTO_KEY=${supabase.secrets.RUNLY_SUPABASE_META_CRYPTO_KEY}`,
    `RUNLY_SUPABASE_KONG_HOST_PORT=${supabase.ports.kongPort}`,
    `RUNLY_SUPABASE_STUDIO_HOST_PORT=${supabase.ports.studioPort}`,
    `RUNLY_SUPABASE_MAILER_AUTOCONFIRM=${mailerAutoconfirm}`,
    `RUNLY_SUPABASE_SMTP_ADMIN_EMAIL=${fromLocalEnv("RUNLY_SUPABASE_SMTP_ADMIN_EMAIL")}`,
    `RUNLY_SUPABASE_SMTP_HOST=${fromLocalEnv("RUNLY_SUPABASE_SMTP_HOST")}`,
    `RUNLY_SUPABASE_SMTP_PORT=${fromLocalEnv("RUNLY_SUPABASE_SMTP_PORT") || "587"}`,
    `RUNLY_SUPABASE_SMTP_USER=${fromLocalEnv("RUNLY_SUPABASE_SMTP_USER")}`,
    `RUNLY_SUPABASE_SMTP_PASS=${fromLocalEnv("RUNLY_SUPABASE_SMTP_PASS")}`,
    `RUNLY_SUPABASE_SMTP_SENDER_NAME=${fromLocalEnv("RUNLY_SUPABASE_SMTP_SENDER_NAME") || "Runly"}`,
    `RUNLY_SUPABASE_ADDITIONAL_REDIRECT_URLS=${fromLocalEnv("RUNLY_SUPABASE_ADDITIONAL_REDIRECT_URLS")}`,
    `RUNLY_SUPABASE_DISABLE_SIGNUP=${fromLocalEnv("RUNLY_SUPABASE_DISABLE_SIGNUP") || "false"}`,
    "",
  ].join("\n");
}

// Polls `docker inspect`'s health status for each self-hosted Supabase
// container in dependency order (db first). Required services block the
// install (migrate/seed cannot proceed without them); best-effort services
// (Studio/Meta, admin-only) only warn — a slow Studio image pull should
// never fail an otherwise-working install.
async function waitForSelfHostedSupabaseHealthy(containerPrefix) {
  async function waitForOne(serviceName, { required }) {
    const container = `${containerPrefix}-${serviceName}`;
    for (let attempt = 1; attempt <= 60; attempt += 1) {
      const result = tryCapture("docker", ["inspect", "-f", "{{.State.Health.Status}}", container]);
      const status = result.output.trim();
      if (result.ok && status === "healthy") {
        console.log(`  ${serviceName}: healthy`);
        return true;
      }
      if (result.ok && status === "unhealthy" && attempt > 5) {
        // Give it a few retries in case it is still applying DB init scripts,
        // but don't spin for the full 60 attempts on a genuinely broken start.
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
    const message = `Supabase service ${serviceName} did not become healthy in time. Check: docker logs ${container}`;
    if (required) throw new Error(message);
    console.warn(`  ${serviceName}: not healthy yet (non-blocking) — ${message}`);
    return false;
  }

  for (const serviceName of SELF_HOSTED_SUPABASE_REQUIRED_SERVICES) {
    // eslint-disable-next-line no-await-in-loop
    await waitForOne(serviceName, { required: true });
  }
  for (const serviceName of SELF_HOSTED_SUPABASE_BEST_EFFORT_SERVICES) {
    // eslint-disable-next-line no-await-in-loop
    await waitForOne(serviceName, { required: false });
  }
}

async function writeLocalEnv(supabaseInput, identity) {
  // On a VPS exposed via Nginx, set RUNLY_SUPABASE_PUBLIC_URL to the public Supabase URL
  // (e.g. https://supabase.yourdomain.com) so the browser can reach it from the internet.
  // Preserve user-configured vars across re-runs so re-generating Supabase credentials
  // does not wipe deployment-specific settings (CORS, Google OAuth, etc.).
  let existingEnvContent = "";
  try { existingEnvContent = await fs.readFile(localEnvFile, "utf8"); } catch { /* first run */ }
  let existingComposeContent = "";
  try { existingComposeContent = await fs.readFile(path.resolve(installerDir, ".env"), "utf8"); } catch { /* first run */ }
  const deploymentValues = withRunlyEnvAliases(parseOfficeEnv(existingComposeContent), parseOfficeEnv(existingEnvContent), process.env);
  const supabase = await resolveSupabaseView(supabaseInput, existingEnvContent);
  const browserSupabaseUrl = deploymentValues.RUNLY_SUPABASE_PUBLIC_URL
    ? deploymentValues.RUNLY_SUPABASE_PUBLIC_URL.replace(/\/$/, "")
    : supabase.defaultPublicUrl;
  const publicApiUrl = deploymentValues.RUNLY_API_URL ?? "";

  const corsOrigin         = parseEnvValue(existingEnvContent, "CORS_ORIGIN")                 || "http://localhost:5173";
  // Public root URL of the web app (email links, Office, storefront). Defaults
  // to the first CORS origin, which is the frontend the browser loads.
  const appUrl = (deploymentValues.RUNLY_APP_URL || corsOrigin.split(",")[0].trim()).replace(/\/+$/, "");
  // Runly-branded recording page for LiveKit Egress (apps/desktop /app/egress/call).
  // Without it recordings fall back to LiveKit's "grid-dark" template, which
  // crops every camera to fill its cell (an upright phone camera came out as a
  // zoomed horizontal slice). On Linux egress shares the host network, so it
  // reaches the web container through its published port; elsewhere it is on
  // the Compose network and uses the service name. "off" keeps LiveKit's grid.
  const webHostPort = process.env.RUNLY_WEB_HOST_PORT || parseEnvValue(existingEnvContent, "RUNLY_WEB_HOST_PORT") || "5173";
  const egressTemplateUrl = parseEnvValue(existingEnvContent, "LIVEKIT_EGRESS_TEMPLATE_URL")
    || (isLinux ? `http://127.0.0.1:${webHostPort}/app/egress/call` : "http://runly-web-local/app/egress/call");
  const googleClientId     = parseEnvValue(existingEnvContent, "GOOGLE_OAUTH_CLIENT_ID")     || "<YOUR_GOOGLE_OAUTH_CLIENT_ID>";
  const googleClientSecret = parseEnvValue(existingEnvContent, "GOOGLE_OAUTH_CLIENT_SECRET") || "<YOUR_GOOGLE_OAUTH_CLIENT_SECRET>";
  const googleRedirectUri  = parseEnvValue(existingEnvContent, "GOOGLE_OAUTH_REDIRECT_URI")  || "https://your-atlas-domain.com/app/google/calendar/callback";
  // Auto-generate a stable 32-byte key on first run; preserve on subsequent runs.
  const googleEncryptionKey = parseEnvValue(existingEnvContent, "GOOGLE_OAUTH_ENCRYPTION_KEY")
    || crypto.randomBytes(32).toString("base64");
  // MirAI D-MT: master key that seals the AI keys an administrator stores from Runly (per company or for the instance).
  // Created once on a new install, never regenerated or overwritten on updates (a new key would make the stored AI keys
  // unreadable), never printed. Back it up together with the database. Format: k1:<base64 of 32 bytes>[,k0:...].
  const existingAiKeys = parseEnvValue(existingEnvContent, "AI_CREDENTIAL_KEYS");
  const aiCredentialKeys = existingAiKeys && !existingAiKeys.startsWith("<") ? existingAiKeys : `k1:${crypto.randomBytes(32).toString("base64")}`;
  // atlas.pfm receipt OCR — optional; preserve any user-provided value across re-runs.
  const pfmVisionProvider = parseEnvValue(existingEnvContent, "PFM_VISION_PROVIDER") || "groq";
  const groqApiKey        = parseEnvValue(existingEnvContent, "GROQ_API_KEY") || "";
  const groqBaseUrl       = parseEnvValue(existingEnvContent, "GROQ_BASE_URL") || "https://api.groq.com";
  const pfmVisionModel    = parseEnvValue(existingEnvContent, "PFM_VISION_MODEL")
    || "qwen/qwen3.6-27b";
  const pfmVisionTimeout  = parseEnvValue(existingEnvContent, "PFM_VISION_TIMEOUT_MS") || "20000";
  const fromLocalEnv = (key) => parseEnvValue(existingEnvContent, key) || process.env[key] || "";
  // runly.chat MirAI + runly.pfm/inventory AI extras — all optional, reuse GROQ_API_KEY.
  const inventoryAiSigningSecret = fromLocalEnv("INVENTORY_AI_SIGNING_SECRET");
  const chatMiraiModel           = fromLocalEnv("CHAT_MIRAI_MODEL");
  const chatMiraiRouterModel     = fromLocalEnv("CHAT_MIRAI_ROUTER_MODEL");
  const chatMiraiWeb             = fromLocalEnv("CHAT_MIRAI_WEB") || "true";
  const tavilyApiKey             = fromLocalEnv("TAVILY_API_KEY");
  const chatMiraiWebModel        = fromLocalEnv("CHAT_MIRAI_WEB_MODEL");
  // Local AI routing — optional, default disabled (Groq only, unchanged behavior).
  const aiLocalEnabled  = fromLocalEnv("AI_LOCAL_ENABLED") || "false";
  const ollamaBaseUrl   = fromLocalEnv("OLLAMA_BASE_URL") || "http://localhost:11434";
  const ollamaModelLight = fromLocalEnv("OLLAMA_MODEL_LIGHT") || "qwen3:4b";
  const ollamaModelHeavy = fromLocalEnv("OLLAMA_MODEL_HEAVY") || "qwen3:8b";
  // runly.canvas map backgrounds + geocoding proxy — optional, work with no keys.
  const canvasMaps        = fromLocalEnv("CANVAS_MAPS") || "true";
  const canvasMapStyleUrl = fromLocalEnv("CANVAS_MAP_STYLE_URL");
  const canvasGeocoderUrl = fromLocalEnv("CANVAS_GEOCODER_URL");
  const supportEmail = fromLocalEnv("RUNLY_SUPPORT_EMAIL");
  // LiveKit Egress → Supabase Storage (call recordings) — optional. In
  // selfhosted mode these four are NOT independent user secrets to preserve
  // across re-runs like the rest of fromLocalEnv's fallbacks — client
  // (SUPABASE_S3_*) and server (storage-api's S3_PROTOCOL_*/REGION, both set
  // a few lines below from the same `supabase.secrets`) describe the *same*
  // installer-managed instance, so they must always match exactly. Always
  // recomputing them here, instead of only filling a blank, means a stale
  // value from before this pairing existed (e.g. an old SUPABASE_S3_REGION
  // left over from a manual edit or an earlier installer version) gets
  // self-healed on every update instead of silently desyncing the S3 SigV4
  // signature and failing recordings with an opaque 500 — see the
  // 2026-09-22 recording-fix session, which hit exactly that.
  // An externally-managed Supabase (RUNLY_SUPABASE_MODE != selfhosted) has no
  // such pairing to enforce; those vars remain the operator's own to fill in
  // from wherever that instance's storage-api is actually configured.
  const supabaseS3Endpoint    = supabase.mode === "selfhosted"
    ? `${browserSupabaseUrl}/storage/v1/s3`
    : fromLocalEnv("SUPABASE_S3_ENDPOINT");
  const supabaseS3AccessKeyId = supabase.mode === "selfhosted"
    ? supabase.secrets.S3_PROTOCOL_ACCESS_KEY_ID
    : fromLocalEnv("SUPABASE_S3_ACCESS_KEY_ID");
  const supabaseS3SecretKey   = supabase.mode === "selfhosted"
    ? supabase.secrets.S3_PROTOCOL_ACCESS_KEY_SECRET
    : fromLocalEnv("SUPABASE_S3_SECRET_ACCESS_KEY");
  const supabaseS3Region      = supabase.mode === "selfhosted"
    ? "local"
    : (fromLocalEnv("SUPABASE_S3_REGION") || "us-east-1");
  // Identity-level SMTP (password reset, cross-company mail) — optional; preserve
  // any user-provided value across re-runs, same as the Google OAuth vars above.
  const smtpHost      = fromLocalEnv("SMTP_HOST");
  const smtpPort      = fromLocalEnv("SMTP_PORT") || "587";
  const smtpUser      = fromLocalEnv("SMTP_USER");
  const smtpPass      = fromLocalEnv("SMTP_PASS");
  const smtpFromName  = fromLocalEnv("SMTP_FROM_NAME") || "Runly ERP";
  const smtpFromEmail = fromLocalEnv("SMTP_FROM_EMAIL");
  const smtpTls       = fromLocalEnv("SMTP_TLS") || "false";
  const mailerAutoconfirm = resolveMailerAutoconfirm(fromLocalEnv);
  const liveKit = resolveLiveKitConfig({
    deployment: "local",
    isLinux,
    values: {
      mode: fromLocalEnv("LIVEKIT_MODE"),
      domain: fromLocalEnv("LIVEKIT_DOMAIN"),
      // An explicit empty value restores automatic discovery, even with a stale shell value.
      nodeIp: parseEnvValue(existingEnvContent, "LIVEKIT_NODE_IP") ?? process.env.LIVEKIT_NODE_IP ?? "",
      tlsMode: fromLocalEnv("LIVEKIT_TLS_MODE"),
      publicUrl: fromLocalEnv("LIVEKIT_URL"),
      internalUrl: fromLocalEnv("LIVEKIT_INTERNAL_URL"),
      apiKey: fromLocalEnv("LIVEKIT_API_KEY"),
      apiSecret: fromLocalEnv("LIVEKIT_API_SECRET"),
    },
  });
  // Recording is opt-in via the S3 vars themselves ("leave empty to
  // disable") rather than a separate flag — filling them in is already the
  // explicit action that turns it on.
  liveKit.recordingEnabled = liveKit.mode === "embedded"
    && Boolean(supabaseS3Endpoint && supabaseS3AccessKeyId && supabaseS3SecretKey);
  await writeLiveKitArtifacts(liveKit);

  // Transcripcion (docs/TRANSCRIPTION_SPEC.md §6) — enum de solo 2 valores a
  // proposito, sin un tercer valor "api" reservado-sin-implementar (decision
  // explicita del usuario: no exponer configuracion que aparente ofrecer una
  // funcionalidad que todavia no existe).
  const transcriptionMode = fromLocalEnv("TRANSCRIPTION_MODE") || "disabled";
  if (!["local", "disabled"].includes(transcriptionMode)) {
    throw new Error(`TRANSCRIPTION_MODE must be "local" or "disabled" (got "${transcriptionMode}").`);
  }
  const whisperModel = fromLocalEnv("WHISPER_MODEL") || "small";
  const whisperComputeType = fromLocalEnv("WHISPER_COMPUTE_TYPE") || "int8";
  // Sin autodeteccion silenciosa — hallazgo real de la Etapa 1: el numero de
  // hilos que faster-whisper autodetecta depende de los nucleos VISIBLES del
  // contenedor, no del limite real de deploy.resources.limits.cpus, lo que
  // infla RAM/tiempo de forma impredecible entre maquinas distintas.
  const whisperCpuThreads = fromLocalEnv("WHISPER_CPU_THREADS") || "2";
  // Motor externo opcional (Groq Whisper): solo se usa con GROQ_API_KEY y si la
  // empresa lo elige en la app; estos valores son los de fabrica del transcriptor.
  const groqWhisperModel = fromLocalEnv("GROQ_WHISPER_MODEL") || "whisper-large-v3-turbo";
  const groqChunkSeconds = fromLocalEnv("TRANSCRIBER_GROQ_CHUNK_SECONDS") || "600";
  const groqBitrate = fromLocalEnv("TRANSCRIBER_GROQ_BITRATE") || "24k";
  const groqMaxRateWait = fromLocalEnv("TRANSCRIBER_GROQ_MAX_RATE_WAIT_S") || "120";
  // Preservado entre re-ejecuciones exactamente igual que las credenciales de
  // LiveKit (apiKey/apiSecret) — generado solo la primera vez que se activa.
  let transcriberDbPassword = fromLocalEnv("TRANSCRIBER_DB_PASSWORD");
  if (transcriptionMode === "local") transcriberDbPassword ||= generateTranscriberPassword();
  const transcriberDatabaseUrl = transcriptionMode === "local" && transcriberDbPassword
    ? buildTranscriberDatabaseUrl(supabase.dbUrl, transcriberDbPassword)
    : "";

  // TTS ("leer en voz alta" en MirAI, docs/TASKS.md) — mismo enum de 2
  // valores que TRANSCRIPTION_MODE y por la misma razon: no exponer una
  // opcion ("cloud"/proveedor pago) que todavia no existe. A diferencia de
  // la transcripcion, no hay credencial de base de datos que generar — el
  // servicio es sin estado, ver docker-compose.yml.
  const miraiTtsMode = fromLocalEnv("MIRAI_TTS_MODE") || "disabled";
  if (!["local", "disabled"].includes(miraiTtsMode)) {
    throw new Error(`MIRAI_TTS_MODE must be "local" or "disabled" (got "${miraiTtsMode}").`);
  }
  const ttsCpuThreads = fromLocalEnv("TTS_CPU_THREADS") || "2";
  // Read back (never silently dropped) so a manually-raised limit survives
  // every re-run — docker-compose.yml's runly-tts deploy.resources.limits
  // interpolates these from the auto-generated .env (see
  // COMPOSE_INTERPOLATION_KEYS below), and a text-length-scaled synthesis
  // request can peak well above the 512m default (OOM-kills the container
  // mid-request, surfacing as a 502 on POST /chat/mirai/tts).
  const ttsCpuLimit = fromLocalEnv("TTS_CPU_LIMIT") || "1";
  const ttsMemoryLimit = fromLocalEnv("TTS_MEMORY_LIMIT") || "1024m";
  // Nombre de servicio de Compose, no container_name (que lleva el prefijo
  // configurable RUNLY_CONTAINER_PREFIX) — la unica forma estable de
  // resolver este contenedor por DNS interno de Docker sin importar como se
  // haya nombrado la instalacion.
  const miraiTtsUrl = miraiTtsMode === "local" ? "http://runly-tts:8090" : "";

  // DWG converter for runly.canvas plans (docs/superpowers/specs/2026-11-02-canvas-dwg-viewer-design.md).
  // Stateless like TTS; "disabled" keeps DWG insertion off and the UI explains it.
  const dwgMode = fromLocalEnv("DWG_CONVERTER_MODE") || "disabled";
  if (!["local", "disabled"].includes(dwgMode)) {
    throw new Error(`DWG_CONVERTER_MODE must be "local" or "disabled" (got "${dwgMode}").`);
  }
  const dwgCpuLimit = fromLocalEnv("DWG_CPU_LIMIT") || "1";
  const dwgMemoryLimit = fromLocalEnv("DWG_MEMORY_LIMIT") || "1024m";
  const dwgUrl = dwgMode === "local" ? "http://runly-dwg:8091" : "";

  // Backup and Recovery (docs/superpowers/specs/2026-09-26-backup-recovery-system-design.md).
  const backup = resolveBackupConfig({
    deployment: "local",
    supabaseMode: supabase.mode,
    values: {
      mode: fromLocalEnv("BACKUP_MODE"),
      scheduleCron: fromLocalEnv("BACKUP_SCHEDULE_CRON"),
      retentionDays: fromLocalEnv("BACKUP_RETENTION_DAYS"),
      coverageMode: fromLocalEnv("BACKUP_COVERAGE_MODE"),
      maxAgeHours: fromLocalEnv("BACKUP_MAX_AGE_HOURS"),
      s3Endpoint: fromLocalEnv("BACKUP_S3_ENDPOINT"),
      s3Bucket: fromLocalEnv("BACKUP_S3_BUCKET"),
      s3Region: fromLocalEnv("BACKUP_S3_REGION"),
      s3AccessKeyId: fromLocalEnv("BACKUP_S3_ACCESS_KEY_ID"),
      s3SecretAccessKey: fromLocalEnv("BACKUP_S3_SECRET_ACCESS_KEY"),
      resticPassword: fromLocalEnv("RESTIC_PASSWORD"),
      storageS3Endpoint: fromLocalEnv("BACKUP_STORAGE_S3_ENDPOINT"),
      storageS3AccessKeyId: fromLocalEnv("BACKUP_STORAGE_S3_ACCESS_KEY_ID"),
      storageS3SecretAccessKey: fromLocalEnv("BACKUP_STORAGE_S3_SECRET_ACCESS_KEY"),
      storageS3Region: fromLocalEnv("BACKUP_STORAGE_S3_REGION") || fromLocalEnv("REGION"),
    },
  });

  const officeValues = withRunlyEnvAliases(parseOfficeEnv(existingEnvContent), process.env);
  const officePreserved = OFFICE_ENV_KEYS.filter(key => officeValues[key] !== undefined).map(key => `${key}=${officeValues[key]}`).join("\n");
  const envContent = `${preserveFirebaseEnv(existingEnvContent)}\n${officePreserved}\n# Auto-generated by infra/installer/setup-local.mjs
# Re-run the script anytime to refresh local Supabase credentials.
# Deployment-specific vars (CORS_ORIGIN, Google OAuth) are preserved across re-runs.

${renderInstanceIdentityEnv(identity)}
NODE_ENV=production
ATLAS_API_PORT=4010
ATLAS_TIME_ZONE=America/Mexico_City
TZ=America/Mexico_City

SUPABASE_URL=${supabase.internalUrl}
SUPABASE_ANON_KEY=${supabase.anonKey}
SUPABASE_SERVICE_ROLE_KEY=${supabase.serviceRoleKey}
SUPABASE_JWT_SECRET=${supabase.jwtSecret}

# Keep Runly JWT aligned with Supabase local JWT secret.
JWT_SECRET=${supabase.jwtSecret}

DATABASE_URL=${supabase.dbUrl}
DIRECT_URL=${supabase.dbUrl}

VITE_SUPABASE_URL=${browserSupabaseUrl}
VITE_SUPABASE_ANON_KEY=${supabase.anonKey}
RUNLY_SUPABASE_PUBLIC_URL=${deploymentValues.RUNLY_SUPABASE_PUBLIC_URL ?? ""}
VITE_ATLAS_API_URL=${publicApiUrl || "http://localhost:4010"}
CORS_ORIGIN=${corsOrigin}
RUNLY_APP_URL=${appUrl}

# ── Identity-level SMTP (password reset, cross-company mail) ─────────────────
# Ajustes -> SMTP configures a SPECIFIC COMPANY's outgoing mail and always wins
# for that company. These vars are for mail that isn't any one company's
# business (password reset above all) — used outright before the database is
# even checked. Point them at your own mail provider. Leave empty and this
# mail simply won't send until you set them (there is no UI for this slot).
SMTP_HOST=${smtpHost}
SMTP_PORT=${smtpPort}
SMTP_USER=${smtpUser}
SMTP_PASS=${smtpPass}
SMTP_FROM_NAME=${smtpFromName}
SMTP_FROM_EMAIL=${smtpFromEmail}
SMTP_TLS=${smtpTls}

${renderSelfHostedSupabaseEnv(supabase, fromLocalEnv, mailerAutoconfirm)}

# ── Custom module ZIP upload ──────────────────────────────────────────────────
# Container-side path where custom-modules/ is mounted (matches docker-compose volume).
# Required for POST /modules/:key/upload and DELETE /modules/:key/purge.
ATLAS_MODULES_DIR=/app/modules/custom

# ── Google Calendar integration (optional) ───────────────────────────────────
# Register OAuth credentials at: https://console.cloud.google.com → APIs & Services → Credentials
# Leave placeholders to disable Google Calendar sync.
GOOGLE_OAUTH_CLIENT_ID=${googleClientId}
GOOGLE_OAUTH_CLIENT_SECRET=${googleClientSecret}
GOOGLE_OAUTH_REDIRECT_URI=${googleRedirectUri}
# Stable 32-byte base64 key — auto-generated on first run. Changing it invalidates stored tokens.
GOOGLE_OAUTH_ENCRYPTION_KEY=${googleEncryptionKey}

# ── atlas.pfm — lectura de tickets con IA (opcional) ─────────────────────────
# Sin GROQ_API_KEY el modulo funciona igual y la subida de tickets responde 503
# (la UI cae a captura manual). Clave gratis en https://console.groq.com
PFM_VISION_PROVIDER=${pfmVisionProvider}
GROQ_API_KEY=${groqApiKey}
GROQ_BASE_URL=${groqBaseUrl}
PFM_VISION_MODEL=${pfmVisionModel}
PFM_VISION_TIMEOUT_MS=${pfmVisionTimeout}

# ── MirAI: claves de IA guardadas desde Runly (por empresa o de la instancia) ──
# Llave maestra que las cifra (AES-256-GCM). Se crea una vez al instalar y las actualizaciones la conservan.
# Respaldala junto con la base de datos: sin ella las claves guardadas no se pueden abrir y hay que volver a capturarlas.
# Para rotarla, antepon una llave nueva (k2:...,k1:...) y vuelve a guardar las claves; quita la anterior despues.
AI_CREDENTIAL_KEYS=${aiCredentialKeys}

# ── runly.chat MirAI assistant + runly.pfm/inventory AI extras (optional) ────
# All reuse GROQ_API_KEY. Without it, the model overrides below are unused.
INVENTORY_AI_SIGNING_SECRET=${inventoryAiSigningSecret}
CHAT_MIRAI_MODEL=${chatMiraiModel}
CHAT_MIRAI_ROUTER_MODEL=${chatMiraiRouterModel}
CHAT_MIRAI_WEB=${chatMiraiWeb}
TAVILY_API_KEY=${tavilyApiKey}
CHAT_MIRAI_WEB_MODEL=${chatMiraiWebModel}

# ── Local AI routing (optional) — alternate with Ollama instead of only Groq ─
# AI_LOCAL_ENABLED=false keeps everything on Groq (default, no behavior change).
AI_LOCAL_ENABLED=${aiLocalEnabled}
OLLAMA_BASE_URL=${ollamaBaseUrl}
OLLAMA_MODEL_LIGHT=${ollamaModelLight}
OLLAMA_MODEL_HEAVY=${ollamaModelHeavy}

# ── runly.canvas maps (optional) — no API key needed ─────────────────────────
# Map backgrounds use OpenFreeMap vector tiles (MapLibre GL) and address search
# goes through the API to OpenStreetMap Nominatim (max 1 req/s, cached).
# CANVAS_MAPS=false turns maps off. Leave the URLs empty to use the defaults:
#   CANVAS_MAP_STYLE_URL  -> https://tiles.openfreemap.org/styles/liberty
#   CANVAS_GEOCODER_URL   -> https://nominatim.openstreetmap.org
CANVAS_MAPS=${canvasMaps}
CANVAS_MAP_STYLE_URL=${canvasMapStyleUrl}
CANVAS_GEOCODER_URL=${canvasGeocoderUrl}

# ── Reportar bug (opcional) ───────────────────────────────────────────────────
# Destino del boton "Reportar bug". Se envia por el SMTP de plataforma
# configurado en Ajustes -> SMTP (o el de la empresa activa si el de
# plataforma no esta configurado). Vacio envia los reportes a hola@runly.mx.
RUNLY_SUPPORT_EMAIL=${supportEmail}

# ── LiveKit Egress → Supabase Storage (call recordings, optional) ───────────
# Get these from the self-hosted Supabase Storage container's own S3-compatible
# config — NOT the same as SUPABASE_SERVICE_ROLE_KEY. Leave empty to disable.
SUPABASE_S3_ENDPOINT=${supabaseS3Endpoint}
SUPABASE_S3_ACCESS_KEY_ID=${supabaseS3AccessKeyId}
SUPABASE_S3_SECRET_ACCESS_KEY=${supabaseS3SecretKey}
SUPABASE_S3_REGION=${supabaseS3Region}
# P-1 mitigation: serve originals until the Storage decoder is replaced.
SUPABASE_IMAGE_TRANSFORMS=off

# ── Runly Calls / LiveKit ──────────────────────────────────────────────────
LIVEKIT_MODE=${liveKit.mode}
LIVEKIT_DOMAIN=${liveKit.domain}
LIVEKIT_NODE_IP=${liveKit.nodeIp}
LIVEKIT_TLS_MODE=${liveKit.tlsMode}
LIVEKIT_URL=${liveKit.publicUrl}
LIVEKIT_INTERNAL_URL=${liveKit.internalUrl}
LIVEKIT_API_KEY=${liveKit.apiKey}
LIVEKIT_API_SECRET=${liveKit.apiSecret}
# Runly recording layout page reached by the Egress container ("off" = LiveKit grid).
LIVEKIT_EGRESS_TEMPLATE_URL=${egressTemplateUrl}

# ── Runly Transcription (faster-whisper, optional) ───────────────────────────
# local: instala y ejecuta faster-whisper en un contenedor propio en esta VPS.
# disabled: no se instala ni se activa ningun contenedor ni UI de transcripcion.
TRANSCRIPTION_MODE=${transcriptionMode}
WHISPER_MODEL=${whisperModel}
WHISPER_COMPUTE_TYPE=${whisperComputeType}
WHISPER_CPU_THREADS=${whisperCpuThreads}
TRANSCRIBER_DB_PASSWORD=${transcriberDbPassword}
TRANSCRIBER_DATABASE_URL=${transcriberDatabaseUrl}
# Motor externo opcional (Groq Whisper): requiere GROQ_API_KEY y que la empresa lo elija en la app.
GROQ_WHISPER_MODEL=${groqWhisperModel}
TRANSCRIBER_GROQ_CHUNK_SECONDS=${groqChunkSeconds}
TRANSCRIBER_GROQ_BITRATE=${groqBitrate}
TRANSCRIBER_GROQ_MAX_RATE_WAIT_S=${groqMaxRateWait}

# ── MirAI text-to-speech (Piper, optional) ───────────────────────────────────
# local: instala y ejecuta runly-tts en un contenedor propio en esta VPS.
# disabled: no se instala ni se activa ningun contenedor ni boton en la UI.
MIRAI_TTS_MODE=${miraiTtsMode}
TTS_CPU_THREADS=${ttsCpuThreads}
TTS_CPU_LIMIT=${ttsCpuLimit}
TTS_MEMORY_LIMIT=${ttsMemoryLimit}
MIRAI_TTS_URL=${miraiTtsUrl}

# ── Conversor DWG para planos de runly.canvas (LibreDWG, optional) ───────────
# local: instala y ejecuta runly-dwg en un contenedor propio en esta VPS.
# disabled: no se instala; los DWG no se pueden insertar (el DXF sigue funcionando).
DWG_CONVERTER_MODE=${dwgMode}
DWG_CPU_LIMIT=${dwgCpuLimit}
DWG_MEMORY_LIMIT=${dwgMemoryLimit}
DWG_CONVERTER_URL=${dwgUrl}

# ── Backup and Recovery (restic, optional) ───────────────────────────────────
# enabled: instala runly-backup-local — respalda Postgres + Supabase Storage +
# config cada noche, cifrado, a un bucket S3-compatible. Requiere
# RUNLY_SUPABASE_MODE=selfhosted.
# disabled (default): no se instala ningun contenedor de backup.
BACKUP_MODE=${backup.mode}
BACKUP_SCHEDULE_CRON=${backup.scheduleCron}
BACKUP_RETENTION_DAYS=${backup.retentionDays}
BACKUP_COVERAGE_MODE=${backup.coverageMode}
BACKUP_MAX_AGE_HOURS=${backup.maxAgeHours}
BACKUP_S3_ENDPOINT=${backup.s3Endpoint}
BACKUP_S3_BUCKET=${backup.s3Bucket}
BACKUP_S3_REGION=${backup.s3Region}
BACKUP_S3_ACCESS_KEY_ID=${backup.s3AccessKeyId}
BACKUP_S3_SECRET_ACCESS_KEY=${backup.s3SecretAccessKey}
# Autogenerada la primera vez que BACKUP_MODE=enabled — nunca se regenera.
RESTIC_PASSWORD=${backup.resticPassword}
# Solo la usa external mode — local mode monta el volumen de Storage directamente.
BACKUP_STORAGE_S3_ENDPOINT=${backup.storageS3Endpoint}
BACKUP_STORAGE_S3_ACCESS_KEY_ID=${backup.storageS3AccessKeyId}
BACKUP_STORAGE_S3_SECRET_ACCESS_KEY=${backup.storageS3SecretAccessKey}
BACKUP_STORAGE_S3_REGION=${backup.storageS3Region}
`;

  await backupEnvFile(localEnvFile);
  await fs.writeFile(localEnvFile, preserveEnvAssignments(mergeRunlyEnvText(envContent, existingEnvContent, process.env), existingEnvContent), { encoding: "utf8", mode: 0o600 });
  await assertTrustedProxiesEnv(localEnvFile);
  await ensureTrustedProxiesDefault(localEnvFile, { mode: "local" });
  await syncMissingEnvFile(localEnvFile, path.resolve(installerDir, '.env.local.example'));
  try { await fs.chmod(localEnvFile, 0o600); } catch { /* Windows does not apply POSIX modes. */ }

  // Docker Compose auto-loads a file named exactly ".env" in the same directory
  // for ${VAR} interpolation. The web service reads ${SUPABASE_URL} and
  // ${SUPABASE_ANON_KEY} from here to pass them into runtime-config.js.
  // Must use the browser-accessible URL (localhost), not host.docker.internal.
  const composeEnvFile = path.resolve(installerDir, ".env");
  // Self-hosted Supabase's own compose file (docker-compose.supabase.yml)
  // interpolates ${SUPABASE_SERVICE_ROLE_KEY}, ${SUPABASE_POSTGRES_PASSWORD},
  // etc. directly — this file is where Compose gets them from, exactly like
  // upstream Supabase's own self-hosting .env. It carries real secrets, so
  // it gets the same 0600 permissions as .env.local (previously it did not,
  // back when it only ever held the public anon key).
  const supabaseComposeSecrets = supabase.mode === "selfhosted"
    ? [
      `SUPABASE_SERVICE_ROLE_KEY=${supabase.serviceRoleKey}`,
      `SUPABASE_JWT_SECRET=${supabase.jwtSecret}`,
      `SUPABASE_POSTGRES_PASSWORD=${supabase.secrets.SUPABASE_POSTGRES_PASSWORD}`,
      `RUNLY_SUPABASE_SECRET_KEY_BASE=${supabase.secrets.RUNLY_SUPABASE_SECRET_KEY_BASE}`,
      `RUNLY_SUPABASE_REALTIME_DB_ENC_KEY=${supabase.secrets.RUNLY_SUPABASE_REALTIME_DB_ENC_KEY}`,
      `RUNLY_SUPABASE_META_CRYPTO_KEY=${supabase.secrets.RUNLY_SUPABASE_META_CRYPTO_KEY}`,
      `REGION=local`,
      `S3_PROTOCOL_ACCESS_KEY_ID=${supabase.secrets.S3_PROTOCOL_ACCESS_KEY_ID}`,
      `S3_PROTOCOL_ACCESS_KEY_SECRET=${supabase.secrets.S3_PROTOCOL_ACCESS_KEY_SECRET}`,
      `RUNLY_SUPABASE_KONG_HOST_PORT=${supabase.ports.kongPort}`,
      `RUNLY_SUPABASE_STUDIO_HOST_PORT=${supabase.ports.studioPort}`,
      `RUNLY_SUPABASE_PUBLIC_URL=${browserSupabaseUrl}`,
      `CORS_ORIGIN=${corsOrigin}`,
      `RUNLY_SUPABASE_MAILER_AUTOCONFIRM=${mailerAutoconfirm}`,
      `RUNLY_SUPABASE_SMTP_ADMIN_EMAIL=${fromLocalEnv("RUNLY_SUPABASE_SMTP_ADMIN_EMAIL")}`,
      `RUNLY_SUPABASE_SMTP_HOST=${fromLocalEnv("RUNLY_SUPABASE_SMTP_HOST")}`,
      `RUNLY_SUPABASE_SMTP_PORT=${fromLocalEnv("RUNLY_SUPABASE_SMTP_PORT") || "587"}`,
      `RUNLY_SUPABASE_SMTP_USER=${fromLocalEnv("RUNLY_SUPABASE_SMTP_USER")}`,
      `RUNLY_SUPABASE_SMTP_PASS=${fromLocalEnv("RUNLY_SUPABASE_SMTP_PASS")}`,
      `RUNLY_SUPABASE_SMTP_SENDER_NAME=${fromLocalEnv("RUNLY_SUPABASE_SMTP_SENDER_NAME") || "Runly"}`,
      `RUNLY_SUPABASE_ADDITIONAL_REDIRECT_URLS=${fromLocalEnv("RUNLY_SUPABASE_ADDITIONAL_REDIRECT_URLS")}`,
      `RUNLY_SUPABASE_DISABLE_SIGNUP=${fromLocalEnv("RUNLY_SUPABASE_DISABLE_SIGNUP") || "false"}`,
    ].join("\n")
    : "";
  const composeEnvContent = `# Auto-generated by setup-local.mjs — do not edit manually.
# Docker Compose reads this file to resolve \${SUPABASE_URL}, \${SUPABASE_ANON_KEY}, and
# \${ATLAS_API_URL} in the web service so the browser can reach them.
# For VPS deployment, re-run with ATLAS_SUPABASE_PUBLIC_URL and ATLAS_API_URL set:
#   ATLAS_SUPABASE_PUBLIC_URL=https://supabase.yourdomain.com ATLAS_API_URL=https://api.yourdomain.com node setup-local.mjs
SUPABASE_URL=${browserSupabaseUrl}
SUPABASE_ANON_KEY=${supabase.anonKey}
${publicApiUrl ? `RUNLY_API_URL=${publicApiUrl}` : "# ATLAS_API_URL defaults to http://localhost:4010 — override for VPS/public deployments"}
# Isolation/ports: same values persisted in .env.local, mirrored here because
# only this file (or the shell environment) drives Compose's own \${VAR}
# interpolation of docker-compose.yml — env_file: values do not.
${composeInterpolationEnvLines(existingEnvContent)}
${supabaseComposeSecrets}
`;
  await fs.writeFile(composeEnvFile, preserveEnvAssignments(canonicalizeRunlyEnvText(composeEnvContent), existingComposeContent), { encoding: "utf8", mode: 0o600 });
  try { await fs.chmod(composeEnvFile, 0o600); } catch { /* Windows does not apply POSIX modes. */ }
  const office = await configureOffice({ envFile: localEnvFile, composeEnvFile });
  await configureFirebase({ envFile: localEnvFile });

  if (backup.resticPasswordGenerated) {
    console.warn("");
    console.warn("[setup-local] RESTIC_PASSWORD generated for encrypted backups (BACKUP_MODE=enabled).");
    console.warn(`  Save the RESTIC_PASSWORD value from ${localEnvFile} somewhere OUTSIDE this VPS`);
    console.warn("  right now (a password manager, not another file on this same disk).");
    console.warn("  Losing it makes every existing remote backup permanently unreadable —");
    console.warn("  restic cannot recover encrypted snapshots without it.");
    console.warn("");
  }

  return { liveKit, office, supabase, transcriptionMode, miraiTtsMode, dwgMode, backup };
}

let releaseDeployment = () => {};
async function main() {
  releaseDeployment = acquireInstallerDeployment(installerDir);
  // ── docs-only shortcut ────────────────────────────────────────────────────
  if (docsOnly) {
    console.log("[setup-local] --docs-only: downloading Dev Kit files only.");
    await downloadDevKit();
    console.log("[setup-local] Done.");
    return;
  }

  const identity = await resolveIdentity();
  console.log(`[setup-local] Instance identity: ${identity.instanceId} (project: ${identity.projectName}, containers: ${identity.containerPrefix}-*)`);

  let existingEnvContentForMode = "";
  try { existingEnvContentForMode = await fs.readFile(localEnvFile, "utf8"); } catch { /* first run */ }
  const supabaseMode = resolveSupabaseMode(existingEnvContentForMode);
  if (supabaseMode === "selfhosted") composeFiles = [...composeFiles, "-f", supabaseComposeFile];
  console.log(
    supabaseMode === "selfhosted"
      ? "[setup-local] Supabase mode: selfhosted (production-grade Docker Compose stack)"
      : "[setup-local] Supabase mode: cli-dev (Supabase CLI — dev convenience only, NOT for production; see README.md)",
  );

  console.log("[1/8] Validating dependencies...");
  run("docker", ["compose", "version"]);

  let supabaseInput;
  if (supabaseMode === "cli-dev") {
    run(npxCommand, ["--version"]);
    if (!(await exists(supabaseWorkdir))) {
      await fs.mkdir(supabaseWorkdir, { recursive: true });
    }

    console.log("[2/8] Initializing Supabase project (if missing)...");
    if (!(await exists(supabaseConfig))) {
      run(npxCommand, ["--yes", "supabase", "init", "--yes", "--workdir", supabaseWorkdir]);
    }
    await adoptSupabaseProjectId(identity.instanceId);

    console.log("[3/8] Starting Supabase local stack (Supabase CLI)...");
    run(npxCommand, [
      "--yes",
      "supabase",
      "start",
      "--workdir",
      supabaseWorkdir,
      "-x",
      "logflare",
      "-x",
      "vector",
    ]);

    console.log("[4/8] Reading Supabase runtime credentials...");
    const statusOutput = capture(npxCommand, [
      "--yes",
      "supabase",
      "status",
      "--workdir",
      supabaseWorkdir,
      "-o",
      "env",
    ]);
    supabaseInput = { mode: "cli-dev", envMap: parseSupabaseStatusEnv(statusOutput) };
  } else {
    console.log("[2/8] Resolving self-hosted Supabase secrets and ports (generated once, then persisted)...");
    supabaseInput = { mode: "selfhosted" };
    console.log("[3/8] (self-hosted Supabase starts together with the Runly profile in step 8/8)");
    console.log("[4/8] (no external status call needed — secrets are generated locally)");
  }

  const { liveKit, office, supabase, transcriptionMode, miraiTtsMode, dwgMode, backup } = await writeLocalEnv(supabaseInput, identity);
  await validateLiveKitDns(liveKit);
  console.log(`Generated ${localEnvFile}`);
  const generatedEnvContent = await fs.readFile(localEnvFile, "utf8");
  const hairpin = await configureHairpinNat({
    hostnames: collectPublicHttpsHosts({
      domains: [liveKit.domain],
      urls: ["LIVEKIT_URL", "RUNLY_APP_URL", "RUNLY_API_URL", "RUNLY_SUPABASE_PUBLIC_URL", "SUPABASE_S3_ENDPOINT"]
        .map((key) => parseEnvValue(generatedEnvContent, key)),
    }),
    overrideFile: hairpinComposeOverride,
    hostNetworkServices: isLinux ? LINUX_HOST_NETWORK_SERVICES : [],
  });
  hairpinHosts = hairpin.hostnames;
  const content = await configureContent({ envFile: localEnvFile, composeEnvFile: path.join(installerDir, ".env") });
  composeFiles = [...composeFiles, ...hairpin.composeArgs, ...content.composeArgs, ...moduleIsolationComposeArgs(installerDir, generatedEnvContent), ...getUserComposeOverrides(installerDir, 'local')];
  if (supabase.mode === "selfhosted") {
    console.log(`  Supabase gateway (Kong): port ${supabase.ports.kongPort} (bind: ${process.env.RUNLY_PUBLIC_BIND_ADDR || "0.0.0.0"})`);
    console.log(`  Supabase Studio: 127.0.0.1:${supabase.ports.studioPort} (loopback only — use an SSH tunnel)`);
  }

  await downloadDevKit();

  if (skipComposeUp) {
    console.log("[6/8] Skipping image pull and compose up (--skip-compose-up).");
    return;
  }

  let resolvedApiImage = apiImage;
  let resolvedWorkerImage = workerImage;
  let resolvedWebImage = webImage;

  if (skipPull) {
    console.log("[6/8] Skipping image pull (--skip-pull). Using local images.");
  } else {
    console.log("[6/8] Pulling Runly local runtime images...");
    resolvedApiImage = pullWithRetry(apiImage, "API");
    resolvedWorkerImage = pullWithRetry(workerImage, "Worker");
    resolvedWebImage = pullWithRetry(webImage, "Web");
    if (liveKit.mode === "embedded") {
      pullWithRetry(liveKitImage, "LiveKit");
      pullWithRetry(liveKitRedisImage, "LiveKit Redis");
      if (liveKit.managedTls) pullWithRetry(liveKitCaddyImage, "LiveKit Caddy");
      if (liveKit.recordingEnabled) pullWithRetry(liveKitEgressImage, "LiveKit Egress");
    }
    if (transcriptionMode === "local") pullWithRetry(transcriberImage, "Transcriber");
    if (miraiTtsMode === "local") pullWithRetry(ttsImage, "TTS");
    if (dwgMode === "local") pullWithRetry(dwgImage, "DWG");
    if (backup.mode === "enabled") pullWithRetry(backupImage, "Backup");
    if (content.enabled) pullWithRetry(content.image, "Content OCR");
    if (supabaseMode === "selfhosted") {
      for (const image of SELF_HOSTED_SUPABASE_IMAGES) pullWithRetry(image, image);
    }
    // Remove dangling layers left behind when `latest` tags are re-pulled.
    console.log("     Pruning dangling images...");
    tryRun("docker", ["image", "prune", "-f"]);
  }

  const pinned = verifyRuntimeImages({ cwd: installerDir, mode: 'local', images: { api: resolvedApiImage, worker: resolvedWorkerImage, web: resolvedWebImage, ...(content.enabled ? { content: content.image } : {}) } });
  resolvedApiImage = pinned.api; resolvedWorkerImage = pinned.worker; resolvedWebImage = pinned.web;
  let migrateNetworkArgs = [];
  if (supabaseMode === "selfhosted") {
    console.log("[6b/8] Starting self-hosted Supabase and waiting for it to become healthy...");
    run("docker", ["compose", ...composeFiles, "--profile", "image-transforms-disabled", "stop", "supabase-imgproxy"]);
    run("docker", ["compose", ...composeFiles, "up", "-d", ...SELF_HOSTED_SUPABASE_REQUIRED_SERVICES, ...SELF_HOSTED_SUPABASE_BEST_EFFORT_SERVICES]);
    await waitForSelfHostedSupabaseHealthy(identity.containerPrefix);
    assertStudioMigrationsUnblocked(inspectStudioRealtimeFailure(createStudioDatabaseRunner({composeArgs:composeFiles,cwd:installerDir})));
    migrateNetworkArgs = resolveComposeMigrationNetwork({ cwd: installerDir, composeArgs: composeFiles });
    prepareExternalStudioRealtime({ image: resolvedApiImage, envFile: localEnvFile, cwd: installerDir, diagnose:true, dockerArgs:migrateNetworkArgs });
    console.log('[6c/8] Preparing Studio Realtime with the database schema owner...');
    await prepareStudioRealtimeOwner({
      execute:createStudioDatabaseRunner({composeArgs:composeFiles,cwd:installerDir}),
      sqlFile:path.join(installerDir,'supabase/volumes/db/studio-realtime-role.sql'),
    });
    console.log('[6d/8] Preparing Notes private image Storage with the database schema owner...');
    await prepareStudioRealtimeOwner({
      execute:createStudioDatabaseRunner({composeArgs:composeFiles,cwd:installerDir}),
      sqlFile:path.join(installerDir,'supabase/volumes/db/notes-private-storage-owner.sql'),
    });
    // migrate/seed run as one-shot `docker run` containers (not compose
    // services), so they must explicitly join this project's network to
    // reach supabase-db by service name — Compose's default network is
    // named "<project-name>_default" unless the project overrides it.
  }

  // Fail before any migration or seed, not after an incompatible API restarts in a loop:
  // an unsafe Storage must leave the application schema untouched.
  const notesGateBase = ["run", "--rm", ...addHostArgs, ...migrateNetworkArgs, "--env-file", localEnvFile];
  prepareAndVerifyNotesStorage({
    run, image: resolvedApiImage, dockerRunBase: notesGateBase,
    ownerUrl: process.env.RUNLY_NOTES_OWNER_DATABASE_URL ?? null,
  });

  prepareExternalStudioRealtime({ image: resolvedApiImage, envFile: localEnvFile, cwd: installerDir, dockerArgs: migrateNetworkArgs,
    recoveryCommand: supabaseMode === 'selfhosted' ? 'node recover-studio-realtime.mjs --recover-known-failure --api-image=YOUR_EXISTING_API_IMAGE' : 'node studio-realtime-external.mjs --env-file=.env.local --recover-known-failure --api-image=YOUR_EXISTING_API_IMAGE' });
  console.log("[7/8] Running migrations and seed...");
  run("docker", [
    "run", "--rm",
    ...addHostArgs,
    ...migrateNetworkArgs,
    "--env-file", localEnvFile,
    resolvedApiImage, "node", "/app/node_modules/prisma/build/index.js", "migrate", "deploy",
  ]);
  run("docker", [
    "run", "--rm",
    ...addHostArgs,
    ...migrateNetworkArgs,
    "--env-file", localEnvFile,
    resolvedApiImage, "node", "/app/prisma/seed.js",
  ]);
  if (transcriptionMode === "local") {
    run("docker", [
      "run", "--rm",
      ...addHostArgs,
      ...migrateNetworkArgs,
      "--env-file", localEnvFile,
      resolvedApiImage, "node", "/app/prisma/provision-transcriber-role.mjs",
    ]);
  }

  console.log("[8/8] Starting Runly local profile...");
  if (!office.enabled) run("docker", ["compose", ...composeFiles, "--profile", "office", "stop", "collabora"]);
  removeInactiveLiveKitServices(liveKit);
  removeInactiveTranscriptionServices(transcriptionMode);
  removeInactiveMiraiTtsServices(miraiTtsMode);
  removeInactiveDwgConverter(dwgMode);
  removeInactiveBackupServices(backup.mode);
  const liveKitProfiles = getLiveKitComposeProfiles(liveKit, { recordingEnabled: liveKit.recordingEnabled })
    .flatMap((profile) => ["--profile", profile]);
  const transcriptionProfiles = transcriptionMode === "local" ? ["--profile", "transcription-local"] : [];
  const miraiTtsProfiles = [
    ...(miraiTtsMode === "local" ? ["--profile", "mirai-tts"] : []),
    ...(dwgMode === "local" ? ["--profile", "dwg-converter"] : []),
  ];
  const backupProfiles = getBackupComposeProfiles(backup, "local").flatMap((profile) => ["--profile", profile]);
  // Limit forced restarts to Runly/Calls: an unchanged editor must keep its sessions.
  const services = [...content.services, "runly-api-local", "runly-worker-local", "runly-web-local",
    ...(liveKit.mode === "embedded" ? ["livekit-redis", "livekit",
      ...(liveKit.managedTls ? ["livekit-caddy"] : []),
      ...(liveKit.recordingEnabled ? ["egress"] : [])] : []),
    ...(transcriptionMode === "local" ? ["runly-transcriber-local"] : []),
    ...(miraiTtsMode === "local" ? ["runly-tts"] : []),
    ...(dwgMode === "local" ? ["runly-dwg"] : []),
    ...(backup.mode === "enabled" ? ["runly-backup-local"] : [])];
  run(
    "docker",
    ["compose", ...composeFiles, "--profile", "local", ...liveKitProfiles, ...transcriptionProfiles, ...miraiTtsProfiles, ...backupProfiles, ...office.profiles, ...content.profiles, "up", "-d", "--force-recreate", ...services],
    {
      env: {
        ...process.env,
        ...(content.enabled ? { RUNLY_CONTENT_WORKER_IMAGE: pinned.content } : {}),
        RUNLY_API_LOCAL_IMAGE: resolvedApiImage,
        ATLAS_API_LOCAL_IMAGE: resolvedApiImage,
        RUNLY_WORKER_LOCAL_IMAGE: resolvedWorkerImage,
        ATLAS_WORKER_LOCAL_IMAGE: resolvedWorkerImage,
        RUNLY_WEB_LOCAL_IMAGE: resolvedWebImage,
        ATLAS_WEB_LOCAL_IMAGE: resolvedWebImage,
        LIVEKIT_IMAGE: liveKitImage,
        LIVEKIT_REDIS_IMAGE: liveKitRedisImage,
        LIVEKIT_CADDY_IMAGE: liveKitCaddyImage,
        LIVEKIT_EGRESS_IMAGE: liveKitEgressImage,
      },
    }
  );

  if (office.enabled) run("docker", ["compose", ...composeFiles, ...office.profiles, ...content.profiles, "up", "-d", "collabora"]);
  console.log("Waiting for the API to answer /health...");
  {
    const healthEnv = await fs.readFile(localEnvFile, "utf8");
    // Compose reads the published port and bind address from the shell or the sibling .env, not from .env.local: probe the same place.
    const composeEnv = await fs.readFile(path.join(installerDir, ".env"), "utf8").catch(() => "");
    const setting = (key) => process.env[key] || parseEnvValue(healthEnv, key) || parseEnvValue(composeEnv, key);
    await waitForApiHealth({ url: resolveApiHealthUrl({ bindAddr: setting("RUNLY_PUBLIC_BIND_ADDR"), port: setting("RUNLY_API_HOST_PORT") }) });
  }
  probeNotesStorage({ run, image: resolvedApiImage, dockerRunBase: notesGateBase });
  autoSetupWebsiteDomains({ installerDir, mode: "local", envContent: await fs.readFile(localEnvFile, "utf8") });
  { const envContent = await fs.readFile(localEnvFile, "utf8"); reportGamesProxy({ envContent, prefix: resolveInstanceIdentity(envContent).containerPrefix }); }
  await validateLiveKitRuntime(liveKit);
  await checkOfficeRuntime(office);

  const finalEnvContent = await fs.readFile(localEnvFile, "utf8");
  const publicBindAddr = parseEnvValue(finalEnvContent, "RUNLY_PUBLIC_BIND_ADDR") || "0.0.0.0";
  const findings = assessSupabaseSecurityPosture({
    mode: supabase.mode,
    publicBindAddr,
    kongPort: supabase.ports?.kongPort,
    studioPort: supabase.ports?.studioPort,
    secrets: supabase.secrets,
    smtpConfigured: Boolean(parseEnvValue(finalEnvContent, "RUNLY_SUPABASE_SMTP_HOST")),
  });
  const critical = findings.filter((f) => f.level === "critical");
  const warnings = findings.filter((f) => f.level === "warning");

  console.log("");
  console.log("Endpoints:");
  console.log("- Runly web: http://localhost:5173");
  console.log("- Runly API: http://localhost:4010");
  if (supabase.mode === "selfhosted") {
    console.log(`- Supabase API gateway: http://localhost:${supabase.ports.kongPort}`);
    console.log(`- Supabase Studio (loopback only): 127.0.0.1:${supabase.ports.studioPort} — reach it via an SSH tunnel on a remote host`);
  } else {
    console.log("- Supabase API gateway (Supabase CLI, dev only): http://localhost:54321");
    console.log("- Supabase Studio (Supabase CLI, dev only): http://localhost:54323");
  }
  if (liveKit.mode !== "disabled") console.log(`- LiveKit: ${liveKit.publicUrl}`);
  console.log(`- AME3 Dev Kit: ${devKitDir}`);

  console.log("");
  if (warnings.length > 0) {
    console.log("Production readiness — warnings:");
    for (const finding of warnings) console.log(`  ! ${finding.message}`);
  }
  if (critical.length > 0) {
    console.log("Production readiness — CRITICAL (this install is NOT ready for production):");
    for (const finding of critical) console.log(`  x ${finding.message}`);
    console.log("");
    console.log("Local installation finished, but is NOT production-ready — see above.");
  } else {
    console.log("Local installation is ready for production." + (warnings.length ? " (see warnings above)" : ""));
  }
}

main().catch((error) => {
  console.error("");
  console.error("[setup-local] Error:");
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => releaseDeployment());
