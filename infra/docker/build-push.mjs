#!/usr/bin/env node
// infra/docker/build-push.mjs
//
// Builds linux/amd64 images (plus linux/arm64 with --arm64) via docker buildx.
//
// Usage (from repo root):
//   node infra/docker/build-push.mjs              # build + push only images whose inputs changed
//                                                 # since their last successful release
//   node infra/docker/build-push.mjs --all        # build + push every image regardless of changes
//   node infra/docker/build-push.mjs --dry-run    # print which images would be released and why
//   node infra/docker/build-push.mjs --arm64      # also build linux/arm64 (slow: QEMU emulation)
//   node infra/docker/build-push.mjs --build      # local single-platform build only (no push)
//   node infra/docker/build-push.mjs --push       # multi-platform build + push (same as default)
//   node infra/docker/build-push.mjs --web        # build + push web image only
//   node infra/docker/build-push.mjs --api        # build + push api image only
//   node infra/docker/build-push.mjs --worker     # build + push worker image only
//   node infra/docker/build-push.mjs --web --build   # local build web only (no push)
//   node infra/docker/build-push.mjs --web --push    # multi-platform build + push web only
//
// Via pnpm:
//   pnpm docker:build          # local build all (single-platform, for testing)
//   pnpm docker:push           # multi-platform build + push all
//   pnpm docker:release        # multi-platform build + push changed images only
//   pnpm docker:release:all    # multi-platform build + push all
//   pnpm docker:release:check  # dry run: list images that need a release
//   pnpm docker:release:web   # multi-platform build + push web only
//   pnpm docker:release:api    # multi-platform build + push api only
//   pnpm docker:release:worker # multi-platform build + push worker only
//   pnpm docker:release:transcriber # multi-platform build + push transcriber only
//   pnpm docker:release:tts    # multi-platform build + push tts only
//   pnpm docker:release:dwg    # multi-platform build + push dwg only
//   pnpm docker:release:backup # multi-platform build + push backup only
//
// NOTE: Multi-platform builds (--push / default) use docker buildx and require
// you to be logged in to Docker Hub (`docker login`). Building for linux/arm64
// from an amd64 host uses QEMU emulation and takes significantly longer.
//
// Change detection: after each image is pushed, the current commit SHA is
// recorded in infra/docker/.release-state.json (git-ignored, per machine).
// The next run diffs that SHA against the working tree (committed + staged +
// unstaged + untracked files) and matches the changed paths against each
// image's `inputs`. An image with no recorded SHA is always released.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");
const isWindows = process.platform === "win32";

const argv = new Set(process.argv.slice(2));
// --build → local single-platform build only (loads to local Docker, no push)
// default or --push → docker buildx multi-platform build + push to registry
const localBuildMode = argv.has("--build");
const tagSuffix = process.argv.find(value => value.startsWith('--tag='))?.slice(6) ?? 'latest';
if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(tagSuffix)) throw new Error('Invalid image tag suffix');

const REGISTRY  = "raulbellosom/runlyerp";
// amd64 only by default: every current target server is x86_64, and arm64
// builds run under QEMU emulation on this host (the slowest part of a release).
// Pass --arm64 to publish a multi-arch image for ARM servers (Oracle Ampere,
// Hetzner CAX, AWS Graviton). Note: an amd64-only push replaces the multi-arch
// manifest, so ARM hosts pulling `-latest` afterwards will fail until the
// next --arm64 release.
const PLATFORMS = argv.has("--arm64") ? "linux/amd64,linux/arm64" : "linux/amd64";
const BUILDER   = "runly-multiplatform";

const STATE_FILE = path.join(__dirname, ".release-state.json");

// Common inputs for every Node image: workspace installation and shared sources.
const NODE_WORKSPACE_INPUTS = [
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "patches/",
  ".npmrc",
  ".dockerignore",
  "apps/api/package.json",
  "apps/desktop/package.json",
  "apps/worker/package.json",
  "apps/shared/",
  "packages/",
  "modules/",
];

