// GLSL for the Buddha grove. All shaders output linear colour; the OutputPass tone-maps
// and converts to sRGB, and bright values (> ~0.85) bloom.

const noise = /* glsl */ `
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash13(i), hash13(i + vec3(1, 0, 0)), f.x), mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), f.x), mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
float fbm3(vec3 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise3(p); p = p * 2.02 + 11.7; a *= 0.5; }
  return v;
}
`

/**
 * Shared lighting: a shaft of light falling into the clearing from above (dappled by the canopy),
 * a warm glow from the statue, a faint frontal light while the camera is still in the leaves,
 * and dark green fog.
 */
const lighting = /* glsl */ `
uniform float uTime;
uniform float uGlow;      // 0..1 how much the statue lights its surroundings
uniform float uIntro;     // 1 while the camera is inside the leaves, 0 once through
uniform vec3 uFog;
uniform float uFogDensity;
uniform vec3 uGold;

const vec3 BEAM = vec3(0.0, 0.0, 0.35);

float beamAt(vec3 wp) {
  // the shaft widens a little toward the ground
  float R = mix(2.5, 1.5, clamp(wp.y / 7.0, 0.0, 1.0));
  float r = length(wp.xz - BEAM.xz);
  float edge = (noise3(vec3(wp.xz * 1.3, wp.y * 0.4)) - 0.5) * 0.7;
  return smoothstep(R + edge, R * 0.3, r);
}

vec3 sceneLight(vec3 wp, vec3 n, float upFacing) {
  float beam = beamAt(wp);
  // light coming through moving leaves overhead
  float dapple = 0.55 + 0.75 * smoothstep(0.35, 0.75, noise3(vec3(wp.xz * 1.9, uTime * 0.12)));
  vec3 L = vec3(1.0, 0.93, 0.74) * beam * dapple * mix(0.45, 1.25, upFacing);
  // the statue's glow
  float d = distance(wp, vec3(0.0, 0.9, 0.0));
  L += uGold * uGlow * 0.7 / (1.0 + d * d * 1.6);
  // ambient: almost nothing, a touch of blue-green from the sky
  L += vec3(0.022, 0.035, 0.03);
  // while inside the canopy, soft light filters through from the front
  float spots = smoothstep(0.45, 0.8, noise3(vec3(wp.xy * 1.4, wp.z * 0.5 + uTime * 0.05)));
  L += uIntro * vec3(0.36, 0.42, 0.26) * (0.25 + 2.2 * spots);
  return L;
}

vec3 applyFog(vec3 col, vec3 wp) {
  float dist = distance(wp, cameraPosition);
  float f = 1.0 - exp(-dist * dist * uFogDensity * uFogDensity);
  // the air near the shaft and around the statue holds a little light, so depth reads as haze
  float r = length(wp.xz - BEAM.xz);
  vec3 haze = uFog + vec3(0.014, 0.019, 0.013) * exp(-r * r * 0.06) + uGold * uGlow * 0.025 * exp(-r * r * 0.12);
  return mix(col, haze, clamp(f, 0.0, 1.0));
}
`

// ---------------- leaves ----------------

