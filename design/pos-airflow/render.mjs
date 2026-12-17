#!/usr/bin/env node
// Renders studio-lit product pictures with a small path tracer (no downloads, no brands). They stand in for real photos:
// opaque rectangles with uneven backgrounds, which is what a shop actually uploads. Usage: node render.mjs [filter]
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'public/photos'); mkdirSync(OUT, { recursive: true })
// id: [shape, floor colour, floor pattern (0 plain, 1 wood, 2 tiles), camera height, zoom]
const SET = { cafe: [1, [.93, .92, .9], 0, 1.5, .95], leche: [2, [.97, .97, .97], 0, 1.4, 1], masa: [3, [.55, .36, .2], 1, 1.9, 1.15], aguacate: [4, [.95, .95, .94], 0, 1.7, 1.1], miel: [5, [.6, .42, .26], 1, 1.4, 1.1], queso: [6, [.5, .55, .6], 2, 2, 1.1], aceite: [7, [.95, .95, .95], 0, 1.4, .8], tomate: [8, [.96, .96, .95], 0, 1.9, 1.1], huevo: [9, [.62, .6, .57], 2, 2.2, 1.1], choco: [10, [.94, .93, .91], 0, 2.9, .95], yogur: [11, [.97, .97, .98], 0, 1.8, 1.15], platano: [12, [.48, .33, .2], 1, 2.2, 1], toronja: [13, [.8, .87, .9], 0, 1.5, 1.1], concha: [14, [.93, .9, .86], 0, 2.2, 1.2], salsa: [15, [.45, .47, .5], 2, 1.5, 1.2], jabon: [16, [.9, .91, .9], 0, 2, 1.2], te: [17, [.96, .96, .95], 0, 1.7, 1.1] }
const FS = `#version 300 es
precision highp float; out vec4 o; uniform int S, F; uniform vec3 G; uniform float H, Z; uniform uint seed; const float N = 420.;
uint st; float rnd() { st = st * 747796405u + 2891336453u; uint w = ((st >> ((st >> 28u) + 4u)) ^ st) * 277803737u; return float((w >> 22u) ^ w) / 4294967296.; }
float h3(vec3 p) { p = fract(p * .3183 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float ns(vec3 x) { vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f); return mix(mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y), mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y), f.z); }
float fb(vec3 p) { return ns(p) * .5 + ns(p * 2.1) * .28 + ns(p * 4.3) * .15 + ns(p * 9.) * .07; }
float box(vec3 p, vec3 b, float r) { vec3 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, max(q.y, q.z)), 0.) - r; }
float ell(vec3 p, vec3 r) { float a = length(p / r), b = length(p / (r * r)); return a * (a - 1.) / b; }
float cyl(vec3 p, float r, float h, float e) { vec2 d = vec2(length(p.xz) - r, abs(p.y) - h) + e; return min(max(d.x, d.y), 0.) + length(max(d, 0.)) - e; }
float smin(float a, float b, float k) { float h = clamp(.5 + .5 * (b - a) / k, 0., 1.); return mix(b, a, h) - k * h * (1. - h); }
mat2 R(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
vec2 U(vec2 a, vec2 b) { return a.x < b.x ? a : b; }
float bottle(vec3 p, float r, float h, float n) { float b = cyl(p - vec3(0, h, 0), r, h, .12), k = cyl(p - vec3(0, 2. * h + .25, 0), n, .42, .03); return smin(b, k, .34); }
float ban(vec3 p, float a) { p.xz = p.xz * R(a); p.y -= 1.5; p.z -= .15 * a; float t = atan(p.x, -p.y), c = clamp(t, -1.05, .95); vec3 q = p - 1.25 * vec3(sin(c), -cos(c), 0.); float r = .25 * smoothstep(1.35, .55, abs(c + .05)) + .05; return length(q) - r; }
vec2 prod(vec3 p) {
  if (S == 1) { p.xz = p.xz * R(.42); float k = smoothstep(1.3, 2.35, p.y); vec3 q = p; q.z /= mix(1., .34, k); float d = box(q - vec3(0, 1.15, 0), vec3(.72, 1.15, .42), .1) * .33; d += (fb(p * 2.4) - .5) * .03; return vec2(d, (p.z > .2 && abs(p.x) < .46 && abs(p.y - .98) < .44) ? 2. : 1.); }
  if (S == 2) { p.xz = p.xz * R(.5); float b = box(p - vec3(0, .85, 0), vec3(.52, .85, .52), .03); float g = max(max(abs(p.z) * .8 + (p.y - 2.2) * .75, abs(p.x) - .52), 1.69 - p.y); float f = box(p - vec3(0, 2.27, 0), vec3(.52, .13, .035), .02); return vec2(min(min(b, g), f) * .9, 3.); }
  if (S == 3) { float d = ell(p - vec3(0, .62, 0), vec3(1.25, .74, 1.05)); d += (fb(p * 2.2) - .5) * .12; float c = abs(p.x * .8 + p.z * .5 + .18 * sin(p.z * 3.)); d += .1 * smoothstep(.13, .0, c) * smoothstep(.8, 1.1, p.y); return vec2(d * .6, 4.); }
  if (S == 4) { vec3 a = p - vec3(-.55, .1, .1); a.yz = a.yz * R(-.35); a.xy = a.xy * R(.12); float s = smin(length(a - vec3(0, .68, 0)) - .66, length(a - vec3(0, 1.5, 0)) - .34, .65); float half_ = max(s, a.z - .04); vec2 r = vec2(half_, a.z > .02 ? 5. : 6.); r = U(r, vec2(length((a - vec3(0, .62, .04))) - .31, 7.)); vec3 b = p - vec3(.72, .66, -.45); b.xy = b.xy * R(-1.15); float w = smin(length(b) - .64, length(b - vec3(0, .82, 0)) - .34, .65) + (ns(p * 13.) - .5) * .025; r = U(r, vec2(w * .8, 6.)); return r; }
  if (S == 5 || S == 15) { float h = S == 5 ? .82 : .66; float d = cyl(p - vec3(0, h, 0), .74, h, .16); float l = cyl(p - vec3(0, 2. * h + .13, 0), .66, .15, .04) + .006 * sin(atan(p.x, p.z) * 60.); vec2 r = vec2(d, abs(p.y - h * .95) < h * .5 ? 2. : (S == 5 ? 8. : 9.)); return U(r, vec2(l * .9, S == 5 ? 10. : 11.)); }
  if (S == 6) { vec3 q = p - vec3(0, .72, 0); q.xy = q.xy * R(.35); float a = atan(q.z, q.x), d = ell(q, vec3(1.02, .76, .98)); d += .035 * sin(q.y * 17. + 2.2 * sin(a * 1.) + a) + (fb(p * 3.) - .5) * .05; return vec2(d * .6, 12.); }
  if (S == 7) { float d = bottle(p, .56, .98, .17); vec2 r = vec2(d * .9, abs(p.y - .98) < .52 ? 2. : 13.); return U(r, vec2(cyl(p - vec3(0, 2.74, 0), .2, .22, .03), 10.)); }
  if (S == 8) { vec2 r = vec2(9., 0); for (int i = 0; i < 3; i++) { vec3 c = i == 0 ? vec3(-.72, .6, .15) : i == 1 ? vec3(.62, .58, .35) : vec3(.05, .62, -.8); vec3 q = p - c; float a = atan(q.z, q.x); r = U(r, vec2((ell(q, vec3(.68, .6, .68)) + .012 * sin(a * 5.) + .1 * exp(-9. * dot(q.xz, q.xz)) * step(0., q.y)) * .8, 14.)); float s = max(abs(q.y - .52 + .22 * dot(q.xz, q.xz)) - .018, length(q.xz) - .1 - .26 * pow(.5 + .5 * cos(a * 5.), 3.)); r = U(r, vec2(s * .5, 15.)); r = U(r, vec2(cyl(q - vec3(0, .64, 0), .035, .12, .02), 15.)); } return r; }
  if (S == 9) { vec2 r = vec2(9., 0); for (int i = 0; i < 6; i++) { vec3 q = p - vec3(float(i % 3) * .82 - .82, .62, float(i / 3) * -.85 + .35); q.y *= q.y > 0. ? .86 : 1.; r = U(r, vec2(ell(q, vec3(.36, .44, .36)) * .8, i == 4 || i == 0 ? 16. : 17.)); } float t = box(p - vec3(0, .26, -.07), vec3(1.32, .27, .9), .08); for (int i = 0; i < 6; i++) t = max(t, -(length(p - vec3(float(i % 3) * .82 - .82, .64, float(i / 3) * -.85 + .35)) - .4)); return U(r, vec2(t * .7, 18.)); }
  if (S == 10) { p.xz = p.xz * R(.5); vec3 q = p - vec3(0, .17, 0); float d = box(q, vec3(1.25, .13, .8), .03); vec2 c = (fract(q.xz / vec2(.5, .533) + vec2(.5, .5)) - .5) * vec2(.5, .533); float e = box(vec3(c.x, q.y - .15, c.y), vec3(.21, .07, .225), .035); e = max(e, box(q, vec3(1.25, .4, .8), .0)); vec2 r = vec2(min(d, e) * .8, 19.); vec3 w = q - vec3(-.95, 0, 0); return U(r, vec2((box(w, vec3(.62, .25, .88), .03) + (fb(p * 4.) - .5) * .03) * .8, abs(w.z) < .38 ? 2. : 10.)); }
  if (S == 11) { float k = mix(.62, .82, p.y / 1.5); float d = cyl(p - vec3(0, .75, 0), k, .75, .05) * .85; vec2 r = vec2(d, p.y > .38 && p.y < 1.08 ? 20. : 21.); return U(r, vec2(cyl(p - vec3(0, 1.55, 0), .87, .07, .03), 22.)); }
  if (S == 12) { float d = min(min(ban(p, 0.), ban(p + vec3(0, 0, .42), .3)), ban(p - vec3(0, 0, .4), -.28)); return vec2(d * .7, 23.); }
  if (S == 13) { float d = cyl(p - vec3(0, .98, 0), .56 - .1 * smoothstep(1.7, 1.95, p.y) - .08 * smoothstep(.16, .0, p.y), .97, .04); d = max(d, -(cyl(p - vec3(0, 1.98, 0), .42, .07, .02))); return vec2(d * .8, p.y > 1.78 || p.y < .1 ? 11. : 24.); }
  if (S == 14) { vec3 q = p - vec3(0, .08, 0); float d = max(ell(q, vec3(1.12, .86, 1.12)), -p.y); float a = atan(q.z, q.x), l = length(q.xz); float g = smoothstep(.05, .0, abs(fract(a * 1.1141 + l * .75) - .5) * l * .9); d += .05 * g * step(.28, p.y); return vec2(d * .6, p.y > .3 ? (g > .4 ? 26. : 25.) : 26.); }
  if (S == 16) { p.xz = p.xz * R(.45); float d = box(p - vec3(0, .36, 0), vec3(1.05, .36, .68), .3); float e = box(p - vec3(0, .74, 0), vec3(.72, .05, .38), .05); return vec2(max(d, -e), 27.); }
  p.xz = p.xz * R(.5); return vec2(box(p - vec3(0, .72, 0), vec3(.92, .72, .42), .025), abs(p.x) < .55 && p.z > .3 && abs(p.y - .72) < .42 ? 2. : 28.);
}
vec2 map(vec3 p) { vec2 r = prod(p); return U(r, vec2(p.y, 0.)); }
vec3 nor(vec3 p) { vec2 e = vec2(.0008, 0); return normalize(vec3(map(p + e.xyy).x - map(p - e.xyy).x, map(p + e.yxy).x - map(p - e.yxy).x, map(p + e.yyx).x - map(p - e.yyx).x)); }
// colour + gloss (a): how strong the clear coat is
vec4 mat(float m, vec3 p) {
  if (m < .5) { if (F == 1) { float b = floor(p.z * 1.1); vec3 c = G * (.72 + .5 * fb(vec3(p.x * .7 + b * 7., b, p.z * 9.))); return vec4(c * smoothstep(.0, .03, abs(fract(p.z * 1.1) - .5) < .485 ? 1. : 0.), .18); } if (F == 2) { vec2 t = abs(fract(p.xz * .62 + .3) - .5); return vec4(G * (max(t.x, t.y) > .485 ? .55 : .95 + .1 * fb(p * 3.)), .3); } return vec4(G, .0); }
  if (m < 1.5) return vec4(vec3(.42, .26, .155) * (.85 + .3 * fb(p * 6.)), .08);
  if (m < 2.5) { float l = step(.5, fract(p.y * 9.)) * step(abs(p.x), .22) * step(abs(fract(p.y * 1.3) - .5), .16); return vec4(mix(vec3(.93, .88, .77), vec3(.45, .36, .28), l * .75), .06); }
  if (m < 3.5) { vec3 q = p; q.xz = q.xz; float w = .72 + .12 * sin(p.x * 3.5 + p.z * 2.5); return vec4(p.y < w ? vec3(.07, .25, .62) : vec3(.93, .94, .95), .2); }
  if (m < 4.5) { float n = fb(p * 3.2), c = smoothstep(.13, .05, abs(p.x * .8 + p.z * .5 + .18 * sin(p.z * 3.))) * smoothstep(.8, 1.1, p.y); vec3 k = mix(vec3(.33, .14, .05), vec3(.68, .4, .17), n); k = mix(k, vec3(.86, .68, .42), c); return vec4(mix(k, vec3(.9, .84, .74), smoothstep(.5, .95, fb(p * 5.)) * .55), .03); }
  if (m < 5.5) { vec3 a = p - vec3(-.55, .1, .1); a.yz = a.yz * R(-.35); a.xy = a.xy * R(.12); float s = smin(length(a - vec3(0, .68, 0)) - .66, length(a - vec3(0, 1.5, 0)) - .34, .65); return vec4(mix(vec3(.28, .42, .07), vec3(.85, .8, .36), smoothstep(-.02, -.26, s)), .12); }
  if (m < 6.5) return vec4(mix(vec3(.05, .08, .03), vec3(.14, .19, .06), fb(p * 8.)), .1); if (m < 7.5) return vec4(vec3(.3, .14, .06), .14);
  if (m < 8.5) return vec4(mix(vec3(.62, .25, .01), vec3(.93, .55, .07), smoothstep(0., 1.6, p.y)), .5); if (m < 9.5) return vec4(vec3(.36, .045, .02) * (.6 + .9 * step(.62, ns(p * 16.))), .5);
  if (m < 10.5) return vec4(.72, .5, .16, .4); if (m < 11.5) return vec4(.62, .64, .66, .55); if (m < 12.5) return vec4(.93, .88, .75, .12); if (m < 13.5) return vec4(.04, .085, .02, .6);
  if (m < 14.5) return vec4(mix(vec3(.62, .035, .02), vec3(.74, .13, .04), fb(p * 1.5)), .35); if (m < 15.5) return vec4(.1, .22, .04, .05); if (m < 16.5) return vec4(.87, .68, .52, .07); if (m < 17.5) return vec4(.93, .9, .85, .07); if (m < 18.5) return vec4(vec3(.5, .49, .46) * (.85 + .3 * fb(p * 14.)), .0);
  if (m < 19.5) return vec4(.1, .042, .02, .22); if (m < 20.5) return vec4(.1, .22, .6, .25); if (m < 21.5) return vec4(.94, .94, .94, .25); if (m < 22.5) return vec4(.1, .2, .5, .3);
  if (m < 23.5) { float t = smoothstep(.75, 1.15, p.y) * 0. ; float e = smoothstep(1.02, 1.2, abs(p.x)); vec3 c = mix(vec3(.9, .62, .06), vec3(.16, .1, .04), smoothstep(.55, .75, e)); c *= 1. - .6 * smoothstep(.7, .78, ns(p * 9.)); return vec4(c, .1); }
  if (m < 24.5) { float b = length(vec2(p.x, p.y - 1.)); return vec4(p.z > 0. && b < .36 ? vec3(.95, .9, .82) : vec3(.86, .24, .26), .4); }
  if (m < 25.5) return vec4(.95, .83, .6, .02); if (m < 26.5) return vec4(.66, .36, .13, .08); if (m < 27.5) return vec4(.88, .8, .66, .14); return vec4(.07, .3, .22, .12);
}
vec3 env(vec3 d) { float k = smoothstep(.55, .75, dot(d, normalize(vec3(-.75, .62, .35)))); float b = smoothstep(.86, .93, dot(d, normalize(vec3(.85, .3, .25)))); return vec3(.62, .64, .67) + k * vec3(3.5, 3.35, 3.1) + b * .9; }
vec3 dirN(vec3 n) { float a = 6.2832 * rnd(), z = 2. * rnd() - 1.; return normalize(n + vec3(sqrt(1. - z * z) * vec2(cos(a), sin(a)), z) * .999); }
void main() {
  st = uint(gl_FragCoord.x) * 1973u + uint(gl_FragCoord.y) * 9277u + seed * 26699u; vec3 acc = vec3(0); const int SPP = 4;
  for (int s = 0; s < SPP; s++) {
    vec2 uv = (gl_FragCoord.xy + vec2(rnd(), rnd()) - N * .5) / N; vec3 ro = vec3(.3, H + .7, 6.6), ta = vec3(0, S == 7 ? 1.42 : S == 1 || S == 2 ? 1.16 : S == 13 ? .95 : S == 5 ? .92 : S == 15 || S == 11 || S == 17 ? .74 : .55, 0), f = normalize(ta - ro), r = normalize(cross(f, vec3(0, 1, 0))), u = cross(r, f), rd = normalize(f * 2.25 * Z + r * uv.x + u * uv.y), th = vec3(1);
    for (int b = 0; b < 5; b++) {
      float t = .002; vec2 h; bool hit = false; for (int i = 0; i < 170; i++) { h = map(ro + rd * t); if (h.x < .0006 * max(t, .5)) { hit = true; break; } t += h.x; if (t > 24.) break; }
      if (!hit) { acc += th * (b == 0 ? (F == 0 ? G * .98 : G * .55) : env(rd)); break; }
      vec3 p = ro + rd * t, n = nor(p); vec4 m = mat(h.y, p); if (b == 0 && h.y < .5) m.rgb = mix(m.rgb, F == 0 ? G : m.rgb * .75, smoothstep(3., 12., length(p.xz)));
      float fr = m.a * (.06 + .94 * pow(1. - max(dot(-rd, n), 0.), 5.)) + m.a * .06; ro = p + n * .003;
      if (rnd() < fr) rd = normalize(reflect(rd, n) + (vec3(rnd(), rnd(), rnd()) - .5) * .09); else { th *= m.rgb; rd = dirN(n); }
    }
  }
  acc /= float(SPP); o = vec4(sqrt(clamp(acc / 4., 0., 1.)), 1);
}`
const browser = await chromium.launch({ args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] }), page = await browser.newPage()
for (const [id, v] of Object.entries(SET)) {
  if (process.argv[2] && !id.includes(process.argv[2])) continue
  const t0 = Date.now()
  const url = await page.evaluate(async ([fs, [shape, g, f, h, z]]) => {
    const n = 420, cv = new OffscreenCanvas(n, n), gl = cv.getContext('webgl2'), P = gl.createProgram()
    for (const [t, s] of [[gl.VERTEX_SHADER, '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}'], [gl.FRAGMENT_SHADER, fs]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(x)); gl.attachShader(P, x) }
    gl.linkProgram(P); gl.useProgram(P); const u = (k) => gl.getUniformLocation(P, k)
    gl.uniform1i(u('S'), shape); gl.uniform1i(u('F'), f); gl.uniform3f(u('G'), ...g); gl.uniform1f(u('H'), h); gl.uniform1f(u('Z'), z)
    const sum = new Float32Array(n * n * 3), px = new Uint8Array(n * n * 4), PASS = 70; gl.enable(gl.SCISSOR_TEST)
    for (let k = 0; k < PASS; k++) { gl.uniform1ui(u('seed'), k + 1); for (let y = 0; y < n; y += 70) { gl.scissor(0, y, n, 70); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.flush() } gl.readPixels(0, 0, n, n, gl.RGBA, gl.UNSIGNED_BYTE, px); for (let i = 0, j = 0; i < px.length; i += 4) for (let c = 0; c < 3; c++) sum[j++] += (px[i + c] / 255) ** 2 * 4; await new Promise((r) => setTimeout(r)) }
    const im = new ImageData(n, n), aces = (x) => Math.min(1, (x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14))
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const a = ((n - 1 - y) * n + x) * 3, b = (y * n + x) * 4; for (let c = 0; c < 3; c++) im.data[b + c] = 255 * aces(sum[a + c] / PASS * .43) ** (1 / 2.2); im.data[b + 3] = 255 }
    const c2 = new OffscreenCanvas(n, n); c2.getContext('2d').putImageData(im, 0, 0); const blob = await c2.convertToBlob({ type: 'image/webp', quality: .86 })
    return Array.from(new Uint8Array(await blob.arrayBuffer()))
  }, [FS, v])
  writeFileSync(join(OUT, `${id}.webp`), Buffer.from(url)); console.log(id, `${(url.length / 1024).toFixed(0)} KB`, `${((Date.now() - t0) / 1000).toFixed(1)} s`)
}
await browser.close()