// `inputs` are path prefixes (repo-relative, forward slashes) that end up in
// the image. Keep them in sync with the COPY lines of each Dockerfile.
const ALL_IMAGES = [
  {
    key: "content-worker", tag: `${REGISTRY}:content-worker-latest`,
    dockerfile: "infra/docker/content-worker.Dockerfile", label: "Content OCR",
    inputs: [".dockerignore", "apps/content-worker/", "infra/docker/content-worker.Dockerfile", "infra/docker/build-content-expat.sh"],
  },
  {
    key:        "api",
    tag:        `${REGISTRY}:api-latest`,
    dockerfile: "infra/docker/api.Dockerfile",
    label:      "API",
    inputs: [
      ...NODE_WORKSPACE_INPUTS,
      "prisma.config.ts",
      "prisma/",
      "apps/api/",
      "apps/desktop/public/module-logos/",
      "infra/docker/api.Dockerfile",
      "infra/docker/api-entrypoint.sh",
      "infra/installer/supabase/volumes/db/studio-realtime-role.sql",
      "infra/installer/supabase/volumes/db/notes-private-storage-owner.sql",
      "scripts/diagnose-studio-catalog.mjs",
    ],
  },
  {
    key:        "worker",
    tag:        `${REGISTRY}:worker-latest`,
    dockerfile: "infra/docker/worker.Dockerfile",
    label:      "Worker",
    inputs: [
      ...NODE_WORKSPACE_INPUTS,
      "prisma.config.ts",
      "prisma/",
      "apps/api/",
      "apps/worker/",
      "infra/docker/worker.Dockerfile",
    ],
  },
  {
    key:        "web",
    tag:        `${REGISTRY}:web-latest`,
    dockerfile: "infra/docker/web.Dockerfile",
    label:      "Web",
    inputs: [
      ...NODE_WORKSPACE_INPUTS,
      "apps/desktop/",
      "infra/nginx/",
      "infra/docker/web.Dockerfile",
    ],
  },
  {
    key:        "transcriber",
    tag:        `${REGISTRY}:transcriber-latest`,
    dockerfile: "infra/docker/transcriber.Dockerfile",
    label:      "Transcriber",
    inputs: [".dockerignore", "apps/transcriber/", "infra/docker/transcriber.Dockerfile"],
  },
  {
    key:        "tts",
    tag:        `${REGISTRY}:tts-latest`,
    dockerfile: "infra/docker/tts.Dockerfile",
    label:      "TTS",
    inputs: [".dockerignore", "apps/tts/", "infra/docker/tts.Dockerfile"],
  },
  {
    key:        "dwg",
    tag:        `${REGISTRY}:dwg-latest`,
    dockerfile: "infra/docker/dwg.Dockerfile",
    label:      "DWG",
    inputs: [".dockerignore", "apps/dwg/", "infra/docker/dwg.Dockerfile"],
  },
  {
    key:        "backup",
    tag:        `${REGISTRY}:backup-latest`,
    dockerfile: "infra/docker/backup.Dockerfile",
    label:      "Backup",
    inputs: [".dockerignore", "apps/backup/", "infra/docker/backup.Dockerfile"],
  },
];

function git(args) {
  const result = spawnSync("git", args, { cwd: repoRoot, encoding: "utf8" });
  if (result.error || result.status !== 0) return null;
  return result.stdout;
}

function readState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
  } catch {
    return {};
  }
}

function writeState(state) {
  fs.writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
}

// Changed paths between `sha` and the current working tree, including
// uncommitted and untracked files. Returns null when `sha` is unusable.
function changedPathsSince(sha) {
  if (git(["cat-file", "-e", `${sha}^{commit}`]) === null) return null;
  const diff = git(["diff", "--name-only", sha]);
  const untracked = git(["ls-files", "--others", "--exclude-standard"]);
  if (diff === null || untracked === null) return null;
  return [...diff.split("\n"), ...untracked.split("\n")].filter(Boolean);
}

// Returns { reason } when the image must be released, or null when unchanged.
function releaseReason(image, state) {
  const sha = state[image.key]?.sha;
  if (!sha) return { reason: "sin release previo registrado" };
  const changed = changedPathsSince(sha);
  if (changed === null) return { reason: `commit ${sha.slice(0, 8)} no encontrado` };
  const hits = changed.filter((file) => image.inputs.some((input) => file === input || file.startsWith(input)));
  if (hits.length === 0) return null;
  const sample = hits.slice(0, 3).join(", ");
  return { reason: `${hits.length} archivo(s) cambiado(s): ${sample}${hits.length > 3 ? ", ..." : ""}` };
}

// Explicit --web / --api / ... flags or --all bypass change detection.
const explicitKeys = ALL_IMAGES.map((i) => i.key).filter((k) => argv.has(`--${k}`));
for (const image of ALL_IMAGES) image.tag = `${REGISTRY}:${image.key}-${tagSuffix}`;
const forceAll = argv.has("--all");
const dryRun = argv.has("--dry-run");
const releaseState = readState();
// Docker images do not distribute Installer scripts. Refuse stale file hashes
// and print the independent publication requirement even in a dry run.
const installerCheck = spawnSync(process.execPath, ['scripts/generate-installer-release.mjs', '--check'], { cwd: repoRoot, stdio: 'inherit', shell: false });
if (installerCheck.error || installerCheck.status !== 0) process.exit(1);
console.log('Installer: publish the committed bootstrap, updater and installer-release.json with their listed files separately; Docker push does not publish them.');