export const leafVert = /* glsl */ `
attribute vec3 aPos;
attribute vec4 aRot;       // yaw, pitch, roll, size
attribute vec4 aSeed;      // tint, atlas cell, sway phase, unused
attribute float aConvert;  // time this leaf turned into a glyph (far in the past = never)
uniform float uPush;      // 0 until the camera starts pushing through
varying vec2 vUv;
varying vec3 vN;
varying vec3 vBeamL;      // light from the shaft (scaled by how much the face looks up, per pixel)
varying vec3 vRest;       // every other light
varying vec3 vHaze;
varying vec4 vMisc;       // tint, atlas cell, gold flash, shaft strength
varying vec2 vFogNear;    // fog amount, fade near the lens
${noise}
${lighting}

mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0, -s, 0, 1, 0, s, 0, c); }
mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1, 0, 0, 0, c, s, 0, -s, c); }
mat3 rotZ(float a) { float c = cos(a), s = sin(a); return mat3(c, s, 0, -s, c, 0, 0, 0, 1); }

void main() {
  float size = aRot.w;
  // turning into a glyph: flash gold, shrink away, then grow back much later
  float age = uTime - aConvert;
  float gone = smoothstep(0.15, 0.7, age) * (1.0 - smoothstep(9.0, 11.0, age));
  float flash = smoothstep(0.0, 0.15, age) * (1.0 - smoothstep(0.35, 0.75, age));
  size *= 1.0 - gone;

  vec3 p = position;
  p.y += 0.5;                                // pivot at the stem
  p.z += p.x * p.x * 0.6 - p.y * p.y * 0.15; // cupped and drooping
  float ph = aSeed.z * 6.2831;
  float sway = sin(uTime * 1.1 + ph) * 0.10 + sin(uTime * 2.3 + ph * 3.0) * 0.04;
  mat3 R = rotY(aRot.x) * rotX(aRot.y + sway * 0.7) * rotZ(aRot.z + sway);
  vec3 wp = aPos + R * (p * size);

  // pushing through: leaves just ahead of the camera are swept out of its way
  float ahead = cameraPosition.z - wp.z;
  vec2 off = wp.xy - cameraPosition.xy;
  float rad = length(off);
  float push = smoothstep(3.2, 0.4, ahead) * smoothstep(-0.6, 0.0, ahead) * (1.0 - smoothstep(0.4, 2.4, rad));
  wp.xy += (off / max(rad, 1e-3)) * push * 1.1 * uPush;

  // Lighting is worked out per vertex: a leaf is small on screen, and doing it per pixel through
  // many layers of overlapping leaves was most of the cost of the scene. (Same light as sceneLight.)
  float beam = beamAt(wp);
  float dapple = 0.55 + 0.75 * smoothstep(0.35, 0.75, noise3(vec3(wp.xz * 1.9, uTime * 0.12)));
  vBeamL = vec3(1.0, 0.93, 0.74) * beam * dapple;
  float d = distance(wp, vec3(0.0, 0.9, 0.0));
  vec3 rest = uGold * uGlow * 0.7 / (1.0 + d * d * 1.6) + vec3(0.022, 0.035, 0.03);
  if (uIntro > 0.001) {
    float spots = smoothstep(0.45, 0.8, noise3(vec3(wp.xy * 1.4, wp.z * 0.5 + uTime * 0.05)));
    rest += uIntro * vec3(0.36, 0.42, 0.26) * (0.25 + 2.2 * spots);
  }
  vRest = rest;
  float dist = distance(wp, cameraPosition);
  float r = length(wp.xz - BEAM.xz);
  vHaze = uFog + vec3(0.014, 0.019, 0.013) * exp(-r * r * 0.06) + uGold * uGlow * 0.025 * exp(-r * r * 0.12);
  vFogNear = vec2(clamp(1.0 - exp(-dist * dist * uFogDensity * uFogDensity), 0.0, 1.0), smoothstep(1.0, 2.3, dist));
  vMisc = vec4(aSeed.x, aSeed.y, flash, beam);

  vN = R * vec3(0.0, 0.0, 1.0);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`

export const leafFrag = /* glsl */ `
uniform sampler2D uLeaf;
uniform vec3 uGold;
varying vec2 vUv;
varying vec3 vN;
varying vec3 vBeamL;
varying vec3 vRest;
varying vec3 vHaze;
varying vec4 vMisc;
varying vec2 vFogNear;
void main() {
  float tint = vMisc.x, atlas = vMisc.y;
  vec2 cell = vec2(mod(atlas, 2.0), floor(atlas / 2.0));
  vec4 t = texture2D(uLeaf, (vUv + cell) * 0.5);
  // leaves right at the lens dissolve instead of filling the screen
  float alpha = t.a * vFogNear.y;
  if (alpha < 0.08) discard;
  float ny = normalize(vN).y;
  if (!gl_FrontFacing) ny = -ny;
  float up = clamp(ny * 0.5 + 0.5, 0.0, 1.0);
  // deep greens with a few yellow-green and bronze leaves
  vec3 base = mix(vec3(0.010, 0.030, 0.010), vec3(0.075, 0.150, 0.028), tint);
  base = mix(base, vec3(0.13, 0.10, 0.03), smoothstep(0.93, 1.0, tint));
  base *= 0.45 + 0.75 * t.r;
  // each leaf catches the light differently
  base *= 0.45 + 1.1 * fract(tint * 17.31 + atlas * 0.37);
  vec3 L = vBeamL * mix(0.45, 1.25, up) + vRest;
  vec3 col = base * L * 2.2;
  // light through the leaf where the shaft is behind it
  col += vec3(0.12, 0.2, 0.03) * vMisc.w * (1.0 - up) * 0.5;
  col = mix(col, vHaze, vFogNear.x);
  col += uGold * vMisc.z * 2.6;
  gl_FragColor = vec4(col, alpha);
}
`

