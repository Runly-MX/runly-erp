#!/usr/bin/env node
// F07: builds the debug Runly POS APK (x86_64 for the emulator by default) from the SAME Rust runtime as Windows.
// gen/ is generated and git-ignored; this script recreates it (tauri android init), applies the manifest permissions the POS
// needs and works around Windows' symlink restriction (copy + strip the .so, then Gradle without the Rust task).
// Usage: node scripts/build-android.mjs [--target x86_64|aarch64] [--version X]   Output: gen/android/app/build/outputs/apk/<arch>/debug/
// Distribution AAB (F08): node scripts/build-android.mjs --aab [--targets aarch64,x86_64] [--version X] [--out <dir>]
//   Needs RUNLY_ANDROID_SIGNING = absolute path of a properties file OUTSIDE the repository with storeFile (absolute, outside
//   the repository too), keyAlias and, preferably not in the file, the passwords in RUNLY_ANDROID_STORE_PASSWORD and
//   RUNLY_ANDROID_KEY_PASSWORD. Nothing secret is printed or written into the repository. Output: <out>/Runly POS_<ver>_release.aab,
//   the same build as an installable APK (Runly-POS_<ver>_<abi>.apk, for stores that install outside Google Play)
//   and aab-artifacts.json (default <out> = dist/android-<ver>; an existing aab-artifacts.json is never overwritten).
// versionCode comes from android-version-code.mjs (strictly increasing; Tauri's default repeated 11000 for every 0.11.0-rc.N).
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { androidVersionCode } from './android-version-code.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TAURI = join(ROOT, 'src-tauri')
const CLI = resolve(ROOT, '../desktop/node_modules/.bin', process.platform === 'win32' ? 'tauri.CMD' : 'tauri')
const flag = (n) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : undefined)
const ABIS = { x86_64: ['x86_64', 'x86_64-linux-android', 'X86_64', 'x86_64'], aarch64: ['arm64-v8a', 'aarch64-linux-android', 'Arm64', 'arm64'], armv7: ['armeabi-v7a', 'armv7-linux-androideabi', 'Arm', 'arm'] }
const AAB = process.argv.includes('--aab')
const targets = AAB ? (flag('--targets') ?? 'aarch64,x86_64').split(',') : [flag('--target') ?? 'x86_64']
if (!targets.every((x) => ABIS[x]) || (!AAB && targets[0] === 'armv7')) throw new Error('target must be x86_64 or aarch64 (--aab also accepts armv7)')
const t = targets[0], ABI = ABIS[t]
const REPO = resolve(ROOT, '../..')
const version = flag('--version') ?? JSON.parse(readFileSync(join(TAURI, 'tauri.pos.conf.json'), 'utf8')).version
const versionCode = androidVersionCode(version)
const insideRepo = (p) => resolve(p).toLowerCase().startsWith(REPO.toLowerCase() + sep)
let signing = null
if (AAB) {
  const f = process.env.RUNLY_ANDROID_SIGNING
  if (!f || !isAbsolute(f) || !existsSync(f) || insideRepo(f)) { console.error('[build-android] --aab needs RUNLY_ANDROID_SIGNING: absolute path of an existing signing properties file outside the repository'); process.exit(2) }
  signing = Object.fromEntries(readFileSync(f, 'utf8').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim()]))
  if (!signing.storeFile || !isAbsolute(signing.storeFile) || !existsSync(signing.storeFile) || insideRepo(signing.storeFile) || !signing.keyAlias) { console.error('[build-android] the signing file needs keyAlias and an absolute storeFile that exists outside the repository'); process.exit(2) }
  if (!(signing.storePassword || process.env.RUNLY_ANDROID_STORE_PASSWORD) || !(signing.keyPassword || process.env.RUNLY_ANDROID_KEY_PASSWORD)) { console.error('[build-android] missing store or key password (RUNLY_ANDROID_STORE_PASSWORD / RUNLY_ANDROID_KEY_PASSWORD)'); process.exit(2) }
}
// Version and versionCode go in a per-run config merged after tauri.pos.conf.json (tauri.properties is rewritten from it).
const runDir = mkdtempSync(join(tmpdir(), 'runly-android-build-'))
const runConfig = join(runDir, 'version.conf.json')
writeFileSync(runConfig, JSON.stringify({ version, bundle: { android: { versionCode } } }))
process.on('exit', () => rmSync(runDir, { recursive: true, force: true }))
console.log(`[build-android] ${AAB ? 'release AAB' : 'debug APK'} ${version} versionCode ${versionCode} targets ${targets.join(',')}`)
const SDK = process.env.ANDROID_HOME ?? join(process.env.LOCALAPPDATA ?? '', 'Android/Sdk')
const NDK = process.env.NDK_HOME ?? join(SDK, 'ndk', 'android-ndk-r27c')
const env = { ...process.env, ANDROID_HOME: SDK, NDK_HOME: NDK, RUNLY_LR_APP_ID: 'runly.pos', CARGO_TARGET_DIR: join(TAURI, 'target-pos-android') }
const run = (cmd, args, cwd, ok = [0]) => { const r = spawnSync(cmd, args, { cwd, env, stdio: 'inherit', shell: process.platform === 'win32' }); if (!ok.includes(r.status)) { console.error(`[build-android] ${cmd} ${args[0]} failed (${r.status})`); process.exit(1) } }

