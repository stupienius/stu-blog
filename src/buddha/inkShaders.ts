// GLSL for the ink-painting Buddha.
//
// Pass 1 (geometry): renders the model into two targets
//   gGeo  = view-space normal (xyz, packed 0..1) + linear depth (w)
//   gTone = ink tone (r, 0 dark .. 1 light), baked AO (g), baked cavity (b), coverage (a)
// Pass 2 (composite): paints rice paper, a gold halo, layered ink washes and
// brush outlines from those buffers.

export const geoVert = /* glsl */ `
precision highp float;
uniform mat4 modelMatrix;
uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform mat3 normalMatrix;
in vec3 position;
in vec3 normal;
in vec4 color;
out vec3 vViewNormal;
out vec3 vObjNormal;
out vec4 vColor;
out float vViewZ;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vViewZ = mv.z;
  vViewNormal = normalize(normalMatrix * normal);
  vObjNormal = normal;
  vColor = color;
  gl_Position = projectionMatrix * mv;
}
`

export const geoFrag = /* glsl */ `
precision highp float;
uniform vec3 uLight;     // object space, so the shading turns with the statue and stays "painted on"
uniform float uNear;
uniform float uFar;
in vec3 vViewNormal;
in vec3 vObjNormal;
in vec4 vColor;
in float vViewZ;
layout(location = 0) out vec4 gGeo;
layout(location = 1) out vec4 gTone;
void main() {
  vec3 n = normalize(vViewNormal);
  vec3 on = normalize(vObjNormal);
  if (!gl_FrontFacing) { n = -n; on = -on; }
  float ao = vColor.r;
  float cav = vColor.g;
  float lam = dot(on, uLight) * 0.5 + 0.5;
  float facing = clamp(n.z, 0.0, 1.0);
  float tone = mix(0.35, 1.0, ao) * mix(0.48, 1.0, lam) * mix(0.72, 1.0, smoothstep(0.05, 0.55, facing));
  float depth = clamp((-vViewZ - uNear) / (uFar - uNear), 0.0, 1.0);
  gGeo = vec4(n * 0.5 + 0.5, depth);
  gTone = vec4(tone, ao, cav, 1.0);
}
`

export const quadVert = /* glsl */ `
precision highp float;
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`