// ---------------- ground ----------------

export const worldVert = /* glsl */ `
varying vec3 vWp;
varying vec3 vN;
varying vec2 vUv;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWp = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

export const groundFrag = /* glsl */ `
uniform sampler2D uCircle;
uniform float uCircleOn;
varying vec3 vWp;
${noise}
${lighting}
void main() {
  vec2 xz = vWp.xz;
  float moss = fbm3(vec3(xz * 1.6, 0.0));
  float grass = noise3(vec3(xz * 38.0, 1.0)) * 0.6 + noise3(vec3(xz * 90.0, 2.0)) * 0.4;
  vec3 base = mix(vec3(0.012, 0.022, 0.008), vec3(0.07, 0.13, 0.02), smoothstep(0.3, 0.75, moss));
  base *= 0.55 + 0.9 * grass;
  // bare earth patches
  base = mix(base, vec3(0.03, 0.025, 0.018), smoothstep(0.62, 0.8, fbm3(vec3(xz * 0.9, 5.0))) * 0.6);
  vec3 L = sceneLight(vWp, vec3(0.0, 1.0, 0.0), 1.0);
  vec3 col = base * L * 1.6;

  // small white flowers scattered through the grass
  vec2 g = xz * 7.0;
  vec2 id = floor(g);
  float h = hash12(id);
  vec2 f = fract(g) - 0.5 - (vec2(hash12(id + 3.1), hash12(id + 7.3)) - 0.5) * 0.6;
  float flower = step(0.9, h) * smoothstep(0.11, 0.06, length(f * vec2(1.0, 1.6)));
  col += flower * vec3(0.75, 0.78, 0.72) * L * 0.55;

  // the spell circle around the lotus, slowly turning
  float R = 1.55;
  vec2 q = xz / R;
  if (dot(q, q) < 1.0) {
    float a = uTime * 0.04;
    q = mat2(cos(a), -sin(a), sin(a), cos(a)) * q;
    float c = texture2D(uCircle, q * 0.5 + 0.5).r;
    float shimmer = 0.75 + 0.25 * sin(uTime * 1.6 + length(q) * 18.0);
    col += uGold * c * uCircleOn * 0.8 * shimmer;
  }
  col = applyFog(col, vWp);
  gl_FragColor = vec4(col, 1.0);
}
`

// rocks and trunks
export const solidFrag = /* glsl */ `
uniform vec3 uBase;
uniform vec3 uMoss;
uniform float uScale;
varying vec3 vWp;
varying vec3 vN;
${noise}
${lighting}
void main() {
  vec3 n = normalize(vN);
  float m = smoothstep(0.1, 0.7, n.y + (fbm3(vWp * uScale) - 0.5) * 0.8);
  vec3 base = mix(uBase, uMoss, m) * (0.7 + 0.6 * noise3(vWp * uScale * 6.0));
  vec3 L = sceneLight(vWp, n, clamp(n.y * 0.5 + 0.5, 0.0, 1.0));
  vec3 col = applyFog(base * L * 1.8, vWp);
  gl_FragColor = vec4(col, 1.0);
}
`

// ---------------- the shaft of light ----------------

export const beamVert = /* glsl */ `
varying vec3 vWp;
varying vec3 vN;
varying vec2 vUv;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWp = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

export const beamFrag = /* glsl */ `
uniform float uTime;
uniform float uStrength;
varying vec3 vWp;
varying vec3 vN;
varying vec2 vUv;
${noise}
void main() {
  vec3 V = normalize(cameraPosition - vWp);
  float facing = abs(dot(normalize(vN), V));
  float streak = 0.5 + 0.8 * noise3(vec3(atan(vWp.x, vWp.z - 0.35) * 4.0, vWp.y * 0.25 - uTime * 0.05, uTime * 0.07));
  float a = pow(facing, 1.6) * smoothstep(0.0, 0.35, vUv.y) * (0.35 + 0.65 * vUv.y) * streak;
  // fade out near the ground so it doesn't draw a hard ring
  a *= smoothstep(0.0, 0.8, vWp.y) * (1.0 - smoothstep(0.7, 1.0, vUv.y));
  // no hard silhouette: the sides of the cone fade out completely
  a *= smoothstep(0.15, 0.6, facing);
  gl_FragColor = vec4(vec3(1.0, 0.92, 0.72) * a * uStrength, 1.0);
}
`