// Product UI (no development section), like build-pos.mjs, with AirFlow (@runly/pos-ui) generated first.
if (spawnSync(process.execPath, [join(ROOT, '../../packages/pos-ui/build.mjs'), join(ROOT, 'ui', 'pos-ui'), '--scan', join(ROOT, 'ui')], { stdio: 'inherit' }).status !== 0) { console.error('[build-android] pos-ui failed'); process.exit(1) } // no shell: node's path may contain spaces
const ui = join(ROOT, 'ui-dist'); rmSync(ui, { recursive: true, force: true }); cpSync(join(ROOT, 'ui'), ui, { recursive: true })
writeFileSync(join(ui, 'index.html'), readFileSync(join(ui, 'index.html'), 'utf8').replace('<title>Runly - terminal local (referencia de desarrollo)</title>', '<title>Runly POS</title>').replace(/<!-- lab:start -->[\s\S]*?<!-- lab:end -->/g, ''))

const gen = join(TAURI, 'gen/android')
if (!existsSync(gen)) run(CLI, ['android', 'init', '--ci', '--config', 'tauri.pos.conf.json'], TAURI)
const manifest = join(gen, 'app/src/main/AndroidManifest.xml')
let m = readFileSync(manifest, 'utf8')
if (!m.includes('android.permission.CAMERA')) { m = m.replace('<uses-permission android:name="android.permission.INTERNET" />', '<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.CAMERA" />\n    <uses-feature android:name="android.hardware.camera" android:required="false" />'); writeFileSync(manifest, m) }
// Without it the WebView always reports navigator.onLine = true: no "Sin internet" notice and no sync when the network returns.
if (!m.includes('android.permission.ACCESS_NETWORK_STATE')) { m = m.replace('<uses-permission android:name="android.permission.INTERNET" />', '<uses-permission android:name="android.permission.INTERNET" />\n    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />'); writeFileSync(manifest, m) }
// Paired Bluetooth ticket printers (bt_android.rs): the old permission up to Android 11, the runtime one from Android 12.
if (!m.includes('android.permission.BLUETOOTH_CONNECT')) { m = m.replace('<uses-permission android:name="android.permission.CAMERA" />', '<uses-permission android:name="android.permission.CAMERA" />\n    <uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />\n    <uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />\n    <uses-feature android:name="android.hardware.bluetooth" android:required="false" />'); writeFileSync(manifest, m) }

// Runly icon (the same set as the Runly mobile app; tauri's init leaves its own) and a start window with the mark on the app's
// background, so a slow first start shows Runly instead of an empty screen. The mark is the one of ui/login.js.
const res = join(gen, 'app/src/main/res')
cpSync(join(REPO, 'apps/desktop/public/runly/android/res'), res, { recursive: true })
const markPaths = [...readFileSync(join(ROOT, 'ui/login.js'), 'utf8').matchAll(/'(M[\d][^']+Z)'/g)].map((x) => x[1])
if (markPaths.length !== 2) { console.error('[build-android] the Runly mark was not found in ui/login.js'); process.exit(1) }
const color = (bg, mark) => `<resources>\n    <color name="runly_bg">${bg}</color>\n    <color name="runly_mark">${mark}</color>\n</resources>\n`
mkdirSync(join(res, 'values-night'), { recursive: true })
writeFileSync(join(res, 'values/runly.xml'), color('#F4F6F8', '#2563EB')); writeFileSync(join(res, 'values-night/runly.xml'), color('#10151C', '#79A5FF'))
writeFileSync(join(res, 'drawable/runly_mark.xml'), `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="72dp" android:height="72dp" android:viewportWidth="920" android:viewportHeight="900">\n    <group android:translateX="-180" android:translateY="-200">\n${markPaths.map((d) => `        <path android:fillColor="@color/runly_mark" android:pathData="${d}" />`).join('\n')}\n    </group>\n</vector>\n`)
writeFileSync(join(res, 'drawable/runly_start.xml'), '<layer-list xmlns:android="http://schemas.android.com/apk/res/android">\n    <item android:drawable="@color/runly_bg" />\n    <item android:drawable="@drawable/runly_mark" android:gravity="center" />\n</layer-list>\n')
for (const f of ['values/themes.xml', 'values-night/themes.xml'].map((x) => join(res, x)).filter(existsSync)) {
  const x = readFileSync(f, 'utf8')
  if (!x.includes('@drawable/runly_start')) writeFileSync(f, x.replace('</style>', '    <item name="android:windowBackground">@drawable/runly_start</item>\n    </style>'))
}