export const compositeFrag = /* glsl */ `
precision highp float;
uniform sampler2D tGeo;
uniform sampler2D tTone;
uniform vec2 uRes;        // drawing-buffer pixels
uniform float uPx;        // device pixel ratio, scales brush widths
uniform float uReveal;    // 0..1 intro: ink soaking into the paper
uniform vec2 uHalo;       // head centre (0..1 uv): sets the face area
uniform vec2 uHaloDisk;   // centre of the gold disk (0..1 uv)
uniform float uHaloR;     // halo radius as a fraction of the viewport height
uniform vec2 uNose;       // nose tip (0..1 uv)
uniform float uNoseR;     // reach of "keep the sides of the nose clean", fraction of the viewport height
uniform float uNostrilR;  // reach of the extra nostril / philtrum shadow, same units
uniform float uNostrilShade; // strength of that shadow
uniform vec2 uMouth;      // centre of the lips (0..1 uv)
uniform float uMouthR;    // half-width of the mouth, fraction of the viewport height
uniform float uLipTop;    // upper lip height, in mouth half-widths
uniform float uLipBottom; // lower lip height, in mouth half-widths
uniform float uLipShade;  // strength of the grey wash on the lips
uniform int uOverlay;     // 1 = show the lip and nose areas in blue (dev tuning)
uniform vec3 uPaper;
uniform vec3 uInk;
uniform vec3 uGold;
uniform int uDebug;       // 1 = show normals, 2 = show tone / AO / cavity
out vec4 fragColor;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x),
             mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.1; a *= 0.5; }
  return v;
}

vec2 px(vec2 o) { return o / uRes; }

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 sp = vec2(uv.x * aspect, uv.y);        // square space, height = 1

  // ---------- rice paper ----------
  // paper fibres: short, mixed directions (a strong single direction reads as streaks)
  float fib = fbm(sp * vec2(26.0, 34.0)) * 0.5 + fbm(sp * vec2(48.0, 20.0) + 4.0) * 0.5;
  float cloud = fbm(sp * 2.2);
  float grain = hash(gl_FragCoord.xy);
  vec3 col = uPaper * (0.955 + 0.035 * cloud + 0.02 * fib) - 0.012 * grain;

  // ---------- gold halo behind the head ----------
  vec2 hd = vec2((uv.x - uHalo.x) * aspect, uv.y - uHalo.y);
  float r = length(hd);
  float mott = fbm(sp * 7.0 + 3.0);
  // the halo is drawn larger than uHaloR (which also sets the size of the face area), about its own centre
  float hR = uHaloR * 1.45;
  vec2 hdd = vec2((uv.x - uHaloDisk.x) * aspect, uv.y - uHaloDisk.y);
  float rD = length(hdd);
  float disk = smoothstep(hR, hR - 0.004, rD + (mott - 0.5) * 0.012);
  float washA = disk * (0.30 + 0.22 * smoothstep(0.35, 0.8, mott)) * (1.0 - 0.35 * smoothstep(0.0, hR, rD));
  // a soft glow spilling a little past the rim
  float glow = (1.0 - smoothstep(hR * 0.95, hR * 1.35, rD)) * (1.0 - disk) * 0.18;
  float ring = smoothstep(0.003, 0.0, abs(rD - hR * 1.03)) * smoothstep(0.25, 0.55, fbm(sp * 18.0));
  float halo = (washA + glow + ring * 0.85) * uReveal;
  vec3 haloCol = mix(uGold, vec3(1.0, 0.85, 0.45), 0.4 * disk);   // brighter, warmer gold inside the disk
  // the face is drawn with the fine pen instead of the brush
  // stretched downward so the hand-over to the brush happens on the chest, not across the neck
  float rf = length(vec2(hd.x, hd.y < 0.0 ? hd.y * 0.72 : hd.y));
  float faceW = 1.0 - smoothstep(uHaloR * 0.9, uHaloR * 1.35, rf);
  col = mix(col, haloCol, clamp(halo, 0.0, 1.0));
  // the same painting with the paper left out (premultiplied): what other page layers show through
  float hA = clamp(halo, 0.0, 1.0);
  vec4 lay = vec4(haloCol * hA, hA);

  // ---------- ink ----------
  float lowN = fbm(sp * 3.5);
  float midN = fbm(sp * 14.0);

  // ragged, bled coverage: sample the mask with a small noisy offset
  vec2 bleed = (vec2(fbm(sp * 9.0), fbm(sp * 9.0 + 5.2)) - 0.5) * 5.0 * uPx;
  vec4 geoC = texture(tGeo, uv);
  vec4 toneC = texture(tTone, uv);

  // Face lighting, after the reference drawing: light from above and in front, so shade falls on
  // surfaces that face down (nostrils, philtrum, under the lip and chin), not on the sides of the nose.
  vec3 nV = geoC.xyz * 2.0 - 1.0;
  vec3 nB = nV;   // large-scale facing: averages small features such as the nose away
  if (faceW > 0.0) {
    float rad = 0.22 * uHaloR * uRes.y;   // about the width of the nose
    vec3 acc = nV;
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 0.5236;
      vec2 o = vec2(cos(a), sin(a)) * rad;
      acc += (texture(tGeo, uv + px(o)).xyz * 2.0 - 1.0) * texture(tTone, uv + px(o)).a;
    }
    nB = normalize(acc);
  }
  // The face itself is bowed, so "facing down" is judged against the face around it:
  // the underside of the nose and lip point further down than the face plane does.
  // Large surfaces that face steeply down (under the chin) count on their own.
  float under = max(smoothstep(0.12, 0.45, nB.y - nV.y), smoothstep(-0.65, -0.95, nV.y));
  // a small feature turned sideways (the flanks of the nose) that is not also facing down
  vec2 nd2 = vec2((uv.x - uNose.x) * aspect, (uv.y - uNose.y) * 0.8);   // a little taller than wide
  float nearNose = 1.0 - smoothstep(uNoseR * 0.7, uNoseR, length(nd2));
  float nearNostril = 1.0 - smoothstep(uNostrilR * 0.7, uNostrilR, length(nd2));
  float noseSide = smoothstep(0.10, 0.30, abs(nV.x - nB.x)) * (1.0 - under) * nearNose;
  float mask = texture(tTone, uv + px(bleed)).a;

  // soft wash: blur the tone, jittered so the edges of each wash are irregular
  float tSum = 0.0, wSum = 0.0, cavSum = 0.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.39996 + midN * 6.2831;
    float rr = (1.5 + 3.5 * fract(float(i) * 0.618)) * uPx;
    vec4 s = texture(tTone, uv + px(vec2(cos(a), sin(a)) * rr + bleed * 0.5));
    tSum += s.r * s.a; cavSum += s.b * s.a; wSum += s.a;
  }
  float t = wSum > 0.0 ? tSum / wSum : 1.0;
  float cav = wSum > 0.0 ? cavSum / wSum : 0.5;

  float j = (lowN - 0.5) * 0.10;
  float density = 0.0;
  density += 0.035 * mask;                                                 // barely-there base wash
  density += 0.13 * mask * smoothstep(0.74 + j, 0.66 + j, t);             // light ink on the shaded side
  density += 0.18 * mask * smoothstep(0.56 + j, 0.48 + j, t);             // middle ink
  density += 0.28 * mask * smoothstep(0.38 + j, 0.30 + j, t);             // dark ink, deepest hollows
  density += 0.30 * mask * smoothstep(0.62, 0.80, cav) * (0.6 + 0.4 * midN); // folds pooling ink

  // the face is modelled with a soft, continuous wash instead of stepped washes:
  // light on the forehead, nose bridge, cheekbones and chin, shade gathering toward the sides,
  // under the brows, beside the nose, under the lip and below the chin
  float turn = 1.0 - smoothstep(0.15, 0.88, nB.z);             // large forms turning away: cheeks, jaw, temples
  float aoSoft = (1.0 - smoothstep(0.62, 0.95, toneC.g)) * (1.0 - 0.75 * noseSide); // eye sockets, philtrum
  float faceSoft = 0.42 * pow(under, 1.3)                       // nostrils, philtrum, under the lip and chin
                 + 0.26 * turn * turn
                 + 0.14 * aoSoft
                 + nearNostril * uNostrilShade * (0.30 * under + 0.20 * aoSoft); // the nose reads by its shadow: nostrils, philtrum
  faceSoft = mask * min(faceSoft, 0.62);
  density = mix(density, faceSoft, faceW);

  // ---------- a grey wash on the lips ----------
  // drawn in mouth units: x = 1 at the corners, y measured from the lip seam
  float lipArea = 0.0;
  {
    vec2 m = vec2((uv.x - uMouth.x) * aspect, uv.y - uMouth.y) / max(uMouthR, 1e-5);
    float ax = abs(m.x);
    float y = m.y;                                            // y = 0 on the lip seam
    float span = sqrt(max(1.0 - ax * ax, 0.0));
    float bow = (0.07 * exp(-pow((ax - 0.30) / 0.16, 2.0)) - 0.06 * exp(-pow(ax / 0.12, 2.0))) * (uLipTop / 0.3);
    float top = (uLipTop + bow) * pow(span, 1.1);             // upper lip: thin, with a cupid's bow
    float bot = -uLipBottom * pow(span, 0.9);                 // lower lip: fuller, tapering into the corners
    float soft = 0.10 + 0.08 * (fbm(sp * 120.0) - 0.5);       // ragged, bled edge
    float lip = smoothstep(-soft, soft, top - y) * smoothstep(-soft, soft, y - bot)
              * (1.0 - smoothstep(0.88, 1.05, ax));
    // upper lip faces down so it is a touch darker; the lower lip keeps a soft light in the middle
    float lowerShade = 0.17 - 0.06 * exp(-pow(m.x / 0.4, 2.0) - pow((y + uLipBottom * 0.5) / 0.15, 2.0));
    float shade = mix(lowerShade, 0.24, smoothstep(-0.10, 0.10, y)) * (uLipShade / 0.24);
    density += lip * shade * mask * faceW * (1.0 - density);
    lipArea = lip;
  }

  // ---------- brush outlines ----------
  float w = (0.9 + 1.4 * smoothstep(0.25, 0.8, lowN)) * uPx;              // swelling / thinning stroke
  vec3 nC = geoC.xyz * 2.0 - 1.0;
  float mC = toneC.a;
  float sil = 0.0, inner = 0.0;
  for (int i = 0; i < 4; i++) {
    float a = float(i) * 0.785398;
    vec2 o = vec2(cos(a), sin(a)) * w;
    vec4 g1 = texture(tGeo, uv + px(o));
    vec4 g2 = texture(tGeo, uv - px(o));
    float m1 = texture(tTone, uv + px(o)).a;
    float m2 = texture(tTone, uv - px(o)).a;
    float both = mC * m1 * m2;
    // second difference: a steep but flat surface cancels out, a real step does not
    float lap = abs(g1.w + g2.w - 2.0 * geoC.w);
    float nd = max(1.0 - dot(nC, g1.xyz * 2.0 - 1.0), 1.0 - dot(nC, g2.xyz * 2.0 - 1.0));
    sil = max(sil, max(abs(mC - m1), abs(mC - m2)));                       // silhouette
    inner = max(inner, both * smoothstep(0.003, 0.012, lap));              // overlaps (sleeve over lap, chin over neck)
    inner = max(inner, both * smoothstep(0.08, 0.34, nd));                 // creases: eyes, lips, folds
  }
  // fine fold lines straight from the baked cavity
  inner = max(inner, mC * 0.8 * smoothstep(0.66, 0.84, toneC.b));
  float edge = max(sil, inner * 0.85 * (1.0 - 0.85 * faceW));
  // dry brush: break the stroke where the bristles skip
  float dry = smoothstep(0.30, 0.55, fbm(sp * 40.0 + lowN * 4.0));
  float line = edge * mix(0.45, 1.0, dry);
  density = max(density, line * 0.92);

  // ---------- fine-liner detail on the face ----------
  // brows, eyelids, nose bridge, lips, chin: subtle turns the main brush is too coarse to catch
  if (faceW > 0.0 && mC > 0.0) {
    float fw = 0.75 * uPx;
    float fine = 0.0;
    for (int i = 0; i < 4; i++) {
      float a = float(i) * 0.785398;
      vec2 o = vec2(cos(a), sin(a)) * fw;
      vec4 g1 = texture(tGeo, uv + px(o));
      vec4 g2 = texture(tGeo, uv - px(o));
      float both = mC * texture(tTone, uv + px(o)).a * texture(tTone, uv - px(o)).a;
      float nd = max(1.0 - dot(nC, g1.xyz * 2.0 - 1.0), 1.0 - dot(nC, g2.xyz * 2.0 - 1.0));
      float lap = abs(g1.w + g2.w - 2.0 * geoC.w);
      fine = max(fine, both * smoothstep(0.010, 0.050, nd) * (1.0 - noseSide));
      fine = max(fine, both * smoothstep(0.0006, 0.003, lap));
    }
    // valleys: eyelid seams, lip line, nostrils
    fine = max(fine, 0.7 * mC * smoothstep(0.62, 0.72, toneC.b));
    // form lines on smooth skin: where the surface turns away from the viewer by a set amount.
    // Catches gentle features the crease test misses: brow ridge, nose bridge, cheeks, chin.
    float nz = nC.z;
    float skin = mC * smoothstep(0.86, 0.95, toneC.g);
    float fwz = max(fwidth(nz), 1e-4);
    float iso = 1.0 - smoothstep(0.0, 1.3 * fwz, abs(nz - 0.68));
    // a contour line breaks off where it would run long and straight across a flat plane
    iso *= smoothstep(0.004, 0.02, fwz);
    fine = max(fine, 0.4 * iso * skin * (1.0 - noseSide));
    // the pen skips a little, but far less than the brush
    fine *= mix(0.7, 1.0, smoothstep(0.3, 0.6, fbm(sp * 90.0)));
    // laid over the shading rather than competing with it, so eyes and lips stay crisp
    density += fine * faceW * 0.55 * (1.0 - density);
  }

  // ink settles into the paper fibres
  density *= 0.92 + 0.12 * fib + 0.06 * (grain - 0.5);

  // intro: ink soaks outward from the figure's heart
  float reveal = smoothstep(uReveal * 1.25 - 0.25, uReveal * 1.25, (length(hd) * 0.9 + lowN * 0.35) * 0.9);
  density *= 1.0 - reveal;

  col = mix(col, uInk, clamp(density, 0.0, 1.0));
  // the statue keeps its own paper, which soaks in with the ink so it never shows as a blank cut-out
  float body = mC * (1.0 - reveal);
  vec3 paperCol = uPaper * (0.955 + 0.035 * cloud + 0.02 * fib) - 0.012 * grain;
  lay = vec4(paperCol * body, body) * (1.0 - lay.a) + lay;   // halo over the statue's paper
  float dA = clamp(density, 0.0, 1.0);
  lay = vec4(uInk * dA, dA) + lay * (1.0 - dA);

  // ---------- gold leaf flecks ----------
  vec2 cell = floor(sp * 46.0);
  float h = hash(cell);
  vec2 f = fract(sp * 46.0) - (0.25 + 0.5 * vec2(hash(cell + 3.1), hash(cell + 7.7)));
  float nearHalo = 1.0 - smoothstep(hR * 0.8, hR * 2.0, rD);
  float fleck = step(0.985 - 0.03 * nearHalo, h) * smoothstep(0.09, 0.02, length(f * vec2(1.0, 1.6)) + noise(sp * 300.0) * 0.05);
  float fA = clamp(fleck * 0.85 * uReveal * (1.0 - density * 0.8), 0.0, 1.0);
  col = mix(col, uGold * (0.85 + 0.3 * hash(cell + 1.3)), fA);
  lay = vec4(uGold * (0.85 + 0.3 * hash(cell + 1.3)) * fA, fA) + lay * (1.0 - fA);

  if (uDebug == 1) col = geoC.xyz * toneC.a + vec3(geoC.w) * 0.0;
  if (uDebug == 2) col = toneC.rgb;
  if (uDebug == 3) col = vec3(toneC.r);
  if (uDebug == 4) col = vec3(toneC.g);
  if (uDebug == 5) col = vec3(toneC.b);
  if (uDebug == 7) col = mix(col, vec3(0.2, 0.4, 1.0), nearNose * 0.35);
  if (uOverlay == 1) {
    // lips: solid blue with a crisp outline; nose reach: a light-blue ring with its tip marked
    float edgeL = lipArea * (1.0 - lipArea) * 4.0;
    col = mix(col, vec3(0.15, 0.35, 1.0), lipArea * 0.45);
    col = mix(col, vec3(0.05, 0.15, 0.85), edgeL * 0.9);
    vec2 nq = vec2((uv.x - uNose.x) * aspect, uv.y - uNose.y);
    float ringN = 1.0 - smoothstep(0.0, 1.5 / uRes.y, abs(length(nq) - uNoseR));
    float ringS = 1.0 - smoothstep(0.0, 1.5 / uRes.y, abs(length(nq) - uNostrilR));
    float dotN = 1.0 - smoothstep(2.0 / uRes.y, 3.5 / uRes.y, length(nq));
    col = mix(col, vec3(0.3, 0.75, 1.0), max(ringN * 0.9, dotN));        // light blue: alae kept clean
    col = mix(col, vec3(0.55, 0.2, 0.9), ringS * 0.9);                   // purple: nostril shadow reach
  }
  if (uDebug == 6) col = vec3(under, 1.0 - smoothstep(0.15, 0.88, nB.z), max(noseSide, nearNose * 0.35)) * mC;
  // debug views stay opaque; the normal view leaves the empty paper transparent
  fragColor = (uDebug != 0 || uOverlay == 1) ? vec4(col, 1.0) : lay;
}
`