let images;
if (explicitKeys.length > 0) {
  images = ALL_IMAGES.filter((i) => explicitKeys.includes(i.key));
} else if (forceAll || localBuildMode || argv.has("--mark-released")) {
  images = ALL_IMAGES;
} else {
  images = [];
  console.log("Detectando cambios desde el ultimo release de cada imagen:");
  for (const image of ALL_IMAGES) {
    const decision = releaseReason(image, releaseState);
    console.log(`  ${decision ? "RELEASE" : "skip   "} ${image.label.padEnd(12)} ${decision ? decision.reason : "sin cambios"}`);
    if (decision) images.push(image);
  }
  if (images.length === 0) {
    console.log("\nNada que publicar: ninguna imagen tiene cambios. Usa --all para forzar.");
    process.exit(0);
  }
}

// --mark-released: record HEAD as released for the selected images without
// building (e.g. to seed the state after a release made outside this script).
if (argv.has("--mark-released")) {
  const headSha = git(["rev-parse", "HEAD"])?.trim();
  const targets = images;
  for (const { key } of targets) releaseState[key] = { sha: headSha, releasedAt: new Date().toISOString() };
  writeState(releaseState);
  console.log(`Marcadas como publicadas en ${headSha?.slice(0, 8)}: ${targets.map((i) => i.label).join(", ")}`);
  process.exit(0);
}

if (dryRun) {
  console.log(`\n[dry-run] Se publicarian: ${images.map((i) => i.tag).join(", ")}`);
  process.exit(0);
}

function run(command, args) {
  console.log(`\n$ ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    stdio: "inherit",
    shell: isWindows,
  });
  if (result.error) throw new Error(`${command}: ${result.error.message}`);
  if (result.status !== 0) process.exit(result.status);
}

function tryRun(command, args) {
  const result = spawnSync(command, args, {
    cwd: repoRoot,
    stdio: "pipe",
    shell: isWindows,
  });
  return !result.error && result.status === 0;
}

function ensureBuildxBuilder() {
  // Check if the named builder already exists.
  const exists = tryRun("docker", ["buildx", "inspect", BUILDER]);
  if (!exists) {
    console.log(`\n[buildx] Creating multi-platform builder "${BUILDER}"...`);
    run("docker", ["buildx", "create", "--name", BUILDER, "--driver", "docker-container"]);
  }
  // Switch to it.
  run("docker", ["buildx", "use", BUILDER]);
  // An existing docker-container builder may be stopped after Docker Desktop
  // restarts. `use` only selects it; `inspect --bootstrap` starts BuildKit and
  // waits until its worker is ready.
  run("docker", ["buildx", "inspect", BUILDER, "--bootstrap"]);
}

const buildSha = git(["rev-parse", "--short=12", "HEAD"])?.trim() || "unknown";
if (localBuildMode) {
  // --build only: single-platform local build for quick testing/inspection.
  // Loads the image into the local Docker daemon (current host platform only).
  console.log(`=== Local build (single-platform): ${images.map((i) => i.label).join(", ")} ===`);
  console.log("NOTE: Local builds are single-platform (current host arch). Use the default");
  console.log("      command without --build to produce multi-platform images for release.\n");
  ensureBuildxBuilder();
  for (const { tag, dockerfile, label } of images) {
    console.log(`\n--- Building ${label} (${tag}) ---`);
    run("docker", ["buildx", "build", "--builder", BUILDER, "--platform", "linux/amd64", "--load", "--build-arg", `RUNLY_BUILD_SHA=${buildSha}`, "-f", dockerfile, "-t", tag, "."]);
  }
  // Cleanup belongs to the owning session; other sessions may need dangling images.
  console.log("\nLocal build done. Images are loaded into your local Docker daemon.");
} else {
  // Default / --push: build + push via buildx.
  console.log(`=== Build + push (${PLATFORMS}): ${images.map((i) => i.label).join(", ")} ===`);
  if (PLATFORMS.includes("arm64")) {
    console.log("NOTE: Building linux/arm64 from an amd64 host uses QEMU emulation and is slow.\n");
  }

  ensureBuildxBuilder();

  const headSha = git(["rev-parse", "HEAD"])?.trim();
  for (const { key, tag, dockerfile, label } of images) {
    console.log(`\n--- Building + pushing ${label} (${tag}) for ${PLATFORMS} ---`);
    run("docker", [
      "buildx", "build",
      "--platform", PLATFORMS,
      "--build-arg", `RUNLY_BUILD_SHA=${buildSha}`,
      "-f", dockerfile,
      "-t", tag,
      "--push",
      ".",
    ]);
    // Record per image right after its push so a later failure does not
    // force already-published images to be rebuilt on the next run.
    if (headSha && tagSuffix === 'latest') {
      releaseState[key] = { sha: headSha, releasedAt: new Date().toISOString() };
      writeState(releaseState);
    }
  }
  console.log("\nBuild + push done.");
  console.log(`Images are available on Docker Hub for ${PLATFORMS}.`);
}
