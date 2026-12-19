// Android versionCode for Runly POS, strictly increasing across candidates and final versions.
// Tauri's default (major*1000000 + minor*1000 + patch) ignores the pre-release tag: 0.11.0-rc.4 and 0.11.0-rc.5 both got
// 11000, and Google Play refuses a second AAB with the same code. Scheme (every value is above the 11000 already used):
//   major*10000000 + minor*100000 + patch*1000 + stage,   stage = N for "-rc.N" (1..998), 999 for the final version.
//   0.11.0-rc.6 -> 1100006, 0.11.0 -> 1100999, 0.11.1-rc.1 -> 1101001, 1.0.0 -> 10000999.
// Limits: minor and patch below 100, at most 998 candidates per version, major below 210 (Play's ceiling is 2100000000).
// Any other pre-release tag (preview, lab builds) maps by its trailing number, like rc; it is not meant for Play.
export function androidVersionCode(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(version))
  if (!m) throw new Error(`ANDROID_VERSION_INVALID: ${version}`)
  const [major, minor, patch] = m.slice(1, 4).map(Number)
  let stage = 999
  if (m[4] !== undefined) {
    const n = /(?:^|\.)(\d+)$/.exec(m[4])
    if (!n) throw new Error(`ANDROID_PRERELEASE_NEEDS_NUMBER: ${version} (use -rc.N)`)
    stage = Number(n[1])
    if (stage < 1 || stage > 998) throw new Error(`ANDROID_PRERELEASE_OUT_OF_RANGE: ${version}`)
  }
  if (minor > 99 || patch > 99 || major > 209) throw new Error(`ANDROID_VERSION_OUT_OF_RANGE: ${version}`)
  return major * 10000000 + minor * 100000 + patch * 1000 + stage
}