// ---------------- floating motes ----------------

export const moteVert = /* glsl */ `
attribute vec4 aSeed;
uniform float uTime;
uniform float uPx;
varying float vA;
${noise}
void main() {
  vec3 p = position;
  float t = uTime * (0.05 + 0.08 * aSeed.x);
  p += vec3(sin(t * 6.0 + aSeed.y * 40.0) * 0.25, mod(t + aSeed.z * 5.0, 5.0) - 2.5, cos(t * 5.0 + aSeed.w * 40.0) * 0.25) * vec3(1.0, 0.3, 1.0);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float r = length(p.xz - vec2(0.0, 0.35));
  vA = smoothstep(2.4, 0.6, r) * (0.4 + 0.6 * sin(uTime * (0.6 + aSeed.x) + aSeed.y * 30.0) * 0.5 + 0.3);
  gl_PointSize = uPx * (2.0 + 3.0 * aSeed.w) * 4.0 / max(-mv.z, 0.5);
  gl_Position = projectionMatrix * mv;
}
`

export const moteFrag = /* glsl */ `
varying float vA;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = smoothstep(0.5, 0.0, d) * vA;
  gl_FragColor = vec4(vec3(1.0, 0.9, 0.7) * a * 1.4, 1.0);
}
`

// ---------------- the statue, drawn as flowing spell lines ----------------

export const statueVert = /* glsl */ `
attribute vec4 color;     // r = baked AO, g = baked cavity
uniform float uScale;
varying vec3 vP;           // model space, in scene units: the lines stay on the body as it turns
varying vec3 vWp;
varying vec3 vN;
varying vec2 vC;
void main() {
  vP = position * uScale;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWp = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vC = color.rg;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

export const statueFrag = /* glsl */ `
uniform float uTime;
uniform float uBuild;      // 0..1: the figure is woven from the lotus upward
uniform float uHeight;
uniform vec3 uGold;
uniform vec3 uJade;
varying vec3 vP;
varying vec3 vWp;
varying vec3 vN;
varying vec2 vC;
${noise}

// a line of constant on-screen width along the integer level sets of f
float lineAA(float f, float px) {
  float w = fwidth(f);
  float d = abs(fract(f + 0.5) - 0.5) / max(w, 1e-5);
  float l = 1.0 - smoothstep(px * 0.5, px * 0.5 + 1.0, d);
  return l * (1.0 - smoothstep(0.25, 0.45, w));   // lines closer than a couple of pixels fade out
}

