#!/usr/bin/env node
// F07: builds the debug Runly POS APK (x86_64 for the emulator by default) from the SAME Rust runtime as Windows.
// gen/ is generated and git-ignored; this script recreates it (tauri android init), applies the manifest permissions the POS
// needs and works around Windows' symlink restriction (copy + strip the .so, then Gradle without the Rust task).
// Usage: node scripts/build-android.mjs [--target x86_64|aarch64]   Output: gen/android/app/build/outputs/apk/<arch>/debug/
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const TAURI = join(ROOT, 'src-tauri')
const CLI = resolve(ROOT, '../desktop/node_modules/.bin', process.platform === 'win32' ? 'tauri.CMD' : 'tauri')
const t = process.argv.includes('--target') ? process.argv[process.argv.indexOf('--target') + 1] : 'x86_64'
const ABI = { x86_64: ['x86_64', 'x86_64-linux-android', 'X86_64'], aarch64: ['arm64-v8a', 'aarch64-linux-android', 'Arm64'] }[t]
if (!ABI) throw new Error('target must be x86_64 or aarch64')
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

// 1) Rust (the symlink step of tauri fails on Windows without Developer Mode; that failure is expected here).
run(CLI, ['android', 'build', '--debug', '--apk', '--target', t, '--config', 'tauri.pos.conf.json'], TAURI, [0, 1])
const so = join(TAURI, 'target-pos-android', ABI[1], 'debug', 'librunly_local_runtime_lib.so')
if (!existsSync(so)) { console.error('[build-android] the Rust library was not produced'); process.exit(1) }
const jni = join(gen, 'app/src/main/jniLibs', ABI[0]); mkdirSync(jni, { recursive: true })
cpSync(so, join(jni, 'librunly_local_runtime_lib.so'))
run(join(NDK, 'toolchains/llvm/prebuilt/windows-x86_64/bin/llvm-strip.exe'), ['--strip-debug', join(jni, 'librunly_local_runtime_lib.so')], TAURI)
// 2) Gradle packaging without the Rust task.
run(process.platform === 'win32' ? '.\\gradlew.bat' : './gradlew', [`assemble${ABI[2]}Debug`, `-x`, `rustBuild${ABI[2]}Debug`, '--rerun-tasks'], gen)
console.log(`[build-android] APK: ${join(gen, 'app/build/outputs/apk', ABI[0], 'debug')} (debug build: signed with the debug key; release signing and Play publication belong to F08)`)