// rc.4: with edge-to-edge on, the WebView reports no safe areas, so the status bar covered the search field. The activity
// pads its content by the system bars, the display cutout and the keyboard (portrait and landscape).
const activity = join(gen, 'app/src/main/java/mx/runly/pos/MainActivity.kt')
if (existsSync(activity) && !readFileSync(activity, 'utf8').includes('setOnApplyWindowInsetsListener')) writeFileSync(activity, `package mx.runly.pos

import android.os.Bundle
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    ViewCompat.setOnApplyWindowInsetsListener(findViewById(android.R.id.content)) { v, insets ->
      val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
      v.setPadding(b.left, b.top, b.right, b.bottom)
      WindowInsetsCompat.CONSUMED
    }
  }
}
`)

if (AAB) await buildAab()
else buildDebug()

function buildDebug() {
// 1) Rust (the symlink step of tauri fails on Windows without Developer Mode; that failure is expected here).
run(CLI, ['android', 'build', '--debug', '--apk', '--target', t, '--config', 'tauri.pos.conf.json', '--config', runConfig], TAURI, [0, 1])
const so = join(TAURI, 'target-pos-android', ABI[1], 'debug', 'librunly_local_runtime_lib.so')
if (!existsSync(so)) { console.error('[build-android] the Rust library was not produced'); process.exit(1) }
const jni = join(gen, 'app/src/main/jniLibs', ABI[0]); mkdirSync(jni, { recursive: true })
cpSync(so, join(jni, 'librunly_local_runtime_lib.so'))
run(join(NDK, 'toolchains/llvm/prebuilt/windows-x86_64/bin/llvm-strip.exe'), ['--strip-debug', join(jni, 'librunly_local_runtime_lib.so')], TAURI)
// 2) Gradle packaging without the Rust task.
run(process.platform === 'win32' ? '.\\gradlew.bat' : './gradlew', [`assemble${ABI[2]}Debug`, `-x`, `rustBuild${ABI[2]}Debug`, '--rerun-tasks'], gen)
console.log(`[build-android] APK: ${join(gen, 'app/build/outputs/apk', ABI[0], 'debug')} (debug build: signed with the debug key; release signing and Play publication belong to F08)`)
}