void main() {
  vec3 n = normalize(vN);
  if (!gl_FrontFacing) n = -n;
  vec3 V = normalize(cameraPosition - vWp);
  float fres = 1.0 - clamp(abs(dot(n, V)), 0.0, 1.0);
  float ao = vC.r;
  float cav = vC.g;
  float t = uTime;

  // woven from the bottom up: a bright seam travels over the body
  float front = uBuild * (uHeight + 0.35) - 0.2;
  float above = vP.y + (noise3(vP * 7.0) - 0.5) * 0.16 - front;
  if (above > 0.0) discard;
  float seam = 1.0 - smoothstep(0.0, 0.09, -above);

  // body: a dark jade glass, slightly lit by its own light
  vec3 col = vec3(0.006, 0.018, 0.016) * (0.4 + ao);
  col += uJade * pow(fres, 2.6) * 0.35;

  // 1. contour rings climbing the body, warped so they ripple over the folds
  float f1 = vP.y * 26.0 + fbm3(vP * 2.4 + vec3(0.0, -t * 0.08, 0.0)) * 3.5 - t * 0.7;
  float l1 = lineAA(f1, 1.1);
  float ang = atan(vP.x, vP.z);
  float pulse = smoothstep(0.6, 1.0, sin(ang * 3.0 - t * 1.9 + floor(f1) * 1.7) * 0.5 + 0.5);
  col += uGold * l1 * (0.14 + 1.5 * pulse) * (0.45 + 0.55 * ao);

  // 2. streams: level lines of a drifting noise field, always rearranging
  float f2 = fbm3(vP * 3.0 + vec3(t * 0.05, -t * 0.22, t * 0.09)) * 13.0;
  float l2 = lineAA(f2, 1.0);
  col += mix(uJade, uGold, 0.25) * l2 * 0.5 * (0.5 + 0.5 * ao);

  // 3. the folds of the robe and the features of the face, glowing steadily
  float fold = smoothstep(0.6, 0.82, cav);
  col += uGold * fold * (0.55 + 0.3 * sin(t * 1.5 + vP.y * 24.0));
  // deep hollows stay dark so the form still reads
  col *= mix(0.35, 1.0, smoothstep(0.25, 0.75, ao));

  // rim of light
  col += uGold * pow(fres, 5.0) * 0.5;
  // the weaving seam
  col += vec3(1.0, 0.86, 0.6) * seam * 5.0;
  gl_FragColor = vec4(col, 1.0);
}
`

// ---------------- the halo: a turning wheel of mantra behind the head ----------------

export const haloVert = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

export const haloFrag = /* glsl */ `
uniform sampler2D uTex;
uniform float uTime;
uniform float uOn;
uniform vec3 uGold;
uniform vec3 uJade;
varying vec2 vUv;
vec2 rot(vec2 p, float a) { return mat2(cos(a), -sin(a), sin(a), cos(a)) * p; }
void main() {
  vec2 p = vUv - 0.5;
  float r = length(p) * 2.0;
  float wheel = texture2D(uTex, rot(p, uTime * 0.07) + 0.5).r;
  float rays = texture2D(uTex, rot(p, -uTime * 0.025) + 0.5).g;
  // the rays grow outward as the halo appears, and shimmer as light runs out along them
  rays *= smoothstep(uOn * 1.15, uOn * 1.15 - 0.12, r);
  rays *= 0.55 + 0.45 * sin(r * 22.0 - uTime * 3.0);
  // a soft disc of light behind the head
  float disc = (1.0 - smoothstep(0.0, 0.45, r)) * 0.22;
  vec3 col = uGold * (wheel * 1.25 + rays * 0.7) + mix(uGold, uJade, 0.3) * disc * 0.6;
  gl_FragColor = vec4(col * uOn, 1.0);
}
`

// ---------------- glyphs that rise out of the leaves ----------------

export const glyphVert = /* glsl */ `
attribute vec3 aPos;
attribute vec4 aData;     // start time, glyph cell, seed, size
uniform float uTime;
varying vec2 vUv;
varying float vA;
varying float vHot;
const float LIFE = 6.5;
void main() {
  float age = uTime - aData.x;
  float k = age / LIFE;
  vA = smoothstep(0.0, 0.06, k) * (1.0 - smoothstep(0.5, 1.0, k)) * step(0.0, age) * step(age, LIFE);
  vHot = 1.0 - smoothstep(0.0, 0.2, k);   // white-hot as it leaves the leaf
  // straight up, with a faint sway
  vec3 c = aPos + vec3(sin(age * 0.9 + aData.z * 6.0) * 0.05, age * 0.32 + age * age * 0.025, 0.0);
  float s = aData.w * (0.55 + 0.45 * smoothstep(0.0, 0.12, k));
  vec4 mv = viewMatrix * vec4(c, 1.0);
  mv.xy += position.xy * s * vec2(0.62, 1.0);   // narrower than the atlas cell: tall, slender syllables
  vec2 cell = vec2(mod(aData.y, 4.0), floor(aData.y / 4.0));
  vUv = (uv + cell) * 0.25;
  gl_Position = projectionMatrix * mv;
}
`

export const glyphFrag = /* glsl */ `
uniform sampler2D uTex;
uniform vec3 uGold;
varying vec2 vUv;
varying float vA;
varying float vHot;
void main() {
  float g = texture2D(uTex, vUv).r;
  vec3 col = mix(uGold, vec3(1.0, 0.95, 0.8), pow(g, 3.0) * 0.5 + vHot * 0.4) * g * vA * 1.3;
  gl_FragColor = vec4(col, 1.0);
}
`