async function buildAab() {
  // Release signing read by Gradle at build time from the external file; passwords may come from the environment instead.
  const gradleFile = join(gen, 'app/build.gradle.kts')
  const MARK = '// runly: release signing (RUNLY_ANDROID_SIGNING)'
  if (!readFileSync(gradleFile, 'utf8').includes(MARK)) writeFileSync(gradleFile, readFileSync(gradleFile, 'utf8') + `
${MARK}: a properties file outside the repository; never commit a keystore or a password.
val runlySigningFile = System.getenv("RUNLY_ANDROID_SIGNING")
if (runlySigningFile != null) {
    val p = Properties().apply { file(runlySigningFile).inputStream().use { load(it) } }
    android {
        signingConfigs {
            create("runlyRelease") {
                storeFile = file(p.getProperty("storeFile"))
                storePassword = p.getProperty("storePassword") ?: System.getenv("RUNLY_ANDROID_STORE_PASSWORD")
                keyAlias = p.getProperty("keyAlias")
                keyPassword = p.getProperty("keyPassword") ?: System.getenv("RUNLY_ANDROID_KEY_PASSWORD")
            }
        }
        buildTypes { getByName("release") { signingConfig = signingConfigs.getByName("runlyRelease") } }
    }
}
`)
  // wry 0.55's generated proguard-wry.pro does not keep WryActivity.getId(), which the runtime calls over JNI at start-up: R8 removes
  // it and the release app aborts (JavaException in tao ndk_glue). The release build type picks up every *.pro in app/.
  writeFileSync(join(gen, 'app/proguard-runly.pro'), '# runly (build-android.mjs): classes the Rust runtime reaches over JNI keep their public members.\n-keep class mx.runly.pos.** { public *; }\n')
  const jniRoot = join(gen, 'app/src/main/jniLibs'); rmSync(jniRoot, { recursive: true, force: true }) // no stale debug library in a release bundle
  for (const x of targets) {
    // One target per call: tauri stops at the symlink step (expected on Windows) right after the first library.
    run(CLI, ['android', 'build', '--aab', '--target', x, '--config', 'tauri.pos.conf.json', '--config', runConfig], TAURI, [0, 1])
    const [abi, triple] = ABIS[x]
    const lib = join(TAURI, 'target-pos-android', triple, 'release', 'librunly_local_runtime_lib.so')
    if (!existsSync(lib)) { console.error(`[build-android] the release Rust library for ${x} was not produced`); process.exit(1) }
    mkdirSync(join(jniRoot, abi), { recursive: true }); cpSync(lib, join(jniRoot, abi, 'librunly_local_runtime_lib.so'))
    run(join(NDK, 'toolchains/llvm/prebuilt/windows-x86_64/bin/llvm-strip.exe'), ['--strip-debug', join(jniRoot, abi, 'librunly_local_runtime_lib.so')], TAURI)
  }
  const props = [`-PabiList=${targets.map((x) => ABIS[x][0]).join(',')}`, `-ParchList=${targets.map((x) => ABIS[x][3]).join(',')}`, `-PtargetList=${targets.join(',')}`]
  run(process.platform === 'win32' ? '.\\gradlew.bat' : './gradlew', ['bundleUniversalRelease', 'assembleUniversalRelease', '-x', 'rustBuildUniversalRelease', ...props, '--rerun-tasks'], gen)
  const built = join(gen, 'app/build/outputs/bundle/universalRelease/app-universal-release.aab')
  if (!existsSync(built)) { console.error('[build-android] the AAB was not produced'); process.exit(1) }
  const out = resolve(flag('--out') ?? join(ROOT, 'dist', `android-${version}`))
  if (existsSync(join(out, 'aab-artifacts.json'))) { console.error(`[build-android] ${out} already holds an AAB candidate: not overwritten`); process.exit(2) }
  mkdirSync(out, { recursive: true })
  const name = `Runly POS_${version}_release.aab`; cpSync(built, join(out, name))
  const apk = join(gen, 'app/build/outputs/apk/universal/release/app-universal-release.apk')
  if (!existsSync(apk)) { console.error('[build-android] the signed APK was not produced'); process.exit(1) } // unsigned output has another name
  const apkName = `Runly-POS_${version}_${targets.map((x) => ABIS[x][3]).join('-')}.apk`; cpSync(apk, join(out, apkName))
  const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin') : 'C:/Program Files/Android/Android Studio/jbr/bin'
  const cert = spawnSync(join(java, 'keytool'), ['-printcert', '-jarfile', join(out, name)], { encoding: 'utf8' }).stdout ?? ''
  const artifact = (kind, file) => { const bytes = readFileSync(join(out, file)); return { kind, name: file, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') } }
  const git = (a) => spawnSync('git', a, { cwd: ROOT, encoding: 'utf8' }).stdout.trim()
  const manifest = { product: 'Runly POS', identifier: 'mx.runly.pos', version, versionCode, variant: 'android-release-aab', abis: targets.map((x) => ABIS[x][0]),
    signer: { sha256: cert.match(/SHA256:\s*([0-9A-F:]+)/)?.[1] ?? null, owner: cert.match(/Owner:\s*(.+)/)?.[1]?.trim() ?? null },
    distributable: 'only when signed with the owner upload key and uploaded by the owner', commit: git(['rev-parse', 'HEAD']), dirty: git(['status', '--porcelain', '--', '.']) !== '',
    builtAt: new Date().toISOString(), artifacts: [artifact('aab', name), artifact('apk', apkName)] }
  writeFileSync(join(out, 'aab-artifacts.json'), JSON.stringify(manifest, null, 2))
  console.log(JSON.stringify(manifest, null, 2))
}
