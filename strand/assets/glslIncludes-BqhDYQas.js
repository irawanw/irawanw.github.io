var e=`// groundTables.glsl - the ground's CONSTANT per-layer tables, in ONE uniform buffer
// .
//
// Purpose: these 16 tables used to be 16 plain \`uniform\` arrays. three.js caches scalar
// and vector uniforms but NOT arrays (WebGLUniforms' PureArrayUniform flattens the value
// and calls gl.uniformNfv on every set), and the terrain draws ~55 CDLOD nodes with one
// material each, so every draw re-sent every table: the agreed CDP profile counted
// 518k of 553k array uploads (94%) as byte-identical repeats, about half the main thread
// at walk_path. A std140 uniform block is one GPU buffer: three re-uploads it at most
// once per frame (WebGLUniformsGroups.update gates on info.render.frame) and each draw
// only rebinds it, so the cost per draw goes from ~500 gl.uniformNfv calls to one.
// Inputs: \`render/materials/groundTables.ts\` packs the CPU buffers in THIS member order.
//   std140 rounds EVERY array element up to a 16-byte stride, so element i of ANY member
//   begins at byte 16*i and a float/vec2/vec3 element wastes the floats after its own -
//   the packer writes that padding (: packing the scalars tightly made
//   this block read its neighbours' bytes). \`refreshGroundTables()\` reruns the pack
//   whenever a source changes (materialLibrary.ts writes the scan means / variant pivots
//   when the texture array loads).
// Outputs: the member names below, in scope for the rest of the program from here on.
//   The block has no instance name on purpose: \`uMatTint[i]\` keeps working as before.
// Spaces: none - constants only, no world/view dependency, same in both stages.
// Invariants: include this chunk FIRST, before lib/splat.glsl and lib/ground.glsl: it
//   defines GROUND_LAYERS, which splat.glsl aliases to SPLAT_LAYERS, and a rule loop
//   must not reference a table the compiler has not declared yet. Member order and count
//   must equal groundTables.ts \`MEMBERS\` exactly - std140 offsets are positional, so a
//   reorder silently paints the ground with the wrong table.
// How to change safely: add the member to BOTH this block and MEMBERS in the same commit,
//   then run \`npm run check\` and boot once with \`?gpucheck=1\`. The test compares the block
//   text's member list and the 16-byte element stride with the packer's;
//   \`verifyGroundTablesPrograms\` compares the linked program's real UNIFORM_OFFSET /
//   UNIFORM_ARRAY_STRIDE with the same model. Both are needed: a wrong offset compiles
//   fine and only looks wrong on screen.
//
// Member meanings (unchanged from the old declarations; the headers of lib/splat.glsl and
// lib/ground.glsl still document the rules that read them):
//   uMatLo / uMatHi        band low/high bounds: x slope deg, y height m, z moisture, w curvature
//   uMatSoftLo / uMatHi    the softness each side ACTUALLY gets (0 = open there)
//   uMatForestMin/Soft     the canopy band a layer wants, and its softness
//   uMatPrefer             preference multiplier from SPLAT_V1.preference
//   uMatTile               metres per tile: x meso (detail), y far (macro)
//   uMatTint               linear albedo multiplier
//   uMatHBlend             per-layer height-blend contrast
//   uMatAvgCol             the layer's MEAN linear albedo rgb, mean AO in a
//   uMatAvgRough           the layer's mean roughness
//   uGrassDensityByLayer   the grass kind's density per RULE layer (0 on scree/sea)
//   uMatVar                per-rule-layer scan table: first variant slice, scan count
//   uMatVarGain/Bias       per ARRAY slice, the pivot onto the base layer's mean
//                          (config/materialVariants.ts MAT_SLICE_MAX == 27 here)

// GROUND_LAYERS is the ONLY literal layer count in the GLSL: lib/splat.glsl aliases
// SPLAT_LAYERS to it, so the tables and the rule loops cannot disagree about how many
// rows exist. MAT_SLICE_MAX in config/materialVariants.ts is the CPU twin of
// GROUND_SLICES; groundTables.test.ts pins both against MATERIALS_V1.length.
// R3 CP3.1: 11 rule layers = the 8 live rows + the 3 REAL-only rows (meadow_thatch,
// forest_litter, scree); 27 slices = those 11 + the 13 variant scans, 3 slots spare. The
// three extra rows cost 16 bytes a member in every layer-sized member and 3 more unrolled
// bands in the rule loop - and in LIVE mode they cannot win, because splatTable.ts
// encodes their uMatPrefer entry as 0 while \`!realOn()\`.
#define GROUND_LAYERS 11
#define GROUND_SLICES 27

layout(std140) uniform GroundTables {
  vec4 uMatLo[GROUND_LAYERS];
  vec4 uMatHi[GROUND_LAYERS];
  vec4 uMatSoftLo[GROUND_LAYERS];
  vec4 uMatSoftHi[GROUND_LAYERS];
  float uMatForestMin[GROUND_LAYERS];
  float uMatForestSoft[GROUND_LAYERS];
  float uMatPrefer[GROUND_LAYERS];
  vec2 uMatTile[GROUND_LAYERS];
  vec3 uMatTint[GROUND_LAYERS];
  float uMatHBlend[GROUND_LAYERS];
  vec4 uMatAvgCol[GROUND_LAYERS];
  float uMatAvgRough[GROUND_LAYERS];
  float uGrassDensityByLayer[GROUND_LAYERS];
  vec2 uMatVar[GROUND_LAYERS];
  // (slice, min strip cover): the walked strip's own scanned ground. Inside the strip this
  // layer samples that array slice instead of its variant pick; (0, .) = no override, which
  // is every live pixel. Packed by config/materialVariants.trailScanTable.
  vec2 uMatTrailScan[GROUND_LAYERS];
  vec3 uMatVarGain[GROUND_SLICES];
  vec3 uMatVarBias[GROUND_SLICES];
};
`,t=`// horizonBake.frag.glsl - one texel of the horizon map: the tangent of the
// highest skyline in four azimuths, written by render/shadow/horizonBake.ts.
// Purpose: mountains that stand between the sun and a valley are a property of
// the terrain, not of the frame, so the answer is baked once at boot from the
// DEM instead of ray-marched per pixel. Two passes (uDirBase 0 and 4) keep the
// eight dirs inside one vec4 each; lib/horizon.glsl reads them back.
// Inputs: gl_FragCoord - the target pixel (texel space == target space, origin
// bottom-left, which is also texture() uv space); uDem - R32F metres, the DEM's
// level-0 grid; uWorldSize - the metres the target spans (the world square);
// uDemSpan - the metres the DEM grid spans (n * cellM, NOT worldSize: they are
// 1.5 % apart and using the wrong one slides the skyline); uDirBase - 0 or 4;
// uSteps (count), uFirstM/uGrowth/uMaxM - the ray-march schedule; uLift - the
// eye height added to the local ground; uTargetPx - the target size in pixels.
// Outputs: outColor.rgb(a) = clamp(tan(horizon) / 4, 0, 1) for uDirBase + 0..3,
// i.e. a 4.0 tangent (76 deg) saturates the byte. The /4 scale is mirrored in
// lib/horizon.glsl's * 4.0 - change both.
// Invariants: the march starts AT the eye (r = uFirstM) and never samples behind
// itself, so a texel is a function of its own (x, z) alone - no neighbour reads,
// which is why one pass per four dirs is enough and the bake is deterministic.
// How to change safely: RawShaderMaterial gets NO three prefix - keep the
// explicit precision lines and \`texture()\` (ES3). The step loop is bounded by
// the constant 64 because GLSL needs a static bound; uSteps is the real limit.
precision highp float;
precision highp int;

uniform sampler2D uDem;
uniform float uWorldSize;
uniform float uDemSpan;
uniform float uTargetPx;
uniform int uDirBase;
uniform float uSteps;
uniform float uFirstM;
uniform float uGrowth;
uniform float uMaxM;
uniform float uLift;

layout(location = 0) out vec4 outColor;

/** Metres above sea level at world (x, z): the DEM texel grid is texel-centred
 * (texel i covers -half + (i + 0.5) * cell), which is exactly what a LinearFilter
 * uv of x / span + 0.5 lands on. Clamp-to-edge outside the window. */
float demM(vec2 xz) {
  return texture(uDem, xz / uDemSpan + 0.5).r;
}

/** tan(elevation) of the skyline seen from \`xz\` toward azimuth \`az\` (0 = north
 * (-Z), clockwise, the camera yaw convention). */
float horizonTan(vec2 xz, float az) {
  vec2 dir = vec2(sin(az), -cos(az));
  float h0 = demM(xz) + uLift;
  float best = 0.0;
  float r = uFirstM;
  for (int k = 0; k < 64; k++) {
    if (float(k) >= uSteps || r > uMaxM) break;
    best = max(best, (demM(xz + dir * r) - h0) / r);
    r *= uGrowth;
  }
  return best;
}

void main() {
  vec2 uv = gl_FragCoord.xy / uTargetPx;
  vec2 xz = (uv - 0.5) * uWorldSize;
  // Four explicit components, not a loop writing outColor[j]: glslang's ES
  // profile refuses a variable index into a fragment output ("variable indexing
  // fragment shader output array"), even though the ES spec allows it.
  float b = float(uDirBase);
  outColor = vec4(
    clamp(horizonTan(xz, b * 0.7853982) / 4.0, 0.0, 1.0),
    clamp(horizonTan(xz, (b + 1.0) * 0.7853982) / 4.0, 0.0, 1.0),
    clamp(horizonTan(xz, (b + 2.0) * 0.7853982) / 4.0, 0.0, 1.0),
    clamp(horizonTan(xz, (b + 3.0) * 0.7853982) / 4.0, 0.0, 1.0));
}
`,n=`// macroBake.vert.glsl - the full-screen triangle for the macro-field bake.
// Purpose: cover the bake target once so macroBake.frag.glsl evaluates the macro
// field at every texel centre. No varyings: the fragment works from gl_FragCoord.
// Inputs: \`position\` - the NDC triangle (-1..3).
// Outputs: gl_Position in the target's NDC.
// Invariants: the triangle is drawn with depthTest off and frustumCulled off; the
// target's texel grid IS the world grid (see uMacroBake in the fragment).
// How to change safely: keep the triangle covering [-1,1] exactly; any shrink
// leaves stale texels in the bake.
precision highp float;
in vec3 position;

void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`,r=`// bladeStripBake.frag.glsl - CP2.3 R2: the blade's albedo strip, baked once at boot.
// Purpose: draw the surface detail ONE real blade carries - a lighter midrib down the
//   middle, a few darker veins either side of it, per-column speckle, and two MASKS:
//   a browned tip and a yellowed root. The blade pass then reads this with a single
//   fetch (CP2.4) instead of growing noise in the fragment shader: the detail is
//   texture bandwidth, not ALU, and it is the SAME detail on every blade only in
//   SHAPE - each blade maps it with its own hash, so nothing repeats on screen.
// Inputs: vUv - u ALONG the blade (0 = root, 1 = tip), v ACROSS (0..1).
//   uRib = (midrib half-width in v, midrib light gain), uVein = (vein count,
//   vein dark gain, vein half-width), uTip = (browning start u, raggedness, yellow
//   root end u), uSpeckle = column luminance amplitude, uSeed = the bake seed.
// Outputs: R = luminance multiplier HALVED (see the encode below), G = the browned-tip
//   mask, B = the yellow-root mask. A = 1.
// Invariants: no runtime noise and no world data - the same 256x32 tile every boot
//   (uSeed comes from core/rng, so a golden diff never sees the bake move); the R
//   channel is at its identity and both masks 0 where a feature is switched off, so
//   the OFF arm's stand-in texel (0.5, 0, 0, 1) is the exact identity; the midrib and
//   the veins are GAINS around 1, never colours - the strip must not be able to change
//   the sward's hue, only its value (the G/R gate lives in CP2.4).
// The gain encode: the target is RGBA8, so a raw multiplier would clamp at 1.0 and a
//   midrib LIGHTER than the blade (config \`midribLight\` 1.12) would bake as 1.0 - a
//   rib that cannot be bright. R therefore stores \`lum * 0.5\` (range 0..2 gains) and
//   CP2.4 decodes with \`* 2.0\`. The constant lives in render/grass/bladeStripBake.ts
//   as STRIP_GAIN_ENCODE and a test ties the three places together.
// How to change safely: the loop bound 8 is the vein-count ceiling, so keep it >=
//   config's \`veins\`; \`h1\` is a BAKE-time hash only (never call it per frame, and
//   never from the blade shader - the runtime must stay noise-free); keep the three
//   channels' meaning, because CP2.4 multiplies R and mixes with the two masks.
// Technique: procedural leaf texturing (midrib + parallel veins) - the veins are
//   evenly spaced in v from the midrib outward, which is how monocot leaves run.
precision highp float;

uniform vec4 uRib;
uniform vec4 uVein;
uniform vec4 uTip;
uniform float uSpeckle;
uniform float uSeed;
varying vec2 vUv;

float h1(float x) { return fract(sin(x * 127.1 + uSeed) * 43758.5453); } // bake-time hash only

void main() {
  float u = vUv.x, v = vUv.y, lum = 1.0;
  lum *= mix(1.0, uRib.y, 1.0 - smoothstep(0.0, uRib.x, abs(v - 0.5))); // midrib lighter
  for (int i = 1; i <= 8; i++) {
    if (float(i) > uVein.x) break;
    float vp = 0.5 + (float(i) / (uVein.x + 1.0)) * (v < 0.5 ? -0.5 : 0.5) * 0.9;
    lum *= mix(1.0, uVein.y, 1.0 - smoothstep(0.0, uVein.z, abs(v - vp))); // veins darker
  }
  lum *= 1.0 + (h1(floor(u * 256.0)) - 0.5) * uSpeckle; // per-column speckle
  float rag = (h1(floor(v * 32.0) + 7.0) - 0.5) * uTip.y;
  float tip = smoothstep(uTip.x + rag, 1.0, u); // browned tip mask
  float root = 1.0 - smoothstep(0.0, uTip.z, u); // yellow root mask
  // R is halved: an 8-bit target clamps at 1.0 and the midrib's gain is above 1.
  gl_FragColor = vec4(lum * 0.5, tip, root, 1.0);
}
`,i=`// bladeStripBake.vert.glsl - the vertex stage of the CP2.3 boot bake.
// Purpose: put one quad over the whole 256x32 strip target so the fragment stage
//   writes every texel exactly once, before the first frame is ever drawn.
// Inputs: \`position\` - a PlaneGeometry(2,2), so xy is already NDC; \`uv\` - 0..1 with
//   v up, which is the strip texture's own space (u along the blade, v across it).
// Outputs: gl_Position = position.xy unchanged; vUv = uv.
// Invariants: GLSL1, like its fragment stage (the bake is a plain ShaderMaterial,
//   NOT the post composite's GLSL3 program - reusing postFullscreen.vert.glsl here
//   failed to link and left the strip black, which is why this file exists); no
//   matrices on purpose, so the bake does not depend on a camera or a canvas size.
// How to change safely: keep the 1:1 texel mapping - the strip's columns are the
//   blade's length, so any resampling would blur the midrib and the veins. Keep the
//   attributes UNDECLARED: three injects \`position\` and \`uv\` into a ShaderMaterial,
//   and tools/glsl_check.mjs treats a file that declares \`attribute vec3 position\`
//   as a self-declaring GLSL3 stage, which \`attribute\` is not.
precision highp float;

varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`,a=`// bloomDown.frag.glsl - CP1.11b: halve the bloom chain, one level at a time.
// Purpose: 1/2 -> 1/4 -> 1/8 -> 1/16 -> 1/32. Each step widens the halo by two and
// costs a quarter of the pixels, which is what makes the glow soft instead of a
// bright rim. CP1.11 used a 2x2 box here; the box is why its halo was a SQUARE -
// a separable box down plus a narrow tent up is a box-shaped kernel around a point
// source. This is the 13-tap downsample of Jimenez et al., SIGGRAPH 2014 "Next
// Generation Graphics Techniques" (the Call of Duty / UE5 bloom chain), which
// reaches a wider footprint for the same number of passes.
// Inputs: uSrc - the level above (bloomPrefilter.frag.glsl's output, then this
// one's previous output); uTexel - 1 over the SOURCE size; vUv.
// Outputs: outColor - the weighted neighbourhood, one level down.
// Invariants:
// - The offsets are whole SOURCE texels (+-2 and +-1), so on a target twice the
//   size of the destination the taps cover a 5x5 box around the destination texel.
// - The weights sum to exactly 1: 0.125 + 4 * 0.03125 + 4 * 0.0625 + 4 * 0.125.
//   Anything else would brighten or dim the glow at every level, and the composite
//   divides by the level count, not by a running gain.
// - No threshold and no clamp here: the prefilter decided what glows and already
//   made every value finite. Re-thresholding a blurred level re-sharpens the level
//   it is supposed to be hiding.
// - RawShaderMaterial + GLSL3: explicit precision, explicit \`out\`, texture().
// How to change safely: adding a level means a smaller target and one more pass;
// keep the smallest edge above a handful of texels or the tent upsample starts
// sampling outside the level.

#include "post/bloomStage.glsl"

vec3 tap(vec2 o) { return texture(uSrc, vUv + o * uTexel).rgb; }

void main() {
  vec3 a = tap(vec2(-2, 2)), b = tap(vec2(0, 2)), c = tap(vec2(2, 2));
  vec3 d = tap(vec2(-2, 0)), e = tap(vec2(0, 0)), f = tap(vec2(2, 0));
  vec3 g = tap(vec2(-2, -2)), h = tap(vec2(0, -2)), i = tap(vec2(2, -2));
  vec3 j = tap(vec2(-1, 1)), k = tap(vec2(1, 1)), l = tap(vec2(-1, -1)), m = tap(vec2(1, -1));
  vec3 o = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 +
    (j + k + l + m) * 0.125;
  outColor = vec4(o, 1.0);
}
`,o=`// bloomPrefilter.frag.glsl - CP1.11 + CP1.11b: the first bloom stage, at half the scene.
// Purpose: throw away everything that is not bright, before anything is blurred,
// so the halo costs a fraction of a pixel of work and the ground cannot leak into
// it. Runs once per half-res texel, reading the linear scene target.
// Inputs: uSrc - the half-float scene target (linear, before the tone curve);
// uThreshold / uKnee - REAL_V1.post.bloom.threshold and .knee; uClamp -
// .clampLinear, the input ceiling; uTexel - 1 over the SOURCE (scene) size, so the
// box offsets are source texels; vUv.
// Outputs: outColor - the bright part of this neighbourhood, at 1/2 resolution.
// Invariants:
// - EACH tap goes through bloomSafe() BEFORE the knee: non-finite -> black, else
//   clamped to uClamp. The sun's linear value is past half-float range and CP1.11
//   shipped the disc black: Inf - t is Inf, the knee weight is Inf/Inf = NaN, and
//   NaN in outColor prints black. A clamp of Inf is uClamp, so no Inf enters the
//   knee and no NaN can leave it; the sun still blooms because uClamp is far above
//   the threshold. The clamp alone was NOT enough (CP1.11c): min() does not catch
//   NaN, and a NaN tap came out of min() as uClamp - a full-brightness tap that the
//   chain then smeared into a white disc at distance.
// - The four taps are averaged with Karis weights 1/(1+luma) (ADOPT_PETALWAKE 3 A),
//   here and only here: it is what stops a single bright pixel becoming a blob, and
//   on a uniform neighbourhood - the sun's disc - the weights cancel, so the halo
//   CP1.11b measured does not move.
// - The knee is applied to EACH of the four taps and the results averaged, not
//   to the average. Averaging first divides an isolated bright tip by up to four
//   and can drop it below the threshold: the tips are exactly what must glow.
// - The offsets are +-0.5 SOURCE texels, which is the 2x2 neighbourhood of one
//   destination texel: this is a box downsample, not a blur.
// - RawShaderMaterial + GLSL3: explicit precision, explicit \`out\`, texture().
// How to change safely: this pass costs 4 texture fetches at half res, the
// cheapest stage in the chain. Keep it linear-in/linear-out - the tone curve is
// still ahead, in the composite. Never move the clamp after the knee: by then the
// Inf is already inside the arithmetic and the disc goes black again.

#include "post/bloomStage.glsl"
#include "post/knee.glsl"

uniform float uThreshold;
uniform float uKnee;
uniform float uClamp;

/** A tap that is not a colour must never bloom: NaN/Inf go to black, everything
 * else is clamped into the chain's own range. \`min(NaN, uClamp)\` is NOT a guard -
 * on this driver it RETURNS uClamp, which is how a broken pixel became a full
 * brightness tap. CP1.11c. */
vec3 bloomSafe(vec3 c) {
  if (any(isnan(c)) || any(isinf(c))) return vec3(0.0);
  return min(max(c, vec3(0.0)), vec3(uClamp));
}

float bloomTapLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

void main() {
  vec2 o = uTexel * 0.5;
  vec3 t0 = bloomSafe(texture(uSrc, vUv + vec2(-o.x, -o.y)).rgb);
  vec3 t1 = bloomSafe(texture(uSrc, vUv + vec2(o.x, -o.y)).rgb);
  vec3 t2 = bloomSafe(texture(uSrc, vUv + vec2(-o.x, o.y)).rgb);
  vec3 t3 = bloomSafe(texture(uSrc, vUv + vec2(o.x, o.y)).rgb);
  // Karis weighting, THIS stage only (the one that reads the scene): each tap is
  // worth 1/(1+luma) of the average. Over the sun's disc all four weights are
  // equal, so the sum cancels and the halo of CP1.11b is bit-for-bit what it was;
  // over a lone firefly the bright tap's weight collapses (1/65 at the clamp)
  // while the dark neighbours keep theirs, so one bad pixel can no longer paint a
  // blob. Later levels blur an already-prefiltered buffer and keep the plain
  // weights - re-weighting them would dim the halo without guarding anything.
  float w0 = 1.0 / (1.0 + bloomTapLuma(t0));
  float w1 = 1.0 / (1.0 + bloomTapLuma(t1));
  float w2 = 1.0 / (1.0 + bloomTapLuma(t2));
  float w3 = 1.0 / (1.0 + bloomTapLuma(t3));
  vec3 c = bloomKnee(t0, uThreshold, uKnee) * w0 + bloomKnee(t1, uThreshold, uKnee) * w1 +
    bloomKnee(t2, uThreshold, uKnee) * w2 + bloomKnee(t3, uThreshold, uKnee) * w3;
  // w is in [1/(1+uClamp), 1] per tap, so the sum can never reach zero.
  outColor = vec4(c / (w0 + w1 + w2 + w3), 1.0);
}
`,s=`// bloomUp.frag.glsl - CP1.11: put a coarse level back into the finer one.
// Purpose: 1/8 -> 1/4 -> 1/2. The coarse level is what carries the wide, soft
// part of the halo; adding it back with a tent keeps that softness while the
// finer level keeps its own detail, which is what makes the result a glow rather
// than a blurred copy of the sun.
// Inputs: uSrc - the coarser level; uTexel - \`post.bloom.radius\` over the SOURCE
// (coarse) size, NOT the destination's: the tent is a filter on the coarse level,
// so its taps must step in coarse texels. At 1/destination they land half a coarse
// texel apart, the whole kernel stays inside one coarse texel, and the halo keeps
// the square shape of the down box (CP1.11's failure); vUv.
// Outputs: outColor - the tent-filtered coarse level, which the fixed-function
// blend ADDS to the finer level already in the target (AdditiveBlending on the
// material, so the target is never read while it is written).
// Invariants:
// - The kernel is [1 2 1; 2 4 2; 1 2 1] / 16: corners 1, edges 2, centre 4,
//   weights summing to 1. It is a filter, not a knob - changing a weight changes
//   the shape of every halo in the frame.
// - Additive, not overwrite: overwriting would throw the downsampled detail away
//   and leave the blocky 1/8 level visible at 1/2.
// - RawShaderMaterial + GLSL3: explicit precision, explicit \`out\`, texture().
// How to change safely: squares in a 3x crop of the halo mean \`uTexel\` is still
// 1/destination, or the chain runs fewer levels than \`post.bloom.levels\`, or this
// pass was skipped and the composite samples a level nobody tent-filtered.

#include "post/bloomStage.glsl"

void main() {
  vec3 corners = texture(uSrc, vUv + vec2(-uTexel.x, -uTexel.y)).rgb +
    texture(uSrc, vUv + vec2(uTexel.x, -uTexel.y)).rgb +
    texture(uSrc, vUv + vec2(-uTexel.x, uTexel.y)).rgb +
    texture(uSrc, vUv + vec2(uTexel.x, uTexel.y)).rgb;
  vec3 edges = texture(uSrc, vUv + vec2(-uTexel.x, 0.0)).rgb + texture(uSrc, vUv + vec2(uTexel.x, 0.0)).rgb +
    texture(uSrc, vUv + vec2(0.0, -uTexel.y)).rgb + texture(uSrc, vUv + vec2(0.0, uTexel.y)).rgb;
  vec3 centre = texture(uSrc, vUv).rgb;
  outColor = vec4((corners + edges * 2.0 + centre * 4.0) * (1.0 / 16.0), 1.0);
}
`,c=`/* bush.frag.glsl (V1a) - shade a shrub so it belongs to the sward it grows in:
 * the same key/ambient terms, the same wetness, the same cloud shade and the same
 * aerial perspective as shaders/scatter.frag.glsl and shaders/terrain.frag.glsl.
 * Spaces: world for lighting and fog, view depth for fog; vUv is the leaf card's
 *   own uv (mesh) or the atlas column's uv (CARD).
 * Uniforms:
 *   uLeaf   sampler2D  the ez-tree leaf alpha texture (sRGB: three uploads it as
 *                      SRGB8_ALPHA8, so the fetch is ALREADY linear here)
 *   uAtlas  sampler2D  the baked albedo+coverage atlas, LINEAR half-float (CARD)
 *   uBark   vec3       linear twig colour (the presets' bark tint)
 *   uDryMix float      cap on the field-driven straw share (paired with the vert)
 * plus the shared key/sky/fog/cloud/rain bundle declared by the lib chunks.
 * Outputs: linear HDR, fogged, then tone-mapped and encoded by the renderer's
 *   chunks, exactly like the rocks and the terrain.
 * Invariants:
 *   - the atlas holds ALBEDO and COVERAGE, never lit colour. Baking the sun into
 *     the card would freeze this frame's lighting on every shrub past R, and a
 *     sunset would light the mesh and not the card; the card is shaded here, from
 *     the live key, so the LOD crossfade cannot pop in colour either.
 *   - leaf cards and the cross are alpha-CUTOUT, never blended: instanced draws
 *     stay unsorted and depth-correct, and a dissolve (which IS a discard) composes
 *     with them. The threshold is mip-aware (lib/cutout.glsl): a hard 0.5 deletes a
 *     minified card whole, because the sprite's mip mean sits near 0.15.
 *   - \`gl_FrontFacing\` flips the normal: a double-sided leaf or the back of the
 *     cross otherwise shades as if the light came through the bush.
 * How to change safely: the key and the aerial perspective are the shared
 *   chunks \`vegKeyLight\`/\`vegAtmosphere\` (lib/vegLight.glsl, lib/atmosFog.glsl)
 *   - materials disagreeing about the sun is the "plant from another game"
 *   artifact, so a lighting change lands in the chunk, not in this file. */
#include "lib/vegFrag.glsl"

#ifdef CARD
uniform sampler2D uAtlas;
#else
uniform sampler2D uLeaf;
uniform vec3 uBark;
#endif
uniform float uDryMix;
uniform vec3 uStraw;

#ifndef CARD
varying float vLeaf;
#endif
#ifdef HERO
/* TB1: the hero terms (PBR bark, hue jitter, back-light) - compiled only by
 * the hero bush material (\`?hero=1\`, heroSystem.ts). Same chunk as the hero
 * tree, so the two hero plants cannot disagree about the sun. */
#include "lib/heroShade.glsl"
varying float vLeafHue;
#endif

void main() {
  // The dissolve first: a pixel that is not drawn must not pay for the fetches.
  dissolve(vKeep);

  vec3 albedo;
#ifdef CARD
  vec4 baked = texture2D(uAtlas, vUv);
  // Shared rule (lib/cutout.glsl): cut at the mip-aware floor, then undo what the
  // mip chain multiplied into rgb, or a distant shrub is a dark blob.
  if (baked.a < cutoutThreshold(uAtlas, vUv, 0.5)) discard;
  albedo = cutoutColour(baked.rgb, baked.a);
#else
  vec4 leaf = texture2D(uLeaf, vUv);
  // Only the LEAF cards are alpha-cutout. A twig's uv indexes the leaf atlas at
  // bark coordinates, where the map is mostly transparent: cutting on it discarded
  // the whole shrub, branches included (the V1a "nothing renders" bug).
  if (vLeaf > 0.5) {
    if (leaf.a < cutoutThreshold(uLeaf, vUv, 0.5)) discard;
  }
  // Twigs take the flat bark colour: they are a few millimetres wide, and a bark
  // map on 350 triangles of 1 m shrub is noise the eye cannot resolve.
  albedo = mix(uBark, cutoutColour(leaf.rgb, leaf.a), vLeaf);
#ifdef HERO
  // TB1: the hero shrub is the one shrub the eye resolves - real bark on the
  // twigs, sprite colour + per-leaf hue jitter on the leaves.
  if (vLeaf < 0.5) albedo = heroBarkAlbedo(vUv);
  else albedo = heroLeafGain(heroHueRot(albedo, vLeafHue * uHero.y));
#endif
#endif
  albedo *= vTint;
  albedo = mix(albedo, uStraw, vDry * uDryMix);

  vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  albedo = wetAlbedo(albedo, n.y);

  // The same three terms the terrain computes at this exact world point. A shrub
  // has no scanned AO, so the ambient is full and only the foliage's own density
  // dims it (0.9: a bush interior is shaded by the bush).
  vec3 key = vegKeyLight(vWorld.xz);
  vec3 viewDir = normalize(cameraPosition - vWorld);
  float ao = 0.9;
#ifdef HERO
  // TB1: the twigs take the bark map's AO and tangent detail (leaves keep the
  // shrub's density AO).
  float heroBark = 1.0 - step(0.5, vLeaf);
  if (heroBark > 0.5) {
    ao = heroBarkAO(vUv);
    n = heroBarkNormal(n, vUv, dFdx(vWorld), dFdy(vWorld));
  }
#endif
  vec3 lit = hemiLambertAO(n, albedo, uKeyDir, key * ao, uSkyColor, uGroundColor, ao) +
             sunSpec(n, viewDir, uKeyDir, key * ao, 0.75, uWet);
#ifdef HERO
  if (heroBark > 0.5) lit += heroBarkSpec(key, n, viewDir, vUv);
  else lit += heroBack(key, albedo, viewDir);
#endif

  // Aerial perspective: the one shared expression (lib/atmosFog.glsl), so a
  // shrub at the draw edge arrives at the same colour as the hillside it
  // dissolves into.
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,l=`/* bush.vert.glsl (V1a) - plant one generated shrub on the DRAWN terrain, and let
 * it move in the wind.
 * Spaces: aXZ / aCuts / uCamXZ world metres (+Y up); \`position\` is the variant's
 * own model space, y = 0 at the root crown; out = world + clip.
 * Attributes - the same interleaved 13-float record the rocks use, written by
 *   world/scatter/scatter.ts (INSTANCE_STRIDE):
 *   aXZ       vec2  instance root, world XZ
 *   aCuts     vec3  the PLANTED BASE: the R2 cut channels at aXZ minus the sink
 *   aRotTilt  vec4  yaw as cos/sin, then the lean axis-angle (x, z), y implicit 0
 *   aParams   vec3  uniform scale, albedo gain, variant index
 *   aPart     float 0 = twig (flat bark), 1 = leaf (alpha-cutout card). Mesh only.
 * Uniforms: uCuts (lib/cuts.glsl), uCamXZ this frame's camera XZ,
 *   uFade (x = far dissolve start m, y = its width), uFadeIn (x = near fade-in
 *   start m, y = its width; the CARD uses it to arrive over the same band the mesh
 *   dissolves out, which is what removes the LOD pop), uSway (x = lean metres per
 *   m/s at 1 m up, y = flutter rate 1/s), uDryMix (per-bush share of the dry
 *   FIELD's straw pull). lib/macro.glsl OWNS uMacro, uDryRamp and uHexA: declaring
 *   any of them here again is a redefinition, and GLSL aborts the whole program on
 *   one - which is how every shrub in the world vanished at once.
 * Outputs (varyings): vWorld/vNormal world, vUv the leaf/atlas uv, vTint the albedo
 *   gain, vDry this bush's straw share, vViewZ for fog, vKeep 1 = solid 0 = gone,
 *   vLeaf the twig/leaf flag (mesh only).
 * Invariants:
 *   - the chunks this file includes (macro needs hextile) must be FED by
 *     createBushMaterials: uHexA comes from the same SPLAT_V1.render rows the
 *     ground's own uniforms use, so a shrub wears the soil's field and not zero.
 *   - the height comes from \`cutsBlend\` - the terrain's own expression at the same
 *     world XZ - so a shrub cannot float at distance the way a CPU-baked height
 *     does (the PV-a rule, unchanged).
 *   - the wind bend grows with the SQUARE of the height above the root: a shrub
 *     pivots at the ground, not at its middle. \`p.y\` is already scaled, so the
 *     reference height is 1 m in world metres, which is what the presets bake at.
 *   - the two fades multiply into ONE keep value, so a pixel is either drawn or
 *     discarded (lib/dither.glsl) and the LOD crossfade never needs sorting.
 * How to change safely: the instance transform is lib/vegPlace.glsl (the
 *   yaw-then-lean ORDER lives there now); keep \`aPart\` out of the CARD
 *   build: the card has no leaves, it IS one baked picture. */
#include "lib/vegVert.glsl"

uniform vec2 uSway;

#ifndef CARD
attribute float aPart;
#endif

#ifndef CARD
varying float vLeaf;
#endif

#ifdef HERO
/* TB1: the per-leaf hue jitter seed. \`aHeroC\` is the leaf-card face centre,
 * written per face by heroAssets.ts - it exists only on the hero geometry,
 * and HERO is compiled only by the hero material. */
attribute vec3 aHeroC;
varying float vLeafHue;
#endif

void main() {
  vec3 p;
  vec3 n;
  vegPlace(position, normal, aParams.x, p, n);
#ifdef HERO
  // TB1: same edge-on cross-quad cull as tree.vert's heroEdgeF - a shrub card
  // turned edge-on is a dark hairline against the sea behind the hero bush.
  if (aPart > 0.5) {
    vec2 toCam = uCamXZ - (aXZ + p.xz);
    vec2 n2 = normal.xz;
    if (dot(n2, n2) > 1e-6 && dot(toCam, toCam) > 1e-6) {
      float f = smoothstep(0.10, 0.35, abs(dot(normalize(n2), normalize(toCam))));
      vec3 c = aHeroC * aParams.x; // p is already scaled by vegPlace
      p = c + (p - c) * f;
    }
  }
#endif

  // Wind: the same gust field the sea and the grass read (lib/wind.glsl), so a
  // shrub leans with the sward around it and never against it.
  vec2 w = windAt(aXZ, uWindDir, uWindSpeed, uGust, uTime);
  // One phase per bush, so a hillside does not sway in lockstep.
  float phase = hash12(aXZ) * 6.2831853;
  float h = max(p.y, 0.0);
  float k = h * h * (0.75 + 0.25 * sin(uTime * uSway.y + phase));
#ifndef CARD
  // A leaf is light: it flutters at more than twice the twig amplitude.
  k *= mix(1.0, 2.2, aPart);
#endif
  p.xz += w * (uSway.x * k);

  float base = cutsBlend(aCuts, aXZ, uCamXZ);
  vWorld = vec3(aXZ.x, base, aXZ.y) + p;
  vNormal = normalize(n);
  vUv = uv;
#ifndef CARD
  vLeaf = aPart;
#endif
#ifdef HERO
  vLeafHue = hash12(vec2(aHeroC.x + aHeroC.y * 1.7, aHeroC.z - aHeroC.y * 0.9)) * 2.0 - 1.0;
#endif

  vegTintDry(aParams.y);

  vec4 mv = viewMatrix * vec4(vWorld, 1.0);
  vViewZ = -mv.z;
  vKeep = vegFade();
  gl_Position = projectionMatrix * mv;
}
`,u=`// causticsPass.frag.glsl - the landed area ratio, i.e. the caustic intensity of one
// slice (; port of ultra-water's src/water/Caustics.js FRAG, MIT - see
// THIRD_PARTY_NOTICES.md).
// Purpose: the vertex landed each source cell somewhere in this target; a cell that got
// squeezed by the wave's refraction covers FEWER destination texels, so it must write
// MORE than 1.0 to keep the tile's total energy (and thus the mean multiplier) at 1.
// The screen-space derivative of the source position is exactly that squeeze.
// Inputs: vOld - the UNDISTURBED position in this target's texel space (see the vertex);
// uMask - which channel of this target this slice owns (the deep target holds two).
// Outputs: outColor - the slice's channel, additive (CustomBlending ONE+ONE).
// Invariants: mean 1 by construction, so the terrain multiplies its sun by it; the
// clamp at MAX_RATIO is the firefly guard - a fold is a mathematical singularity and
// its ratio goes to infinity, so energy above 16x is dropped instead of painting a
// white bead.
// How to change safely: MAX_RATIO is the only look knob here (lower = softer, dimmer
// crests). Both targets are MSAA (samples 4 in caustics.ts) because a fold's sliver is
// far thinner than a texel: point-sampled it would hit texel centres only now and then
// and the lines would break into dots.
precision highp float;
uniform vec3 uMask;
in vec2 vOld;
out vec4 outColor;

void main() {
  // raster space is the landed space at one texel per pixel, so the landed area is 1 and
  // the ratio is the undisturbed area (in texels) per pixel
  vec2 a = dFdx(vOld), b = dFdy(vOld);
  outColor = vec4(uMask * min(abs(a.x * b.y - a.y * b.x), 16.0000000), 0.0);
}
`,d=`// causticsPass.vert.glsl - one cell of the 12 m cascade's slope field, landed where
// the refracted sun ray meets a slice depth (; port of ultra-water's
// src/water/Caustics.js VERT, MIT - see THIRD_PARTY_NOTICES.md).
// Purpose: the caustic pattern IS a Jacobian. A flat grid over the wave tile is pushed
// through the wave's refraction, and where rays bunch the landed triangles overlap, so
// the landed AREA per cell is the light concentration. This vertex does the landing;
// causticsPass.frag.glsl turns the area ratio into intensity. Drawn 3x (three slice
// depths) into two targets, additive, MSAA, with the mesh watertight by construction
// (every cell lands somewhere, so the total splatted energy is the tile area and the
// mean multiplier is 1.0 - the pattern multiplies the sun, it does not add to it).
// Inputs: \`position\` is a PlaneGeometry vertex in cell units (see the mesh span in
// render/water/caustics.ts); uSlope is cascade 2's slope texture (RGBA = dh/dx, dh/dz,
// dh/dx^2, dh/dz^2) tiled every uTileM metres; uSun points AT the sun.
// Outputs: gl_Position in the target's NDC (the target's texel grid IS the landing
// space, one texel per landed cell), vOld = the undisturbed position in the same space.
// Spaces: \`t\` is the tile uv (0..1 over one 12 m period, wrapped by RepeatWrapping),
// \`d\` the landing offset in CELLS, scaled by uMargin/uRes on the way out.
// Invariants: the offset is measured RELATIVE to flat water (\`rf\`) and then divided by
// the tile length, so the pattern is registered to the wave tile, not to the world; the
// clamp to +-uMargin is what keeps a steep facet at a low sun from throwing a cell to
// the far edge of the target (the ref's "widen the margin if it shows" knob).
// How to change safely: uCells must stay a power of two <= the slope texture's N (256)
// because uLod is log2(N/uCells); margin must cover the largest offset, which grows as
// the sun gets low (r.xz / -r.y blows up) - at sun elevations under ~15 deg the clamp
// starts to bite and the net goes blocky near the folds.
precision highp float;
in vec3 position;                 // PlaneGeometry vertex: cell coords - uCells / 2
uniform highp sampler2D uSlope;   // cascade 2 (dh/dx, dh/dz, ...)
uniform vec3 uSun;                // towards the sun
uniform float uDepth, uCells, uLod, uMargin, uRes, uTileM;
out vec2 vOld;

// cubic B-spline from 4 bilinear taps (GPU Gems 2, ch. 20). The landed intensity goes
// with the slope's derivative, which bilinear makes piecewise constant: every slope
// texel would land as its own bead along the caustic lines.
vec2 slopeBSpline(vec2 uv, float lod) {
  vec2 size = vec2(textureSize(uSlope, int(lod)));
  vec2 st = uv * size - 0.5, i = floor(st), f = st - i;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0, w3 = f3 / 6.0;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 h0 = (i - 0.5 + w1 / g0) / size, h1 = (i + 1.5 + w3 / g1) / size;
  return g0.y * (g0.x * textureLod(uSlope, h0, lod).xy + g1.x * textureLod(uSlope, vec2(h1.x, h0.y), lod).xy)
       + g1.y * (g0.x * textureLod(uSlope, vec2(h0.x, h1.y), lod).xy + g1.x * textureLod(uSlope, h1, lod).xy);
}

void main() {
  vec2 t = (position.xy + 0.5 * uCells + 0.5) / uCells;   // tile uv, at a texel centre of mip uLod
  vec2 s = slopeBSpline(t, uLod);
  vec3 r = refract(-uSun, normalize(vec3(-s.x, 1.0, -s.y)), 0.751879699);   // 1/1.33
  vec3 rf = refract(-uSun, vec3(0.0, 1.0, 0.0), 0.751879699);
  vec2 d = (r.xz / max(-r.y, 0.05) - rf.xz / -rf.y) * (uDepth / uTileM);
  // offsets past the margin (steep facets at a low sun) are clamped rather than thrown
  // across the target: widen the margin in caustics.ts if the net goes blocky there
  d = clamp(d, -uMargin, uMargin);
  vOld = t * uRes;
  gl_Position = vec4((t + d) * 2.0 - 1.0, 0.0, 1.0);
}
`,f=`// bake.glsl - Cloud Lab field/light volume bakes (MIT, Copyright (c) 2026 Lovis Odin).
// Ported from Cloud Lab engine/bake.glsl; four z-layers per draw through MRT.
uniform vec3 texel;
uniform float slice;
layout(location=0) out vec4 a;
layout(location=1) out vec4 b;
layout(location=2) out vec4 c;
layout(location=3) out vec4 d;

#ifdef BUILD_FIELD
vec4 sampleVolume(vec3 uv){
  float f=structure(world(uv));
  vec3 edge=abs(uv-.5);
  float wall=blanket()?edge.y:max(max(edge.x,edge.z),edge.y);
  f=mix(f,-.5,smoothstep(.456,.498,wall));
  return vec4(sat(f+.5),mask(f),0.,1.);
}
#else
float densityAt(vec3 uv,float lod){
  return textureLod(field,uv,lod).g;
}
vec4 sampleVolume(vec3 uv){
  // Exponentially expanding light cone, evaluated even in clear air. Its
  // shadow footprint is later integrated along the line of sight for shafts.
  vec3 v=uv, dir=sun/span;
  float tau=0., s=.063;
  for(int i=0;i<15;++i){
    tau+=s*densityAt(uv+dir*(.49*s),max(0.,float(i)*.28-.8));
    if(tau*extinction>85.)break;
    uv+=dir*s;
    s*=1.304;
  }
  tau*=extinction;
  // Elevation-dependent ambient occlusion from a widening sky cone.
  vec3 up=UP/span;
  float cover=.31*densityAt(v+up*.11,1.)+.30*densityAt(v+up*.32,2.)
             +.23*densityAt(v+up*.74,3.)+.16*densityAt(v+up*1.54,4.);
  float openSky=exp(-3.8*cover);
  float mass=densityAt(v,1.);
  float reflected=mass*(exp(-.21*tau)*.67+.33*exp(-.047*tau));
  // Side and lower hemisphere visibility keeps the underside modelled
  // when the upper cone is completely blocked by a thick cloud deck.
  vec3 side=normalize(vec3(sun.x,.001,sun.z))/span;
  float lower=.26*densityAt(v-up*.12,1.)+.28*densityAt(v-up*.29,2.)
      +.24*densityAt(v+side*.38-up*.16,2.)+.22*densityAt(v+side*.89-up*.3,3.);
  return vec4(1./(1.+.24*tau),openSky,reflected,exp(-4.15*lower));
}
#endif
void main(){
  vec3 v=vec3(gl_FragCoord.xy,slice+.5)*texel;
  a=sampleVolume(v);
  v.z+=texel.z;b=sampleVolume(v);
  v.z+=texel.z;c=sampleVolume(v);
  v.z+=texel.z;d=sampleVolume(v);
}
`,p=`// layer.glsl - Cloud Lab volumetric cloud layer as an equirect sky map.
// Ported from Cloud Lab engine/trace.glsl (MIT, Copyright (c) 2026 Lovis Odin).
// Rewritten for STRAND: one upper-hemisphere equirect output, linear radiance
// plus transmittance, lit by render/light.ts's U instead of a standalone sky rig.
// Inputs: volume.glsl's 3D fields and uniforms, lib/sky.glsl's skyRadiance for
// the haze colour, plus the camera/light/sky uniforms set by cloudLabGpu.
// Output: RGBA16F (premultiplied cloud radiance, cloud transmittance); sky shaders
// composite it as \`rgb + a * skyRadiance(dir)\`. The GL device may scissor-draw a
// row band into the full-size target; gl_FragCoord stays target-absolute.
// Invariants: direction mapping MUST match cloudLabUV() in lib/clouds.glsl
// (azimuth atan(x,z), v = elevation / (pi/2), v=0 horizon, v=1 zenith).
// How to change safely: keep integrate()'s cloud-only contract (no background
// added); a changed step/light formula changes cloud brightness in every
// material that includes lib/clouds.glsl.

uniform vec2 resolution;
uniform vec3 eye;
uniform vec3 direct, sky, bounce, astroSun;
uniform float seconds, scattering, haze;
uniform int quality;
uniform vec3 flow;

layout(location=0) out vec4 frag;

vec3 advect(vec3 p){
  float h=coord(p).y;
  float t=seconds*.018;
  vec3 q=p;
  float drift=blanket()?t*1.6:sin(t)*.84;
  q.x-=flow.x*drift*(.1+h*h);
  float spin=flow.z*(kind==6?.74:.23)*sin(t*.86)*(.4+.7*h);
  if(kind==6)spin+=.074*sin(.007*seconds+p.y*.25);
  q.xz=mat2(cos(spin),-sin(spin),sin(spin),cos(spin))*q.xz;
  vec4 w=noise3(q*.126+seconds*vec3(-.0011,-.00053,.00034));
  float billow=sin(t*1.27+.54*q.x+.75*q.z)-sin(.54*q.x+.75*q.z);
  float layer=kind==3?.33:kind==4?-.52:1.;
  q.y-=layer*flow.y*(.22*sin(t*1.67)*(.5+w.r)+.142*billow)*smoothstep(.05,.52,h);
  q+=textureStrength()*(.174+.21*flow.z*sin(.68*t))*(w.rgb-.5);
  q.x+=.09*sin(.017*seconds+.8*p.y);
  if(blanket())q.y+=.34*sin(q.x*.43+q.z*.13+seconds*.002);
  vec3 edge=abs(coord(p)-.5);
  float wall=blanket()?edge.y:max(max(edge.x,edge.y),edge.z);
  return mix(q,p,smoothstep(.396,.499,wall));
}
float boundary(vec3 p,float d,bool fine){
  vec3 scroll=seconds*vec3(-.0031,-.0018,.00048);
  if(kind==2){
    p.y-=.24*sin(.75*p.x+.48*p.z+offset.z*4.)+.13*p.x-.019*p.x*p.x;
    p*=vec3(.082,1.73,.62);
  }
  vec4 a=noise3(p*1.48+scroll);
  vec4 b=noise3(p*3.84+.047*(a.brg-.5)+scroll*1.72);
  float ripple=.207*cell(a)+.101*(a.r-.5)+.096*cell(b);
  if(fine){
    vec4 c=noise3(p*9.5+.052*(b.rab-.5)+scroll*2.96);
    ripple+=.052*cell(c)+.029*(c.r-.5);
  }
  return d+erosion*ripple*textureStrength();
}

float forwardPhase(float mu,float g){
  float d=1.+g*g-2.*g*mu;
  return (1.-g*g)/(d*sqrt(d));
}
vec3 scatter(vec3 p,float mu,float k,float phase){
  vec3 uv=coord(p);
  vec3 dir=sun/span;
  vec3 nearP=p+.035*sun;
  float d=textureLod(field,coord(nearP),0.).r-.5;
  if(quality>0&&abs(d)<.28)d=boundary(nearP,d,false);
  float k1=mask(d);
  float k2=textureLod(field,uv+.128*dir,0.).g;
  vec4 cache=textureLod(lighting,uv+.205*dir,0.);
  float tau=(.014*k+.063*k1+.128*k2)*extinction
            +(1./max(.022,cache.r)-1.)/.24;
  float h=sat((p.y+.22)/(origin.y*2.2));
  vec4 aperture=textureLod(lighting,uv,0.);
  float openSky=aperture.g;
  float beam=phase*exp(-tau);
  float multiple=(.406+.103*mu)*exp(-.32*tau)+(.221+.02*mu)*exp(-.094*tau)+.068*exp(-.034*tau);
  vec4 local=textureLod(lighting,uv,2.);
  vec4 wide=textureLod(lighting,uv+UP*.042,3.6);
  float indirect=local.b*.31+wide.b*.52;
  vec3 fill=sky*(.038+.095*h+(.16+.34*h)*openSky)+bounce*(.245+.19*(1.-h));
  float baseLight=kind==4?1.06:kind==6?.73:.24;
  fill+=aperture.a*baseLight*(bounce*.76+direct*.041+sky*.092);
  vec3 reflected=direct*(multiple+indirect)+fill;
  float back=smoothstep(.03,.91,-mu);
  float relief=mix(.42,1.,openSky);
  float shoulder=mix(1.,.49*relief+.06,back);
  return (direct*beam+scattering*reflected)*shoulder;
}

vec2 intersect(vec3 p,vec3 rd){
  vec3 r=mix(vec3(-1.),vec3(1.),step(0.,rd))/max(abs(rd),vec3(1e-6));
  vec3 box=span;
  if(blanket())box.xz=vec2(140.);
  vec3 a=(origin-.5*box-p)*r, b=(origin+.5*box-p)*r;
  vec3 lo=min(a,b),hi=max(a,b);
  return vec2(max(0.,max(lo.x,max(lo.y,lo.z))),min(hi.x,min(hi.y,hi.z)));
}

vec4 integrate(vec3 rd,float mu,float jitter,vec3 air){
  vec2 bounds=intersect(eye,rd);
  if(bounds.x>=bounds.y)return vec4(0.,0.,0.,1.);
  float limit=max(length(origin-eye)+.54*length(span),1.);
  if(blanket()){
    limit=42.;
    bounds.y=min(bounds.y,limit);
  }
  float phase=.22+.335*forwardPhase(mu,.64)+.043*forwardPhase(mu,.89)+.13*forwardPhase(mu,-.28);
  float T=1.;
  vec3 sum=vec3(0.);
  float t=bounds.x;
  float stepSize=quality==2?.023:quality==1?.045:.062;
  float first=0.;
  for(int i=0;i<1024;++i){
    if(t>=bounds.y||T<.004)break;
    float ds=stepSize*(.55+.45*smoothstep(.0,.72,t)+.04*t);
    if(blanket())ds+=max(.0,t-6.)*.019;
    vec3 p=advect(eye+(t+jitter*ds)*rd);
    float d=textureLod(field,coord(p),0.).r-.5;
    float skirt=.15*textureStrength()*min(1.48,erosion*.74);
    if(d< -skirt-.016){
      // Far below the cloud threshold: stride farther through clear air.
      float clear=smoothstep(.16,.42,-d-skirt);
      t+=ds*(1.+2.*clear);
      continue;
    }
    if(d<.39)d=boundary(p,d,quality>0);
    float k=mask(d);
    if(k>.0002){
      vec3 light=scatter(p,mu,k,phase);
      float local=k;
      if(t<1.4){
        vec4 eddy=noise3(p*.93-seconds*.001);
        float wet=smoothstep(.12,.84,.62*eddy.r+.38*eddy.b);
        float nearFade=smoothstep(.16,1.4,t);
        local*=mix(.024+.14*wet,1.,nearFade);
        light*=mix(.54+wet*.87,1.,nearFade);
      }
      float w=T*(1.-exp(-local*extinction*ds));
      first+=w*t;
      sum+=w*light;
      T-=w;
    }
    t+=ds;
  }
  T*=smoothstep(.004,.008,T);
  float travel=first+T*limit;
  float fog=1.-exp(-.0062*haze*travel);
  if(blanket())fog=1.-(1.-fog)*(1.-smoothstep(7.,38.,travel));
  vec3 cloud=mix(sum,air*(1.-T),fog);
  return vec4(cloud,T);
}

void main(){
  vec2 uv=gl_FragCoord.xy/resolution;
  float az=(uv.x-.5)*6.283185307179586;
  float el=uv.y*1.5707963267948966;
  float ce=cos(el);
  vec3 rd=vec3(sin(az)*ce,sin(el),cos(az)*ce);
  if(rd.y<=0.0){
    frag=vec4(0.,0.,0.,1.);
    return;
  }
  float mu=clamp(dot(rd,sun),-1.,1.);
  vec3 air=skyRadiance(rd,astroSun);
  float jitter=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
  frag=integrate(rd,mu,jitter,air);
}
`,m=`// volume.glsl - Cloud Lab volume fields (MIT, Copyright (c) 2026 Lovis Odin).
// Ported from Cloud Lab engine/volume.glsl; shared by the field/light bakes and
// the sky layer pass. Unchanged maths, kept beside its bake.glsl twin.
// Shared by the volume builders and the camera pass.
precision highp float;
precision highp sampler3D;
precision highp sampler2D;
uniform sampler3D cells, form, field, lighting;
uniform vec3 span, origin, offset, sun;
uniform float extinction, erosion;
uniform int kind;
bool blanket(){return kind==5||kind==7;}
float textureStrength(){
  if(kind==3)return .132;
  if(kind==2)return .55;
  if(kind==4)return .305;
  return 1.;
}
const vec3 UP=vec3(0.,1.,0.);
float sat(float v){return clamp(v,0.,1.);}
vec4 noise3(vec3 p){return textureLod(cells,p+offset,0.);}
vec3 coord(vec3 p){return (p-origin)/span+.5;}
vec3 world(vec3 uv){return (uv-.5)*span+origin;}
float mask(float v){return smoothstep(-.018,.181,v);}
float cell(vec4 a){return dot(a.gba,vec3(.64,.265,.095))-.485;}
float macro(vec3 p){
  return (textureLod(form,coord(p),0.).x-.5)*1.68;
}
float structure(vec3 p){
  float base=macro(p);
  if(base<-.61&&kind!=7&&kind!=6&&kind!=2&&kind!=3)return -.5;
  vec4 m=noise3(p*.077);
  vec4 a=noise3(.147*p+.064*(m.brg-.5));
  vec4 b=noise3(.359*p+.046*(a.rab-.5));
  vec4 c=noise3(.782*p+.041*(b.rga-.5));
  if(kind==2){
    float curve=.24*sin(.75*p.x+.48*p.z+offset.z*4.)+.27*sin(p.z*.8);
    vec3 pos=p-vec3(0.,curve+.13*p.x-.019*p.x*p.x,.21*p.x);
    vec4 tails=noise3(pos*vec3(.052,.61,.239)+.069*(m.rga-.5));
    vec4 fibres=noise3(pos*vec3(.076,1.41,.61)+.041*(tails.rgb-.5));
    float lines=.48*(tails.r-.5)+.26*cell(tails)+.18*cell(fibres)+.16*(fibres.r-.5);
    return .44*macro(pos+.31*(m.brg-.5))+erosion*lines-.131;
  }
  if(kind==3){
    vec3 q=p;
    q.y+=.019*p.x*p.x+.01*p.z*p.z+.032*sin(p.x*1.72+offset.y*6.);
    float d=macro(q+.09*(a.rgb-.5));
    return d+erosion*(.079*(m.r-.5)+.049*cell(b)+.033*cell(c));
  }
  if(kind==4){
    return macro(p+.235*(m.gbr-.5)+.133*(a.rgb-.5))+
           .25*(m.r-.5)+erosion*(.106*cell(a)+.06*cell(b)+.053*cell(c));
  }
  vec3 q=p+.49*(a.rbg-.5)+.28*(m.gbr-.5);
  float d=macro(q);
  if(kind==6){
    vec2 axis=p.xz-vec2(-1.04+p.y*.24,-.23)+.44*(m.gb-.5);
    float radius=length(axis*vec2(.96,1.14));
    float spin=atan(axis.y,axis.x)+offset.x*6.28;
    float band=p.y+.17*radius+.39*sin(spin*2.+radius*.61)+.49*(m.r-.5);
    float shelf=.32-abs(fract(.81*band+.13*sin(spin))-.5);
    float wall=1.67+.96*p.y+.79*sin(band*4.9)+.63*sin(spin*3.-p.y)+.53*(a.g-.5)-radius;
    float lathe=min(min(wall,.65*shelf),min(p.y-1.27,6.2-p.y));
    d=max(d-.28,lathe*2.32);
    return d+.38*(a.r-.5)+erosion*(.28*cell(b)+.182*cell(c)+.21*(b.r-.5)-.018);
  }
  if(kind==7){
    float sea=1.26+1.22*(m.r-.5)+.91*cell(a)-p.y;
    d=max(d,min(sea,p.y+.6));
  }
  if(kind==1&&p.y>7.){
    vec4 ice=noise3(p*vec3(.038,.58,.21)+.044*(a.grb-.5));
    d+=smoothstep(7.,8.3,p.y)*(.53*(ice.r-.5)+.39*cell(ice));
  }
  d+=.58*(m.r-.5)+.52*cell(a)+.23*(a.r-.5);
  d+=erosion*(.43*cell(b)+.275*cell(c)+.24*(b.r-.5)-.045);
  if(kind!=0)return min(d,p.y+.08+.14*(m.g-.5)+.15*cell(b));
  // Dry air entrained between rising columns leaves irregular, connected
  // low-density pockets. They admit sunlight well inside the formation.
  vec3 axis=vec3(.48+.27*sin(1.8*p.z+offset.y*5.),
                 1.99+.24*sin(1.47*p.z+.3)+.15*p.x,0.);
  vec2 gap=(p.xy-axis.xy)+.57*(m.br-.5)+.33*(a.rb-.5);
  float ch=length(gap*vec2(.91,1.24))-.54-.18*sin(p.z*2.1+offset.x*6.);
  float cleft=length(vec2(p.y-axis.y+.26*(a.g-.5),p.z-.6*p.x+.34*(m.r-.5)))-.48;
  d=min(d,min(ch,cleft)+.56*(a.r-.5)+.31*cell(b)+.17*cell(c));
  // The condensation level flattens only the underside.
  d=min(d,p.y+.095+.18*(m.g-.5)+.11*cell(b));
  return d;
}
`,ee=`/* forb/daisy.glsl - the OXEYE DAISY head's face: the two petal rings, the floret
 * eye and the far mean. Included by forb.frag.glsl after the varyings and the
 * uDaisy* uniforms. rayGap (the ray/gap wave of any ray pattern) lives here
 * because the daisy was its first user; headAlbedo reads it too.
 * Inputs: the head-card coordinates q/r/th, vSeed, the card's tangent axes
 * vTanA/vTanB, the uDaisy* uniform block (config/forbHeads.ts).
 * Outputs: linear albedo, plus the head's shading normal (dome and droop bend).
 * Invariants: every discard is a silhouette decision - the pixel either belongs
 * to the head or shows the world behind the card; the far-mean mix stays the
 * LAST term, so a new pattern is covered by the distance fade.
 * How to change safely: add a helper rather than growing daisyHead (the length
 * cap), and keep the eye's own fade (discSharp) separate from the petal one -
 * the floret pitch is a fifth of a petal width, so it minifies first. */
/* CARD-ONLY petal shade (round 7): uDaisyCard multiplies the three shared petal
 * numbers INSIDE this chunk, which only the far card includes. The near mesh reads
 * uDaisyJ.x itself in forbHead.frag.glsl, so it never sees these. Identity (1,1,1)
 * reproduces the old card exactly. */
float daisyCardCool() { return uDaisyJ.x * uDaisyCard.x; }
float daisyCardRoot() { return uDaisyI.x * uDaisyCard.y; }
float daisyCardVar() { return uDaisyG.y * uDaisyCard.z; }

/** 0 at a ray/petal centre line, 1 mid-gap (docs/C1V2_FLOWERS.md 2.5). */
float rayGap(float th, float n, float ph) {
  return abs(fract(th * n / 6.2831853 + ph) - 0.5) * 2.0;
}
/** One strap of the daisy's two petal rings (docs/G10_FLOWERS.md): 1 inside
 * the petal, 0 outside; \`ring\` 0 = front, 1 = the ring behind it at half a
 * step. Writes t (0 root -> 1 tip), lat (0 on the petal axis -> 1 at its edge,
 * in half-widths) and shade (this petal's brightness). Per-petal
 * length/width/angle jitter from hash12(vSeed, k) so no head is a perfect
 * wheel. Ref 06's petals are broad STRAPS: constant width to uDaisyB.x of the
 * length, then a circular cap - half-width = w*sqrt(1-u^2) - which is what
 * reads as a round tip; the root closes over 18 % so the fringe sits on the
 * eye. The back ring is shorter (uDaisyG.x), so the front petals part at the
 * rim and dark gaps show there. */
float daisyStrap(float r, float th, float ring, out float t, out float lat, out float shade) {
  float stepA = 6.2831853 / uDaisyA.x;
  float a = th / stepA + ring * uDaisyA.y;
  float k = floor(a);
  float ang = (a - k - 0.5) * stepA
    + (hash12(vec2(vSeed, k + ring * 57.0)) - 0.5) * uDaisyB.w;
  float tip = (uDaisyB.y + uDaisyB.z * hash12(vec2(vSeed, k + ring * 13.0)))
    * (ring > 0.5 ? uDaisyG.x : 1.0);
  float tc = clamp((r - uDaisyA.z) / max(tip - uDaisyA.z, 1e-4), 0.0, 1.0);
  t = tc;
  float cap = tc < uDaisyB.x ? 1.0
    : sqrt(max(0.0, 1.0 - pow((tc - uDaisyB.x) / max(1.0 - uDaisyB.x, 1e-3), 2.0)));
  float halfW = uDaisyA.w * (1.0 + (hash12(vec2(vSeed, k + ring * 29.0)) - 0.5) * uDaisyC.x)
    * cap * smoothstep(0.0, 0.18, tc);
  lat = abs(ang) * r / max(halfW, 1e-4);
  // straps tilted differently catch different light: that spread, not geometry,
  // is what keeps a single card from reading as a painted plate
  shade = 1.0 - daisyCardVar() * (hash12(vec2(vSeed, k + ring * 91.0)) - 0.5);
  /* a notch cut into the middle of the tip on part of the petals: the tip edge
   * sits at 1 - notch on the strap axis and reaches 1 at its sides, so those
   * tips read cut rather than round. */
  float notch = uDaisyJ.z * step(0.55, hash12(vec2(vSeed, k + ring * 71.0)));
  return step(lat, 1.0) * step(tc, 1.0 - notch * (1e-4 + 1.0 - min(lat, 1.0)));
}
/* One petal's colour: the strap crease, fine lengthwise RIDGES (furrows in
 * grey-blue, crests near white), the cool tone of a petal that turns away, and
 * the root sitting in the disc's shade. Every grey-blue mix is a share of
 * the card-scaled petalCool, so one knob sets how cool the petals go; the ridge term rides
 * ridgeSharp so the folds die out before their pitch aliases. */
vec3 daisyPetalColour(float lat, float t, float shade, float aa) {
  float ridgePitch = 2.0 * uDaisyA.w / max(uDaisyJ.y, 1.0); // uv, across the strap
  float ridgeSharp = 1.0 - clamp(aa / max(ridgePitch * uDaisyG.z, 1e-4), 0.0, 1.0);
  float crest = 1.0 - abs(fract(abs(lat) * uDaisyJ.y) - 0.5) * 2.0; // 1 on a crest
  vec3 col = uDaisyPetal * shade * (1.0 - uDaisyC.w * exp(-pow(lat / max(uDaisyD.x, 1e-3), 2.0)));
  col = mix(col, uDaisyPetalShade * shade, (1.0 - crest) * daisyCardCool() * ridgeSharp);
  col *= 1.0 + crest * daisyCardCool() * 0.35 * ridgeSharp;
  float turn = clamp((1.0 + daisyCardVar() * 0.5 - shade) / max(daisyCardVar(), 1e-3), 0.0, 1.0);
  col = mix(col, uDaisyPetalShade * shade, turn * daisyCardCool() * ridgeSharp);
  float root = daisyCardRoot() * exp(-t * uDaisyI.y);
  col *= 1.0 - root;
  return mix(col, uDaisyPetalShade * shade * (1.0 - root),
    min(root * 3.0, 1.0) * daisyCardCool() * ridgeSharp);
}

/* The floret EYE: golden-angle spiral cells (each ring turned by the golden
 * angle, so the cells line up as spiral arms), a dark rim on every floret, its
 * own grain, the fake dome (top catches the sky, rim turns to shadow), the
 * sun-side shade and the gold band where the outer florets open. \`bend\` is the
 * dome's normal push out to the rim. Every term rides discSharp so the far mean
 * stays flat. */
vec3 daisyDisc(float r, float th, vec2 q, float discSharp, out float bend) {
  // florets on a golden-angle spiral: each ring of the disc is turned by the
  // golden angle, so the cells line up as spiral arms, and each floret gets
  // a dark edge and its own grain.
  float pitch = uDaisyE.x;
  float ring = floor(r / pitch);
  float ringR = (ring + 0.5) * pitch;
  float fa = mod(th - ring * uDaisyE.y + 3.1415927, 6.2831853) - 3.1415927;
  vec2 g = vec2(fa * ringR / pitch, r / pitch);
  vec2 cell = floor(g);
  vec2 f = fract(g) - 0.5 - (hash22(cell + vec2(vSeed, 3.0)) - 0.5) * uDaisyE.z;
  float d = length(f);
  float edge = 1.0 - uDaisyE.w * smoothstep(0.32, 0.62, d);
  float grain = 0.86 + 0.28 * hash12(cell + vec2(vSeed, 7.0));
  vec3 col = mix(uDaisyDisc, uDaisyDiscRim,
    smoothstep(uDaisyF.w, 1.0, r / uDaisyD.w)) * edge * grain;
  /* the fake dome: the eye is a button, so its top catches the sky and its rim
   * turns into shadow, and a deep gold-orange band sits where the outer florets
   * open. Both terms ride discSharp so the far mean stays flat. */
  float eye = clamp(r / max(uDaisyD.w, 1e-3), 0.0, 1.0);
  /* the sun side of the disc: the head card faces roughly up, so the sun's
   * azimuth inside the card is near-fixed and the side of the eye that turns
   * away falls into shade - the term that makes a flat disc read raised. */
  float sunAz = dot(normalize(q + vec2(1e-4)), vec2(0.5, 0.75)); // -1..1
  col *= 1.0 + uDaisyH.x * (1.0 - eye * eye) * discSharp;
  col *= 1.0 - uDaisyJ.w * (1.0 - sunAz) * 0.5 * (0.35 + 0.65 * eye) * discSharp;
  col = mix(col, uDaisyRing, uDaisyH.y * smoothstep(uDaisyH.z, uDaisyH.z + 0.12, eye)
    * (1.0 - smoothstep(uDaisyH.w - 0.12, uDaisyH.w, eye)) * discSharp);
  col = mix(uDaisyDisc * uDaisyG.w, col, discSharp);
  bend = uDaisyF.x * pow(r / uDaisyD.w, 2.0); // dome: normal out to the rim
  return col;
}

/* OXEYE DAISY (docs/G12_REFERENCE_PASS.md): two rings of narrow overlapping
 * straps (the back ring at half a step, shaded under the front one) around a
 * raised floret eye at uDaisyD.w. Past uDaisyD.z petal-widths of footprint the
 * pattern fades to the mean: a distant head is a soft dot, never a shimmer. */
vec3 daisyHead(vec2 q, float r, float th, out vec3 headNrm) {
  float aa = max(abs(dFdx(q.x)), abs(dFdy(q.y))); // pixel footprint, uv units
  float sharp = 1.0 - clamp(aa / (uDaisyA.w * uDaisyD.z), 0.0, 1.0);
  if (r > uDaisyB.y + uDaisyB.z) discard; // the head is a disc, not a square
  float tF; float latF; float shF; float tB; float latB; float shB;
  float inFront = daisyStrap(r, th, 0.0, tF, latF, shF);
  float inBack = daisyStrap(r, th, 1.0, tB, latB, shB);
  bool inDisc = r < uDaisyD.w;
  /* The eye needs its OWN far fade: its floret pitch is a fifth of a petal
   * width, so a head at 80-120 px still passes the petal fade above while the
   * florets are already minifying - the dark gaps aliased away and the eye read
   * PALE PEACH where ref 06 shows gold.
   * Past uDaisyG.z pitches the eye is the gap-weighted gold uDaisyG.w. */
  float discSharp = 1.0 - clamp(aa / (uDaisyE.x * uDaisyG.z), 0.0, 1.0);
  /* Past the petal fade the head is one soft dot, so KEEP the disc silhouette
   * instead of the petal gaps: a card whose plane passes through the eye used to
   * draw a dashed white line there, because the gaps between sub-pixel petals
   * still discarded. */
  if (!inDisc && inFront < 0.5 && inBack < 0.5 && sharp > 0.25) discard;
  vec3 col;
  float bend;
  if (inDisc) {
    col = daisyDisc(r, th, q, discSharp, bend);
  } else if (inFront > 0.5) {
    col = daisyPetalColour(latF, tF, shF, aa);
    bend = uDaisyD.y * tF * tF; // the petal droops, so its tip catches the sky
  } else {
    col = daisyPetalColour(latB, tB, shB, aa);
    // the front ring shades the back one where it passes under it
    col *= mix(1.0, uDaisyC.y, 1.0 - smoothstep(0.0, uDaisyC.z, latF - 1.0));
    bend = uDaisyD.y * tB * tB;
  }
  /* the soft collar where the petals meet the eye: the shade the raised disc
   * drops on the fringe, dark and grey-blue, not neutral. */
  float collar = exp(-pow((r - uDaisyD.w) / max(uDaisyF.y, 1e-3), 2.0));
  col *= 1.0 - uDaisyF.z * collar;
  if (!inDisc) col = mix(col, uDaisyPetalShade * 1.15, collar * daisyCardCool() * 1.5 * sharp);
  vec3 tanR = r > 1e-4 ? normalize(vTanA * q.x + vTanB * q.y) : vTanA;
  headNrm = normalize(vNormal + tanR * bend);
  /* The far mean is REGION-weighted: a pixel that is EYE today must fade to the
   * eye's gold, or the distant head loses its centre to the petal cream. */
  vec3 farMean = inDisc ? uDaisyDisc * uDaisyG.w
    : mix(uDaisyDisc, uDaisyPetal, uDaisyMeanMix);
  return mix(farMean, col, sharp);
}
`,te=`/* forb/headAttribs.glsl - the packed PER-VERTEX attributes every near-head template
 * carries (nearHeadGeometry.ts, nearHeadDandelionGeometry.ts, nearHeadYarrowGeometry.ts
 * and nearHeadPoppyGeometry.ts all bake exactly this set).
 * Purpose: the set is a contract, not a per-species choice - ANGLE gives a program 16
 *   vertex attributes and these draws sit at the ceiling, so a species that wants a new
 *   number packs it into aRK or aMisc instead of adding an eighth attribute (the yarrow
 *   learned this by failing to LINK). Declaring it once is how the four builders and the
 *   four vertex shaders cannot drift apart.
 * Inputs: none (declarations only).
 * Outputs: aStrap (the part's index: the hash key), aCard (the part's own frame; a
 *   ring part carries (cos, sin) of its angle instead), aRK (rim, distance from the head
 *   axis, height in head units, kind), aCentre (the part's midpoint, the jitter pivot),
 *   aNormal, aMisc (part size, part azimuth, part index, shade).
 * Invariants: six attributes, in this order, and \`position\` on top of them.
 * How to change safely: every builder and every head vertex shader changes with it. */
attribute float aStrap;
attribute vec2 aCard;
attribute vec4 aRK;
attribute vec3 aCentre;
attribute vec3 aNormal;
attribute vec4 aMisc;
`,ne=`/* headDiscCap.glsl - the near head's dome SURFACE: where a disc vertex sits on
 * the raised half dome, its normal, and the arc-length ratio the paint needs.
 * Chunk of forbHead.vert.glsl (include it after forb/headFrame.glsl and the
 * varyings, before the ray builder that reads none of it).
 * Inputs: aAzim/aT (the disc grid's own azimuth and height parameter), uDome
 *   (radiusFrac, liftFrac, florets, sides), uDomeSuperP, the HeadFrame.
 * Outputs: p/n in world space plus vUv (the disc's plane in disc-radius units),
 *   vArcK, and the frame varyings every layer writes.
 * Invariants:
 *   - the meridian is ONE smooth super-ellipse (r/R)^p + (z/H)^2 = 1: no plateau
 *     and no rim step, or the cap reads as a cheese wheel;
 *   - the normal is that curve's gradient, so the rim turns sideways and the pole
 *     catches the sky;
 *   - vArcK is 1.0 at the pole and grows toward the rim: the paint lattice is
 *     laid in ARC LENGTH so bullets stay round on the steep flank.
 * How to change safely: the arc integral and the plan radius must use the SAME
 *   p and lift as the position, or the lattice stretches again. */

/** The meridian's arc length from the POLE (t=1) down to t, in disc-radius
 * units, for (r/R)^p + (z/H)^2 = 1. Midpoint rule, 4 steps: the integrand is
 * smooth and the error is far under one floret. */
float domeArcUnit(float t, float pExp, float lift) {
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    float u = mix(t, 1.0, (float(i) + 0.5) * 0.25);
    // dr/dt = (2u/p)(1-u^2)^(1/p-1) in radius units; dz/dt = lift
    float d = (2.0 * u / pExp) * pow(max(1e-4, 1.0 - u * u), 1.0 / pExp - 1.0);
    s += sqrt(d * d + lift * lift);
  }
  return s * (1.0 - t) * 0.25;
}

/** The disc (aLayer 0): the raised half dome. Its meridian is
 * (r/R)^p + (z/H)^2 = 1 with p = uDomeSuperP - ONE smooth half-ellipsoid, no
 * plateau and no rim step (the review: "a cheese wheel: flat top with a side
 * band"). For that curve the outward normal is the gradient
 * (dir*(r/R)^(p-1)/R + faceN*2*(z/H)/H), so the rim turns sideways, the pole
 * catches the sky, and the top is the brightest part under a sun overhead. */
void discCap(HeadFrame hf, vec3 c, float r, out vec3 p, out vec3 n) {
  float az = aAzim * 6.2831853;
  vec3 dir = hf.tA * cos(az) + hf.tB * sin(az);
  float pExp = max(uDomeSuperP, 2.0);
  float t = clamp(aT, 0.0, 1.0);
  float sup = pow(max(0.0, 1.0 - t * t), 1.0 / pExp);
  p = c + (dir * (uDome.x * sup) + hf.faceN * (uDome.y * t)) * r;
  n = normalize(dir * (pow(sup, pExp - 1.0) / max(uDome.x, 1e-3))
    + hf.faceN * (2.0 * t / max(uDome.y, 1e-3)));
  // the paint needs the disc's OWN plane in disc-radius units, not the grid:
  // a square lattice across it keeps the floret beads round at every radius,
  // which an (azimuth, ring) grid cannot do - it paints wedges.
  vUv = vec2(cos(az), sin(az)) * sup;
  // the arc ratio is taken just below the pole, where both lengths go to 0 but
  // their ratio goes to 1 (the flat top is not compressed)
  float ta = min(t, 0.985);
  vArcK = domeArcUnit(ta, pExp, max(uDome.y, 1e-4) / max(uDome.x, 1e-4))
    / max(pow(max(0.0, 1.0 - ta * ta), 1.0 / pExp), 1e-3);
  vShade = 1.0;
  vNotch = 0.0;
  vAzim = aAzim;
  vFaceN = hf.faceN;
  vAcross = hf.tA;
  vRadial = dir;
  vCast = vec2(0.0, 0.0);
}
`,re=`/* headDiscPaint.glsl - the near head's disc: which floret a fragment is on, and
 * what one floret looks like. Chunk of forbHead.frag.glsl (include it after
 * lib/hash.glsl, forb/headUniforms.glsl and the varyings).
 * Inputs: vUv (the disc's own plane in disc-radius units), vArcK (its meridian
 *   arc length over its plan radius at this ring), vFaceN/vAcross (the disc's
 *   frame), uDome.z (florets across), uNearDisc / uNearDiscShade / uNearDiscMean,
 *   uBulletRelief, uBulletNormalK, uDomeBase, uDaisyE.z, uKeyDir.
 * Outputs: discColour(n, out nOut) - linear albedo plus the perturbed normal of
 *   the floret the fragment falls in.
 * Invariants:
 *   - the nearest-floret search runs on the SPIRAL ARMS, never on the naive
 *     radius index (see the comment on nearestFloret);
 *   - the whole relief is scaled by \`grain\`, so the pattern dies with the
 *     floret's screen size and the cap falls to uNearDiscMean, the photo's mean;
 *   - rr (silhouette masks) is in PLAN units, p (the lattice) in ARC units.
 * How to change safely: this chunk is expanded once per shader; new uniforms go
 *   to forb/headUniforms.glsl or forbHead.frag.glsl and to the material bag. */

/* The floret a fragment belongs to. The naive seed n = K r^2 is the index whose
 * RADIUS matches, but the golden angle puts that floret at an arbitrary azimuth,
 * so testing k around n hits the true nearest only 14 % of the time (measured
 * over 6000 points): the other 86 % of the cap drew its distance to a
 * floret on the far side of the disc, which is a function of radius alone - the
 * fine concentric rings and moire of the far-view review.
 * The search that works runs on the SPIRAL ARMS: a floret lies on this
 * fragment's ray when k * 2.3999632 = th + 2 pi m, i.e. k = (th + 2 pi m) /
 * 2.3999632. Stepping m by one steps k by 2 pi / 2.3999632 = 2.618 (phi^2), so
 * an m-window is a lattice that sweeps the whole radial band; the band is 26
 * m-steps wide at the rim and 2 near the middle, so the window scales with r.
 * Measured: 0.9996 of all fragments see their true nearest, 37 candidates on
 * average, no texture and no precomputation. */
float nearestFloret(vec2 p, float K, float c, out vec2 bestOff, out float kBest) {
  float rr = length(p);
  float th = atan(p.y, p.x);
  float m0 = floor((2.3999632 * rr * rr * K - th) * 0.15915494); // /(2 pi)
  int wmax = min(26, int(26.0 * rr) + 2);
  float bestD = 1e9;
  for (int j = 0; j <= wmax; j++) {
    for (int s = 0; s < 2; s++) {
      float m = m0 + float(j) - 2.0 * float(s * j);
      float k = floor((th + 6.2831853 * m) * 0.41667406 + 0.5); // 1 / 2.3999632
      if (k < 0.0) continue;
      vec2 off = p - sqrt(k) * c * vec2(cos(k * 2.3999632), sin(k * 2.3999632));
      float dd = dot(off, off);
      if (dd < bestD) {
        bestD = dd;
        bestOff = off;
        kBest = k;
      }
    }
  }
  return sqrt(bestD);
}

/** One bullet of the cap: its own dome cross-section sets the normal (the tilt
 * is sin(theta) = dist / R_cell), the wall between two bullets is a crease that
 * takes ambient occlusion, and the gap takes the deep gold the config sampled.
 * The whole relief is scaled by \`grain\`, so it disappears with the pattern.
 * Inputs are the fragment's position in disc-radius units (vUv) and the result
 * of nearestFloret; outputs the albedo and the perturbed normal. */
vec3 bulletShade(vec3 n, float rr, float pitch, float aa, float grain,
                 vec2 bestOff, float dist, float kBest, out vec3 nOut) {
  /* A bullet is a ROUNDED CYLINDER standing on the cap: a flat top out to 0.44
   * of the pitch and a short steep flank that ends at the cell wall (the
   * phyllotaxis cell's own inradius is 0.88 c = 0.44 pitch), so the seam between
   * two bullets is the wall itself - aa-wide, dark from depth. The window is
   * deliberately SHARP (uBulletRelief.w shrinks the AA tail): a soft edge is what
   * made the spirals read as flat painted scales instead of raised cylinders. */
  /* every floret is its own small cylinder: one hash per cell scales its HEIGHT
   * (how big its bead is and how hard its flank leans into the normal), another
   * shifts its hue - "slight random height and hue per floret", which is what
   * stops a cap reading as one stamped tray. */
  float cellK = 0.8 + 0.45 * hash12(vec2(kBest, 41.0));
  float bead = 1.0 - smoothstep(pitch * 0.44 * cellK,
    pitch * 0.46 * cellK + aa * uBulletRelief.w, dist);
  float cell = min(dist / (pitch * 0.5), 1.0); // 0 at the axis, 1 at the wall
  vec2 dir2 = bestOff / max(dist, 1e-5);
  vec3 inPlane = normalize(vAcross * dir2.x + cross(normalize(vFaceN), vAcross) * dir2.y);
  nOut = normalize(n + inPlane * (cell * grain * uBulletNormalK * cellK));
  float key = max(dot(nOut, uKeyDir), 0.0);
  float jit = hash12(vec2(kBest, 7.0));
  /* The seam is deep gold (sRGB 150,100,20): dark because the bullet is deep,
   * and only aa-wide. At the rim it lifts to almost the bead colour, because a
   * real head crowds its outer tube florets to the very silhouette. */
  float rim = smoothstep(0.94, 1.0, rr);
  vec3 gapCol = mix(uNearDiscShade, uNearDisc * 0.85, rim);
  /* the wall between two bullets is a crease: ambient occlusion to uBulletRelief.z */
  float ao = mix(1.0, uBulletRelief.z, smoothstep(0.5, 1.0, cell));
  /* The lit flank of a bullet is near its top colour and the side turned from the
   * sun falls to a third of it (uBulletRelief.x): that range is the whole reason
   * the cap reads as a 3-D cluster of cylinders rather than a printed disc. */
  vec3 detail = mix(gapCol, uNearDisc, bead) * ((uBulletRelief.x + uBulletRelief.y * key) * ao);
  detail *= 1.0 + (jit - 0.5) * uDaisyE.z;
  // green-gold .. warm gold, one value per floret
  detail *= mix(vec3(1.0, 0.93, 0.8), vec3(0.93, 1.0, 1.08), hash12(vec2(kBest, 23.0)));
  /* the centre is closed buds - tighter, a shade greener gold than the open
   * tube florets of the outer ring (daisy_pixabay.jpg). */
  detail = mix(detail * vec3(0.9, 0.94, 0.68), detail, smoothstep(0.12, 0.5, rr));
  /* Two falls. The flank that turns from the sun drops to the deep gold of the
   * bullet gaps. The BASE ring, where the rays stand, is occluded by the petals
   * above it and by its own neighbouring florets: both reference photos go deeper
   * gold toward the base. The base term MULTIPLIES after the bullet shading, so
   * the gaps fall with the beads and stay darker still, and it spans uDomeBase.y
   * of the radius in from the rim, so it reads as a gradient, not a ring (the old
   * narrow band was 7 % of the cap and read as one). */
  float flank = uNearDiscShadeAmt * (1.0 - key) * 0.55;
  float base = smoothstep(1.0 - uDomeBase.y, 1.0, rr);
  detail *= mix(1.0, uDomeBase.x, base);
  return mix(detail, uNearDiscShade * mix(0.86, 1.0, bead), clamp(flank, 0.0, 0.8));
}

/** The disc: its florets in a PHYLLOTAXIS pattern across the disc's own plane
 * (nearestFloret), which is how a real cap packs - no rows, no wedges, no square
 * grid, no polar singularity. Each floret is a raised bullet with its OWN bump
 * normal, so the beads catch the key light differently as the head turns; the
 * albedo barely moves, because an outline around every bead is what turned the
 * first cut into a blackberry. The whole pattern fades with the floret's own
 * screen size, and past it the cap falls to the reference photo's mean gold. */
vec3 discColour(vec3 n, out vec3 nOut) {
  nOut = n;
  float rr = length(vUv);
  /* the lattice lives in ARC LENGTH (vArcK), so a bullet on the steep flank is
   * the same size in 3-D as one on the flat top; rr stays in plan units because
   * the rim masks are about the silhouette, not the surface */
  vec2 p = vUv * vArcK;
  float K = 3.1415927 * uDome.z * uDome.z * 0.25; // florets over the disc
  float c = inversesqrt(K); // one floret's cell radius: K florets, unit disc
  float pitch = 2.0 * c; // one floret's own diameter, in paint units
  /* A head seen low is a THIN band: one axis of the disc's screen derivative is
   * resolved and the other is not, and taking the worst of the two faded the
   * whole cap to flat gold at exactly the angle where the bullets are what makes
   * the silhouette. Bias the estimate toward the axis that IS resolved. */
  float aaX = abs(fwidth(p.x));
  float aaY = abs(fwidth(p.y));
  float aa = mix(min(aaX, aaY), max(aaX, aaY), 0.35);
  /* w is FLORETS PER PIXEL (aa is uv per pixel, uDome.z florets per disc
   * radius). A real cap still shows its florets when they are 2-3 px wide - the
   * reference photo at this scale does - so the grain holds until a floret is
   * about 2 px (w = 0.5) and is gone by 1.2 px (w = 0.85). The old window killed
   * the whole pattern at 3 px, which is exactly the scale of the lab head view,
   * and the cap fell to a flat gold polygon. */
  float w = aa * uDome.z;
  float grain = 1.0 - smoothstep(0.2, 0.55, w);
  // past the fade the search cannot be seen, so do not pay for it
  if (grain <= 0.002) return uNearDiscMean;
  vec2 bestOff = vec2(0.0);
  float kBest = 0.0;
  float dist = nearestFloret(p, K, c, bestOff, kBest);
  vec3 detail = bulletShade(n, rr, pitch, aa, grain, bestOff, dist, kBest, nOut);
  /* Past the grain fade the florets are gone, and what is left must be the
   * PHOTO's own mean gold - sRGB (212,154,39) = uNearDiscMean - not whatever
   * the detail happens to average to (the review: "a darker orange").
   * Rescaling the detail to the sample's luminance keeps the bullets' shading
   * shape while pinning the mean, so the fade is invisible in tone. */
  vec3 L = vec3(0.2126, 0.7152, 0.0722);
  float meanL = dot(uNearDiscMean, L);
  return mix(uNearDiscMean, detail * (meanL / max(dot(detail, L), 1e-4)), grain);
}
`,ie=`/* forb/headFrame.glsl - the forb plant's ground frame, its stem line and its
 * head basis, shared by EVERY shader that places a forb part: forb.vert.glsl
 * (leaves, stems, head cards) and forbHead.vert.glsl (the real-geometry near
 * head). The near head must sit exactly where the card head sits, so the
 * placement math exists once, here.
 *
 * The includer declares the attributes this chunk reads (aXZ, aBase, aSize,
 * aNrm, aSeed, aIdx) and must include lib/hash.glsl and lib/wind.glsl first.
 * \`aPart\` must also exist: forb.vert.glsl declares it as an attribute, the head
 * mesh as a const 2.0 (its vertices are all head vertices).
 *
 * Outputs: Frame (ground frame + one wind sample per plant), Stem (the curved
 * stem line and its tip, wind bend included) and HeadFrame (the disc's face
 * normal and its in-plane axes).
 * Invariants:
 *   - makeStem(f, t) takes t as a PARAMETER, not the aT attribute, so a shader
 *     without aT (the head mesh, which places its own vertices) can ask for the
 *     tip (t = 1) and get the same line the strip drew;
 *   - headFrame() is view-independent except for uHeadNodRad (0 by default);
 *     a head never turns as the viewer walks;
 *   - the per-part hashes are keyed by (plantKey(), stem index + salt), where
 *     plantKey() is the per-plant part of aSeed (the species is f.sp): moving a
 *     plant between buffer slots must not re-roll its shape (the identity rule).
 * How to change safely: both materials include this file, so a change here moves
 * the card and the near head together - that is the point. Re-run the forb
 * golden before tuning a number: numbers belong in config, not here. */

attribute vec2 aXZ;
attribute vec4 aBase;
attribute vec4 aSize;
attribute vec2 aNrm;
attribute float aSeed;
attribute float aIdx;

uniform vec3 uStemWidth3; // per species: stem width, metres
uniform float uStemRingFrac;
uniform vec3 uStemLeanMin3; // per species: lean min, rad
uniform vec3 uStemLeanRng3; // per species: lean range, rad
uniform vec3 uStemCurve3;   // per species: extra tip bend, rad
uniform vec2 uSway;
uniform vec2 uWindDir;
uniform float uWindSpeed;
uniform float uTime;
uniform float uGust;
uniform vec3 uKeyDir;      // the shared U key: the head leans toward it
uniform float uHeadNodRad; // camera nod, rad (0 = view-independent card)
uniform vec3 uHeadTiltMin3; // least tilt of the head disc, per species, rad
uniform vec3 uHeadTiltMax3; // most tilt of the head disc, per species, rad
uniform float uHeadTiltSpreadRad; // random spread of the lean azimuth, rad
uniform float uHeadQuads; // TEMPLATE maximum of head cards per stem
// ?dandbg=1 probe: forces plausible sizes (see forb.vert.glsl).
uniform float uDbg;
uniform vec4 uPlantJit; // per-plant response: (amp, rate, dirRad, heightJit)

/** Pick a per-species uniform component from the packed species id
 * (floor(aSeed): 0 dandelion, 1 oxeye daisy, 2 yarrow). Species 3 (poppy, see docs/G13_HABITAT.md 7) has NO component: the last branch takes everything >= 1.5, so a poppy
 * wears the yarrow's leaf and stem form - deliberate, and the one exception
 * (nBunch) is overridden in forb.vert.glsl. */
float speciesPick(vec3 perSpecies, float sp) {
  vec3 m = sp < 0.5 ? vec3(1.0, 0.0, 0.0) : (sp < 1.5 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0));
  return dot(perSpecies, m);
}

/** The plant's OWN hash key. aSeed packs (species, fract(seed)) and hashCell
 * FLOORS its input, so hash12(vec2(aSeed, ..)) handed every plant of a species
 * the same value - the field swayed, tilted and grew as one body. fract()
 * isolates the per-plant part; the species is still f.sp, so a per-species pick
 * is speciesPick(u..., f.sp) and never needs the raw seed. EVERY shader that
 * places a part must key with this, or the card and the near head land on
 * different stems. */
float plantKey() {
  return fract(aSeed) * 4096.0;
}

/** The stem a part belongs to. Leaves and stems carry their own index in aIdx;
 * a head card PACKS (stem, bunch) as stem*uHeadQuads + bunch (forbTemplate),
 * so the stem is the quotient - without this the head would hash a different
 * stem line than the strip draws and float off its own stalk. */
float stemIndex() {
  return aPart > 1.5 ? floor(aIdx / uHeadQuads) : aIdx;
}

struct Frame {
  vec3 up;
  vec3 east;
  vec3 f2;
  vec3 base;
  vec4 sz;
  float sp;
  vec3 bendDir;
  float sway;
};

struct Stem {
  vec3 base;
  vec3 across;
  vec3 dirS;
  vec3 tip;
  float h;
  float tipBend;
};

/** The plant's ground frame, the per-plant wind sample and the ?dandbg sizes. */
Frame makeFrame() {
  Frame f;
  f.up = normalize(vec3(aNrm.x, 1.0, aNrm.y));
  f.east = normalize(cross(f.up, vec3(0.0, 0.0, 1.0)));
  f.f2 = cross(f.east, f.up);
  f.base = vec3(aXZ.x, aBase.x, aXZ.y);
  // ?dandbg=1: force sizes that cannot hide (leaf 0.35 m, stem 1.2 m, head
  // 0.16 m) so a dead instance upload still paints, instead of collapsing
  // every plant to its base point.
  f.sz = mix(aSize, vec4(0.35, 1.2, 0.16, aSize.w), uDbg);
  // One wind sample per plant (not per part): the gust field at the plant's
  // own spot, the same windAt() the grass blades use (F1: one wind field).
  vec2 w = windAt(aXZ, uWindDir, uWindSpeed, uGust, uTime);
  float phase = hash12(vec2(plantKey(), stemIndex() + 0.5)) * 6.2831853;
  /* ONE wind, many responses: the field swayed, grew and tilted as one body.
   * windAt stays shared so the gust still TRAVELS across the field; what becomes
   * per-plant is the RESPONSE: amplitude, rate, and the direction the bend is
   * felt along (dirJit rotates the bend inside the horizontal plane). */
  float amp = 1.0 + (hash12(vec2(plantKey(), stemIndex() + 71.0)) - 0.5) * uPlantJit.x;
  float rate = uSway.y * (1.0 + (hash12(vec2(plantKey(), stemIndex() + 83.0)) - 0.5) * uPlantJit.y);
  f.sway = uSway.x * length(w) * amp * (0.7 + 0.5 * sin(uTime * rate + phase));
  float dirJit = (hash12(vec2(plantKey(), stemIndex() + 97.0)) - 0.5) * uPlantJit.z;
  vec2 wd = vec2(w.x * cos(dirJit) - w.y * sin(dirJit), w.x * sin(dirJit) + w.y * cos(dirJit));
  f.bendDir = normalize(vec3(wd.x, 0.0, wd.y) + f.up * 0.001);
  f.sp = floor(aSeed);
  return f;
}

/** The stem line, shared by the strip, the head card and the near head so the
 * head welds to the tip. \`t\` is the parameter the caller wants dirS at (the
 * strip passes its own aT, a head passes 1). */
Stem makeStem(Frame f, float t) {
  Stem s;
  // (docs 2.4): the stem LEANS per species and CURVES - the tilt grows
  // with t as ang(t) = (lean + curveK*t)*t, so the strip bends instead of
  // marching straight; curveK is signed per stem (no two stems arc alike).
  // dirS is used by BOTH the strip and the head-tip weld, so they cannot
  // drift apart.
  float si = stemIndex();
  // height jitter (uPlantJit.w): 1 +- w/2 of the species height, per plant
  s.h = f.sz.y * (1.0 + (hash12(vec2(plantKey(), si + 3.0)) - 0.5) * uPlantJit.w);
  float stemAng = aBase.y + hash12(vec2(plantKey(), si + 11.0)) * 6.2831853;
  vec3 stemFlat = normalize(cos(stemAng) * f.east + sin(stemAng) * f.f2 + f.up * 0.02);
  float lean = speciesPick(uStemLeanMin3, f.sp) +
    speciesPick(uStemLeanRng3, f.sp) * hash12(vec2(plantKey(), si + 17.0));
  float curveK = speciesPick(uStemCurve3, f.sp) *
    (hash12(vec2(plantKey(), si + 29.0)) * 2.0 - 1.0);
  s.base = f.base + stemFlat * (uStemRingFrac * f.sz.x * 0.5);
  s.across = normalize(cross(f.up, stemFlat));
  s.tipBend = f.sway * s.h * 0.5;
  s.dirS = normalize(f.up * cos((lean + curveK * t) * t) +
    stemFlat * sin((lean + curveK * t) * t));
  s.tip = s.base +
    normalize(f.up * cos(lean + curveK) + stemFlat * sin(lean + curveK)) * s.h +
    f.bendDir * s.tipBend;
  return s;
}

/* The disc's own plane: M1b (docs/G10_FLOWERS.md ref 09) - a lean azimuth drawn
 * from uHeadTiltSpreadRad around the sunward anchor (a full 6.28 = every
 * direction equally often) and a tilt drawn from (uHeadTiltMin3, uHeadTiltMax3),
 * so a head never turns as you walk and no two stems of a clump face the same
 * way. uHeadNodRad is the old 40-degree camera nod kept as a number; at 0 its
 * term vanishes. */
struct HeadFrame {
  vec3 faceN;
  vec3 tA;
  vec3 tB;
};

HeadFrame headFrame(Frame f, Stem s) {
  vec3 sunFlat = normalize(vec3(uKeyDir.x, 0.0, uKeyDir.z) + 1e-4);
  float az = atan(sunFlat.z, sunFlat.x)
    + (hash12(vec2(plantKey(), stemIndex() + 57.0)) - 0.5) * uHeadTiltSpreadRad;
  vec3 leanDir = vec3(cos(az), 0.0, sin(az));
  float tilt = mix(speciesPick(uHeadTiltMin3, f.sp), speciesPick(uHeadTiltMax3, f.sp),
    hash12(vec2(plantKey(), stemIndex() + 41.0)));
  vec3 toCam = cameraPosition - s.tip;
  vec3 toCamFlat = normalize(vec3(toCam.x, 0.0, toCam.z) + 1e-4);
  HeadFrame h;
  h.faceN = normalize(f.up * cos(tilt + uHeadNodRad)
    + leanDir * sin(tilt) + toCamFlat * sin(uHeadNodRad));
  h.tA = normalize(cross(h.faceN, abs(h.faceN.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  h.tB = cross(h.faceN, h.tA);
  return h;
}
`,ae=`/* The dandelion head's GRADE, in ONE place (docs/G12_REFERENCE_PASS.md round 7
 * hand-over item). The near-geometry head (forbHeadDandelion.frag.glsl) and the far
 * card (forb.frag.glsl, the head branch for species 0) both call it, so the switch
 * between them at the fade distance cannot show a colour jump.
 * Inputs: gl_FragColor, and uGrade = (saturation gain, brightness gain, additive
 *   blue floor, GREEN trim), filled from config/forbNearHeadDandelion.ts (gradeSat,
 *   gradeGain, gradeBlueFloor, gradeGreenCut) by BOTH
 *   render/veg/nearHeadMaterial.ts and render/veg/forbUniforms.ts - one source.
 * Where it runs: AFTER <tonemapping_fragment> and BEFORE <colorspace_fragment>,
 *   i.e. in tone-mapped linear. Below tonemapping the eye does not see the change;
 *   after colorspace it is applied in sRGB and doubles up.
 * Invariants: the clamp comes BEFORE the gain - desaturating a bright saturated
 *   pixel drives BLUE negative (mix(l, rgb, 1.2) is l + 1.2*(b - l) < 0), and a
 *   floor added to a negative number is still negative, so it would clamp to 0 and
 *   the centre would keep B = 0. The floor stays additive and linear.
 * How to change safely: this chunk DECLARES uGrade, so a shader that includes it
 *   must not declare it again; keep the call gated to the dandelion head - the
 *   daisy, the yarrow, the leaves and the stems are not graded. */
uniform vec4 uGrade;

void applyDandGrade() {
  float l = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  gl_FragColor.rgb =
      max(mix(vec3(l), gl_FragColor.rgb, uGrade.x), vec3(0.0)) * uGrade.y;
  gl_FragColor.g *= uGrade.w;
  gl_FragColor.b += uGrade.z;
}
`,oe=`/* forb/headPlace.glsl - the shared tail of the near-head vertex shaders: take a
 * point and normal already in WORLD metres and fill the varyings every head
 * painter reads (the world pair for lighting/fog, view depth, and clip position).
 *
 * Inputs: p, n in world space; the including shader MUST declare vWorld, vNormal
 *   and vViewZ first (lib/vegFrag.glsl on the fragment side, locally on the
 *   vertex side).
 * Outputs: those three varyings plus gl_Position. Nothing else - the dissolve,
 *   the species gates and the pattern varyings stay with the species.
 * Invariants: no world->world transform happens here: the caller has already
 *   resolved the head frame, so both head meshes land on the same stem tip.
 * How to change safely: forbHead.vert.glsl and forbHeadDandelion.vert.glsl both
 *   include this; a new shared varying goes into BOTH declarations, never here. */
#include "lib/horizonRule.glsl"
#ifdef HZ_RULE
uniform vec2 uFarFade; // the forb field's band (the field's own uniform object)
varying float vHaze;
#endif
void headPlace(vec3 p, vec3 n) {
#ifdef HZ_RULE
  // the horizon rule: the head sinks with its stem (the same hzLeave as forb.vert)
  vec2 hz = hzLeave(aXZ, distance(aXZ, cameraPosition.xz), uFarFade.y, uFarFade.y - uFarFade.x);
  p.y -= hz.x * HZ_FLOWER_SINK;
  vHaze = hz.y;
#endif
  vec4 world = vec4(p, 1.0);
  vWorld = world.xyz;
  vNormal = n;
  vec4 mv = viewMatrix * world;
  vViewZ = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`,se=`/* headRayShade.glsl - the darkening a ray floret carries: its own fold band, the
 * edges, the root against the disc, the layer under the upper one, the cap's cast
 * shade and the band where a neighbour lies over it. Chunk of forbHead.frag.glsl
 * (include it after lib/hash.glsl, forb/headUniforms.glsl and the varyings).
 * Inputs: vAzim (the ray's own azimuth, the per-strap hash seed), vLayer,
 *   vRadial (its outward direction), vCast (side, width of the neighbour's band),
 *   vShade, uDaisyC.w, uPetalFoldShade, uNearShade, uNearRootTint, uPetalA.y,
 *   uDomeCast, uNearNeighbour / uNearNeighbourAmt, uKeyDir.
 * Outputs: col darkened in place. All darkening, no specular, no albedo change.
 * Invariants:
 *   - the midrib is SHADING, never a painted line, and its strength varies strap
 *     to strap so no two rays carry the same band;
 *   - the crossing band lands on SOME straps only (the hash is on the RECEIVING
 *     strap): a band on every one of them is a grey ring, not a sward.
 * How to change safely: keep every term a multiply or a mix toward a cool grey;
 *   anything that brightens a ray belongs in petalColour, not here. */

void rayDarken(inout vec3 col, float lat, float t) {
  /* The midrib is SHADING, not a painted line: a wide soft Gaussian (uPetalFold
   * .x strength, .y width as a share of the half-strap) whose strength varies
   * strap to strap, so no two rays carry the same band. */
  float foldK = 0.35 + 1.05 * hash12(vec2(vAzim * 57.3, 5.0));
  col *= 1.0 - uDaisyC.w * uPetalFoldShade.x * foldK
    * exp(-pow(lat / max(uPetalFoldShade.y, 1e-3), 2.0));
  col *= mix(1.0, uNearShade.z, pow(abs(lat), 3.0));
  col *= mix(1.0, uNearShade.y, t * t);
  // the root shade hugs the first 7 % of the ray (exp(-t*14)); at exp(-t*5) it
  // ran a third of the way up each strap and read as a stripe at the disc edge
  col *= 1.0 - uNearShade.w * exp(-t * 14.0);
  // the root leaves the receptacle, not a white stem: greyer, a trace of green,
  // gone by the first eighth of the strap
  col = mix(col * uNearRootTint, col, smoothstep(0.0, 0.14, t));
  // the lower ring only reads darker when a second ring actually lies over it
  col *= mix(1.0, uNearShade.x, (1.0 - step(1.5, vLayer)) * step(0.5, uPetalA.y));
  /* The cap's own cast shade, with no shadow pass: the dome is uDome.y tall at
   * uDome.x radius, so a ray whose OWN radial direction points away from the sun
   * lies under its flank near the root. The reach grows as the sun drops; this is
   * what gives a head in open shade a lit side and a shaded side. */
  vec2 sunAz = normalize(uKeyDir.xz + vec2(1e-4, 0.0));
  float away = smoothstep(0.4, -0.7, dot(sunAz, normalize(vRadial.xz + vec2(1e-4, 0.0))));
  float reach = mix(uDomeCast.y * 0.25, uDomeCast.y, 1.0 - clamp(uKeyDir.y, 0.0, 1.0));
  col *= 1.0 - uDomeCast.x * away * (1.0 - smoothstep(reach * 0.2, reach, t));
  /* The crossing band, with no shadow pass: every ray pitches by its own angle,
   * so the vertex shader hands down WHICH edge the next ray lies over (vCast.x)
   * and how wide that band is (vCast.y). Only SOME straps overhang their
   * neighbour - the hash is on the receiving strap - because a band on every one
   * of them is a grey ring, not a sward. Soft edges, cool colour: this is the
   * head's main depth cue now that the midrib is no longer a dark line. */
  float caster = step(0.62, hash12(vec2(vAzim * 71.0, 17.0)));
  float over = caster
    * (1.0 - smoothstep(0.15, 1.0, abs(lat - vCast.x) / max(vCast.y, 1e-3)));
  over *= 1.0 - smoothstep(0.75, 1.0, t);
  col = mix(col, uNearNeighbour * uNearNeighbourAmt * vShade, over);
}
`,ce=`/* forb/headUniforms.glsl - the species-head uniform block: the colours and the
 * pattern numbers of the dandelion crown, the oxeye daisy disc/rays and the
 * yarrow corymb, plus the head-only lighting terms.
 * Why a chunk: TWO materials paint a forb head - the card (forb.frag.glsl) and
 * the real-geometry near head (forbHead.frag.glsl) - and a hand-over between
 * them must not change a colour. Every number here is a FORBS_V1.head.* /
 * FORBS_V1.colour entry packed by render/veg/forbUniforms.ts.
 * Inputs: none (declarations only). Outputs: the uniforms the head painters in
 *   forb/daisy.glsl, forb/yarrow.glsl and forbHead.frag.glsl read.
 * Invariants: the packing comments (which component is what) are the contract
 *   with forbUniforms.ts; a new number goes to config first, then here.
 * How to change safely: both includers see the change at once - that is the
 *   point. resolveGlsl does not recurse, so each consumer includes it itself. */

/* head colours (FORBS_V1.colour): lemon ray + deeper core. */
uniform vec3 uDandRay;
uniform vec3 uDandCore;
/* DANDELION parasol: .y is the share of its colour the UNDERSIDE keeps. */
uniform vec2 uDandParasol;
/* DANDELION ray crown (FORBS_V1.head.dandelion, packed by forbUniforms.ts):
 *   uDandRay3 (fadeFromAa, fadeToAa, solid centre radius, rays per head)
 *   uDandRay4 (near tip, far tip, per-ray brightness spread, angular keep)
 *   uDandRay5 (seam half-width, seam depth, core depth, ray width curve)
 * Radii are card uv: the card spans -1..1, so a head N px wide has aa ~ 2/N. */
uniform vec4 uDandRay3;
uniform vec4 uDandRay4;
uniform vec4 uDandRay5;
uniform vec3 uDaisyPetal;
uniform vec3 uDaisyDisc;
uniform vec4 uDaisyH; uniform vec2 uDaisyI; uniform vec3 uDaisyRing;
uniform vec3 uYarrow;
/* ---- DAISY head pattern (docs/G10_FLOWERS.md). Every number is
 * FORBS_V1.head.daisy (src/config/forbHeads.ts), packed by forbUniforms.ts:
 *   uDaisyA (petalCount, backRingOffsetSteps, innerR, halfWidth)
 *   uDaisyB (strapFrac, tipMin, tipVar, angleJitterRad)
 *   uDaisyC (widthJitter, backShade, backShadowWidth, creaseDark)
 *   uDaisyD (creaseWidth, tipBend, fadeHalfWidths, discShare)
 *   uDaisyE (floretPitch, floretGoldenAngleRad, floretJitter, floretEdgeDark)
 *   uDaisyF (discDome, junctionWidth, junctionDark, discRimStart)
 *   uDaisyG (backLengthMul, petalShadeVar, floretFadePitches, floretMeanDark).
 *   uDaisyMeanMix far mean mix; uDaisyDiscRim the orange rim of the eye;
 *   uDaisyH (domeLight, ringMix, ringFrom, ringTo); uDaisyI (rootDark, rootFall).
 * Spaces: the card's own uv (vUv, rotated by the plant spin) - r is a
 * fraction of the card radius, th the azimuth in radians. ---- */
uniform vec4 uDaisyA;
uniform vec4 uDaisyB;
uniform vec4 uDaisyC;
uniform vec4 uDaisyD;
uniform vec4 uDaisyE;
uniform vec4 uDaisyF;
uniform vec4 uDaisyG;
uniform float uDaisyMeanMix;
uniform vec3 uDaisyDiscRim;
/* (ridgeAmp, ridgeCount, tipNotch, discSunShade): fine lengthwise ridges on the
 * petals, the share of petals whose tip is notched rather than blunt, and how
 * far the side of the disc that turns from the sun falls into shade. */
uniform vec4 uDaisyJ;
/** albedo of the grey-blue shade on a petal: ridges, the collar beside the disc
 * and petals that turn away. Pure white survives only on the crests. */
uniform vec3 uDaisyPetalShade;
/* CARD-ONLY (cool, root, shadeVar multipliers, spare): applied inside forb/daisy.glsl,
 * which the far card includes alone. The near mesh declares it and never reads it. */
uniform vec4 uDaisyCard;
/* ---- YARROW bunch pattern (docs/G10_FLOWERS.md). Every number is
 * FORBS_V1.head.yarrow (src/config/forbHeads.ts), packed by forbUniforms.ts:
 *   uYarrowA (domeSoftFrom, gapDark, rimDark, edgeJitter)
 *   uYarrowB (upBias, toneJit, centreWarm, unused)
 *   uYarrowC (bunchDome, -, -, -)
 * uYarrow is the white of the ray florets, uYarrowGold the eye of each. ---- */
uniform vec3 uYarrowGold;
uniform vec4 uYarrowA;
uniform vec4 uYarrowB;
uniform vec4 uYarrowC;
/* head lighting: the translucent-petal
 * diffuse floor, and the shade that keeps an edge-on card from drawing a
 * bright dashed streak. Both apply to the HEAD only (vPart > 1.5). */
uniform float uHeadDiffuseFloor;
uniform float uHeadEdgeShade;
uniform float uHeadEdgeFrom;
`,le=`/* forb/headVert.glsl - the shared VERTEX preamble every near-head shader needs: the
 * plant hash, the wind, the stem and head frame, the placement tail, and the turn the
 * head's own azimuth ring uses.
 * Purpose: these five lines are not a per-species choice - every near head is placed on
 *   a live forb instance through makeStem()/headFrame()/headPlace(), so the alternative
 *   was four copies of the same preamble drifting apart (the yarrow's aPart and the
 *   dandelion's aPart are already different numbers).
 * Inputs: none (declarations and one pure helper).
 * Outputs: aPart (the stem slot this mesh occupies: 2 = the head), the four chunks, and
 *   turnZ() - turn a head-frame point or direction about the head's axis.
 * Invariants: aPart is declared BEFORE headFrame.glsl reads it.
 * How to change safely: every near-head vertex shader changes with it. */
const float aPart = 2.0;
#include "lib/hash.glsl"
#include "lib/wind.glsl"
#include "forb/headFrame.glsl"
#include "forb/headPlace.glsl"

/** turn a head-frame point or direction about the head's axis */
vec3 turnZ(vec3 v, float ca, float sa) {
  return vec3(v.x * ca - v.y * sa, v.x * sa + v.y * ca, v.z);
}
`,ue=`/* forb/plume.glsl - the GRASS PLUME head (R2 CP2.7, docs/realism/R2_grass.md).
 * The head is TWO crossed quads the vertex shader stood on the stem tip; this
 * paints them from the baked seed-spike card (render/veg/plumeCardBake.ts,
 * published into the shared bundle as uPlumeCard + its alpha-weighted mean
 * uPlumeMean). The texture is ALPHA-TESTED at 0.5 - this pass has no blending,
 * discard keeps the depth buffer honest (the daisy's fringe, same contract).
 * Beyond uPlumeB.x metres the card is PAINTED flat with the mean: there the
 * spike is a few pixels and its texture would only shimmer as the camera moves
 * (the poppy's far-card rule, and the mean is the bake's, never a second copy).
 * Light: the file's head model (half-lambert on the card normal, the up-mixed
 * hemisphere, the sun's shadow through vegShadowKey); the species' extra
 * transmission is the line in main(). Inputs: vUv (card uv 0..1 from headPart),
 * vNormal, vHeadDist. All numbers: config/grass/plume.ts via forbUniforms. */
uniform sampler2D uPlumeCard;
uniform vec3 uPlumeMean; // the bake's alpha-weighted linear mean (U.uPlumeMean)
uniform vec2 uPlumeB; // (farM, transmit): uPlumeB.y is read in main(), not here

vec3 plumeHead(out vec3 headNrm) {
  headNrm = vNormal; // the card plane; the file's DoubleSide flip still applies
  if (vHeadDist > uPlumeB.x) return uPlumeMean;
  vec4 c = texture(uPlumeCard, vUv);
  if (c.a < 0.5) discard;
  return c.rgb;
}
`,de=`/* forb/poppy.glsl - the POPPY far card (docs/G13_HABITAT.md 7), moved out of
 * forb.frag.glsl's headAlbedo when the grass plume (R2 CP2.7) needed the file's
 * last lines. Four broad petals in a shallow bowl, so far off the card it is a
 * red disc with ONE dark dot in it - the brief's own description of a poppy at
 * field distance. No ray carving and no veins: a head at 20 m is 3 px and any
 * structure there shimmers as the camera moves. The margin is lobed by
 * cos(4*th) so the circle breaks into four at 10-25 px.
 * Inputs: r, th the frag computed from the rotated card uv, rot the head's own
 * spin. Uniforms: uPoppyCard / uPoppyPetal / uPoppyDotCol (forbUniforms.ts). */

vec3 poppyCard(vec2 q, float r, float th, float rot, out vec3 headNrm) {
  headNrm = vNormal;
  float lobed = 1.0 - uPoppyCard.y * (0.5 + 0.5 * cos(th * 4.0 + rot));
  if (r > lobed) discard;
  float aa = max(abs(dFdx(q.x)), abs(dFdy(q.y))) + uPoppyCard.z;
  float onDot = 1.0 - smoothstep(uPoppyCard.x - aa, uPoppyCard.x + aa, r);
  return mix(uPoppyPetal, uPoppyDotCol, onDot);
}
`,fe=`/* forb/yarrow.glsl - one YARROW BUNCH: one SOFT DOME of the flat-topped corymb.
 * Included by forb.frag.glsl after the varyings and the uYarrow* uniforms
 * (config/forbHeads.ts, head.bunches.yarrow = 5 overlapping cards per stem).
 * Inputs: the card coordinates q/r/th, vSeed, vBunch, vTanA/vTanB, vNormal.
 * Output: linear albedo and the dome's shading normal.
 * Invariants: NO screen-space pattern and NO dither anywhere - the head is a few
 * pixels at 12 m and a few dozen at 4 m, so everything here is a shape that
 * survives minification: a dome silhouette (the coverage 50 % line), a dark skirt
 * where domes overlap, one per-bunch tone, and a normal pushed toward world up.
 * How to change safely: keep it monotone in r (no periodic term), keep every
 * per-bunch hash on vBunch/vSeed, and never re-add a discard inside the dome -
 * the hand-off to the near mesh (nearYarHandoff) is what removes the card close
 * up, not holes in it. */
vec3 yarrowBunch(vec2 q, float r, float th, out vec3 headNrm) {
  /* ragged outline: two low azimuth harmonics, phase hashed per bunch, amplitude
   * uYarrowA.w of the radius. This is the only irregularity the silhouette gets. */
  float ph1 = hash12(vec2(vSeed, vBunch + 1.0)) * 6.2831853;
  float ph2 = hash12(vec2(vSeed, vBunch + 9.0)) * 6.2831853;
  float rim = 1.0 + uYarrowA.w * (0.6 * sin(th * 3.0 + ph1) + 0.4 * sin(th * 5.0 + ph2));
  float rn = r / max(rim, 1e-3); // 0 at the dome centre, 1 at its wobbled rim
  /* Coverage falls from the plateau (uYarrowA.x) to nothing at the rim, and the
   * silhouette is that fall's 50 % line - a SOFT EDGE, not a dither. Round 4's
   * game plate showed the old cell grid reading as a stippled checker from 4 to
   * 12 m, which is what this replaced. */
  float skirt = smoothstep(uYarrowA.x, 1.0, rn);
  if (skirt > 0.5) discard;
  /* the gaps: every skirt darkens toward its edge (uYarrowA.y) and the LOWER rim
   * darkens again (uYarrowA.z), so where two domes overlap the reader sees a
   * crease, and the mass sits on a shaded underside instead of glowing round. */
  float qy = rn * sin(th); // -1 at the bottom of the card, +1 at the top
  float under = skirt * (0.55 + 0.45 * smoothstep(0.0, -0.6, qy));
  float tone = 1.0 - uYarrowB.y * hash12(vec2(vSeed, vBunch + 31.0));
  vec3 col = uYarrow * mix(1.0, uYarrowA.y, skirt) * mix(1.0, uYarrowA.z, under) * tone;
  /* a hint of gold left at the plateau centre: a few-pixel cap keeps a warm heart
   * without the whole head going yellow at a distance. */
  col = mix(col, uYarrowGold, uYarrowB.z * (1.0 - smoothstep(0.0, 0.5, rn)));
  /* the normal: domed outward at the skirt (uYarrowC.x) AND pushed toward world
   * up (uYarrowB.x), so the cap faces the sky and reads as a level plate of light
   * the way the near florets do, instead of a card catching a grazing sun. */
  vec3 tanR = r > 1e-4 ? normalize(vTanA * q.x + vTanB * q.y) : vTanA;
  headNrm = normalize(
    vNormal + tanR * (uYarrowC.x * rn * rn) + vec3(0.0, uYarrowB.x, 0.0)
  );
  return col;
}
`,h=`/* forb.frag.glsl - shade the forb (dandelion, daisy or yarrow) with the
 * SAME terms grass.frag.glsl uses, so a flower and the sward under it cannot
 * disagree about the sun: half-lambert diffuse (Burley wrap - the quads are
 * flat cards and |N.L| goes black along the view axis), up-biased hemisphere
 * ambient with root AO, back-lit translucency on the leaves, the ground's own
 * wet sheen, and the identical aerial-perspective block (cloud-overridden sky,
 * altitude falloff, bank fog).
 * Inputs (varyings from forb.vert.glsl): vWorld/vNormal world, vUp 0 at the rosette root
 *   -> 1 at the head, vColour the per-plant albedo (dry-field wilted and jittered in the
 *   vertex), vViewZ fog depth, vKeep the sea gate (0 under the sea foot - the range fade is
 *   a vertex SHRINK now, so this is 0/1 and the bayer discard only removes the sea cut).
 * Uniforms (beyond the lib chunks' shared bundle): uRootShade/uTipShade albedo
 *   multipliers along vUp, uRootAo ambient occlusion at the rosette centre (the clump
 *   shades itself: the contact-darkness that sells "it grows HERE"), uTranslucency
 *   back-lit glow strength at the leaf tip; plus uKeyDir/uKeyColor/uSkyColor/uGroundColor/
 *   fog/sky/clouds/wet from U and, since CP1.9s, the horizon map pair + uSkyAo.
 * Outputs: linear HDR, fogged, tone-mapped and encoded by the renderer chunks
 *   - the same contract as every other world material.
 * Invariants:
 *   - the dissolve is a screen-door discard on the same 4x4 Bayer matrix the blades use,
 *     decided BEFORE lighting (opaque, depth-writing, unsorted - an alpha blend would
 *     need sorting and would brighten the fog behind);
 *   - NO specular: the wet term owns a leaf's sheen; a shiny pom is plastic (the moss rule).
 * How to change safely: the key and the aerial perspective are the shared
 *   chunks \`vegKeyLight\`/\`vegAtmosphere\` (lib/vegLight.glsl, lib/atmosFog.glsl),
 *   the dither is lib/dither.glsl - a lighting change lands there, not here. */
#include "lib/hash.glsl"
#include "lib/vegFrag.glsl"
#include "lib/horizon.glsl" // CP1.9s: the sky-visibility map, for the ambient only

uniform float uRootShade;
uniform float uTipShade;
uniform float uRootAo;
uniform float uTranslucency;
/* The species-head uniforms live in a chunk (forb/headUniforms.glsl) because
 * the card and the real-geometry near head must not disagree about a colour. The
 * dandelion head therefore takes the SAME grade chunk (forb/headGrade.glsl) as the
 * near mesh, from the SAME config numbers, applied after tonemapping and gated to
 * vPart > 1.5 && vSpecies < 0.5 - the daisy, the yarrow, the leaves and the stems
 * are not graded and their pixels do not move. */
#include "forb/headUniforms.glsl"
/* round 7 hand-over: the SAME grade chunk the near-geometry head includes, so the
 * dandelion head cannot change colour at the switch. */
#include "forb/headGrade.glsl"
uniform float uCardBlueExtra; // round 9 item 3: far-card-only blue, added after the shared grade
/* The near-head hand-over (docs/G12_FLOWERS.md 4): (active, fadeFromM,
 * fadeToM). \`active\` is the system's armed flag times the AGL fade - 0 unless
 * the look arm is on, so the card is untouched by default. While the near-head
 * mesh is drawn it dissolves IN on the same bayer threshold this card gives up,
 * so a head is drawn exactly once at any distance. */
uniform vec3 uNearHead;
/* the same hand-over for the DANDELION's real pompom (forbHeadDandelion.*):
 * (active, fadeFromM, fadeToM) on this species' own band. */
uniform vec3 uNearDand;
uniform vec3 uNearYarrow;
uniform vec3 uNearPoppy;
/* the PLANT distance the vertex measured, so the head card and the near-head
 * mesh hand over on the same number (see uNearHead above). */
varying float vHeadDist;

varying float vUp;
varying vec3 vColour;
varying float vPart;
varying float vSpecies;
/* The POPPY far card (config/forbHeads.ts poppyCard + the near mesh's two albedos):
 * uPoppyCard = (dark dot radius, four-petal lobe depth, extra antialias band, spare),
 * uPoppyPetal / uPoppyDotCol = the SAME linear albedos forbHeadPoppy.frag paints. */
uniform vec4 uPoppyCard;
uniform vec3 uPoppyPetal;
uniform vec3 uPoppyDotCol;

varying float vSeed;
/* the head card's own in-plane axes (world), so the fragment can bend the
 * shading normal outward for the disc dome and the drooping petal tips.
 * Leaves/stems write a safe copy; only the head reads them. */
varying vec3 vTanA;
varying vec3 vTanB;
/* which bunch card of the stem this pixel is on (0 for a one-card head): the
 * per-bunch hashes salt on it, so no two bunches of a corymb wear the same
 * floret grid. */
varying float vBunch;

/* The species heads live one file each (one concept per file, and this file was
 * over the length cap with all of them inline): the daisy's ray/strap
 * machinery and the yarrow bunch. Both read the varyings and uniforms declared
 * above, and both write the shading normal the head card needs. */
#include "forb/daisy.glsl"
#include "forb/yarrow.glsl"
#include "forb/poppy.glsl"
#include "forb/plume.glsl"

vec3 headAlbedo(vec3 albedo, out vec3 headNrm) {

    headNrm = vNormal;
    float rot = vSeed * 6.2831853; // no two heads wear the pattern alike
    vec2 q = mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * vUv;
    float r = length(q);
    float th = atan(q.y, q.x);
    if (vSpecies < 0.5) {
      /* DANDELION (ref 09 "a shallow parasol ... rays fan down from a raised
       * centre to a ragged fringe" + the fab_mountain_meadow_06 crop x1010-1125
       * y655-755): a crown of SEPARATE ray florets around a deep gold centre. ONE
       * hash per ray index drives tip AND brightness, so a long ray is a bright
       * ray - the coherence the photo has. rayGap is 1 on a ray line and 0 between
       * rays, and its 1-lines fall inside sector k = floor((th+pi)/step), so the
       * shape and the shade cannot drift apart. Past the solid centre each ray
       * keeps (1 - keep * t^thinPow) of its sector, ending at its own tip inside
       * the card. Below ~7 px per ray it closes to the same plain disc: no shimmer. */
      float aa = max(abs(dFdx(q.x)), abs(dFdy(q.y))); // pixel footprint, uv units
      float rayFade = 1.0 - clamp((aa - uDandRay3.x)
        / max(uDandRay3.y - uDandRay3.x, 1e-3), 0.0, 1.0);
      float nRay = max(uDandRay3.w, 1.0);
      float ix = floor((th + 3.1415927) * (nRay / 6.2831853)); // shape + shade
      float h = hash12(vec2(vSeed, ix));
      float fringe = rayGap(th, nRay, 0.13);
      float rim = uDandRay3.z + 0.05 * h; // ragged edge of the solid centre
      float tip = mix(uDandRay4.x, uDandRay4.y, hash12(vec2(vSeed, ix + 7.0)));
      if (r > tip) discard;
      float reach = clamp((r - rim) / max(tip - rim, 1e-3), 0.0, 1.0);
      if (r > rim && fringe < uDandRay4.w * pow(reach, uDandRay5.w) * rayFade) discard;
      // the seam between neighbouring rays, on the solid centre only
      float seam = (1.0 - smoothstep(uDandRay5.x, 1.0, fringe)) * (1.0 - reach) * rayFade;
      float bright = 1.0 + (h - 0.5) * 2.0 * uDandRay4.z * rayFade;
      float core = 1.0 - uDandRay5.z
        * (1.0 - smoothstep(uDandRay3.z * 0.3, uDandRay3.z, r));
      albedo = mix(uDandCore, uDandRay,
        smoothstep(uDandRay3.z * 0.7, uDandRay3.z * 1.3, r))
        * bright * (1.0 - seam * uDandRay5.y) * core;
    } else if (vSpecies < 1.5) {
      albedo = daisyHead(q, r, th, headNrm);
    } else if (vSpecies < 2.5) {
      /* YARROW (docs/G10_FLOWERS.md): a CORYMB. The vertex shader placed one
       * bunch card at each point of a golden-angle spiral, at its own height and
       * tilt; this paints the card the pixel is on. */
      albedo = yarrowBunch(q, r, th, headNrm);
    } else if (vSpecies < 3.5) {
      /* POPPY (docs/G13_HABITAT.md 7): the red disc with one dark dot. */
      albedo = poppyCard(q, r, th, rot, headNrm);
    } else {
      /* GRASS PLUME (R2 CP2.7): the crossed seed-head cards - forb/plume.glsl. */
      albedo = plumeHead(headNrm);
    }
  return albedo;
}

/** round 6 item 7: a stem's share of the ambient. The sky term on a vertical
 * strip is what made the side plate a pale mint stalk. */
uniform float uStemAmb;
/* The DANDELION's runcinate edge, carved inside the envelope (docs 2.4). Four
 * vec4s, all of them config/forbs.ts species dandelion.leafCarve*:
 *   A (where the end lobe starts, its fall-off power, its width at the base,
 *     lobes per side)
 *   B (sinus depth, the tip's rise, the lobe's size at the root / near the tip)
 *   C (teeth per leaf, tooth amplitude, the OTHER side's phase, the per-leaf jitter)
 *   D (side-vein darkening, the vein's slope, stipple share, spare)
 * vUv = (t along the leaf, signed side), so s = |side| is 0 at the midrib. */
uniform vec4 uDandCarveA;
uniform vec4 uDandCarveB;
uniform vec4 uDandCarveC;
uniform vec4 uDandCarveD;
/** E = (petiole length, petiole half-width, rib half-width at the base, rib taper).
 * F = (fold darkness of the shaded flank, per-leaf brightness spread, noise
 * frequency, noise amplitude). */
uniform vec4 uDandCarveE;
uniform vec4 uDandCarveF;

/* A SMOOTH 2-octave value noise for the dandelion's leaf surface: hash12 at the four
 * cell corners, blended by a smoothstepped fraction, so the stipple reads as a texture
 * instead of the blocky squares a raw hash12(t, s) left behind. */
float dandNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = smoothstep(0.0, 1.0, fract(p));
  float a = mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x);
  float b = mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x);
  return mix(a, b, f.y);
}

/* The dandelion's SILHOUETTE half-width at (t, s), in envelope units. THE SHEAR is
 * the whole shape: the lobe test reads tt = t + shear * s, so a point further out on
 * a flank (larger s) lands on a LOWER t. Every lobe tip then hooks BACK toward the
 * rosette and the arrowhead grows back barbs. Without it w() is one width per t and a
 * lobe can NEVER point back - that was the paper star. Below the petiole the blade is
 * a constant narrow stalk, which also kills the swirl of overlapping lobe bases at the
 * rosette centre. Numbers: config/forbs.ts leafCarveA/B/C/D/E. */
float dandLeafWidth(float t, float s, float side) {
  float tt = t + uDandCarveD.w * s;
  float end = max(uDandCarveA.x, 0.05);
  // one phase per leaf, and a different one per FLANK (side is signed): no two
  // halves match
  float ph = (side > 0.0 ? 0.0 : uDandCarveC.z) + hash12(vec2(vSeed, 3.0)) * uDandCarveC.w;
  float w;
  if (tt > end) {
    // the arrowhead: widest at its base, running down to the tip
    float e = (tt - end) / max(1.0 - end, 1e-3);
    w = (1.0 - pow(e, uDandCarveA.y)) * uDandCarveA.z;
  } else {
    float nl = max(uDandCarveA.w, 0.5);
    float f = fract(tt / end * nl + ph);
    /* a SHORT steep rise to the lobe's tip, then a LONG straight run down to the
     * next sinus. That asymmetry plus the shear is what points a lobe back. */
    w = uDandCarveB.x +
      mix(uDandCarveB.z, uDandCarveB.w, tt / end) *
      smoothstep(0.0, max(uDandCarveB.y, 0.01), f) * (1.0 - f);
  }
  w = mix(uDandCarveE.y, w, smoothstep(0.0, max(uDandCarveE.x, 0.01), t));
  // fine spiny teeth on every edge, both sides
  return w + uDandCarveC.y * abs(fract(tt * max(uDandCarveC.x, 1.0)) - 0.5);
}

/* The dandelion's SURFACE tone: one faint vein per lobe, a pale rib wide at the base
 * and narrowing to the tip (dan_leaf's rib is (161,152,89) against a (168,161,94)
 * blade, so a pale spine, not a bright line), the fold - the flank that turns away
 * from the key sits darker toward its edge, the TONE half of a lean the template
 * cannot carry as a normal - a smooth 2-octave stipple, and one brightness per leaf.
 * Called after the silhouette discard so nothing leaks past the edge. */
float dandLeafTone(float t, float s, float side, float w) {
  float tt = t + uDandCarveD.w * s;
  float ph = (side > 0.0 ? 0.0 : uDandCarveC.z) +
      hash12(vec2(vSeed, 3.0)) * uDandCarveC.w;
  float vn = abs(fract((tt - s * uDandCarveD.y) * max(uDandCarveA.w, 0.5) + ph) - 0.5);
  float rw = max(uDandCarveE.z * (1.0 - uDandCarveE.w * t), 1e-3);
  float tone = (1.0 - uDandCarveD.x * smoothstep(0.06, 0.0, vn)) *
    (1.0 + uDandCarveD.z * (1.0 - smoothstep(0.0, rw, s))) *
    mix(1.0, 0.62, smoothstep(0.55, 1.0, s / max(w, 1e-3)));
  tone *= 1.0 - uDandCarveF.x * (side > 0.0 ? 0.0 : s / max(w, 1e-3));
  /* (nz runs 0.25..1.0; 1.3333 = 1/0.75 centres it on zero, and the octave weights
   * 1 and 0.5 are structure, not tuning.) */
  float nq = max(uDandCarveF.z, 1.0);
  float nz = dandNoise(vec2(t * nq, s * nq * 0.5) + vSeed) +
      0.5 * dandNoise(vec2(t * nq * 2.0, s * nq) + vSeed);
  tone *= 1.0 + uDandCarveF.w * (nz - 0.75) * 1.3333;
  return tone * (1.0 + uDandCarveF.y * (hash12(vec2(vSeed, 11.0)) * 2.0 - 1.0));
}
/** round 6 job 3: the DANDELION's own leaf colour. A per-species colour would be
 * three vec3 uniforms and only one species differs from the shared \`colour.leaf\`,
 * so this carries the dandelion's triple and is read ONLY inside the branch gated
 * to species 0; the daisy and yarrow keep the colour the vertex handed (uLeafCol)
 * and their plates do not move. */
uniform vec3 uDandLeafCol;

vec3 leafAlbedo(vec3 albedo) {
    /* ---- LEAF: the species edge carved inside the smooth vertex envelope.
     * vUv = (t along the leaf, signed side), s = |side| is 0 at the midrib and 1 at
     * the envelope margin; past the species width w the pixel is DISCARDED (opaque
     * silhouette, the same contract as the head card). ---- */
    float t = vUv.x;
    float s = abs(vUv.y);
    float w;
    if (vSpecies < 0.5) {
      // round 6 job 3: this branch is gated to species 0, the dandelion
      albedo = uDandLeafCol;
      // DANDELION, from dan_leaf: the sheared runcinate edge, in dandLeafWidth
      w = dandLeafWidth(t, s, vUv.y);
    } else if (vSpecies < 1.5) {
      // DAISY: spoon - narrow petiole at the root widening to the bowl,
      // small crenate ripple on the flank. (docs hint zeroed the root; a
      // 0.25 floor keeps the leaf attached to the rosette.)
      w = 0.25 + 0.75 * smoothstep(0.0, 0.55, t) * (1.0 - 0.08 * abs(sin(t * 28.0)));
    } else {
      // YARROW: feathery - pinnate segments, deep lace cuts along the leaf.
      w = 0.25 + 0.75 * pow(abs(sin(t * 55.0)), 0.6);
    }
    if (s > w) discard;
    if (vSpecies < 0.5) {
      // the dandelion's own surface, AFTER the discard so it cannot leak past the edge
      albedo *= dandLeafTone(t, s, vUv.y, w);
    }
    if (vSpecies > 0.5) {
      // Midrib highlight + darker margin for the DAISY and YARROW (the dandelion
      // paints its own rib above): the third dimension the "paper" look was missing
      // on top of the vertex V-fold. 0.22 of the half-width is a visible spine.
      albedo *= (1.0 + 0.35 * (1.0 - smoothstep(0.0, 0.22, s))) *
        mix(1.0, 0.62, smoothstep(0.55, 1.0, s / max(w, 1e-3)));
    }
  return albedo;
}

/* NEAR-HEAD HAND-OVER (docs/G12_FLOWERS.md 4): within the mesh's window a DAISY
 * head is real geometry (forbHead.frag.glsl), and that draw keeps exactly the
 * pixels this one gives up - the same bayer4 threshold, the complementary test -
 * so the head is never drawn twice and never lost in the middle of the band.
 * uNearHead.x carries the mesh's own gates (armed, AGL fade), so a mesh the
 * system hid leaves this card solid. */
void nearHeadHandoff() {
  /* Single-exit for the GLSL->TSL generator: an early return would let the
   * generated WebGPU stage discard every pixel when the arm is OFF. */
  if (!(uNearHead.x <= 0.0 || vPart <= 1.5 || vSpecies < 0.5 || vSpecies > 1.5)) {
    float meshKeep = (1.0 - smoothstep(uNearHead.y, uNearHead.z, vHeadDist)) * uNearHead.x;
    if (bayer4(gl_FragCoord.xy) <= meshKeep) discard;
  }
}

/* The DANDELION's hand-over: within its band the pompom is real geometry
 * (forbHeadDandelion.frag.glsl), which keeps exactly the pixels this card gives
 * up - the same bayer4 threshold, the complementary test, this species' window. */
void nearDandHandoff() {
  if (!(uNearDand.x <= 0.0 || vPart <= 1.5 || vSpecies >= 0.5)) {
    float meshKeep = (1.0 - smoothstep(uNearDand.y, uNearDand.z, vHeadDist)) * uNearDand.x;
    if (bayer4(gl_FragCoord.xy) <= meshKeep) discard;
  }
}

/* The YARROW's hand-over, the same rule as the dandelion's and its own band
 * (NEAR_HEAD_YARROW_V1). Round 5: without it the card kept drawing its head
 * inside the near band, so a pale flat disc sat behind the real cluster - the
 * thing the near mesh was built to replace. */
void nearYarHandoff() {
  if (!(uNearYarrow.x <= 0.0 || vPart <= 1.5 || vSpecies < 1.5)) {
    float meshKeep = (1.0 - smoothstep(uNearYarrow.y, uNearYarrow.z, vHeadDist)) * uNearYarrow.x;
    if (bayer4(gl_FragCoord.xy) <= meshKeep) discard;
  }
}

/* The POPPY's hand-over, the same rule again and its own band
 * (NEAR_HEAD_POPPY_V1). The forb field places no species 3 yet, so with nothing to
 * hand over uNearPoppy.x stays 0 and this returns on the first test. */
void nearPoppyHandoff() {
  if (!(uNearPoppy.x <= 0.0 || vPart <= 1.5 || vSpecies < 2.5)) {
    float meshKeep = (1.0 - smoothstep(uNearPoppy.y, uNearPoppy.z, vHeadDist)) * uNearPoppy.x;
    if (bayer4(gl_FragCoord.xy) <= meshKeep) discard;
  }
}

/* The species hand-offs in ONE call: main() is at the 70-line cap and every species
 * with a near mesh since has needed its own line here. */
void nearSpeciesHandoffs() {
  /* THE PLUME (sp 4, R2 CP2.7) HAS NO NEAR MESH, and these gates are open-ended
   * (\`vSpecies >= 2.5\`): the poppy's band would dissolve the plume's cards. */
  if (!(vSpecies > 3.5)) {
    nearHeadHandoff();
    nearDandHandoff();
    nearYarHandoff();
    nearPoppyHandoff();
  }
}

void main() {
  // vKeep is the binary sea gate; dissolve() still works on a soft value.
  dissolve(vKeep);
  nearSpeciesHandoffs();

  vec3 albedo = vColour * mix(uRootShade, uTipShade, vUp);
  /* ---- HEAD CARD silhouette + pattern (BEFORE lighting): the pom is cut out of
   * the square card by discard, so the silhouette is the petal fringe and the
   * depth buffer stays honest (opaque, unsorted - the leaf dither's contract). */
  vec3 headNrm = vNormal;
  if (vPart > 1.5) {
    albedo = headAlbedo(albedo, headNrm);
    /* The parasol shows its UNDERSIDE from below the head: there you see the
     * shaded calyx and the bract tips, so it keeps a share of the colour and
     * goes a shade GREENER - never the grey-blue of a plain ambient fall. */
    if (!gl_FrontFacing && vSpecies < 0.5) albedo *= uDandParasol.y * vec3(0.9, 1.0, 0.66);
  } else if (vPart < 0.5) albedo = leafAlbedo(albedo);
  albedo = wetAlbedo(albedo, vNormal.y);

  // DoubleSide cards: shade the camera-facing side (the grass rule,).
  vec3 viewDir = normalize(cameraPosition - vWorld);
  vec3 base = vPart > 1.5 ? headNrm : vNormal;
  vec3 n = base * (dot(base, viewDir) < 0.0 ? -1.0 : 1.0);
  // Heads are flowers: no root AO (docs 2.5); leaves/stems keep the clump
  // contact-darkness.
  float ao = vPart > 1.5 ? 1.0 : mix(uRootAo, 1.0, vUp);

  vec3 key = vegShadowKey(vegKeyLight(vWorld.xz), vWorld); // CP1.6: in the sun's shadow
  // Half-lambert (Burley wrap): flat rosette cards go N.L ~ 0 whenever the key
  // runs along the view axis; the wrap keeps that reading out of black.
  float hl = max(dot(n, uKeyDir) * 0.5 + 0.5, 0.0);
  float diffuse = hl * hl;
  if (vPart > 1.5) {
    /* Petals are translucent: light enters one, scatters inside and leaves, so a
     * head turned away from the sun KEEPS its colour. Plain half-lambert does
     * not model that - it falls to the hemisphere ambient, which is sky blue,
     * and a daisy tipped 40 deg went slate (measured |R-B| 34 sRGB on the
     * tilted heads). The floor is what is left of the diffuse at N.L = 0. */
    diffuse = mix(uHeadDiffuseFloor, 1.0, diffuse);
  }
  vec3 nAmb = normalize(n + vec3(0.0, 1.5, 0.0));
  vec3 amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * nAmb.y) *
    clamp(ao, 0.0, 1.0) * horizonAmbient(vWorld.xz); // CP1.9s: ambient only, never the key
  if (vPart > 1.5) amb *= 1.2; // view-independent fill: a white head in shade stays white
  else if (vPart > 0.5) amb *= uStemAmb; // round 6 item 7: a scape is not lit by sky
  vec3 lit = albedo * (amb + key * diffuse);
  if (vPart > 1.5) {
    /* A flat card seen near edge-on is a line of petal edges, each in the shade
     * of its neighbour; ref 06's side view shows a thin DARK band there. Without
     * this the eye-level plate gets bright dashed streaks wherever a card plane
     * passes through the eye. */
    float edgeOn = 1.0 - abs(dot(normalize(base), viewDir));
    lit *= mix(1.0, uHeadEdgeShade, smoothstep(uHeadEdgeFrom, 1.0, edgeOn));
  }
  // Back-lit leaves: the sun through a rosette at low sun, tip-weighted. A STEM is
  // gated out (round 5): a scape is a solid stalk, it does not glow from behind;
  // the additive term on a weak diffuse washed our stem pale next to dan_low3.
  float back = pow(max(dot(viewDir, -uKeyDir), 0.0), 2.0);
  // leaves keep uTranslucency; the PLUME head adds its own grass.plume.transmit
  lit += key * albedo * (uTranslucency * vUp * (0.35 + 0.65 * back) * step(vPart, 0.5)
    + uPlumeB.y * back * step(3.5, vSpecies) * step(1.5, vPart));

  // Aerial perspective: the one shared expression (lib/atmosFog.glsl).
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, 1.0);
  #include <tonemapping_fragment>
  if (vPart > 1.5 && vSpecies < 0.5) { applyDandGrade(); gl_FragColor.b += uCardBlueExtra; } // round 7 hand-over
  #include <colorspace_fragment>
}
`,g=`/* forb.vert.glsl - build one whole forb (dandelion, daisy or yarrow) per
 * instance: a flat toothed leaf rosette, 1-3 curved stems, a mostly-up
 * head card on a fixed world tilt that leans sunward (M1; the camera nod is a
 * config number now, 0 by default, so heads no longer track the viewer).
 * Nothing about the plant's SHAPE is baked in the CPU: the template carries
 * only (part, index, t, side) and the instance carries place and size, so the
 * same 414-vertex template draws every plant at every size.
 *
 * Spaces: world for everything; the plant's own frame is the GROUND frame
 *   (up = the baked ground normal, east/f2 span the tangent plane), so a
 *   rosette lies flat on a 20 deg slope the way a real one does.
 * Template attributes (constant, built once in forbTemplate.ts):
 *   aPart  0 leaf, 1 stem, 2 head (head k sits on stem k)
 *   aIdx   index within the part (leaf 0..9, stem 0..2, head -> stem 0..2)
 *   aT     0 at the part base, 1 at the tip (head: 0 equator, 1 dome top)
 *   aSide  -1/+1 across the strip (head: the quad's two azimuth edges)
 * Instance attributes (refilled per streaming rebuild):
 *   aXZ    world x,z;  aBase (y, yaw, leafN, stemN) - .x is the ground Y;
 *   aSize  (leafLen, stemH, headD, colourJitter -1..1);
 *   aNrm   ground normal x,z (the CPU stores the normalised gradient);
 *   aSeed  per-plant hash seed (sway phase, leaf-angle jitter)
 * Uniforms (beyond the shared U bundle: key/sky/fog/cloud/wind/time/wet):
 *   uFarFade (farFootM, farM)   the GROW window - the plant shrinks to its
 *     seat (scale 1 -> 0) across it; no screen-door dither (no-pop rule)
 *   uLeafWidth3, uLeafTiltR3/uLeafTiltT3  PER SPECIES (0 dand, 1 daisy, 2
 *     yarrow): width as a fraction of leaf length, and the lay in radians at
 *     root/tip - yarrow stands up, dandelion lies flat (docs/C1V2_FLOWERS.md 2.4)
 *   uStemLeanMin3/uStemLeanRng3/uStemCurve3/uStemWidth3 PER SPECIES: lean off
 *     vertical (min + range rad), tip bend, and stem width in metres (ref 09:
 *     thin, straight, long stems; the dandelion's is thicker than the daisy's)
 *   uHeadNodRad the old camera nod, rad (0 = the card never turns with the
 *     camera); uHeadTiltMin3/Max3 the disc tilt from vertical, uHeadTiltSpreadRad
 *     the spread of its lean azimuth, rad (ref 09: 20-40 deg, random directions)
 *   uSway (per m/s, rate)       stem/leaf bend from windAt()
 *   uLeafCol/uHeadCol/uStemCol  linear albedo; uColourJit, uDryMix, uHeadDryMul
 *   uMinY                       sea foot: below it vKeep = 0
 *   uMacro, uDryRamp            the ground's own dry field (lib/macro.glsl)
 * Outputs: vWorld/vNormal/vUp (root 0 -> head 1)/vColour/vViewZ/vKeep, the
 *   same contract grass.frag.glsl shades; forb.frag.glsl consumes it.
 * Invariants:
 *   - a part whose index is >= the instance's count COLLAPSES to the plant
 *     base (zero-area triangles): the template is the MAX form, thinning never
 *     re-rolls the plant (the B2 identity rule);
 *   - the head is welded to its stem's tip INCLUDING the wind bend, so the
 *     pom never detours away from the stem it sits on;
 *   - a plant is INVISIBLE (scale 0) at uFarFade.y and the streaming window
 *     evicts only past evictM > farM (forbSystem): never out while visible.
 * How to change safely: the tooth profile and part counts here MUST match
 * FORBS_V1.geometry (leafBands, maxLeaves, maxStems, headQuads) - the system
 * builds the template from those numbers and asserts the vertex count. */
#include "lib/horizonRule.glsl"
#include "lib/hash.glsl"
#include "lib/hextile.glsl"
#include "lib/wind.glsl"
#include "lib/macro.glsl"
attribute float aPart;
attribute float aT;
attribute float aSide;
/* The shared plant frame, stem line and head basis (forb/headFrame.glsl, also
 * used by forbHead.vert.glsl so the near head lands exactly on the card head).
 * It reads the attributes declared above, so it comes after them. */
#include "forb/headFrame.glsl"

uniform vec2 uFarFade;
#ifdef HZ_RULE
varying float vHaze; // the horizon rule's haze weight (lib/vegLight.glsl reads it)
#endif
uniform vec3 uLeafWidth3;  // per species: width / leaf length
/** per species: mix the lanceolate envelope toward a full-width strap (dandelion) */
uniform vec3 uLeafFlat3;
uniform vec3 uLeafTiltR3;  // per species: lay at the root, rad
uniform vec3 uLeafTiltT3;  // per species: lay at the tip, rad
uniform vec3 uLeafCol;
uniform vec3 uHeadCol;
uniform vec3 uStemCol;
uniform vec3 uDandStemCol; // round 9 item 2: species 0 only
/** round 6 item 7: per species, how far a stem's normal leans toward the side of
 * its ribbon (0 = the flat strip we had, 1 = a cylinder's side). */
uniform vec3 uStemRound3;
uniform float uColourJit;
uniform float uDryMix;
uniform float uHeadDryMul;
uniform float uMinY;
/* ---- YARROW corymb + DANDELION parasol (docs/G10_FLOWERS.md) ----
 * uBunches3 is how many head cards a species draws (the template maximum is
 * uHeadQuads, declared in forb/headFrame.glsl). uYarrowLayout = (centre spread,
 * golden angle, bunch card radius, depth step) as fractions of the head radius
 * except the angle;
 * uYarrowTiltJitRad extra per-bunch tilt, uYarrowDome the rim droop, uYarrowDomeTilt
 * how far the rim faces tip outward. uDandParasol = (rim drop, underside shade). */
uniform vec3 uBunches3;
uniform vec4 uYarrowLayout;
uniform float uYarrowTiltJitRad;
uniform float uYarrowDome;
uniform float uYarrowDomeTilt;
uniform vec2 uDandParasol; // (rim drop of the parasol, underside shade)
/* GRASS PLUME (R2 CP2.7): (card width m, card height m, swayK, spare) -
 * config/grass/plume.ts via forbUniforms.plumeUniforms(). */
uniform vec4 uPlumeA;
// AGL fade: raising the camera wilts the field DOWN into the turf (a shrink).
uniform float uAglFade;
// ?dandbg=1 probe: forces plausible sizes, x2 the rosette, x10 the POM RADIUS
// and paints heads magenta - separates "upload dead" from "look buried".

varying vec3 vWorld;
varying vec3 vNormal;
varying float vUp;
varying vec3 vColour;
varying float vViewZ;
varying float vKeep;
/* vUv drives the fragment silhouettes, vPart selects the branch. */
varying vec2 vUv;
varying float vPart;
varying float vSpecies;
varying float vSeed;
/* the head card's in-plane axes (world); forb.frag.glsl bends the shading
 * normal along them for the disc dome and the drooping petal tips. */
varying vec3 vTanA;
varying vec3 vTanB;
/* which bunch card of the stem this vertex is on (0 for a single-card head). */
varying float vBunch;
/* the PLANT's camera distance (xz): forb.frag.glsl uses it to hand the head
 * over to the near-head mesh (forbHead.*.glsl) on the same dither the mesh
 * fades in on, so the two never draw the head twice or not at all. */
varying float vHeadDist;
/* headPart writes the head's uv (card plane; flat disc radii for the parasol). */
vec2 headUv;

/** Leaf: a toothed strip lying on the ground, tip lifting. */
void leafPart(Frame f, inout vec3 p, inout vec3 n, inout float vup, inout vec3 col, inout float alive) {
  alive = step(aIdx, aBase.z - 1.0);
  float ang = aBase.y + aIdx * 6.2831853 / max(aBase.z, 1.0) +
    (hash12(vec2(plantKey(), aIdx + 7.0)) - 0.5) * 0.35;
  vec3 flatDir = cos(ang) * f.east + sin(ang) * f.f2;
  float e = mix(
    speciesPick(uLeafTiltR3, f.sp), speciesPick(uLeafTiltT3, f.sp), aT * aT
  );
  vec3 dir = normalize(cos(e) * flatDir + sin(e) * f.up);
  vec3 across = normalize(cross(f.up, flatDir));
  /* (docs 2.4): the vertex strip is the smooth MAX envelope -
   * lanceolate profile (widest near 40% of the length, pointed root and
   * tip). The species edge (teeth / crenate / feather) is carved by the
   * FRAGMENT inside it, so the silhouette has no vertex-band stair-steps. */
  /* uLeafFlat3 PER SPECIES mixes that profile toward a full-width strap: the
   * dandelion's runcinate edge has lobes out to t 0.85 and an arrowhead beyond, and
   * the sine is already down to 0.46 of its width there, so the carve would CLIP.
   * The dandelion's own carve makes its pointed tip. */
  float wLeaf = speciesPick(uLeafWidth3, f.sp) * f.sz.x *
    mix(0.15 + 0.85 * sin(3.14159 * pow(aT, 0.75)), 1.0,
        speciesPick(uLeafFlat3, f.sp));
  p = f.base + dir * (f.sz.x * aT) + across * (wLeaf * aSide);
  p += f.bendDir * (f.sway * aT * aT * f.sz.x * 0.35);
  // Soft V-fold across the width: the margin normals roll hard toward
  // +/-\`across\` (0.7 = ~35 deg at the edge; 0.35 measured still-flat at
  // 1.2 m in s4_c45), so the leaf shades ACROSS itself - three values per
  // blade - instead of one flat paper value.
  n = normalize(cross(dir, across) - across * aSide * 0.7);
  vup = aT;
  col = uLeafCol;
}

/** Stem: a thin TAPERED strip, leaning and curving. */
void stemPart(Frame f, Stem s, inout vec3 p, inout vec3 n, inout float vup, inout vec3 col, inout float alive) {
  alive = step(stemIndex(), aBase.w - 1.0);
  // (1 - 0.5*aT): 6 mm at the root, 3 mm at the tip - a stalk, not a stick
  p = s.base + s.dirS * (s.h * aT) + f.bendDir * (s.tipBend * pow(aT, 1.6)) +
    s.across * (speciesPick(uStemWidth3, f.sp) * aSide * (1.0 - 0.5 * aT));
  n = normalize(cross(s.dirS, s.across));
  /* round 6 item 7: a stem is ONE flat ribbon, so that single normal is the same
   * across its whole width - flat and saturated seen from above, pale and banded
   * from the side where the key grazes it. Lean the normal toward the SIDE of the
   * strip this vertex is on, which is what a CYLINDER of the same width would
   * have; uStemRound3 is per species (only the thick dandelion scape shows it). */
  n = normalize(mix(n, s.across * aSide, speciesPick(uStemRound3, f.sp)));
  vup = 0.75 + 0.25 * aT;
  col = f.sp < 0.5 ? uDandStemCol : uStemCol; // round 9 item 2
}

/** DANDELION PARASOL (ref 09: rays fan down from a raised centre to a ragged
 * fringe). The 4 head slots are the 4 SECTORS of a shallow pyramid: aT=0 collapses
 * to the apex (half a drop OVER the stem tip), aT=1 is the rim at the sector angle
 * +- 45 deg, sqrt(2) head-radi out. headUv is the flat disc position in head radii,
 * one field for all sectors, so the frag paints ONE round head with no sector seam. */
void parasolHead(Frame f, Stem s, vec3 faceN, vec3 tA, vec3 tB, float si, float bunch,
    float nBunch, inout vec3 p, inout vec3 n, inout float vup, inout vec3 col) {
  float sec = bunch * 1.5707963 + hash12(vec2(plantKey(), si + 91.0)) * 6.2831853;
  vec2 disc = vec2(cos(sec + aSide * 0.7853981), sin(sec + aSide * 0.7853981)) * (1.4142135 * aT);
  float R = f.sz.z * 0.5 * mix(1.0, 10.0, uDbg);
  p = s.tip + (tA * disc.x + tB * disc.y) * R + faceN * (R * uDandParasol.x * (0.5 - aT - aT * aT));
  /* the sector face tips OUTWARD by the drop's slope: the sun rakes the rays */
  n = normalize(faceN + (tA * cos(sec) + tB * sin(sec)) * (2.0 * uDandParasol.x));
  headUv = disc;
  vTanA = tA;
  vTanB = tB;
  vBunch = si * nBunch + bunch;
  vup = 1.0;
  col = mix(uHeadCol, vec3(1.0, 0.0, 1.0), uDbg);
}

/** GRASS PLUME (sp 4, R2 CP2.7, docs/realism/R2_grass.md): NO near mesh and no
 * disc - the head is TWO crossed cards of the baked seed-spike texture (the frag
 * paints them, forb/plume.glsl), standing ON the stem tip like every other head.
 * The pair's bearing is one hash per plant; the two cards stay perpendicular
 * (bunch adds a quarter turn). The spike swings WIDER than the stem by
 * grass.plume.swayK - the brief's "moves more than the blades" - as an extra
 * tip offset the stem's own bend does not carry. uv is the plain 0..1 card uv. */
void plumePart(Frame f, Stem s, float si, float bunch, inout vec3 p, inout vec3 n,
  inout float vup, inout vec3 col) {
  float j = si * 2.0 + bunch;
  float th = hash12(vec2(plantKey(), j + 41.0)) * 3.1415927 + bunch * 1.5707963;
  vec3 hN = f.east * cos(th) + f.f2 * sin(th); // the card's normal direction
  vec3 hT = f.east * cos(th + 1.5707963) + f.f2 * sin(th + 1.5707963);
  vec2 uv = vec2(aSide * 0.5 + 0.5, aT);
  headUv = uv;
  p = s.tip + hT * ((uv.x - 0.5) * uPlumeA.x) + f.up * (uv.y * uPlumeA.y)
    + f.bendDir * (f.sway * s.h * (uPlumeA.z - 1.0) * uv.y);
  n = hN;
  vTanA = hN;
  vTanB = f.up;
  vBunch = j;
  vup = 1.0;
  col = mix(uHeadCol, vec3(1.0, 0.0, 1.0), uDbg);
}

/** Head: the card (dandelion: the 4-sector parasol) welded to the stem's tip -
 * the SAME tip the strip draws. A daisy disc tilts 20-40 deg from vertical in a
 * random direction (ref 09) and never turns with the camera. */
void headPart(Frame f, Stem s, inout vec3 p, inout vec3 n, inout float vup, inout vec3 col, inout float alive) {
  float si = stemIndex();
  float bunch = aIdx - si * uHeadQuads;
  /* A POPPY (sp 3) draws ONE head card: speciesPick() hands sp >= 1.5 the yarrow's
   * component, and the yarrow's is 5 (a corymb). Everything else about the poppy's
   * plant form deliberately wears the yarrow's numbers - see forbUniforms.ts.
   * A PLUME (sp 4) draws TWO crossed cards (CP2.7, its own branch below). */
  float nBunch = f.sp > 3.5 ? 2.0 : f.sp > 2.5 ? 1.0 : max(speciesPick(uBunches3, f.sp), 1.0);
  /* A yarrow draws nBunch bunch cards on its stem; a one-card species collapses
   * the spare slots to zero area (the B2 identity rule: a slot never moves). */
  float multi = step(1.5, nBunch);
  alive = step(si, aBase.w - 1.0) * step(bunch, nBunch - 0.5);
  /* M1b (docs/G10_FLOWERS.md ref 09): the disc's fixed world tilt and its
   * in-plane axes come from the shared headFrame() (forb/headFrame.glsl). The
   * near-head mesh calls the same function, so its geometry lands exactly where
   * this card sits - that alignment is the reason the function is shared. */
  HeadFrame hf = headFrame(f, s);
  vec3 faceN = hf.faceN;
  vec3 tA = hf.tA;
  vec3 tB = hf.tB;
  /* DANDELION PARASOL (ref 09): the 4 head slots become the 4 sectors of a
   * shallow pyramid - see parasolHead. Daisy and yarrow keep the card below. */
  /* Single-exit: the GLSL->TSL transpiler cannot honour an early \`return\` inside
   * an \`if\`. The three branches are mutually exclusive, so the WebGL image is
   * byte-identical and the generated WebGPU stage lands on the same card. */
  if (f.sp < 0.5) {
    parasolHead(f, s, faceN, tA, tB, si, bunch, nBunch, p, n, vup, col);
  } else if (f.sp > 3.5) {
    plumePart(f, s, si, bunch, p, n, vup, col);
  } else {
  /* M2 CORYMB: the yarrow head is a level MASS of small bunches on a golden-angle
   * spiral, stepped along faceN - the depth step reads as separate buttons. */
  float j = si * nBunch + bunch; // a clump's bunches never share a hash
  float offA = j * uYarrowLayout.y;
  vec3 offDir = tA * cos(offA) + tB * sin(offA);
  float rr = multi * sqrt((j + 0.5) / nBunch);
  vec3 centre = s.tip
    + offDir * (uYarrowLayout.x * rr)
    + faceN * (uYarrowLayout.w * multi * (hash12(vec2(plantKey(), j + 71.0)) - 0.5)
      /* the corymb is a flat-topped DOME: the middle bunch rises, the rim droops. */
      + uYarrowDome * multi * (0.25 - rr * rr) * f.sz.z * 0.5);
  /* the rim bunches tip OUTWARD (uYarrowDomeTilt = tangent) or the mass is edge-on */
  vec3 bunchN = normalize(faceN
    + offDir * (rr * uYarrowDomeTilt)
    + (tA * cos(offA + 1.5707963) + tB * sin(offA + 1.5707963))
      * (uYarrowTiltJitRad * multi * (hash12(vec2(plantKey(), j + 13.0)) - 0.5)));
  vec3 bA = normalize(cross(bunchN, abs(bunchN.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 bB = cross(bunchN, bA);
  // ?dandbg=1 inflates the card x10 - the probe keeps its old meaning.
  float r = f.sz.z * 0.5 * mix(1.0, 10.0, uDbg)
    * mix(1.0, uYarrowLayout.z, multi);
  vec2 uv = vec2(aSide, aT * 2.0 - 1.0);
  headUv = uv;
  p = centre + (bA * uv.x + bB * uv.y) * r + bunchN * 0.002;
  n = bunchN;
  vTanA = bA;
  vTanB = bB;
  vBunch = j;
  vup = 1.0;
  col = mix(uHeadCol, vec3(1.0, 0.0, 1.0), uDbg);
  }
}

/* main() far-edge note: no-pop grow-in - the plant SHRINKS to its ground seat over the
 * last metres (farFootM -> farM) and re-GROWS as the camera closes, a per-element scale,
 * not a screen-door dither; uAglFade folds into the same factor and zero-area triangles
 * at grow = 0 are dropped by the rasteriser. Under HZ_RULE (\`?hz=1\`, lod/horizonRule.ts)
 * there is no shrink: the plant keeps its shape and sinks over the far band, hazing
 * first; uAglFade (fly height) still scales it. */
void main() {
  Frame f = makeFrame();
  Stem s = makeStem(f, aT);
  vec3 p = f.base;
  vec3 n = f.up;
  vec3 col = uLeafCol;
  float vup = 0.0;
  float alive = 1.0;
  if (aPart < 0.5) leafPart(f, p, n, vup, col, alive);
  else if (aPart < 1.5) stemPart(f, s, p, n, vup, col, alive);
  else headPart(f, s, p, n, vup, col, alive);
  // only the head needs the in-plane basis; the rest get a safe copy
  if (aPart < 1.5) {
    vTanA = n;
    vTanB = n;
    vBunch = 0.0;
  }

  // A collapsed part shrinks to the base point: zero-area triangles are
  // dropped by the rasteriser, and the identity (aIdx -> slot) never moves.
  p = mix(f.base, p, alive);
  n = mix(f.up, n, alive);
  // ?dandbg=1: x2 the rosette and the stems about the base point (heads keep
  // their own place and inflate instead - see above).
  if (aPart < 1.5) p = f.base + (p - f.base) * mix(1.0, 2.0, uDbg);

  float d = distance(aXZ, cameraPosition.xz);
  vHeadDist = d;
  // the far edge: grow-in (see the header note on main), or the horizon rule
#ifdef HZ_RULE
  vec2 hz = hzLeave(aXZ, d, uFarFade.y, uFarFade.y - uFarFade.x);
  p = mix(vec3(aXZ.x, aBase.x, aXZ.y), p, uAglFade);
  p.y -= hz.x * HZ_FLOWER_SINK;
  vHaze = hz.y;
  vKeep = aBase.x >= uMinY && hz.x < 1.0 ? 1.0 : 0.0;
#else
  float grow = (1.0 - smoothstep(uFarFade.x, uFarFade.y, d)) * uAglFade;
  p = mix(vec3(aXZ.x, aBase.x, aXZ.y), p, grow); // the ground seat (x, groundY, z)
  vKeep = aBase.x >= uMinY ? 1.0 : 0.0;
#endif

  // The plant wears the ground's own dry field (lib/macro.glsl), the same
  // ramp the blades use: a dry meadow wilts the leaves with the sward. The
  // HEAD is a flower - it keeps its colour (fc8: near poms in a dry patch
  // wilted into the grass and the foreground read as zero heads), so the
  // head wears only uHeadDryMul of the wilt.
  float dry = smoothstep(uDryRamp.x, uDryRamp.y, groundMacro(aXZ).y);
  float wilt = dry * uDryMix * (aPart < 1.5 ? 1.0 : uHeadDryMul);
  vec3 wilted = mix(col, col * vec3(0.62, 0.66, 0.45) + vec3(0.05, 0.045, 0.02), wilt);
  vColour = wilted * (1.0 + uColourJit * f.sz.w);

  vec4 world = vec4(p, 1.0);
  vWorld = world.xyz;
  vNormal = n;
  vUp = vup;
  /* varyings for the fragment silhouettes (docs 2.5): the head takes the uv
   * headPart wrote; leaves carry (t, side). aSeed PACKS species + seed. */
  vUv = aPart > 1.5 ? headUv : vec2(aT, aSide);
  vPart = aPart;
  vSpecies = floor(aSeed);
  vSeed = fract(aSeed);
  vec4 mv = viewMatrix * world;
  vViewZ = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`,_=`/* forbCaps.frag.glsl - paint the dome's real floret caps (forbCaps.vert.glsl).
 * Purpose: a bullet is a rounded bump, so its colour is a RAMP along its own
 *   height - the deep gold of the gap at its foot, the lit gold of a bullet top
 *   at its tip - and the hemisphere normals from the vertex shader make the sun
 *   roll over it. The painted disc's own grain stays under it (the caps only
 *   cover part of the disc at any distance), so the two read as one surface.
 * Inputs: vWorld/vNormal/vViewZ/vKeep from lib/vegFrag.glsl, vT the height along
 *   the cap (0 base ring -> 1 tip).
 * Uniforms: uNearDisc / uNearDiscShade the two golds the config sampled from
 *   reference/daisy/ (a bullet's lit top, the gap between two of them),
 *   uHeadDiffuseFloor the translucent floor shared with the head mesh, plus the
 *   shared sun/sky/ground/fog bundle the forb material carries.
 * Outputs: linear-light RGBA.
 * Invariants:
 *   - no alpha test and no dither here: a cap arrives by GROWING (the vertex
 *     shader's hash fade), so its edge is geometry, not a threshold;
 *   - the shading terms are the head mesh's (same key, same sky/ground ambient,
 *     same atmosphere), so a cap and the disc under it cannot disagree in tone.
 * How to change safely: the palette is config/forbNearHead.ts; the shape is
 *   forbCaps.vert.glsl. */
#include "lib/vegFrag.glsl"

uniform vec3 uNearDisc;
uniform vec3 uNearDiscShade;
uniform float uHeadDiffuseFloor;
uniform float uActive;

varying float vT;

void main() {
  if (uActive <= 0.001) discard;
  vec3 viewDir = normalize(cameraPosition - vWorld);
  // the caps are DoubleSide and their foot is sunk into the disc: flip the
  // normal toward the viewer so a back face never shades backwards
  vec3 n = vNormal * (dot(vNormal, viewDir) < 0.0 ? -1.0 : 1.0);
  // the ramp runs from the gap gold to the lit gold, but never all the way to
  // the gap: a packed disc reads as one bright surface with dark seams, not a
  // field of individually shaded cones.
  vec3 albedo = mix(uNearDiscShade, uNearDisc, 0.35 + 0.65 * vT);

  vec3 key = vegKeyLight(vWorld.xz);
  float hl = max(dot(n, uKeyDir) * 0.5 + 0.5, 0.0);
  float diffuse = mix(uHeadDiffuseFloor, 1.0, hl * hl);
  vec3 nAmb = normalize(n + vec3(0.0, 1.5, 0.0));
  vec3 amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * nAmb.y) * 1.2;
  vec3 lit = albedo * (amb + key * diffuse);
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,v=`/* forbCaps.vert.glsl - place the dome's own REAL floret caps (nearHeadCapsGeometry.ts)
 * on a near daisy head, as a SEPARATE instanced draw.
 * Purpose: the painted disc cells stop reading as bullets the moment the head is
 *   close enough to study, but the head's own triangle budget cannot carry 200
 *   real ones. So the caps are their own mesh, drawn only for the few heads
 *   inside uCapFade.y, and the head mesh keeps its own triangle count.
 * Spaces: world out; the head frame from forb/headFrame.glsl (the card's own
 *   basis, so a cap sits where the painted cell was), in HEAD-RADIUS units.
 * Per-instance attributes: the forb instance block (aXZ, aBase, aSize, aNrm,
 *   aSeed, aIdx), copied straight out of the forb buffers like the head mesh.
 * Per-vertex attributes: aCap (the cap's spiral index), aT (0 base ring -> 1
 *   tip), aFan (0..4, which corner of the five-sided base).
 * Uniforms:
 *   uCap (count, poleRadiusFrac, heightK, growK)  count caps in a golden-angle
 *     spiral; a cap's radius is poleRadiusFrac x grow (1 -> rim = growK), and its
 *     height is heightK x its own radius
 *   uCapFade (nearM, fadeM, leanRad, sinkFrac)    every cap inside nearM, none
 *     past fadeM, chosen by hash so they appear one at a time; each axis leans
 *     leanRad off the dome normal and the base ring sinks sinkFrac x radius
 *   uDome (radiusFrac, liftFrac, ...)  the disc's own meridian, shared with the
 *     head mesh so a cap sits on the surface the head draws
 *   uDomeSuperP  the disc's superellipse exponent
 *   uActive      armed flag x AGL fade
 *   uMinY        the sea foot
 * Outputs: vWorld/vNormal/vViewZ/vKeep for the shared veg lighting, vT the
 *   height along the cap (0 base, 1 tip) which the paint reads.
 * Invariants:
 *   - a cap's base MIDPOINT lies on the dome's meridian (r/R)^p + (z/H)^2 = 1,
 *     sunk below the surface, so no seam shows where it leaves the disc;
 *   - the density fade is per-cap by hash and the cap GROWS with it, so caps
 *     arrive continuously (no pop) as the camera walks in;
 *   - the hashes key on (aSeed, aCap), so a head keeps its caps while it moves
 *     through the instance buffers (the B2 identity rule);
 *   - \`position\` is never read (the shape is rebuilt per instance).
 * How to change safely: the numbers are NEAR_HEAD_V1 uniforms; the CPU mirror of
 *   the same shape is nearHeadCapsGeometry.ts and its unit test. */
#include "lib/horizonRule.glsl"
#ifdef HZ_RULE
uniform vec2 uFarFade;
varying float vHaze;
#endif
#include "lib/hash.glsl"
#include "lib/wind.glsl"

attribute float aCap;
attribute float aT;
attribute float aFan;

/* aXZ/aBase/aSize/aNrm/aSeed/aIdx come from the shared head frame chunk, which
 * also reads aPart; this mesh draws the head only. */
const float aPart = 2.0;
#include "forb/headFrame.glsl"

uniform vec4 uCap;
uniform vec4 uCapFade;
uniform vec4 uDome;
uniform float uDomeSuperP;
uniform float uActive;
uniform float uMinY;

varying vec3 vWorld;
varying vec3 vNormal;
varying float vViewZ;
varying float vKeep;
varying float vT;

/** One cap of one head: where it sits on the disc, how far it has grown. */
struct Cap {
  float q;    // plan radius fraction, 0 pole -> 1 rim
  vec3 dir;   // its azimuth on the disc
  vec3 axis;  // the dome's gradient normal, leaned by hash
  float grow; // 0 absent -> 1 full size (the density fade, per cap)
};

/** Which cap this vertex belongs to, and how far it has grown at this head's
 * distance. The phyllotaxis is the same golden-angle spiral the painted cells
 * use, placed area-uniformly, at a coarser pitch. */
void capPlace(HeadFrame hf, float d, float alive, out Cap cp) {
  float cnt = max(uCap.x, 1.0);
  cp.q = sqrt((aCap + 0.5) / cnt);
  float pExp = max(uDomeSuperP, 2.0);
  float t = sqrt(max(0.0, 1.0 - pow(cp.q, pExp))); // meridian parameter
  float seedKey = fract(aSeed) * 4096.0;
  float hs = hash12(vec2(seedKey, aCap * 11.7 + 21.0));
  float hl = hash12(vec2(seedKey, aCap * 7.1 + 3.0));
  float az = aCap * 2.39996323 + hs * 6.2831853;
  cp.dir = hf.tA * cos(az) + hf.tB * sin(az);
  /* The dome's GRADIENT normal, so a cap near the rim leans outward the way the
   * surface does, then a small hash lean off it: a field of perfectly parallel
   * bullets reads as a machine-made grille. */
  cp.axis = normalize(
    cp.dir * (pow(cp.q, pExp - 1.0) / max(uDome.x, 1e-3))
      + hf.faceN * (2.0 * t / max(uDome.y, 1e-3))
  );
  vec3 leanA = normalize(cross(hf.faceN, cp.dir));
  vec3 leanB = normalize(cross(cp.axis, leanA));
  cp.axis = normalize(
    cp.axis + (leanA * cos(hl * 6.2831853) + leanB * sin(hl * 6.2831853)) * uCapFade.z
  );
  /* Every cap inside nearM, none past fadeM; the ones that are on GROW from
   * zero, so a head beads up cap by cap instead of all at once. */
  float dens = alive * uActive
    * (1.0 - smoothstep(uCapFade.x, max(uCapFade.y, uCapFade.x + 1.0), d));
  cp.grow = smoothstep(hs, hs + 0.25, dens);
}

/** The cap's own shape in head-radius units: a closed five-sided bump whose base
 * ring is sunk under the disc. \`p\` the vertex, \`n\` its normal. */
void capShape(HeadFrame hf, Cap cp, out vec3 p, out vec3 n) {
  float pExp = max(uDomeSuperP, 2.0);
  float t = sqrt(max(0.0, 1.0 - pow(cp.q, pExp)));
  float seedKey = plantKey(); // the plant's own key (headFrame.glsl)
  /* the rim caps are bigger, and every cap is its own size: a field of exactly
   * equal beads reads as a manufactured grille (mean 1, so the pitch rule in the
   * config still holds) */
  float sizeK = (1.0 + (uCap.w - 1.0) * cp.q)
    * (0.8 + 0.4 * hash12(vec2(seedKey, aCap * 3.3 + 11.0)));
  float rad = uCap.y * sizeK * cp.grow;
  float hgt = rad * uCap.z;
  vec3 base = cp.dir * (uDome.x * cp.q) + hf.faceN * (uDome.y * t)
    - cp.axis * (uCapFade.w * rad); // sunk, so no seam shows at its foot
  vec3 u = normalize(cross(hf.faceN, cp.dir));
  vec3 v = normalize(cross(cp.axis, u));
  float hs = hash12(vec2(seedKey, aCap * 11.7 + 21.0));
  float fan = (aFan + hs * 5.0) * (6.2831853 / 5.0);
  vec3 radial = u * cos(fan) + v * sin(fan);
  /* The tip stands a little OFF the axis: five equal facets around a point read
   * as a machined pyramid, a sheared one as a floret that leaned its way up. */
  vec3 side = normalize(cross(cp.axis, radial));
  float hl = hash12(vec2(seedKey, aCap * 7.1 + 3.0));
  vec3 top = cp.axis * hgt + side * (hgt * (hl - 0.5));
  p = mix(base + radial * rad, base + top, aT);
  /* Hemisphere normals: the base ring faces mostly OUT (so the foot catches the
   * sky), the tip faces the axis; between them light rolls over the bullet. */
  n = normalize(mix(radial, cp.axis, mix(0.45, 1.0, aT)));
}

void main() {
  Frame f = makeFrame();
  Stem s = makeStem(f, 1.0);
  HeadFrame hf = headFrame(f, s);
  float r = f.sz.z * 0.5; // the plant's own head radius, metres
  float d = distance(aXZ, cameraPosition.xz);
  // the head needs a stem (the card's \`alive\` rule) and a seat above the sea foot
  float alive = step(0.5, aBase.w) * step(uMinY, aBase.x);

  Cap cp;
  capPlace(hf, d, alive, cp);
  vKeep = alive * uActive;
  if (cp.grow <= 0.0) {
    // nothing to draw for this cap: park it off-screen (cheaper than a discard)
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    vWorld = s.tip;
    vNormal = cp.axis;
    vViewZ = 0.0;
    vT = 0.0;
    return;
  }
  vec3 p;
  vec3 n;
  capShape(hf, cp, p, n);
  vT = aT;
  vec4 world = vec4(s.tip + p * r, 1.0);
#ifdef HZ_RULE
  vec2 hz = hzLeave(aXZ, distance(aXZ, cameraPosition.xz), uFarFade.y, uFarFade.y - uFarFade.x);
  world.y -= hz.x * HZ_FLOWER_SINK;
  vHaze = hz.y;
#endif
  vWorld = world.xyz;
  vNormal = n; // built from the head frame, so it is already world-space
  vec4 mv = viewMatrix * world;
  vViewZ = -mv.z;
  gl_Position = projectionMatrix * mv;
}
`,y=`/* forbHead.frag.glsl - paint the real-geometry daisy head: a cap of disc
 * florets ringed by two layers of ray florets (docs/G12_FLOWERS.md 4).
 * Purpose: at arm's length the card's painted disc stops reading as a flower,
 *   because nothing about it changes with the view. Here the disc is a beaded
 *   cap whose florets catch the sun differently as the head turns, and each ray
 *   floret is a lit strap with real normals, so light falls ACROSS it.
 * Inputs (varyings from forbHead.vert.glsl): vWorld/vNormal world, vUv (disc:
 *   position in DISC-RADIUS units, -1..1; petal: (across -1..1, along 0..1)),
 *   vLayer (0 disc, 1 lower rays, 2 upper rays, 3 collar, 4 calyx, 5 rim
 *   bullets), vShade the per-petal/per-bract brightness, vNotch the tip cut,
 *   vAcross (for a ray the strap's lateral direction, which carries the fold and
 *   the edge bumps; for a bullet vAcross is its AXIS), vRadial the ray's /
 *   bullet's own outward direction (the cap's cast shade), vCast (side, width) of
 *   the band where the next ray lies over this one, vArcK the disc's meridian arc
 *   length over its plan radius at this ring - the floret lattice is painted in
 *   arc length, so bullets stay round where the flank is steep -, vViewZ fog
 *   depth, vKeep the dissolve weight.
 * Uniforms: the shared head block (forb/headUniforms.glsl - the card's PATTERN
 *   numbers, which the mesh borrows for the groove fade and the per-floret
 *   grain) plus the mesh's own palette, sampled from reference/daisy/:
 *   uNearPetal / uNearPetalShade white and cool grey (R <= B) for the rays,
 *   uPetalAmbNeutral / uPetalKeyNeutral how far the sky term and the sun are
 *     pulled to their own luminance on a ray, which is what keeps white white
 *   uPetalFoldShade (strength, width) the midrib's SOFT shading band, uPetalRidgeAlb
 *     how much of the ridge contrast the ALBEDO carries (the rest lives in the
 *     normal), uPetalGrain a faint per-strap albedo noise
 *   uNearDisc / uNearDiscShade golden yellow and deep gold for the cap,
 *   uNearDiscShadeAmt how far the sunless flank falls to the deep gold,
 *   uBulletRelief (flank from the sun, flank to the sun, seam AO, bead AA tail)
 *   uDomeBase (dark, reach) the cap's occluded base ring: the albedo share at the
 *     rim and how far it spans inward, as a share of the disc radius
 *   uDome (radiusFrac, liftFrac, floretsAcross, columns[geometry only])
 *   uPetalA (petalsLower, petalsUpper, rootFrac, lengthFrac) - .y is the upper
 *     layer's count, which is what locates the overlap band
 *   uPetalD (roll, curl, grooves, tipRound) - .z/.w are the grooves and the
 *     round tip cut below; .x/.y shaped the strap in the vertex shader
 *   uNearShade (lowerDark, outerDark, edgeDark, contactDark)
 *   uNearNeighbour / uNearNeighbourAmt the cool grey a neighbour's cast shadow
 *     takes on a ray, and at what share of its own brightness
 *   uNearRootTint the grey-green where a ray leaves the receptacle
 *   uDomeCast (dark, reachFrac) the cap's own cast shade on the rays nearest it,
 *     and how far up the strap it reaches at a low sun
 *   uBulletNormalK how hard a bullet's flat flank leans back to its own axis
 *   uRidgeMul  strength of the petal grooves relative to the card's
 * Outputs: linear HDR, fogged, tone-mapped and encoded - the same contract as
 *   every other world material.
 * Invariants:
 *   - the dissolve runs FIRST and is the exact complement of the card head's
 *     (forb.frag.glsl): the same bayer4 threshold, the opposite test, so the two
 *     draws never overlap and never leave a hole;
 *   - the mesh wears its OWN sampled palette (config/forbNearHead.ts): the card
 *     paints a flat crown at distance and cannot carry a cool grey at arm's
 *     length without going pink, so the two differ by design - the hand-over
 *     band is 4.5-5.6 m, where no viewer compares swatches;
 *   - the disc's florets are a PHYLLOTAXIS pattern (golden angle), each with its
 *     own BUMP normal and only a slight albedo change: a square lattice reads as
 *     a woven cloth and a dark ring around every bead reads as a cartoon tray;
 *   - the ray florets' furrows are bent into the NORMAL first and only then
 *     painted, so a raking sun is what makes them read;
 *   - no specular: a shiny petal reads as plastic (the moss rule).
 * How to change safely: lighting is the shared vegKeyLight/vegAtmosphere pair;
 *   a new number goes to config/forbNearHead.ts first. */
#include "lib/hash.glsl"
#include "lib/vegFrag.glsl"
#include "forb/headUniforms.glsl"

uniform vec4 uDome;
uniform vec4 uPetalD;
uniform float uPetalAmbNeutral;
uniform float uPetalKeyNeutral; // how far the sun is pulled to neutral on a ray
uniform vec2 uPetalFoldShade; // (strength, width) of the midrib's soft shading band
uniform float uPetalRidgeAlb; // share of the ridge contrast carried in the albedo
uniform float uPetalGrain; // faint per-strap albedo noise, a share of the white
uniform vec4 uBulletRelief; // (side from the sun, side to the sun, seam AO, bead AA tail)
uniform vec2 uDomeBase; // (dark, reach): the cap's occluded base ring, rim inward
uniform vec4 uNearShade;
uniform vec3 uNearPetal;
uniform vec3 uNearPetalShade;
uniform vec3 uNearDisc;
uniform vec3 uNearDiscShade;
/* the reference photo's own mean disc colour (linear light), reached when the
 * floret grain fades out - see discColour */
uniform vec3 uNearDiscMean;
uniform float uNearDiscShadeAmt;
uniform float uRidgeMul;
uniform vec4 uPetalA;
uniform vec3 uNearCollar;
uniform vec3 uNearCalyx;
uniform vec3 uNearNeighbour;
uniform float uNearNeighbourAmt;
uniform vec3 uNearRootTint;
uniform vec2 uDomeCast;
uniform float uBulletNormalK;
uniform float uNearTrans;
uniform float uCalyxBracts;
uniform float uDbgHead;

/* vWorld/vNormal/vViewZ/vKeep/vUv come from lib/vegFrag.glsl (the same
 * contract forb.frag.glsl reads); only the near-head terms are declared here. */
varying float vLayer;
varying float vShade;
varying float vNotch;
/* The ray's / bullet's own outward direction, and the neighbour's overlap band
 * (side, width) - both from forbHead.vert.glsl. */
varying vec3 vRadial;
varying vec2 vCast;
/* the disc's arc-length / plan-radius ratio at this point (forbHead.vert.glsl):
 * the floret lattice is painted with it, so bullets stay ROUND on the steep
 * flank instead of stretching into fish scales toward the rim. */
varying float vArcK;
varying float vAzim;
varying vec3 vFaceN;
varying vec3 vAcross;

#include "forb/headDiscPaint.glsl"
#include "forb/headRayShade.glsl"

/** One ray floret: near-white with its furrows bent into the NORMAL (uPetalD.z
 * parallel ones, root to tip) and a faint albedo trace of the same;
 * the round tip the vertex grid cannot carry; and the darkening - outer end,
 * edges, the root against the disc, the lower ring under the upper one when a
 * second ring exists, the cap's own cast shade on the sunless side, and a soft
 * band where the next ray (which has its OWN pitch) lies over this one. All
 * darkening, no specular. */
vec3 petalColour(vec3 n, out vec3 nOut, out float cov) {
  float lat = vUv.x;
  float t = vUv.y;
  /* The round end is an ELLIPTICAL CAP, not a parabola: the tip circle of radius
   * cap (uPetalD.w, a share of the length) centred at t = 1 - cap, so the last
   * \`cap\` of the strap is a half-ellipse - a broad round end (the photos), where
   * 1 - cap·lat² lifted the edges to 40 % of the length and made a spike.
   * The cut is ALPHA TO COVERAGE, not discard: a discarded tip stair-steps at
   * the shipped MSAA sample positions, which read as saw teeth on the silhouette.
   * Only a near-empty fragment is discarded, so the depth write stays cheap. */
  float cap = max(uPetalD.w, 1e-3);
  float tipAt = 1.0 - cap * (1.0 - sqrt(max(1.0 - lat * lat, 0.0)))
    - vNotch * (1.0 - min(abs(lat), 1.0));
  cov = smoothstep(tipAt, tipAt - max(fwidth(t), 1e-5), t);
  if (cov < 0.02) discard;
  float aa = fwidth(lat);
  /* 2-3 BROAD ridges, with the count, phase and depth different on every strap
   * (the strap's own hash), and gone before the tip, where a real ray is a thin
   * membrane. Eight even grooves read as corduroy (the 11-07 review). */
  float pHash = hash12(vec2(vAzim * 91.7, 11.0));
  float G = max(uPetalD.z, 1.0) * (0.75 + 0.5 * pHash);
  float ph = 6.2831853 * abs(lat) * G + pHash * 2.4;
  float crest = 0.5 + 0.5 * cos(ph); // 1 on a ridge, 0 in a furrow
  float fade = (1.0 - clamp(aa / max((2.0 / G) * uDaisyG.z, 1e-4), 0.0, 1.0))
    * (1.0 - smoothstep(0.62, 0.9, t));
  /* The ridges live in the NORMAL: each furrow leans the shading normal toward
   * the nearer ridge (slope -sin(ph) along the strap's own across direction); the
   * albedo takes only a faint version (uPetalRidgeAlb), because painted dark
   * lines read as dirt strokes once the strap is wide enough to see. */
  nOut = normalize(n + normalize(vAcross) * (-sin(ph) * sign(lat)) * uRidgeMul * 0.5 * fade);
  vec3 col = uNearPetal * vShade;
  col = mix(col, uNearPetalShade * vShade, (1.0 - crest) * uDaisyJ.x * uPetalRidgeAlb * fade);
  col *= 1.0 - 0.16 * uPetalRidgeAlb * smoothstep(0.3, 0.02, crest) * fade;
  col *= 1.0 + crest * uDaisyJ.x * 0.3 * uPetalRidgeAlb * fade;
  // the only texture on a ray: faint per-strap grain, well under a tenth
  col *= 1.0 + (hash12(vUv * 37.0 + vAzim * 13.0) - 0.5) * uPetalGrain;
  rayDarken(col, lat, t);
  return col;
}

/** A rim bullet (aLayer 5): a short gold cylinder on the dome's flank, its own
 * brightness, the tip a shade lighter and the base falling into the cap's deep
 * gold where it meets it. The crossed quads are flat, so the flank leans back
 * toward the bullet's own axis (vAcross) by uBulletNormalK, hardest near the
 * tip, which is what stops the ring reading as a crown of little boxes. */
vec3 bulletColour(vec3 n, out vec3 nOut) {
  vec3 axis = normalize(vAcross);
  nOut = normalize(n + axis * (uBulletNormalK * 0.35 * vUv.y));
  float key = max(dot(nOut, uKeyDir), 0.0);
  vec3 col = mix(uNearDiscShade, uNearDisc, 0.35 + 0.5 * vUv.y);
  return col * vShade * (0.55 + 0.65 * key);
}

/** The collar (aLayer 3): dark olive, in the head's own shade, a little darker
 * toward the centre where the stem enters. It exists to stop the ground showing
 * through the head, so it carries no pattern. */
vec3 collarColour(vec3 n) {
  float key = max(dot(n, uKeyDir), 0.0);
  return uNearCollar * (0.55 + 0.6 * key) * mix(0.7, 1.0, vUv.y);
}

/** The calyx (aLayer 4): green bracts, a rib down each one, darkening as the
 * cup narrows into the stem, each bract its own brightness (vShade). */
vec3 calyxColour() {
  float rib = 0.5 + 0.5 * cos(6.2831853 * fract(vAzim * uCalyxBracts));
  return uNearCalyx * vShade * (0.8 + 0.35 * rib) * mix(1.0, 0.55, vUv.y);
}

void main() {
  // The hand-over with the card head: same bayer, complementary keep.
  dissolve(vKeep);

  vec3 viewDir = normalize(cameraPosition - vWorld);
  // DoubleSide: a drooping tip shows its underside; shade the facing side.
  vec3 n = vNormal * (dot(vNormal, viewDir) < 0.0 ? -1.0 : 1.0);
  vec3 nOut = n;
  float cov = 1.0;
  vec3 albedo;
  if (vLayer < 0.5) albedo = discColour(n, nOut);
  else if (vLayer < 2.5) albedo = petalColour(n, nOut, cov);
  else if (vLayer < 3.5) albedo = collarColour(n);
  else if (vLayer < 4.5) albedo = calyxColour();
  else albedo = bulletColour(n, nOut);
  n = nOut;

  if (uDbgHead > 0.5) {
    gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
    return;
  }

  vec3 key = vegShadowKey(vegKeyLight(vWorld.xz), vWorld); // CP1.6: in the sun's shadow
  float hl = max(dot(n, uKeyDir) * 0.5 + 0.5, 0.0);
  // translucent petals and disc: a head turned away keeps its colour (the card's
  // floor, or a tipped head goes slate).
  float diffuse = mix(uHeadDiffuseFloor, 1.0, hl * hl);
  /* A thin ray floret with the sun BEHIND it glows warm - the back-lit term the
   * card can only fake with its diffuse floor. Rays only: the disc is solid. */
  float back = pow(max(dot(-viewDir, uKeyDir), 0.0), 3.0) * uNearTrans
    * step(0.5, vLayer) * step(vLayer, 2.5);
  vec3 nAmb = normalize(n + vec3(0.0, 1.5, 0.0));
  vec3 amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * nAmb.y) * 1.2;
  /* Rays only: with the sun off them this sky/ground term is all they have, and
   * in the hill's shadow it read blue-violet (the 11-07 field plate). Pull it to
   * its own luminance so a shaded petal stays grey-white. */
  float isRay = step(0.5, vLayer) * step(vLayer, 2.5);
  amb = mix(amb, vec3(dot(amb, vec3(0.2126, 0.7152, 0.0722))), uPetalAmbNeutral * isRay);
  /* The sun is warm; a white ray floret is not. The key light goes to its own
   * luminance on rays before it multiplies them, so a lit strap lands on the
   * sampled white instead of beige, and the back-lit glow keeps its warmth. */
  vec3 keyRay = mix(key, vec3(dot(key, vec3(0.2126, 0.7152, 0.0722))), uPetalKeyNeutral * isRay);
  /* the glow is warmer than the sun itself: a ray is thin at the tip and what
   * comes through is the yellow end of the spectrum */
  vec3 lit = albedo * (amb + keyRay * diffuse)
    + albedo * key * back * vec3(1.0, 0.88, 0.62);
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, cov);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,b=`/* forbHead.vert.glsl - place the real-geometry daisy head (nearHeadGeometry.ts)
 * on a live forb instance, welded to the same stem tip the card head occupies.
 *
 * Spaces: world for the output; the template's own head frame (disc plane XY,
 *   +Z = the disc's face normal, unit = head radius) is mapped by
 *   headFrame()/makeStem() from shaders/forb/headFrame.glsl - the very functions
 *   forb.vert.glsl uses for the card, which is what makes the two interchangeable
 *   (docs/G12_FLOWERS.md 4: the hand-over must not move the head).
 * Per-instance attributes: the forb instance block, identical to forbTemplate's
 *   (aXZ, aBase(y,yaw,leafN,stemN), aSize(leafLen,stemH,headD,colourJit),
 *   aNrm, aSeed(packed species+seed), aIdx = stem*uHeadQuads) so the system can
 *   copy a picked plant straight out of the forb buffers.
 * Per-vertex attributes: aLayer (0 disc, 1 lower ray florets, 2 upper, 3 the
 *   collar, 4 the calyx cup, 5 the rim bullets), aPetal, aT (0 root -> 1 tip;
 *   disc: 0 rim -> 1 pole; collar/calyx/bullets: 0 inner/base -> 1 outer/tip),
 *   aAzim (0..1 around the head), aSide (-1..1 across a petal; for a bullet
 *   +-1 / +-2 picks the crossed quad and the side of it).
 * Uniforms (beyond the shared U bundle: key/sky/fog/cloud/wind/time):
 *   uFade (fromM, toM)     the cross-dissolve band with the card head
 *   uActive                armed flag x AGL fade: 0 hides the whole draw
 *   uDome (radiusFrac, liftFrac, floretsAround, floretRows)
 *   uPetalA (petalsLower, petalsUpper, rootFrac, lengthFrac)
 *   uPetalB (arcFrac, droopFrac, widthFrac, lowerDropFrac)
 *   uPetalC (yawJitter, lengthJitter, droopJitter, upperScale) the per-ray
 *     variation: droopJitter is a SIGNED spread about 1, so above 1.0 some rays
 *     rise instead of hanging, and upperScale is the whole upper layer's size -
 *     an unpacked uPetalC collapses the second ring to a point
 *   uCollar (innerR, outerR, zInner, zOuter) the cone under the disc
 *   uCalyx (topR, stemR, zTop, zStem) the cup that joins head to stem
 *   uUpperLift           the upper floret layer's root height, / head radius
 *   uPetalD (rollJitterRad, curlFrac, grooves, tipRound) - roll and curl shape
 *     the strap here; grooves and tipRound are the fragment shader's
 *   uPetalW (rootWidth, pinchT, wideT, tipTaper) the leaf-shaped width curve,
 *   uPetalNotch (share, depth) the MESH's own tip cut - the card keeps uDaisyJ.z
 *   uShingle             per-petal tip stagger, / head radius (petalShingleFrac)
 *   uPetalE (pitchMinDeg, pitchMaxDeg, foldFrac, foldMaxFrac) the ray's own
 *     pitch about its root, and how deep its V-fold is (a share uPetalF.y of
 *     the rays take the deeper fold and read edge-on)
 *   uPetalF (waveFrac, foldMoreShare) the along-length edge wave, / head radius
 *   uDomeSuperP     the disc's superellipse exponent (> 2 = flat top, steep rim)
 *   uBullet (count, sizeFrac, leanRad, baseRad) the ring of real bullets on the
 *     rim: each axis stands baseRad off the outward radial, tipped by leanRad
 *   uMinY                  the sea foot: a plant under it draws nothing
 *   uDbg (from the chunk)  ?dandbg=1 forces plausible plant sizes.
 * Outputs: vWorld/vNormal world, vUv (petal: (across, along); disc: a position
 *   in disc-radius units), vLayer, vShade the per-petal brightness, vNotch,
 *   vViewZ, vKeep the dissolve weight, vHeadDist the PLANT distance (the card
 *   reads the same one).
 * Invariants:
 *   - a plant with no stem draws nothing (the card's own rule: a head sits on a
 *     stem), so the mesh can never grow a floating head;
 *   - the petal rebuild here reproduces nearHeadGeometry.ts's unit shape
 *     exactly, then adds the per-instance hash jitter: change one, change the
 *     other and the unit test;
 *   - the hashes key on (aSeed, aPetal, aLayer), so a head keeps its petals
 *     while it moves through the instance buffers (the B2 identity rule);
 *   - \`position\` is never read (the shape is rebuilt per instance).
 * How to change safely: proportions are NEAR_HEAD_V1 numbers arriving as
 *   uniforms; never hard-code one here. */
#include "lib/hash.glsl"
#include "lib/wind.glsl"

attribute float aLayer;
attribute float aPetal;
attribute float aT;
attribute float aAzim;
attribute float aSide;

/* aXZ/aBase/aSize/aNrm/aSeed/aIdx are declared by forb/headFrame.glsl (the
 * same instance block forbTemplate feeds the card). headFrame()/stemIndex()
 * also read aPart, which this mesh has only one value of. */
const float aPart = 2.0;
/* The shared ground frame, stem line and disc basis. It reads the attributes
 * declared above, so it comes after them. */
#include "forb/headFrame.glsl"

uniform vec2 uFade;
uniform float uActive;
uniform vec4 uDome;
uniform vec4 uPetalA;
uniform vec4 uPetalB;
uniform vec4 uPetalC;
/* The two parts under the head, all / head radius (config/forbNearHead.ts). */
uniform vec4 uCollar;
uniform vec4 uCalyx;
uniform float uShingle;
uniform float uUpperLift;
uniform vec4 uPetalW;
uniform vec2 uPetalNotch;
uniform vec4 uPetalD;
uniform float uShadeJit;
uniform float uMinY;
/* The ray's own shape terms (config/forbNearHead.ts): pitch window in degrees,
 * the two fold depths, the edge wave and the share of hard-folded rays. */
uniform vec4 uPetalE;
uniform vec2 uPetalF;
/* The disc's superellipse exponent, and the rim-bullet ring. */
uniform float uDomeSuperP;
uniform vec4 uBullet;

varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying float vLayer;
varying float vShade;
varying float vNotch;
varying float vViewZ;
varying float vKeep;
varying float vHeadDist;
/* The petal's azimuth (0..1) drives the overlap band in the fragment shader;
 * vAcross/vFaceN carry the head's own basis so the fragment shader can tilt the
 * normal ACROSS a groove or across a disc floret: vAcross is a petal's across
 * direction (the disc: its u axis) and cross(vFaceN, vAcross) the second
 * in-plane axis. */
varying float vAzim;
varying vec3 vFaceN;
varying vec3 vAcross;
/* vRadial is the ray's / bullet's own outward direction in world space (the
 * dome has to cast onto them); vCast is (side, width) of the band where the
 * NEXT ray lies over this one, in across-units - the overlap shade the fragment
 * shader paints, since a real crossing cannot be depth-tested at card depth. */
varying vec3 vRadial;
varying vec2 vCast;
/* vArcK is the disc's meridian ARC LENGTH to this ring over its PLAN radius to
 * the same ring: the floret lattice is painted in arc length, because the steep
 * flank near the rim otherwise compresses every bullet radially and the cells
 * read as long fish scales (the 11-07 review). 1.0 at the pole. */
varying float vArcK;

#include "forb/headDiscCap.glsl"

/** One ray floret (aLayer 1/2): a strap that leaves the dome at its OWN pitch
 * and folds. RANDOM PITCH FROM THE ROOT is the rule the photos force - every
 * ray picks an angle in (uPetalE.x, uPetalE.y) from its own hash and the WHOLE
 * strap rotates about the tangent at its root, so neighbours really pass over
 * and under one another instead of lying in one plane. In the strap's own frame
 *   x(t) = len t,  h(t) = arc sin(pi sb) - droop sb^3 + shingle t + curl t^3,
 * with sb = clamp(2t-1,0,1) (the bend lives in the outer half), so dh/dt is
 * exact and the surface normal is cross(dP/dt, across) - a real normal from the
 * arc, which is what lets the sun fall ACROSS the petal instead of painting it
 * one flat tone (the card fakes this with a bent normal).
 * The FOLD is a shallow V along the midrib: the midrib sinks by fold * w, which
 * adds the constant across tilt dz/d(side) = fold to that normal, so the two
 * halves of one ray catch different light; a share uPetalF.y of the rays take
 * the deeper fold (uPetalE.w) and read almost edge-on. The edges WAVE along the
 * length by uPetalF.x (one and a half periods per ray, phase from the hash).
/* One ray floret's own parameters: everything the shape needs that does NOT
 * vary along the strap. The hashes key on (aSeed, aPetal, aLayer), so a head
 * keeps its florets while it moves through the instance buffers. */
struct RayParams {
  vec3 dirR; // the strap's own outward direction
  vec3 dirX; // and the across direction (cross(faceN, dirR))
  float sc; // the layer's linear scale
  float zOff; // the layer's root height above/below the disc plane
  float yaw; // its ray angle, jitter included
  float len; // its length, jitter included
  float droop; // its own droop, signed spread about the config value
  float shingle; // the alternating tip lift
  float pitch; // its rigid rotation about the root, radians
  float fold; // the depth of its V-fold
  float roll; // its roll per unit length along the strap
  float curlAmp; // its tip curl
  float h1; // kept for the paint terms (shade, cast side)
  float h2; // kept for the paint terms (shade, cast side)
  float h5; // the fold share and the edge-wave phase
};

void rayParams(HeadFrame hf, out RayParams rp) {
  float lower = aLayer < 1.5 ? 1.0 : 0.0;
  float nP = lower > 0.5 ? uPetalA.x : uPetalA.y;
  rp.sc = lower > 0.5 ? 1.0 : uPetalC.w;
  rp.zOff = lower > 0.5 ? -uPetalB.w : uUpperLift;
  float halfStep = lower > 0.5 ? 0.0 : 0.5 / nP;
  /* the per-head key. hashCell() FLOORS its input and aSeed is packed as
   * floor = species, fract = the plant's own 0..1 seed, so hash12(vec2(aSeed,
   * ...)) hashed the same cell for every daisy on the patch - identical petals
   * everywhere (lab.html?seed=0.2 vs seed=0.8). fract()
   * *4096 hands the hash 12 integer bits of the seed; the species is already
   * separate here, since only the daisy wears this mesh. */
  float seedKey = fract(aSeed) * 4096.0;
  rp.h1 = hash12(vec2(seedKey, aPetal * 1.31 + aLayer * 37.0));
  rp.h2 = hash12(vec2(seedKey, aPetal * 2.17 + aLayer * 19.0 + 5.0));
  float h4 = hash12(vec2(seedKey, aPetal * 5.31 + aLayer * 13.0 + 7.0));
  rp.h5 = hash12(vec2(seedKey, aPetal * 7.77 + aLayer * 29.0 + 3.0));
  rp.yaw = ((aPetal + halfStep) / nP) * 6.2831853 + (rp.h1 - 0.5) * uPetalC.x;
  rp.len = uPetalA.w * rp.sc * (1.0 + (rp.h2 - 0.5) * uPetalC.y);
  // signed spread about 1 (uPetalC.z > 1 makes a ray RISE): the mean is 1, so
  // the CPU's unjittered unit shape still matches what the mean ray does
  rp.droop = uPetalB.y * rp.sc * (1.0 + (rp.h1 - 0.5) * 2.0 * uPetalC.z);
  /* The CPU's alternating tip lift (nearHeadGeometry.ts): overlapping straps
   * must never be coplanar. Odd rays lift, even rays sink, and a per-petal hash
   * (0.7..1.3) breaks the regular zigzag; its mean is 1, which is the amplitude
   * the CPU template bakes, so the mean shape still matches. */
  float hs = hash12(vec2(0.5, aPetal * 4.77 + aLayer * 71.0 + 3.0));
  rp.shingle = (mod(aPetal, 2.0) - 0.5) * 2.0 * uShingle * (0.7 + 0.6 * hs);
  rp.dirR = hf.tA * cos(rp.yaw) + hf.tB * sin(rp.yaw);
  rp.dirX = cross(hf.faceN, rp.dirR);
  /* RANDOM PITCH: this strap's own angle from the config window, applied as a
   * rigid rotation of (x, h) about the root point. */
  rp.pitch = radians(mix(uPetalE.x, uPetalE.y, h4));
  // the fold: most rays a shallow V, a share folded deep enough to read edge-on
  rp.fold = mix(uPetalE.z, uPetalE.w, step(1.0 - uPetalF.y, rp.h5));
  /* Per-petal roll about the petal's OWN long axis (uPetalD.x, on the same hash
   * as the brightness jitter so a rolled ray also catches its own light) and a
   * curl in the last quarter whose sign alternates by ray (uPetalD.y). */
  rp.roll = uPetalD.x * (rp.h2 - 0.5);
  rp.curlAmp = uPetalD.y * rp.sc * (rp.h1 - 0.5) * 2.0;
}

void rayFloret(HeadFrame hf, vec3 c, float r, out vec3 p, out vec3 n) {
  RayParams q;
  rayParams(hf, q);
  float cp = cos(q.pitch);
  float sp = sin(q.pitch);
  /* Every strap is its own leaf: width and length carry their own hash (+-20 %
   * wide, +-15 % long) and the roll rides on the width hash, because a crown of
   * identical straps reads as a plastic daisy (the 11-07 review). The CPU
   * template keeps the MEAN, exactly as it does for pitch, fold and wave. */
  float sHash = hash12(vec2(fract(aSeed) * 4096.0, aPetal * 7.7 + aLayer * 13.0));
  float lHash = hash12(vec2(fract(aSeed) * 4096.0, aPetal * 2.9 + aLayer * 31.0));
  float len = q.len * (0.85 + 0.3 * lHash);
  /* The same LEAF curve the CPU baked (petalWidthProfile in
   * nearHeadGeometry.ts): almost full width out of the disc (uPetalW.x), full at
   * uPetalW.z, tapering to uPetalW.w at the tip. The round tip is cut in the
   * fragment shader, so the silhouette cannot facet with petalSegments. */
  float sw = clamp(aT / max(uPetalW.z, 1e-3), 0.0, 1.0);
  float st = clamp((aT - uPetalW.z) / max(1.0 - uPetalW.z, 1e-3), 0.0, 1.0);
  float w = uPetalB.z * q.sc * (0.8 + 0.4 * sHash)
    * mix(uPetalW.x, 1.0, smoothstep(0.0, 1.0, sw))
    * min(1.0, aT / max(uPetalW.y, 1e-3))
    * mix(1.0, uPetalW.w, smoothstep(0.0, 1.0, st));
  /* The bend lives in the OUTER half only (petalBend in nearHeadGeometry.ts,
   * sb = clamp(2t-1,0,1)): the inner half is flat on the disc, so the ray leaves
   * the head level and turns near the end. dsb/dt = 2 inside the band, which is
   * what keeps dh/dt exact and the normal real. Roll rotates the cross-section
   * in the (across, faceN) plane about dirR; curl is curlAmp * t^3. */
  float sb = clamp(2.0 * aT - 1.0, 0.0, 1.0);
  float arc = uPetalB.x * q.sc;
  float dh = 2.0 * (3.1415927 * arc * cos(3.1415927 * sb) - 3.0 * q.droop * sb * sb)
    + q.shingle + 3.0 * q.curlAmp * aT * aT;
  float hL = arc * sin(3.1415927 * sb) - q.droop * sb * sb * sb + q.shingle * aT
    + q.curlAmp * aT * aT * aT;
  float roll = q.roll * aT * (0.7 + 0.6 * sHash);
  vec3 offDir = q.dirX * cos(roll) - hf.faceN * sin(roll);
  float edge = step(0.5, abs(aSide));
  float sink = (1.0 - edge) * (-q.fold * w);
  float wave = edge * uPetalF.x * sin(6.2831853 * (1.5 * aT + q.h5));
  // the root radius is the SAME for both layers and sits INSIDE the disc rim,
  // below the dome's surface there; the collar (aLayer 3) plugs what is left.
  p = c + (q.dirR * (uPetalA.z + (len * aT * cp + hL * sp))
    + hf.faceN * (len * aT * sp + hL * cp + q.zOff)) * r
    + offDir * ((aSide * w + wave) * r) - hf.faceN * (sink * r);
  vec3 dP = q.dirR * (len * cp + dh * sp) + hf.faceN * (len * sp + dh * cp);
  // the V's constant across tilt: dz/d(side) = fold, so each half leans
  n = normalize(cross(dP, offDir) - sign(aSide + 1e-6) * q.dirX * q.fold);
  vUv = vec2(aSide, aT);
  vAzim = q.yaw / 6.2831853;
  vFaceN = hf.faceN;
  vAcross = offDir;
  // straps tilted differently catch different light (the card's own rule)
  vShade = 1.0 - uShadeJit * (q.h2 - 0.5);
  /* Only petalNotchShare of the rays get a cut tip and it bites petalNotchDepth:
   * the card's uDaisyJ.z notch (share 1, its own depth) pulled every tip centre
   * down until the round M went flat and the whole crown read as square cuts. */
  float h3 = hash12(vec2(fract(aSeed) * 4096.0, aPetal * 3.11 + aLayer * 53.0 + 11.0));
  vNotch = step(h3, uPetalNotch.x) * uPetalNotch.y;
  vRadial = q.dirR;
  // which edge the next ray lies over, and how wide that band is
  vCast = vec2(mix(-0.62, 0.62, step(0.5, q.h2)), 0.3 + 0.4 * q.h1);
}

/** The rim bullets (aLayer 5): \`uBullet.x\` short rounded cylinders standing on
 * the dome's rim, two crossed quads each, which is what breaks the dome's smooth
 * silhouette into the bumpy edge both photos show (the fragment shader paints
 * the disc's florets, but a smooth rim reads as a printed saucer). The rim of a
 * superellipse with p > 2 is nearly vertical, so a bullet's axis stands
 * uBullet.w off the outward radial (up and out) and each HEAD tips its whole
 * ring up to +-(uBullet.z) about that; the height is 0.7..1.3 x uBullet.y, and
 * aSide +-1 / +-2 picks the crossed quad and the side of it. */
void bulletRing(HeadFrame hf, vec3 c, float r, out vec3 p, out vec3 n) {
  float az = aAzim * 6.2831853;
  vec3 dirR = hf.tA * cos(az) + hf.tB * sin(az);
  float hs = hash12(vec2(fract(aSeed) * 4096.0, aPetal * 11.7 + 5.0));
  float hl = hash12(vec2(fract(aSeed) * 4096.0, aPetal * 17.3 + 9.0));
  float size = uBullet.y * (0.7 + 0.6 * hs);
  // the config's base lean is "up and out"; the window lets a head tip its ring
  float lean = uBullet.w + mix(-uBullet.z, uBullet.z, hl);
  vec3 axis = normalize(dirR * cos(lean) + hf.faceN * sin(lean));
  vec3 u = normalize(cross(hf.faceN, dirR));
  vec3 perp = abs(aSide) < 1.5 ? u : normalize(cross(axis, u));
  /* The base sits ON the dome's flank, not below it: the meridian is
   * (r/R)^p + (z/H)^2 = 1, so at radius fraction f the height parameter is
   * t = (1 - f^p)^(1/p). Basing them at a fixed low z left them floating inside
   * the flank, where they read as little crosses stuck on the side. */
  float pExp = max(uDomeSuperP, 2.0);
  float f = 0.98;
  float tBase = pow(max(0.0, 1.0 - pow(f, pExp)), 1.0 / pExp);
  vec3 base = dirR * (uDome.x * f) + hf.faceN * (uDome.y * tBase);
  /* a ROUNDED cap, not a flat cross: the flank normal is radial at the base and
   * turns to the bullet's own axis at the tip, so the crossed pair shades as a
   * short cylinder with a domed top instead of two flat cards. */
  n = normalize(perp * sign(aSide) * (1.0 - aT * 0.7) + axis * (0.35 + aT * 0.9));
  vUv = vec2(0.0, aT);
  vShade = 0.9 + 0.2 * hs;
  vNotch = 0.0;
  // for a bullet vAcross carries its AXIS, which is what the fragment shader
  // leans the flat crossed-quad flank toward (uBulletNormalK)
  vAcross = axis;
  vFaceN = hf.faceN;
  vRadial = dirR;
  vCast = vec2(0.0, 0.0);
}

/** The collar (aLayer 3): the shallow cone UNDER the disc but facing UP, because
 * it is the plate that fills the gaps between the ray roots when the head is
 * seen from above. For a surface of revolution (dir*rad(t), z(t)) the normal is
 * normalize(faceN*drad/dt - dir*dz/dt) - up and slightly inward. */
void collarRing(HeadFrame hf, vec3 c, float r, out vec3 p, out vec3 n) {
  float az = aAzim * 6.2831853;
  vec3 dir = hf.tA * cos(az) + hf.tB * sin(az);
  float rad = mix(uCollar.x, uCollar.y, aT);
  float z = mix(uCollar.z, uCollar.w, aT);
  p = c + (dir * rad + hf.faceN * z) * r;
  n = normalize(hf.faceN * (uCollar.y - uCollar.x) + dir * (uCollar.w - uCollar.z));
  vUv = vec2(0.0, aT);
  vAzim = aAzim;
  vFaceN = hf.faceN;
  vAcross = dir;
  vShade = 1.0;
  vNotch = 0.0;
  vRadial = dir;
  vCast = vec2(0.0, 0.0);
}

/** The calyx (aLayer 4): the receptacle cup, aT 0 at the collar's underside and
 * 1 at the stem top, narrowing as it drops. Each bract carries its own
 * brightness, so the cup is not one printed cone. */
void calyxCup(HeadFrame hf, vec3 c, float r, out vec3 p, out vec3 n) {
  float az = aAzim * 6.2831853;
  vec3 dir = hf.tA * cos(az) + hf.tB * sin(az);
  float rad = mix(uCalyx.x, uCalyx.y, aT);
  float z = mix(uCalyx.z, uCalyx.w, aT);
  p = c + (dir * rad + hf.faceN * z) * r;
  n = normalize(dir * (uCalyx.z - uCalyx.w) - hf.faceN * (uCalyx.x - uCalyx.y));
  vUv = vec2(0.0, aT);
  vAzim = aAzim;
  vFaceN = hf.faceN;
  vAcross = dir;
  vShade = 0.86 + 0.28 * hash12(vec2(plantKey(), aPetal * 5.7 + 91.0));
  vNotch = 0.0;
  vRadial = dir;
  vCast = vec2(0.0, 0.0);
}

#include "forb/headPlace.glsl"

void main() {
  Frame f = makeFrame();
  // The head sits at the STEM TIP, wind bend included - the same point the card
  // was welded to (forb.vert.glsl headPart, one-card species).
  Stem s = makeStem(f, 1.0);
  HeadFrame hf = headFrame(f, s);
  float r = f.sz.z * 0.5; // the plant's own head radius, metres
  vec3 p;
  vec3 n;
  if (aLayer < 0.5) discCap(hf, s.tip, r, p, n);
  else if (aLayer < 2.5) rayFloret(hf, s.tip, r, p, n);
  else if (aLayer < 3.5) collarRing(hf, s.tip, r, p, n);
  else if (aLayer < 5.5) bulletRing(hf, s.tip, r, p, n);
  else calyxCup(hf, s.tip, r, p, n);
  vLayer = aLayer;

  // A head needs a stem (the card's \`alive\` rule) and a seat above the sea foot.
  float alive = step(0.5, aBase.w) * step(uMinY, aBase.x);
  float d = distance(aXZ, cameraPosition.xz);
  /* The cross-dissolve with the card: 1 while the head is close enough to study,
   * 0 at the outer edge of the band. forb.frag gives up the complementary set of
   * bayer pixels, so the two draws sum to exactly one head. */
  vKeep = alive * uActive * (1.0 - smoothstep(uFade.x, uFade.y, d));
  vHeadDist = d;

  headPlace(p, n);
}
`,x=`/* forbHeadDandelion.frag.glsl - paint the real-geometry dandelion pompom: strap
 * florets whose colour runs from deep gold at the pole through a middle gold to
 * the rim-tip yellow, standing in a gap of deep orange, EACH STRAP its own tone
 * with its own darkened long edges
 * (docs/G12_REFERENCE_PASS.md "Dandelion: round 2 after the rebuild", item 1; the
 * colours sampled as MEDIANS from bench/review/ref/dan_*).
 * Purpose: at arm's length the far card's painted parasol stops reading as a
 *   flower, because nothing about it changes with the view. Here every strap is
 *   a lit surface, so light falls ACROSS the head and the outline is ragged.
 * Inputs (varyings): vWorld/vNormal/vViewZ/vKeep/vUv (across -1..1, along 0..1)
 *   from lib/vegFrag.glsl, vU (the strap's place along the head, 0 pole .. 1
 *   rim), vKind (0 strap, 1 stigma thread, 2 body), vShade the per-floret
 *   brightness.
 * Uniforms:
 *   uCentreGold / uMidGold / uRimGold  the three ramp stops, painted on vU
 *   uThreadTip   what a stigma thread ends in: dark orange, not brown
 *   uGapOrange   the narrow gap between straps: deep orange, never black
 *   uPaint (rootShadeT, ridges, ridgeAlbedo, shadeFloor) how far up a strap the
 *     gap's shade reaches, how many fine ridges run along it, how much of that
 *     contrast the albedo carries, and the floor of the sun's diffuse
 *   uEdge (edgeDark, edgeFrom, hueShift, ambGain) item 1: how dark a strap's own
 *     long edges go toward the gap's orange, over which share of its width, how
 *     far the per-strap hash may pull its colour toward orange, and the gain on
 *     the sky/ground ambient
 *   uTip (teeth, toothDepth, cornerDepth) the tip's edge, as a share of the
 *     strap's length: tiny V nicks between the teeth and rounded corners
 *   uDbgHead     ?nhDbg=1: paint the normals instead
 * Outputs: linear HDR, fogged, tone-mapped and encoded - the contract every other
 *   world material keeps.
 * Invariants:
 *   - the dissolve runs FIRST and is the complement of the far card's (forb.frag
 *     .glsl): the same bayer threshold, the opposite test;
 *   - the colour runs on the strap's place on the HEAD (vU), never on a zone: a
 *     zone boundary is a ring of colour, which is the seam the 19:54 plates showed;
 *   - the gap colour is ORANGE: a black gap reads as holes cut in the head;
 *   - the overlap shade is a function of the strap's own geometry: its root sits
 *     in the gap's shadow AND its two long edges darken into that gap (item 1).
 *     The old invariant "never a painted line along a floret edge" is RETIRED:
 *     dan_rimtip shows thin darker lines at a strap's edges, and without them a
 *     row of identical neighbours reads as one flat slab of paper;
 *   - a strap's own tone is hashed per STRAP (vShade, vHue), never per pixel, so
 *     it is stable in time and identical on both sides of the head;
 *   - the tip is cut with COVERAGE, not discard, so the shipped MSAA resolves the
 *     nicks into a clean edge;
 *   - no specular: a shiny petal reads as plastic (the moss rule).
 * How to change safely: lighting is the shared vegKeyLight/vegAtmosphere pair; a
 *   new number goes to config/forbNearHeadDandelion.ts first. */
#include "lib/hash.glsl"
#include "lib/vegFrag.glsl"
/* round 7 hand-over: the grade now lives in forb/headGrade.glsl so the far card
 * runs the SAME function on the SAME numbers; this file no longer declares
 * uGrade or carries the maths itself. */
#include "forb/headGrade.glsl"

uniform vec3 uCentreGold;
uniform vec3 uMidGold;
uniform vec3 uRimGold;
uniform vec3 uGapOrange;
uniform vec3 uThreadTip;
uniform vec4 uPaint;
uniform vec4 uEdge;
/* round 3: (ridgeNormal, tipAaMinFrac, tipLift, bodyPaint) - the ridge share that
 * lives in the normal, the floor of the tip's AA band, how much lighter a strap's
 * tip is, and the body's share of centreGold. */
uniform vec4 uPaintB;
uniform vec3 uTip;
uniform float uTrans;
// round 3 item 7: where the dark orange anther starts along a thread
uniform float uThreadTipT;
/* round 5 "Bracts" (kind 3): dan_low3's cup is a dull mid green at the root and
 * about half of the curled-down outer bracts end brown. uBractC is
 * (innerWidth, outerWidth, bulge, brownFrom) - the vertex stage reads the widths. */
uniform vec3 uBractGreen;
uniform vec3 uBractBrown;
uniform vec4 uBractC;
/** the bracts whose per-floret hash is above this take the brown tip */
uniform float uBractBrownHalf;
/* round 6, corrected: the body is a plain FLOOR of deep gold under the knot. It is
 * painted flat and kept low, so from head and side all you see is the knot's own
 * upward petals - no collar, no contour lines, no visible dome. */
uniform vec3 uBodyGold;
/* round 6 item 2: (R,G) of the shade's tint at the dark end of the per-strap
 * spread, so a shaded strap goes deeper gold instead of grey-lemon. */
uniform vec2 uShadeTint;
/* round 5 item d: how much a DOWN-facing world normal mixes a strap toward
 * midGold (dan_low's lower straps are a rich gold, not pale lemon). */
uniform float uUnder;
uniform float uDbgHead;

varying float vU;
varying float vKind;
varying float vShade;
varying float vHue;
// the strap's own across direction, world: the ridge grooves lean the normal this way
varying vec3 vAcross;

/* The strap's OWN colour: the three-stop ramp on vU (never a zone), the per-strap
 * pull toward the gap's orange, the thread's anther over its last fifth and the
 * body's centreGold. */
vec3 strapColour(float t, float isStrap) {
  vec3 col = mix(uCentreGold, uMidGold, smoothstep(0.05, 0.45, vU));
  col = mix(col, uRimGold, smoothstep(0.45, 0.95, vU));
  col = mix(col, uGapOrange, uEdge.z * vHue * isStrap);
  col = mix(
      col,
      uThreadTip,
      smoothstep(uThreadTipT, 1.0, t) * step(0.5, vKind) * (1.0 - step(1.5, vKind)));
  /* round 5: the BRACTS (kind 3) are not gold at all. The hash picks which of the
   * outer ones carry the brown tip. */
  vec3 bract = mix(
      uBractGreen,
      uBractBrown,
      smoothstep(uBractC.w, 1.0, t) * step(1.0 - uBractBrownHalf, vHue));
  col = mix(col, bract, step(2.5, vKind));
  // the body's own paint: kind 2 ONLY - kind 3 is a bract, not a floor
  return mix(
      col,
      uBodyGold * uPaintB.w,
      step(1.5, vKind) * (1.0 - step(2.5, vKind)));
}

/* The strap's own surface: the gap's shade at its foot (a SQUARED ramp, round 3
 * item 4: a single smoothstep still switched visibly on the middle rows), the
 * lighter tip dan_centre shows, the ridge grooves (item 6: mostly in the normal,
 * which \`ridge\` comes back for) and the dark long edges that separate neighbours.
 */
vec3 strapSurface(vec3 col, float t, float side, float isStrap, out float ridge) {
  float shadeRamp = smoothstep(0.0, max(uPaint.x, 0.01), t);
  /* round 5 regression (a): the body's \`t\` runs from 0 DOWN to -1, so this ramp
   * pinned the whole cup to the gap's orange - the flat orange band at the waist.
   * The gap's shade belongs to a strap's foot, not to the body. */
  vec3 albedo = mix(col, mix(uGapOrange, col, shadeRamp * shadeRamp), isStrap);
  albedo = mix(albedo, albedo * uPaintB.z, smoothstep(0.55, 1.0, t) * isStrap);
  ridge = abs(sin(side * 3.1415927 * max(uPaint.y, 1.0)));
  albedo *= 1.0 - uPaint.z * (1.0 - ridge) * isStrap;
  albedo = mix(
      albedo,
      uGapOrange,
      uEdge.x * smoothstep(uEdge.y, 1.0, abs(side)) * isStrap);
  /* round 6 item 2: the per-strap shade drops G harder than R, so a strap lying in
   * its neighbour's shade goes DEEPER GOLD instead of grey-lemon (photo dark 10 %
   * 210,153,0 against a median of 235,179,1). */
  float dk = clamp(1.0 - vShade, 0.0, 1.0);
  vec3 tint = vec3(mix(1.0, uShadeTint.x, dk), mix(1.0, uShadeTint.y, dk), 1.0);
  return albedo * vShade * tint;
}

/* round 7: the GRADE moved to forb/headGrade.glsl (applyDandGrade) so the far card
 * runs the identical maths from the identical config numbers at the hand-over. */

void main() {
  // the hand-over with the far card: same bayer, complementary keep
  dissolve(vKeep);

  vec3 viewDir = normalize(cameraPosition - vWorld);
  // DoubleSide: a hanging tip shows its underside; shade the facing side
  vec3 n = vNormal * (dot(vNormal, viewDir) < 0.0 ? -1.0 : 1.0);
  if (uDbgHead > 0.5) {
    gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
    return;
  }
  float t = vUv.y;
  float side = vUv.x;
  float isStrap = 1.0 - step(0.5, vKind);

  /* the ramp the photos show: deep gold at the pole, a brighter gold in the
   * middle rows, the sampled yellow at the rim tips. It runs on vU, so there are
   * no rings of colour where one band of straps ends. */
  /* the ramp, the per-strap hue, the thread's anther, the body (strapColour) */
  vec3 col = strapColour(t, isStrap);
  /* the strap's own surface: the gap's shade at the foot, the lighter tip, the
   * ridge grooves and the dark long edges (strapSurface, round 3 items 4 and 6). */
  float ridge;
  vec3 albedo = strapSurface(col, t, side, isStrap, ridge);
  // the grooves lean the normal across the strap: soft shading, not a stripe
  n = normalize(n + vAcross * (uPaintB.x * (ridge - 0.5) * 2.0 * isStrap));
  /* round 5 item d: seen from BELOW a strap is a rich gold (dan_low about
   * 245,191,2): the light down there is the bounce off the head, which is gold. */
  albedo = mix(albedo, uMidGold, uUnder * max(-n.y, 0.0) * isStrap);

  /* the tip: TINY V nicks and rounded corners (dan_rimtip). The nick band falls
   * between the tooth centres, and the whole thing is 1.2 % of the strap's length
   * - a square rake of 7 % read as a comb. Coverage, not discard, so the shipped
   * MSAA resolves it into a clean edge; the descending smoothstep keeps the strap
   * and cuts only the last hair of it. */
  float edge = 1.0 -
      max(uTip.y, 0.0) * abs(fract(side * max(uTip.x, 1.0) * 0.5) * 2.0 - 1.0) -
      max(uTip.z, 0.0) * pow(abs(side), 4.0);
  /* round 3 item 3, the stair-steps: the AA band used to be fwidth(t) alone. On a
   * drooping, foreshortened tip that gradient drops below one MSAA sample, so the
   * iso-line snapped to pixel edges and alpha-to-coverage quantized it into steps.
   * The band now has a floor of tipAaMinFrac of the strap's own length, which
   * always covers a sample; the nick is 1.2 % of t, so nothing is blurred away. */
  float cov = smoothstep(edge, edge - max(fwidth(t), uPaintB.y), t);
  // a thread keeps its whole tip, and so does the body: neither is a strap
  cov = mix(cov, 1.0, 1.0 - isStrap);

  vec3 key = vegShadowKey(vegKeyLight(vWorld.xz), vWorld); // CP1.6: in the sun's shadow
  float hl = max(dot(n, uKeyDir) * 0.5 + 0.5, 0.0);
  // a pompom turned away keeps its colour: the diffuse has a floor
  float diffuse = mix(uPaint.w, 1.0, hl * hl);
  vec3 nAmb = normalize(n + vec3(0.0, 1.5, 0.0));
  vec3 amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * nAmb.y) * uEdge.w;
  vec3 lit = albedo * (amb + key * diffuse);
  /* round 3 item 1: real petal TRANSLUCENCY - the sun through the strap, seen when
   * the strap is between the eye and the sun. A dandelion glows; a diffuse-only
   * pompom is matte paper. */
  lit += albedo * key * uTrans * max(dot(-n, uKeyDir), 0.0);
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, cov);
  #include <tonemapping_fragment>
  applyDandGrade(); // round 3 item 1 + round 4 item 3; shared with the far card
  #include <colorspace_fragment>
}
`,S=`/* forbHeadDandelion.vert.glsl - place the real-geometry dandelion pompom
 * (nearHeadDandelionGeometry.ts) on a live forb instance, welded to the same
 * stem tip the card head occupies.
 *
 * The shape is docs/G12_REFERENCE_PASS.md "Dandelion: round 2 after the rebuild":
 *   ONE spiral of strap florets, all rooted on a small receptacle, each tip
 *   CHOSEN FIRST on a flattened envelope (equal-area in phi, so no rings and no
 *   pole hole) and the strap drawn to it as a quadratic Bezier whose arch flips
 *   sign from the rim (up, so the skirt droops) to the pole (away from the axis,
 *   so the tips return inward and close the knot). Width, arch and colour are
 *   smooth functions of the slot's u - there are no zones any more.
 * Spaces: world for the output; the template's own head frame (the head's plane
 *   is XY, +Z = the head's axis, unit = head radius), mapped by headFrame() and
 *   makeStem() from shaders/forb/headFrame.glsl - the very functions the card and
 *   the daisy mesh use, so the hand-over cannot move the head.
 * Per-instance attributes: the forb instance block, identical to forbTemplate's
 *   (aXZ, aBase, aSize, aNrm, aSeed, aIdx = stem * uHeadQuads).
 * Per-vertex attributes: aKind (0 strap, 1 stigma thread, 2 body, 3 bract),
 *   aStrap (its
 *   index in its own spiral; the BODY reads it as its azimuth, radians), aT
 *   (0 foot .. 1 tip; on the body, the ring from pole to rim), aSide (-1..1
 *   across, unused on the body).
 * Uniforms (beyond the shared U bundle that headFrame.glsl declares):
 *   uFade (fromM, toM)   the cross-dissolve band with the far card
 *   uActive              armed flag x AGL fade: 0 hides the whole draw
 *   uCount (straps, threads, -, -)  the two spirals
 *   uEnv (Rxy, Rz, z0, phiMaxDeg)   the envelope the tips land on
 *   uPow the spiral's density law (the SAME law the builder applies - it was once
 *     CPU-only, which silently doubled the rim spacing in the render), uKnotSink
 *     how far the envelope drops at the pole (item 3)
 *   uRec (receptacleR, receptacleZ, receptacleH, footPow) the dome the feet sit on
 *     (footR = receptacleR * u^footPow)
 *   uWidth (widthPole, widthMid, widthRim, rootK) the three-stop width curve
 *   uBulge (bulgeRim, bulgePole, knotU, gutter) the arch and the free gutter
 *   uThread (lengthFrac, phiMaxDeg, footK, footSink) the stigma threads: each one
 *     stands through the envelope at its own phi, foot under it, tip past it
 *   uShape (threadWidth, threadBulge, goldenAngle, -)
 *   uJit (yawRad, tipPhiDeg, tipRadiusK, bulgeK), uRoll (rollRad) and uShadeJit:
 *     the per-plant spread, mean 0
 *   uBody (radiusFrac, liftFrac, taperFrac, depthFrac) the head's own body,
 *     uBodyBase the height of its equator
 *   uMinY                the sea foot: a plant under it draws nothing
 *   uDbgHead             ?nhDbg=1: paint the normals instead
 * Outputs: vWorld/vNormal/vViewZ/vKeep/vUv (across, along) as every veg material
 *   wears, plus vU (the strap's place on the head, the colour ramp's axis),
 *   vKind, vShade (the per-floret brightness), vHue (the per-floret colour hash
 *   the painter pulls toward orange) and vHeadDist (the PLANT distance, the same
 *   number the card reads).
 * Invariants:
 *   - a plant with no stem draws nothing (the card's rule), so the mesh can never
 *     grow a floating head;
 *   - this rebuild reproduces nearHeadDandelionGeometry.ts's unit shape and then
 *     adds the hash jitter: change one, change the other and the unit test;
 *   - the hashes key on plantKey() (the per-plant part of aSeed) and aStrap, so a
 *     head keeps its florets while it moves through the instance buffers, and no
 *     two plants of a species get the same pompom;
 *   - \`position\` is never read (the shape is rebuilt per instance).
 * How to change safely: proportions are NEAR_HEAD_DANDELION_V1 numbers arriving
 *   as uniforms; never hard-code one here. */
#include "lib/hash.glsl"
#include "lib/wind.glsl"

attribute float aKind;
attribute float aStrap;
attribute float aT;
attribute float aSide;

/* aXZ/aBase/aSize/aNrm/aSeed/aIdx are declared by forb/headFrame.glsl (the same
 * instance block forbTemplate feeds the card). headFrame()/stemIndex() also read
 * aPart, which this mesh has only one value of. */
const float aPart = 2.0;
#include "forb/headFrame.glsl"

uniform vec2 uFade;
uniform float uActive;
uniform vec4 uCount;
uniform vec4 uEnv;
uniform float uPow;
uniform float uKnotSink;
uniform vec4 uRec;
uniform vec4 uWidth;
/* round 3 item 2: the knot's own law - (knotStraps, footR, tipR0, tipR1) and
 * (topZ, bulge, width, tipTaper). Below knotStraps a slot stops following the
 * envelope and becomes part of the closed bud. */
uniform vec4 uKnot;
uniform vec4 uKnotB;
/* round 3 items 3 and 5: (tipJitLo, rollMidExtra, rollBandLo, rollBandHi) - the
 * tip jitter's growth with u, and the middle band's extra roll. */
uniform vec4 uJitB;
// round 3 item 7: the thread control point's tangential offset (the hook)
uniform float uThreadHook;
/* round 5 "Bracts": (count, innerCount, footR, footZ), (innerTipR, innerTipZ,
 * outerTipR, outerTipZ) and (innerWidth, outerWidth, bulge, brownFrom). A bract is
 * a strap of a kind of its own in this same draw - no new draw call. */
uniform vec4 uBract;
uniform vec4 uBractB;
uniform vec4 uBractC;
/* round 5 item b: a knot strap's LENGTH jitter, so the bud's edge is ragged */
uniform float uKnotLenJit;
uniform vec4 uBulge;
uniform vec4 uThread;
uniform vec4 uShape;
uniform vec4 uJit;
uniform float uRoll;
uniform float uShadeJit;
uniform vec4 uBody;
uniform float uBodyBase;
uniform float uMinY;

varying vec3 vWorld;
varying vec3 vNormal;
// the strap's own across direction, world: the ridge grooves lean the normal this way
varying vec3 vAcross;
varying vec2 vUv;
varying float vU;
varying float vKind;
varying float vShade;
varying float vHue;
varying float vViewZ;
varying float vKeep;
varying float vHeadDist;
#include "forb/headPlace.glsl"

float smooth01(float a, float b, float x) {
  float k = clamp((x - a) / max(b - a, 1e-6), 0.0, 1.0);
  return k * k * (3.0 - 2.0 * k);
}

/* one vertex's place on the strap it belongs to, in the HEAD's own frame (unit
 * = head radius), with the two numbers the painter needs. */
struct Strap {
  vec3 local; // its position
  vec3 nLocal; // the strap's face normal
  vec2 dirXY; // the strap's radial direction, in the head's plane
  vec2 tang; // and the tangential one, across the strap
  float u; // its place along the head: 0 pole, 1 rim
  float shade; // the per-floret brightness
  float hue; // the per-floret colour hash, 0..1 (0 on the body)
  vec3 acrossL; // the ROLLED across direction in the head frame (the ridge grooves)
};

/** One vertex of the head's body: the plug under the knot (aT > 0 the dome the
 * straps' feet stand on, aT < 0 the underside that narrows toward the stem), so a
 * gap between two florets shows the body's shadow instead of the sky behind the
 * head. The CPU emits it (nearHeadDandelionBody.ts, KIND_BODY); this only maps it
 * through the head frame, so no jitter here - the body is the same for every
 * plant. */
Strap buildBody() {
  vec2 dirXY = vec2(cos(aStrap), sin(aStrap));
  float a = max(uBody.x, 0.001);
  vec3 local;
  vec3 nLocal;
  if (aT >= 0.0) {
    float q = clamp(aT, 0.0, 1.0);
    float h = sqrt(max(0.0, 1.0 - q * q));
    local = vec3(dirXY * (a * q), uBodyBase + uBody.y * h);
    // an ellipsoid's normal is (x/a^2, z/b^2): out and up
    nLocal = normalize(vec3(dirXY * (q / a), h / max(uBody.y, 0.001)));
  } else {
    float s = clamp(-aT, 0.0, 1.0);
    /* round 4 item 2: the underside is a CUP now, so the taper may be NEGATIVE -
     * it flares OUT going down and closes the waist. bodySurface's underside
     * branch uses the raw value, so the clamp has to allow it here too. */
    float k = clamp(uBody.z, -1.0, 1.0);
    float d = max(uBody.w, 0.001);
    local = vec3(dirXY * (a * (1.0 - k * s)), uBodyBase - d * s);
    // a cone's normal is constant: (depth, -taper*radius) in the meridian
    nLocal = normalize(vec3(dirXY * d, -k * a));
  }
  /* acrossL is NOT zero: the body has no across direction, but main() normalizes
   * it into vAcross and normalize(vec3(0.0)) is NaN - and NaN * 0 (the isStrap
   * gate in the frag's ridge term) is still NaN, so the body's normal went NaN and
   * it rendered BLACK (the black octagon of the 21:52 top plate). Any unit vector
   * is safe here because the strap-only terms cancel it. */
  return Strap(
      local,
      nLocal,
      dirXY,
      vec2(-dirXY.y, dirXY.x),
      clamp(abs(aT), 0.0, 1.0),
      1.0,
      0.0,
      vec3(1.0, 0.0, 0.0));
}

/** Where a strap or thread STARTS and where it ENDS, in the head's frame: the
 * envelope point at \`phi\`, then item 3's knot sink, which pulls the pole's tips
 * DOWN by uKnotSink (easing off over knotU) so the knot sits IN the dome instead
 * of standing on it as a chimney in a hole. A strap's foot sits ON the
 * receptacle dome (dan_low); a thread's sits UNDER its own envelope point
 * (threadFootK, threadFootSink), so it stands through the surface it belongs to
 * instead of firing a tube out of the pole. \`radiusK\` is the per-strap tip-radius
 * jitter. Mirrors dandelionStrapFrame in nearHeadDandelionGeometry.ts. */
void footAndTip(
    in vec2 dir,
    in float u,
    in float phi,
    in bool thread,
    in float radiusK,
    out vec3 foot,
    out vec3 tip) {
  float sink = uKnotSink * (1.0 - smooth01(0.0, uBulge.z, u));
  float envR = uEnv.x * sin(phi);
  float envZ = uEnv.z + uEnv.y * cos(phi) - sink;
  /* round 3 item 2: the first uKnot.x slots are the KNOT, not envelope straps:
   * feet on the receptacle at uKnot.y, tips nested at uKnot.z + uKnot.w * k/N
   * near the top, so they curl IN and roof the pole over. */
  bool knot = !thread && aStrap < uKnot.x;
  float footR = knot
      ? uKnot.y
      : thread
          ? envR * uThread.z
          : uRec.x * pow(u, uRec.w);
  float footZ = knot
      ? uRec.y + uRec.z * sqrt(max(0.0, 1.0 - pow(uKnot.y / uRec.x, 2.0)))
      : thread
          ? envZ - uThread.w
          : uRec.y + uRec.z * sqrt(max(0.0, 1.0 - pow(footR / uRec.x, 2.0)));
  foot = vec3(dir * footR, footZ);
  tip = vec3(
      dir * (knot
                 ? uKnot.z + uKnot.w * aStrap / max(uKnot.x, 1.0)
                 : thread
                       ? envR + uThread.x * sin(phi)
                       : envR * radiusK),
      knot ? uKnotB.x : thread ? envZ + uThread.x * cos(phi) : envZ);
}

/** The strap's width at (u, t), mirroring dandelionStrapPoint's width law: the
 * knot is ONE width (a bud), a thread swells to its club (uShape.w), an envelope
 * strap follows the three-stop curve on u - and all of them narrow over their last
 * stretch (round 3 item 3: dan_rimtip tapers near the end instead of stopping like
 * a paddle; uKnotB.w is that taper). */
float strapWidth(
    float u, float t, bool thread, bool knot, bool bract, bool bInner) {
  float wIn = mix(uWidth.x, uWidth.y, smooth01(0.0, 0.5, u));
  float wOut = mix(uWidth.y, uWidth.z, smooth01(0.5, 1.0, u));
  float spine = bract
      ? (bInner ? uBractC.x : uBractC.y)
      : knot
            ? uKnotB.z
            : thread
                  ? uShape.x * mix(1.0, uShape.w, t)
                  : mix(wIn, wOut, smooth01(0.5, 1.0, u)) *
                        (uWidth.w + (1.0 - uWidth.w) * smooth01(0.0, 0.7, t));
  return spine * (1.0 - uKnotB.w * smooth01(0.82, 1.0, t));
}

/** How far a strap's control point leaves its chord, signed: the rim arches ALONG
 * towardPole (up, so its tip droops), the pole arches against it (away from the
 * axis, so its tip returns inward), and a knot strap always arches against it -
 * that curl IN is what closes the bud (round 3 item 2). */
float strapBulge(float u, bool thread, bool knot, bool bract) {
  return bract
      ? uBractC.z
      : knot
            ? -uKnotB.y
            : thread
                  ? uShape.y
                  : mix(-uBulge.y, uBulge.x, smooth01(0.0, uBulge.z, u));
}

/** A bract ring is a WHORL, not a spiral: evenly spaced, the outer ring sitting
 * between the inner one (dandelionBractFrame in the TS builder). */
float bractYaw() {
  float bIn = max(uBract.y, 1.0);
  float bOut = max(uBract.x - bIn, 1.0);
  return aStrap < bIn
      ? 6.2831853 * (aStrap + 0.5) / bIn
      : 6.2831853 * (aStrap - bIn) / bOut;
}

/** A bract's foot and tip: both rings stand on the same circle just under the
 * receptacle; the inner is the short UPRIGHT cup, the outer the long curl DOWN
 * toward the stem. */
void bractFootTip(in vec2 dir, in bool bInner, out vec3 foot, out vec3 tip) {
  foot = vec3(dir * uBract.z, uBract.w);
  tip = vec3(
      dir * (bInner ? uBractB.x : uBractB.z),
      bInner ? uBractB.y : uBractB.w);
}

/** The per-plant tip LENGTH factor. Round 3 item 3: the rim tips differ by up to
 * 30 % while the middle rows are even, so the spread GROWS with u (uJitB.x of it
 * at the pole). Round 5 item b: a knot strap takes the ragged length instead, so
 * the bud's edge is not a circle. */
float strapRadiusK(bool thread, bool knot, float u, float h2) {
  return thread
      ? 1.0
      : knot
            ? 1.0 + (h2 - 0.5) * uKnotLenJit
            : 1.0 + (h2 - 0.5) * uJit.z * mix(uJitB.x, 1.0, u);
}

/** Rebuild this strap the way nearHeadDandelionGeometry.ts laid it out - the
 * same lines, in the same order - then add the per-plant hash jitter the template
 * cannot carry. Choose the TIP, then draw to it: the tip is where the envelope
 * puts it, never a side effect of an angle. */
Strap buildStrap() {
  bool thread = aKind > 0.5 && aKind < 1.5;
  bool bract = aKind > 2.5;
  float key = plantKey();
  float h1 = hash12(vec2(key, aStrap * 7.1 + aKind * 53.0 + 3.0));
  float h2 = hash12(vec2(key, aStrap * 3.7 + aKind * 91.0 + 17.0));
  float h3 = hash12(vec2(key, aStrap * 11.3 + aKind * 17.0 + 29.0));
  float h4 = hash12(vec2(key, aStrap * 5.9 + aKind * 31.0 + 41.0));
  float h5 = hash12(vec2(key, aStrap * 13.7 + aKind * 7.0 + 61.0));
  float h6 = hash12(vec2(key, aStrap * 17.3 + aKind * 23.0 + 83.0));
  float h7 = hash12(vec2(key, aStrap * 19.7 + aKind * 67.0 + 113.0));
  /* the same density law the CPU builder applies (uPow), so the render and the
   * tested template place the rows in the same way */
  float u = bract
      ? 0.0
      : pow((aStrap + 0.5) / max(thread ? uCount.y : uCount.x, 1.0), uPow);
  bool bInner = aStrap < max(uBract.y, 1.0);
  float yaw = (bract ? bractYaw() : aStrap * uShape.z) + (h1 - 0.5) * uJit.x;
  vec2 dir = vec2(cos(yaw), sin(yaw));
  /* the tip's angle from the axis: equal AREA on the cap, so no rings and no
   * pole hole; a thread is placed over the whole upper dome, linearly. */
  float phi = thread
      ? u * radians(uThread.y)
      : acos(clamp(1.0 - u * (1.0 - cos(radians(uEnv.w))), -1.0, 1.0));
  phi += (h4 - 0.5) * radians(uJit.y);
  /* round 3 item 2: the first uKnot.x slots are the KNOT, not envelope straps. */
  bool knot = !thread && !bract && aStrap < uKnot.x;
  vec3 foot;
  vec3 tip;
  if (bract) bractFootTip(dir, bInner, foot, tip);
  else {
    footAndTip(dir, u, phi, thread, strapRadiusK(thread, knot, u, h2), foot, tip);
  }
  vec3 chord = tip - foot;
  /* the chord's normal in the meridian plane: a horizontal chord gets UP, a
   * vertical one gets the direction toward the axis. */
  vec3 towardPole = normalize(vec3(dir * -chord.z, length(chord.xy)));
  float bulge =
      strapBulge(u, thread, knot, bract) * (1.0 + (h3 - 0.5) * uJit.w);
  vec3 ctrl = foot + chord * 0.5 + towardPole * length(chord) * bulge;
  /* round 3 item 7: the thread's control point also leaves the meridian plane
   * along the TANGENT, which is the hook that bends a rod into a curve. */
  ctrl += vec3(-dir.y, dir.x, 0.0) * (thread ? length(chord) * uThreadHook : 0.0);
  float t = aT;
  // the quadratic Bezier: the tip lands exactly where it was chosen
  vec3 P = mix(mix(foot, ctrl, t), mix(ctrl, tip, t), t);
  vec3 T = normalize(mix(ctrl - foot, tip - ctrl, t));
  float W = strapWidth(u, t, thread, knot, bract, bInner);
  vec3 across = vec3(-dir.y, dir.x, 0.0);
  /* the strap's own pitch: it rotates about its own length, which is the
   * "slightly random tilt" every plate of dan_top shows. Round 3 item 5: the
   * WAIST (u between uJitB.z and uJitB.w) gets uJitB.y of extra roll, so its
   * faces catch the light instead of reading edge-on; 4s(1-s) is a bump that is 0
   * at both ends of the band and 1 at its middle, so the rim's flat, readable
   * skirt and the knot keep their own roll. */
  float s = smooth01(uJitB.z, uJitB.w, u);
  float roll = (h5 - 0.5) * (uRoll + uJitB.y * 4.0 * s * (1.0 - s));
  across = across * cos(roll) + cross(T, across) * sin(roll);
  P += across * (aSide * W * 0.5);
  vec3 nLocal = normalize(cross(across, T));
  // the free gutter: rounded sides from the same two columns of vertices
  nLocal = normalize(nLocal + across * (aSide * uBulge.w));
  /* straps that stand differently catch different light (the card's own rule)
   * and wear a slightly different colour (item 1: vShade the brightness, vHue the
   * pull toward orange, both hashed on the strap, not the pixel). */
  return Strap(P, nLocal, dir, vec2(-dir.y, dir.x), u, 1.0 - uShadeJit * (h6 - 0.5), h7, across);
}

void main() {
  Frame f = makeFrame();
  Stem s = makeStem(f, 1.0);
  HeadFrame hf = headFrame(f, s);
  float r = f.sz.z * 0.5; // the plant's own head radius, metres
  Strap st;
  if (aKind > 1.5 && aKind < 2.5) st = buildBody();
  else st = buildStrap();
  // head frame -> world: XY is the head's plane, +Z its axis
  vec3 radial = hf.tA * st.dirXY.x + hf.tB * st.dirXY.y;
  vec3 across = hf.tA * st.tang.x + hf.tB * st.tang.y;
  vec3 p = s.tip + (radial * st.local.x + across * st.local.y + hf.faceN * st.local.z) * r;
  vec3 n = normalize(hf.tA * st.nLocal.x + hf.tB * st.nLocal.y + hf.faceN * st.nLocal.z);
  vAcross = normalize(hf.tA * st.acrossL.x + hf.tB * st.acrossL.y + hf.faceN * st.acrossL.z);
  float alive = step(0.5, aBase.w) * step(uMinY, aBase.x);
  float d = distance(aXZ, cameraPosition.xz);
  /* the cross-dissolve with the far card: forb.frag gives up the complementary
   * set of bayer pixels, so the two draws sum to exactly one head. */
  vKeep = alive * uActive * (1.0 - smoothstep(uFade.x, uFade.y, d));
  vHeadDist = d;
  vU = st.u;
  vKind = aKind;
  vShade = st.shade;
  vHue = st.hue;
  vUv = vec2(aSide, aT);
  headPlace(p, n);
}
`,C=`/* forbHeadPoppy.frag.glsl - paint the near POPPY head
 * (nearHeadPoppyGeometry.ts + forbHeadPoppy.vert.glsl), against
 * docs/G13_HABITAT.md 7 and reference/hq_ref2.jpg (close, soft light).
 *
 * Purpose: the poppy reads on three things - a RED that stays red (the photo's petal is
 *   (252,68,39) lit and (250,50,25) in the fold: the fold is a DEEPER, more saturated
 *   red, not a darker one, and a multiplier turns it brown), a CENTRE that reads as a
 *   dark ring around a yellow-green disc, and TRANSLUCENCY: a thin petal backlit goes
 *   orange, which is what makes a poppy field glow.
 * Inputs (varyings): vWorld/vNormal/vViewZ (lib/vegFrag.glsl), vCard (the part's own
 *   frame; for the stigma crown it is (cos, sin) of the ring angle), vKeep, vShade,
 *   vKind (0 petal, 1 stamen, 2 ovary, 3 crown, 4 bud, 5 crook), vRnd, vRadial.
 * Uniforms (all from config/forbNearHeadPoppy.ts via nearHeadPoppyMaterial.ts):
 *   uPetal / uPetalDeep / uPetalFold / uPetalSun   the petal's lit (252,68,39), fold
 *              (250,50,25), edge crease (192,33,39) and
 *     hard-sun (224,25,11) triples, LINEAR
 *   uDeep   the basal blotch and the shadow under the petals (60,16,10)
 *   uStamen the stamens (93,19,14) - near black, the brief's own words
 *   uOvary / uStigma   the urn and its crown (232,203,31), the stigma rays purple
 *   uBudCol / uCapsule   the hairy ovoid (216,205,133) and the ripe urn (118,92,55)
 *   uStem   the crook (158,151,36)
 *   uTransmit   the backlit orange (255,120,40)
 *   uPaint  (petalHold, blotchLen, blotchShare, transmitGain)
 *   uLight  (shadeFloor, ambGain, keyGain, veinCount)
 *   uFuzz   (budFringe, budFuzzFreq, stigmaRays, stigmaWidth)
 * Outputs: gl_FragColor in the renderer's output space, alpha the petal/bud coverage.
 * Invariants: the petal's silhouette IS the mesh (the builder baked the obovate
 *   outline), so no SDF cut runs here and the only alpha work is the bud's hair fringe;
 *   the light and dark ends come from the RAMP between the photo triples, never from a
 *   multiplier on a single colour; the hash (vRnd) is per PART, never per pixel.
 * How to change safely: every number is in config/forbNearHeadPoppy.ts + TUNING.md. */
#include "lib/hash.glsl"
#include "lib/vegFrag.glsl"

varying vec3 vRadial;
varying float vKind;
varying float vRnd;
varying float vShade;
varying vec2 vCard;

uniform vec3 uPetal;
uniform vec3 uPetalDeep;
uniform vec3 uPetalFold; // the crease along the petal's two edges (192,33,39)
uniform vec3 uPetalSun;
uniform vec3 uDeep;
uniform vec3 uStamen;
uniform vec3 uOvary;
uniform vec3 uStigma;
uniform vec3 uBudCol;
uniform vec3 uCapsule;
uniform vec3 uStem;
uniform vec3 uTransmit;
uniform vec4 uPaint; // petalHold, blotchLen, blotchShare, transmitGain
uniform vec4 uLight; // shadeFloor, ambGain, keyGain, veinCount
uniform vec4 uFuzz; // budFringe, budFuzzFreq, stigmaRays, stigmaWidth
uniform float uCaps; // the share of plants whose bud has ripened into a capsule

/** the petal's own paint: the lit/fold ramp, the fine radial veins, the wavy fold near
 * the base and the edges, and the optional dark basal blotch. */
vec3 petalPaint(float hl) {
  float u = vCard.x; // -1..1 across the petal
  float t = vCard.y; // 0 base .. 1 tip
  float ramp = clamp(uPaint.x + (1.0 - uPaint.x) * hl * hl, 0.0, 1.0);
  vec3 col = mix(uPetalSun, uPetal, ramp);
  /* the fold: the photo's is a deeper red, so it is a MIX toward the fold triple, not
   * a darkening - strongest at the base and along the two edges */
  /* the fold hugs the seat and the two margins only. It used to run to t = 0.45,
   * which painted the inner half of all four petals dark and read as four black
   * sails seen from above (hq_ref2's base is only a shade deeper red) */
  float fold = smoothstep(0.22, 0.0, t) + smoothstep(0.62, 1.0, abs(u));
  col = mix(col, uPetalDeep, clamp(fold, 0.0, 1.0) * 0.35);
  /* and the crease right on the margin is a shade darker still - hq_ref2's edge reads
   * (192,33,39) against a lit petal of (252,68,39), so it is a second, narrower mix */
  col = mix(col, uPetalFold, smoothstep(0.72, 1.0, abs(u)) * 0.4);
  /* the veins: fine radial lines, the same count the builder rippled the surface with */
  float veins = 0.5 + 0.5 * cos(u * uLight.w * 3.14159265);
  /* pow() turns the cosine band into a THIN line: hq_ref2's veins are about 1 mm on a
   * 12 cm petal, and a raw cosine reads as a wide stripe at the 45 deg crop */
  veins = pow(veins, 3.0);
  col *= 1.0 - 0.5 * veins * smoothstep(0.1, 0.75, t);
  /* the basal blotch, on blotchShare of plants (0 for the hq_ref2 look) */
  float blotch = (1.0 - smoothstep(uPaint.y * 0.6, uPaint.y, t)) * step(vRnd, uPaint.z);
  col = mix(col, uDeep, blotch * 0.85);
  return col;
}

/** one flat single-colour part (a stamen, a crook), lit on the same terms as the rest
 * of the head so the two can never sit in different light. */
vec3 flatPart(vec3 albedo, vec3 amb, vec3 key, float diffuse) {
  return vegAtmosphere(albedo * (amb + key * diffuse * uLight.z), vWorld, vViewZ);
}

/** the stigma crown: a flat disc of yellow-green with 8-12 purple rays across it. */
vec3 crownPaint() {
  float ang = atan(vCard.y, vCard.x);
  float rr = length(vCard);
  float rays = abs(fract(ang / 6.2831853 * uFuzz.z + 0.5) - 0.5) * 6.2831853 / uFuzz.z;
  float on = 1.0 - smoothstep(uFuzz.w * 0.35, uFuzz.w, rays);
  /* the rays are the STIGMA, sitting on the outer part of the disc like the spokes of
   * a small wheel; the middle of the crown stays plain yellow-green (the first plate
   * painted them from the axis out and the crown read as a striped wheel) */
  float where = smoothstep(0.42, 0.62, rr);
  vec3 col = mix(uOvary, uStigma, on * where);
  return mix(col, uOvary * 1.15, smoothstep(0.92, 1.0, rr));
}

void main() {
  dissolve(vKeep);
  vec3 n = normalize(vNormal);
  vec3 key = vegShadowKey(vegKeyLight(vWorld.xz), vWorld); // CP1.6: in the sun's shadow
  vec3 view = normalize(cameraPosition - vWorld);
  vec3 nAmb = normalize(n + vec3(0.0, 1.5, 0.0));
  vec3 amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * nAmb.y) * uLight.y;
  float hl = dot(n, uKeyDir) * 0.5 + 0.5;
  float diffuse = mix(uLight.x, 1.0, hl * hl);
  float kind = vKind;

  /* the crook and the stamens are flat single colours: neither is wide enough to
   * carry a ramp, and the stamens are the near-black the brief names */
  if (kind > 0.5 && kind < 1.5) {
    gl_FragColor = vec4(flatPart(uStamen * 1.2, amb, key, diffuse), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }
  if (kind > 4.5) {
    gl_FragColor = vec4(flatPart(uStem, amb, key, diffuse), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  vec3 albedo;
  if (kind > 2.5 && kind < 3.5) {
    albedo = crownPaint();
  } else if (kind > 1.5 && kind < 2.5) {
    albedo = uOvary;
  } else if (kind > 3.5) {
    /* the bud: a pale hairy ovoid, or a ripe urn at capsuleShare of plants. The fuzz
     * rides the silhouette rim, where a real bud's hairs are. */
    float rim = 1.0 - clamp(dot(n, view), 0.0, 1.0);
    float hairs = 0.5 + 0.5 * sin(vCard.x * uFuzz.y * 6.2831853 + vRnd * 12.0);
    albedo = mix(uBudCol, uCapsule, step(vRnd, uCaps));
    /* longitudinal seams: on the ovoid vCard.x runs -1..1 once around the axis, so this
     * cosine is eight ribs, which is what hq_ref2's bud shows; without them the ovoid
     * reads as a flat cream cut-out */
    albedo *= 0.9 + 0.1 * cos(vCard.x * 3.14159265 * 8.0);
    albedo *= 1.0 - 0.62 * smoothstep(1.0 - uFuzz.x, 1.0, rim) * hairs;
    /* bristles: on the last sliver of the silhouette, drop every other hair, so the
     * ovoid's edge is toothed instead of a clean cut-out (hq_ref2's bud is fringed) */
    if (rim > 1.0 - uFuzz.x * 0.35 && hairs < 0.42) discard;
  } else {
    albedo = petalPaint(hl);
  }

  vec3 lit = albedo * (amb + key * diffuse * uLight.z) * vShade;
  /* translucency: the sun coming THROUGH a thin petal, seen from the far side. This is
   * the term that makes a poppy field read as fire rather than as red cards. */
  float back = pow(clamp(dot(-n, uKeyDir), 0.0, 1.0), 1.6);
  float through = back * (0.35 + 0.65 * (1.0 - hl));
  float isPetal = step(kind, 0.5);
  lit += uTransmit * key * through * uPaint.w * isPetal;

  gl_FragColor = vec4(vegAtmosphere(lit, vWorld, vViewZ), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,w=`/* forbHeadPoppy.vert.glsl - place the real-geometry POPPY head
 * (nearHeadPoppyGeometry.ts) on a live forb instance, welded to the same stem tip the
 * far card's head occupies.
 *
 * The shape is docs/G13_HABITAT.md 7 "A1 poppy": four broad obovate petals in a shallow
 * bowl, a ring of dark stamens, an urn ovary with a flat stigma crown, and one pale
 * hairy bud nodding on a crook.
 * Spaces: world for the output; the template's own head frame (plane XY, +Z the head's
 *   axis, unit = head radius), mapped by headFrame()/makeStem() from
 *   shaders/forb/headFrame.glsl - the very functions the card and the other near heads
 *   use, so the hand-over cannot move the head.
 * Per-instance attributes: the forb instance block (aXZ, aBase, aSize, aNrm, aSeed,
 *   aIdx), identical to the card's.
 * Per-vertex attributes are PACKED to the yarrow's seven slots (position, aStrap,
 *   aCard, aCentre, aNormal, aMisc, aRK) - the draw sits at ANGLE's 16-attribute
 *   ceiling and the yarrow already failed to LINK at eight.
 *   aRK = (rim 0..1 along the part, distance from the head axis, height in head units,
 *   kind), kind 0 petal, 1 stamen, 2 ovary, 3 stigma crown, 4 bud, 5 crook;
 *   aMisc = (part size, part azimuth, part index, shade); aCard = the part's own
 *   (u -1..1 across, t 0..1 base to tip), except the stigma crown, whose aCard is
 *   (cos, sin) of its own ring angle so the fragment shader can paint 8-12 rays.
 * The builder bakes the SURFACE and this file does the ARRANGEMENT: every part is
 * baked unshifted toward +Y and turned here by aMisc.y + the plant's own yaw, which is
 * how a per-plant azimuth jitter exists without an eighth attribute.
 * Uniforms (beyond the shared U bundle headFrame.glsl declares):
 *   uFade (fromM, toM)   the cross-dissolve band with the far card
 *   uActive              armed flag x AGL fade: 0 hides the whole draw
 *   uJit (yawRad, seatJitter, azJitterRad, sizeJitter)  the per-plant spread, mean 0
 *   uBud                 1 shows the bud and its crook, 0 collapses them
 * Outputs (varyings): vWorld/vNormal/vViewZ (headPlace), vCard, vKeep, vShade, vKind,
 *   vRnd (this part's hash, so the blotch and the fuzz differ per part, not per pixel),
 *   vRadial.
 * Invariants: a hidden bud COLLAPSES to the head's seat (zero-area triangles) rather
 *   than being discarded, so the draw stays one call; the hash keys (plantKey x aStrap)
 *   drive every jitter, so nothing moves between frames.
 * How to change safely: this file and nearHeadPoppyGeometry.ts are the same lines -
 *   the builder bakes the unturned surface, this file turns it. */
#include "forb/headAttribs.glsl"

varying vec2 vCard;
varying float vShade;
varying float vKind;
varying float vRnd;
varying vec3 vRadial;
varying float vKeep;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vViewZ;

uniform vec2 uFade;
uniform float uActive;
uniform float uMinY;
uniform vec4 uJit;
uniform float uBud;

#include "forb/headVert.glsl"
void main() {
  /* one plant hash first: every jitter below is drawn from it, so nothing re-rolls */
  float pk = plantKey();
  float h1 = hash12(vec2(pk, 1.9));
  float h2 = hash12(vec2(pk, 7.3));
  Frame f = makeFrame();
  Stem s = makeStem(f, 1.0);
  HeadFrame hf = headFrame(f, s);
  float r = f.sz.z * 0.5; // the plant's own head radius, metres
  float kind = aRK.w; // 0 petal, 1 stamen, 2 ovary, 3 crown, 4 bud, 5 crook
  vKind = kind;
  vShade = aMisc.w;
  vCard = aCard;
  vRadial = aRK.xyz;
  vRnd = hash12(vec2(pk, aStrap * 0.53 + 2.1));

  /* one yaw for the whole head, then a small azimuth jitter per part: the photo's
   * petals are not a cross and its stamens are not evenly spaced */
  float yaw = (h1 - 0.5) * 2.0 * uJit.x;
  float az = aMisc.y + yaw + (vRnd - 0.5) * uJit.z;
  float ca = cos(az);
  float sa = sin(az);
  float size = 1.0 + (h2 - 0.5) * uJit.w;
  /* the bud and its crook (kinds 4, 5) collapse onto the seat when uBud is 0 */
  float keep = mix(1.0, step(0.5, uBud), step(3.5, kind));

  vec3 lp = turnZ(position, ca, sa) * size;
  lp.z += (h1 - 0.5) * uJit.y;
  vec3 ln = turnZ(normalize(aNormal), ca, sa);
  lp *= keep;

  vec3 wp = s.tip + (hf.tA * lp.x + hf.tB * lp.y + hf.faceN * lp.z) * r;
  vec3 wn = normalize(hf.tA * ln.x + hf.tB * ln.y + hf.faceN * ln.z);
  /* the stigma crown is a flat disc capping the urn, and the shared grid builder winds
   * it toward the cup: lit on its baked normal it read as a black hole in the middle of
   * the head, so the crown is lit on the head's own facing axis (kind 3 only) */
  wn = normalize(mix(wn, hf.faceN, step(2.5, kind) * step(kind, 3.5)));
  /* the same gate the card wears: alive x armed x the distance fade */
  float alive = step(0.5, aBase.w) * step(uMinY, aBase.x);
  vKeep = alive * uActive * (1.0 - smoothstep(uFade.x, uFade.y, distance(aXZ, cameraPosition.xz)));
  headPlace(wp, wn);
}
`,T=`/* forbHeadYarrow.frag.glsl - paint the near yarrow cluster
 * (nearHeadYarrowGeometry.ts + forbHeadYarrow.vert.glsl). Round 2 is the COLOUR and
 * LIGHT pass against docs/G12_REFERENCE_PASS.md "Yarrow": the petal's median, its
 * light end and its shaded end, the cream centre with tan beads, the stalks that are
 * not lime, and the deep olive of the gaps.
 *
 * Purpose: turn each 2-triangle card into a floret with 4 to 6 fat overlapping petals
 *   and a large cream-tan centre, by a signed-distance cut - the brief's "painted
 *   floret cards, not petal geometry" - and light a crowded cluster so it reads as
 *   hundreds of separate florets instead of one white sheet.
 * Inputs (varyings): vWorld/vNormal/vViewZ (lib/vegFrag.glsl), vCard (the card's own
 *   -1..1 frame), vKeep (the dissolve weight), vShade (1 top layer, underShade under),
 *   vKind (0 floret, 1 pedicel, 2 under floret), vRnd (this floret's hash), vRadial
 *   (rim 0..1, distance from the cluster axis 0..1, height in head units).
 * Uniforms (all from config/forbNearHeadYarrow.ts via nearHeadYarrowMaterial.ts):
 *   uPetal / uPetalLight / uPetalShade  the petal's median (225,219,184), its light
 *     end (239,239,222) and its shaded end (127,129,85), LINEAR
 *   uCentre / uCentreLight / uCentreSeam  the cream button (226,210,169), the beads'
 *     lit tops (243,230,192) and the tan seams between beads (195,177,130)
 *   uDeep  the deep olive of the gaps and the cluster's interior (98,94,31)
 *   uStem  the stalks (90,104,39)
 *   uHead  (centreFrac, petalShade, petalCountMin, petalCountMax)
 *   uBeads (beadRings, angular cells), uAA (the petal edge's derivative floor)
 *   uPaint (rimDark, rimCool, coreShade, underDeep)
 *   uLight (beadSeam, shadeFloor, ambGain, keyGain)
 *   plus the shared U key/sky/ground the other head painters read.
 * Outputs: gl_FragColor in the renderer's output space, alpha = the petal coverage.
 * Invariants: the cut runs through ALPHA (alphaToCoverage on the material) with a
 *   floor on the AA band, so MSAA resolves the petal edge; the petal count and the
 *   bead phase are hashed on the FLORET (vRnd), never on the pixel, so they are
 *   stable under camera motion; the CENTRE is cream with tan seams - never orange,
 *   never brown (the brief calls out that mistake); the dark and light ends come from
 *   the RAMP between the two photo triples, not from a multiplier, so the median stays
 *   the median; the grade the dandelion wears is NOT applied here (yarrow's far card
 *   is not graded either).
 * How to change safely: the SDF is the brief's, in the same units (p in -1..1); every
 *   colour and gain lives in config/forbNearHeadYarrow.ts + docs/TUNING.md. */
#include "lib/hash.glsl"
#include "lib/vegFrag.glsl"

varying vec2 vCard;
varying float vShade;
varying float vKind;
varying float vRnd;
varying vec3 vRadial;

uniform vec3 uPetal;
uniform vec3 uPetalLight;
uniform vec3 uPetalShade;
uniform vec3 uCentre;
uniform vec3 uCentreLight;
uniform vec3 uCentreSeam;
uniform vec3 uDeep;
uniform vec3 uStem;
uniform vec4 uHead; // centreFrac, petalShade, petalMin, petalMax
uniform vec2 uBeads; // rings across the centre, angular cells
uniform vec2 uAA; // x: the floor on the petal edge's derivative, in SDF units
uniform vec2 uExtra; // (petal lift toward the light end, under layer solid 0/1)
uniform vec4 uPaint; // rimDark, rimCool, coreShade, underDeep
uniform vec4 uLight; // beadSeam, shadeFloor, ambGain, keyGain

/** the brief's floret: n fat rounded ovals around a large raised centre.
 * p is the card's own -1..1 frame; returns the petal's signed distance (<0 inside). */
float yarrowPetal(vec2 p, float n, float rot) {
  float a = atan(p.y, p.x) + rot;
  float seg = 6.2831853 / n;
  a = mod(a, seg) - 0.5 * seg;
  vec2 q = length(p) * vec2(cos(a), sin(a));
  return length((q - vec2(0.60, 0.0)) * vec2(1.0, 0.92)) - 0.40;
}

/** the cream button: uBeads.x bead rings across the centre, about 18 cells around it
 * (the brief counts 15-25 beads per floret), their tops catching the key and the
 * seams between them the photo's tan - never orange, never brown. */
vec3 centreColour(float rr, float inCentre) {
  float rings = fract(rr * (uBeads.x / max(uHead.x, 0.02)) - vRnd);
  float cells = fract(atan(vCard.y, vCard.x) * uBeads.y + 0.5 + vRnd);
  float bead = rings * cells;
  float seams = (1.0 - smoothstep(0.04, 0.14, bead)) * inCentre;
  float tops = smoothstep(0.50, 0.92, bead) * inCentre;
  // the button sits a shade under the petal so white stays separate on cream
  return mix(mix(uCentre * 0.9, uCentreLight, tops * 0.8), uCentreSeam, seams * uLight.x);
}

/** the petal's own photo range, then the deep olive of the interior, before any light */
vec3 floretAlbedo(vec2 p, float rr, vec3 n, float inCentre) {
  // half-lambert: a crowded cluster has no hard terminator to eat the petals
  float hl = dot(n, uKeyDir) * 0.5 + 0.5;
  float turn = clamp(hl * hl * 1.25, 0.0, 1.0);
  /* THE PETAL IS WHITE, not cream: the ramp runs from the photo's shaded end
   * (127,129,85) up to its light end (239,239,222) as the face turns to the key, and
   * the hold is the LIGHT end too (uPetalLight, 0.25 of the way). Round 2 held the
   * photo's MEDIAN (225,219,184) over the whole card and the head read as one beige
   * ball: that median is pulled down by the shaded undersides, it is not the colour
   * of a petal you can actually see. uPetal (the median) still paints the ring where
   * the petals meet the centre, below. */
  vec3 petal = mix(uPetalShade, uPetalLight, turn);
  // petalHold (uExtra.x): the lift toward the photo's light end, from the GAME plate
  petal = mix(petal, uPetalLight, uExtra.x);
  petal *= 1.0 - uHead.y * smoothstep(0.85, 0.30, rr); // darker toward the centre
  // the median lives in the shoulder where the petals meet the button (uHead.y)
  vec3 albedo = mix(petal, centreColour(rr, inCentre), inCentre);
  /* the deep olive: the under layer IS the shade of the gaps. It only belongs to a
   * card that FACES AWAY from the eye - the back of the mass seen through a gap.
   * Round 2 painted every low floret olive whatever way it pointed, so the far side
   * of each dome merged into one solid olive blob instead of showing florets. */
  float under = step(1.5, vKind);
  float back = 1.0 - clamp(dot(n, normalize(cameraPosition - vWorld)), 0.0, 1.0);
  float low = smoothstep(0.1, -0.2, vRadial.z) * back * back;
  /* NEITHER term may touch the bead centre (1.0 - inCentre on both). Round 3's plate
   * measured the dark dots at (100,107,27) - deepShadeCol is (98,94,31) - so they were
   * the UNDER layer seen through the top layer's gaps, painted over its own button: an
   * olive dot in the middle of every white floret. The gaps are the honest problem
   * (median nearest neighbour 1.12 floret widths); the dot was this line. */
  float interior = max(under * uPaint.w, low * uPaint.z) * (1.0 - inCentre);
  albedo = mix(albedo, uDeep, interior);
  return albedo * vShade;
}

void main() {
  dissolve(vKeep);
  vec3 n = normalize(vNormal);
  vec3 key = vegShadowKey(vegKeyLight(vWorld.xz), vWorld); // CP1.6: in the sun's shadow
  vec3 nAmb = normalize(n + vec3(0.0, 1.5, 0.0));
  vec3 amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * nAmb.y) * uLight.z;

  /* the stalks: one green strap, lit on the same terms as the cards so the cluster
   * and its stalks cannot drift apart in colour (round 1 used the head-local n.z on a
   * world-space normal, which did nothing). */
  if (vKind > 0.5 && vKind < 1.5) {
    float ds = mix(uLight.y, 1.0, abs(n.y));
    vec3 litS = uStem * (amb + key * ds * uLight.w);
    gl_FragColor = vec4(vegAtmosphere(litS, vWorld, vViewZ), 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    return;
  }

  vec2 p = vCard;
  float rr = length(p);
  float pn = floor(mix(uHead.z, uHead.w + 1.0, hash12(vec2(vRnd, 2.7))));
  /* The UNDER layer is carved as a SOLID disc (config underSolid), not as a petal: a
   * dome must block most of the view through it from any side (brief 2), and petal-
   * carved under cards still let the sky through the notches between their lobes - the
   * round-4 lab plate showed background through every lobe at NN 0.80 widths. */
  float sd = mix(
    yarrowPetal(p, pn, vRnd * 6.2831853),
    rr - 0.92,
    step(1.5, vKind) * uExtra.y
  );
  /* the AA band has a floor so a tiny card does not snap the iso-line onto pixel edges
   * (the dandelion's tip lesson), but the floor is a fraction of the CARD: at 0.02
   * (5 % of a 2-unit card) every foreshortened floret came through solid. config aaFloor. */
  float cov = smoothstep(0.0, -max(fwidth(sd), uAA.x), sd);
  if (cov <= 0.0) discard;

  float inCentre = 1.0 - smoothstep(0.0, -0.03, rr - uHead.x);
  float hl = dot(n, uKeyDir) * 0.5 + 0.5;
  float diffuse = mix(uLight.y, 1.0, hl * hl);
  vec3 lit = floretAlbedo(p, rr, n, inCentre) * (amb + key * diffuse * uLight.w);
  /* the rim florets of the photo are darker AND cooler than the middle of the mass */
  float rim = vRadial.x;
  lit *= mix(1.0, uPaint.x, rim);
  lit = mix(lit, lit * (vec3(1.0) + vec3(-0.08, 0.0, uPaint.y * 2.0)), rim * 0.6);

  gl_FragColor = vec4(vegAtmosphere(lit, vWorld, vViewZ), cov);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,E=`/* forbHeadYarrow.vert.glsl - place the real-geometry yarrow cluster
 * (nearHeadYarrowGeometry.ts) on a live forb instance, welded to the same stem tip
 * the far card's head occupies.
 *
 * The shape is docs/G12_REFERENCE_PASS.md "Yarrow: the build brief", round 1: 3 to 6
 * lumpy domes of countable florets, each floret ONE quad whose petals the fragment
 * shader carves, plus the thin pedicels that fan under the cluster.
 * Spaces: world for the output; the template's own head frame (plane XY, +Z the
 *   head's axis, unit = head radius), mapped by headFrame()/makeStem() from
 *   shaders/forb/headFrame.glsl - the very functions the card and the other near
 *   heads use, so the hand-over cannot move the cluster.
 * Per-instance attributes: the forb instance block (aXZ, aBase, aSize, aNrm, aSeed,
 *   aIdx), identical to the card's.
 * Per-vertex attributes are PACKED - the draw sits at ANGLE's 16-attribute ceiling
 *   (round 2's extra attribute made the program fail to LINK, which the link guard
 *   caught): aRK = (rim 0..1, axis distance 0..1, height in head units, kind), where
 *   kind is 0 floret, 1 pedicel, 2 under-layer floret, and aCard = (u, t).
 *   Also: aStrap
 *   (the floret's or pedicel's index - the hash key); aCentre/aNormal the floret's own frame in head
 *   units, aMisc = (size, in-plane rot, dome index, shade),
 *   aRadial = (rim 0..1, distance from the cluster axis 0..1, height in head units) -
 *   the three the fragment shader needs to darken the rim, shade the core and keep
 *   the top lit.
 * Uniforms (beyond the shared U bundle headFrame.glsl declares):
  *   uFace                how far a floret's normal is mixed toward the camera
 *   uFade (fromM, toM)   the cross-dissolve band with the far card
 *   uActive              armed flag x AGL fade: 0 hides the whole draw
 *   uDomes (min, max, -, -)  how many of the baked domes this plant keeps
 *   uJit (yawRad, posJitter, rotJitter, sizeJitter)  the per-plant spread, mean 0
 * Outputs (varyings): vWorld/vNormal/vViewZ (headPlace), vCard (the card's -1..1
 *   frame), vKeep (the dissolve weight), vShade, vKind, vRnd (this floret's hash, so
 *   the petal count and rotation differ per floret, not per pixel), vRadial.
 * Invariants: hidden domes COLLAPSE to the cluster base (zero-area triangles) rather
 *   than being discarded in the vertex shader, so the draw stays one call; a floret's
 *   card is built from a tangent basis whose normal is its own MIXED toward the view
 *   by uFace (config floretFace = 0.45). Round 1 used the dome normal alone, most
 *   cards landed edge-on and the florets read as slivers; uFace = 0 is exactly that
 *   old behaviour. The hash keys (plantKey x aStrap) drive every jitter, so nothing
 *   moves between frames.
 * How to change safely: this file and nearHeadYarrowGeometry.ts are the same lines -
 *   the builder bakes the unjittered frame, this file jitters it. */
#include "forb/headAttribs.glsl"

varying vec3 vWorld;
varying vec3 vNormal;
varying float vViewZ;
varying vec2 vCard;
varying float vKeep;
varying float vShade;
varying float vKind;
varying float vRnd;
varying vec3 vRadial; // rim, axis distance, height (aRK.xyz)

uniform vec2 uFade;
uniform float uActive;
uniform float uMinY;
uniform vec4 uDomes;
uniform vec4 uJit;
uniform float uFace;

#include "forb/headVert.glsl"
void main() {
  Frame f = makeFrame();
  Stem s = makeStem(f, 1.0);
  HeadFrame hf = headFrame(f, s);
  float r = f.sz.z * 0.5; // the plant's own head radius, metres
  float pk = plantKey();
  float h1 = hash12(vec2(pk, aStrap * 0.37 + 1.7));
  float h2 = hash12(vec2(pk, aStrap * 0.71 + 9.3));
  vRnd = h1;
  float kind = aRK.w; // 0 floret, 1 pedicel, 2 under-layer floret
  vShade = aMisc.w;
  vKind = kind;
  vCard = vec2(aCard.x, aCard.y * 2.0 - 1.0);
  vRadial = aRK.xyz;

  /* the plant keeps 3 to 6 of the baked domes; the rest collapse onto the base, so
   * one draw still holds every plant */
  float nDomes = mix(uDomes.x, uDomes.y, hash12(vec2(pk, 3.17)));
  float keepDome = step(aMisc.z, nDomes - 0.5);
  float yaw = (hash12(vec2(pk, 1.9)) - 0.5) * 2.0 * uJit.x;
  float ca = cos(yaw);
  float sa = sin(yaw);

  /* the view direction in the head's own frame: hf.tA/tB/faceN are world unit
   * vectors, so the head-local components are just their dot products. */
  vec3 toCam = normalize(cameraPosition - s.tip);
  vec3 toCamL = vec3(dot(toCam, hf.tA), dot(toCam, hf.tB), dot(toCam, hf.faceN));

  vec3 lp;
  vec3 ln;
  if (kind > 0.5 && kind < 1.5) {
    // a pedicel: the builder already laid it, only the cluster turn applies
    lp = turnZ(position, ca, sa);
    ln = turnZ(normalize(aNormal), ca, sa);
  } else {
    vec3 C = turnZ(aCentre, ca, sa) + vec3((h1 - 0.5), (h2 - 0.5), 0.0) * uJit.y;
    vec3 N = normalize(turnZ(aNormal, ca, sa) + vec3(h2 - 0.5, h1 - 0.5, 0.0) * 0.12);
    /* round 2c: pull the card's normal uFace of the way to the eye, so it turns and
     * shows its petals instead of a sliver, while its POSITION still comes off the dome.
     * The UNDER layer is excluded: turned to the eye it paints a flat olive patch. */
    N = normalize(mix(N, toCamL, uFace * (1.0 - step(1.5, kind))));
    float size = aMisc.x * (1.0 + (h2 - 0.5) * uJit.w);
    float rot = aMisc.y + (h1 - 0.5) * uJit.z;
    /* the card's tangent basis: N is up, t1 any vector across it (the apex normal is
     * +Z, where cross(+Z, +Z) dies, so fall back to +X) */
    vec3 t1 = cross(vec3(0.0, 0.0, 1.0), N);
    t1 = dot(t1, t1) > 1e-8 ? normalize(t1) : vec3(1.0, 0.0, 0.0);
    vec3 t2 = normalize(cross(N, t1));
    /* aCard is (u -1..1, t 0..1), so t must be centred AND halved: the old
     * vec2(aCard.x, aCard.y - 0.5) * size made the card 2*size wide and size tall and
     * squashed every floret 2:1 into a fish scale. 0.5 * size on both axes is the
     * square the builder bakes (bakeFloretCard: u*half, (t-0.5)*size). */
    vec2 q = vec2(aCard.x, aCard.y * 2.0 - 1.0) * 0.5 * size;
    float cr = cos(rot);
    float sr = sin(rot);
    q = vec2(q.x * cr - q.y * sr, q.x * sr + q.y * cr);
    lp = C + t1 * q.x + t2 * q.y;
    ln = N;
  }
  lp *= keepDome;

  vec3 p = s.tip + (hf.tA * lp.x + hf.tB * lp.y + hf.faceN * lp.z) * r;
  vec3 n = normalize(hf.tA * ln.x + hf.tB * ln.y + hf.faceN * ln.z);
  float alive = step(0.5, aBase.w) * step(uMinY, aBase.x);
  float d = distance(aXZ, cameraPosition.xz);
  vKeep = alive * uActive * (1.0 - smoothstep(uFade.x, uFade.y, d));
  headPlace(p, n);
}
`,pe=`/* grass/bladeBacklight.glsl - the thin-blade transmission lobe (arm
 * \`?gBack=1\`, config/grass/bladeDetail.ts). A blade seen EDGE-ON is a sheet of
 * leaf a hand's-breadth deep and the key goes straight through it. The
 * translucency term in bladeFragLight is view-independent apart from its sun
 * lobe, so an edge-on blade and a face-on one glow the same and a backlit sward
 * reads as flat grey cut-out. \`thin\` is 1 as the card turns away from the
 * camera; the lobe points at the sun behind it.
 *
 * Uniforms: uBack (from grass.frag.glsl) = (lobe exponent, gain, tipShare);
 *   gain 0 returns black, which is the arm off and an exact identity add.
 * In: key the shaded key light (already canopy-shaded), albedo, nGeom the
 *   unflipped geometric normal, viewDir camera-facing, up 0 at root 1 at tip.
 *   uTransmitTint (CP2.5, grass.light.transmitTint) = the colour of the key that gets
 *     THROUGH the leaf; (1,1,1) is the live arm and an identity multiply.
 * In: \`vSun\` the canopy dimming at this blade's root - read ONLY under G_SHADE, because
 *   grass.vert.glsl writes it only there (the same guard \`key *= vSun\` uses).
 * Out: the light to ADD to the blade (linear).
 * How to change safely: never reuse the camera-flipped normal \`n\` - transmission
 *   depends on which way the sheet faces the SUN, not the camera. And keep the \`vSun\`
 *   multiply inside its G_SHADE guard: outside it the varying is never written and the
 *   whole sward reads the glow of a blade standing in open sun. */
uniform vec3 uTransmitTint; // CP2.5 grass.light.transmitTint (linear; 1,1,1 = live)

vec3 bladeBacklight(vec3 key, vec3 albedo, vec3 nGeom, vec3 viewDir, float up) {
  if (uBack.y <= 0.0) return vec3(0.0);
  float gain = uBack.y;
#ifdef G_SHADE
  /* CP2.5: a blade under a crown has no sun to transmit. Before this line the lobe read
   * no shade at all - the sward inside a wood's shadow glowed exactly as hard as the open
   * meadow, which is the "grey wall" the brief names, and it is why the glow could not be
   * raised: raising \`uBack.y\` lit the shade with it. \`vSun\` is the SAME multiplier the key
   * light already carries (bladeFragLight), so transmission now dies where the key does. */
  gain *= vSun;
#endif
  float thin = pow(1.0 - abs(dot(nGeom, viewDir)), 2.0);
  /* The tint is a LEAF FILTER, not a light colour: chlorophyll passes green and near-green
   * and eats blue, so the light that arrives on the far side of a blade is greener and
   * yellower than the light that hit it (the classic translucent-leaf transmission curve).
   * It multiplies the lobe, never the albedo, so a dark blade cannot tint a bright one. */
  return key * albedo * gain * thin * pow(max(dot(viewDir, -uKeyDir), 0.0), uBack.x)
    * mix(1.0, up, uBack.z) * uTransmitTint;
}
`,me=`/* grass/bladeColour.glsl - stage 9: the blade's linear albedo at this vertex.
 *
 * vColour is per vertex, so the root -> tip gradient is free interpolation.
 * Order (each step one function, each reads named config keys):
 *   bladePalette     lush/straw base, two-tone tip, dry tint, wet-hollow darkening
 *   bladeVariation   per-blade + per-clump hue/value, patch-curvature tone
 *   bladeValueRamp   root darkness (per population), carpet root -> soil, tip lift
 *   bladeStrawTips   dry tips on dry ground / stragglers, seed heads
 *   bladeColour      + the ground's macro brightness swing, kind gain, soil pull
 * The palette reads the SAME macro dry/wet + brightness field lib/ground.glsl
 * shades the soil with, so a straw patch of grass sits on a straw patch of
 * ground. Moss uses only the palette, macro swing and soil pull.
 * Debug: \`?dbg=52\` (grass.frag) shows the straw population (vStraw). */

/* arm \`?gNear=1\`: straw kill inside the near taper (nearBoost.strawKill). The
 * refs' near band is pure green leaf mass; ours read G/R 1.00 = straw + soil
 * (g7e4 crops) against the refs' 1.24. uNearStraw = 0 OFF (identity); the
 * taper matches uNearBoost (bladeWidth.glsl declares it, same program). */
uniform float uNearStraw;
float nearStrawK(Blade bl) {
  return uNearStraw * (1.0 - smoothstep(uNearBoost.z, uNearBoost.w, bl.d));
}

/** Lush vs straw base. Green blades fade root -> tip to uTipColour (two-tone;
 * straw blades are straw top to bottom), get tinted toward straw by dryness,
 * and darken in wet hollows / on moss exactly like the floor
 * (lib/ground.glsl applies the same mix(1, uMossHollowDark, mask x 2)). */
vec3 bladePalette(Blade bl, float upB) {
  vec3 c = mix(uLushColour, uStrawColour, bl.straw * (1.0 - nearStrawK(bl)));
#ifndef MOSS
  c = mix(c, uTipColour, smoothstep(0.45, 0.9, upB) * (1.0 - bl.straw) * 0.65);
  c = mix(c, uStrawColour, bl.dryT * uDryYellowTint);
  c *= mix(1.0, uMossHollowDark,
      clamp(bl.mossMask * 2.0, 0.0, 1.0) * (1.0 - smoothstep(40.0, 80.0, bl.d)));
#endif
  return c;
}

/** Hue per blade (yellow-green <-> blue-green) with a per-clump swing, +-12 %
 * value, and the patch's own Laplacian: hollows darker blue-green, convex
 * ground lighter yellow, at 8-20 m scale (a patchwork, not one green). */
vec3 bladeVariation(Blade bl, vec3 c) {
  float hue = clamp(bl.fh.w + (hash12(bl.cell + 91.3) - 0.5) * uClumpHue
                    + (grassRotNoise(bl.xz, uPatchVar.x, 47.1) - 0.5) * uPatchVar.w, 0.0, 1.0);
  // uSpread scales both swings (1,1 = today): a sward is a pile of individual
  // leaves, and one green tint with noise on it is what makes a field read as
  // paint. Lightness is centred on 1 so the multiplier cannot brighten the mean.
  // (x - 1) * k + 1 and x * 1 are exact at k = 1, so the off arm is bit-for-bit
  // today's value.
  float light = (0.88 + 0.24 * bl.k.w - 1.0) * uSpread.x + 1.0;
  light *= 1.0 + (grassRotNoise(bl.xz, uPatchVar.x, 11.3) - 0.5) * uPatchVar.y; // plant groups
  light *= 1.0 + (hash12(bl.cell + 19.1) - 0.5) * uClumpLight * bl.isTussock; // each tuft its own tone
  c *= vec3(1.0 + (hue - 0.5) * 0.3 * uSpread.y, 1.0, 1.0 - (hue - 0.5) * 0.4 * uSpread.y) * light;
  c *= mix(
      vec3(0.88, 0.96, 1.12),
      vec3(1.08, 1.06, 0.92),
      clamp(iCurv * uHueCurvGain, -1.0, 1.0) * 0.5 + 0.5
    );
  /* Habitat tone patchwork (docs/G13_HABITAT.md 4 H3): the composition names the
   * patch scale it wants (meadowSlope 12 m), so the sward is light and dark
   * PATCHES rather than one green with noise on it - the gate asks for at least
   * one light/dark boundary inside 10 m. uTonePatchM is 0 in the shipped tuning,
   * which skips this whole term, and the pair is centred on 1 so the mean tone
   * of the field cannot shift. */
  if (uTonePatchM > 0.0) {
    /* Jittered and feathered. Read straight, the lattice is a bilinear field whose
     * gradient vanishes ALONG its own grid lines, so light and dark plateaus meet in
     * STRAIGHT lines and the patches read as rectangles stamped in a grid (the 19:57
     * review). Two moves: warp the coordinate by a slower field of the same noise - a
     * domain warp, which moves the patch CENTRES off the lattice and curves every
     * boundary - then feather the value with a finer field so no edge stays a line.
     * The amounts are grass.ts (uToneWarp); only the hash OFFSETS are consts here,
     * because they pick lattice cells and mean nothing outside this expression. */
    const vec2 WARP_SEED = vec2(2.1, 5.7);
    const vec2 FEATHER_SEED = vec2(1.7, 3.3);
    vec2 tp = bl.xz / uTonePatchM + 7.3;
    tp += (vec2(grassClump(tp * 0.5 + WARP_SEED.x), grassClump(tp * 0.5 + WARP_SEED.y)) - 0.5) * uToneWarp.x;
    float feather = grassClump(tp * uToneWarp.y + FEATHER_SEED.x) - 0.5;
    float tone = clamp(grassClump(tp) + feather * uToneWarp.z, 0.0, 1.0);
    c *= mix(vec3(0.92, 0.95, 1.02), vec3(1.10, 1.05, 0.93), tone);
    /* Where the patch says WARM a dry meadow turns toward straw instead of merely
     * losing lightness - the direction the reference sits in and the composition
     * names how far (toneStrawFrac). Off by default, so the shipped field is its own
     * pixels. */
    /* A MEAN pull, not a modulation: gated on \`tone\` it averaged out and the frame
     * did not move at all (measured: 0.05 of 255 on the m2 lower half). The
     * composition names how far; the shipped field never gets here. */
    c *= mix(vec3(1.0), uToneStraw, uToneWarp.w);
  }
  return c;
}

/** Every blade shades its own root (floor per population: tussock
 * uTuftRootDark, carpet uCarpetRootDark) and opens to 1 by up 0.7; the carpet's
 * root lifts toward the soil it stands in (no black pins); +10 % at the tip. */
vec3 bladeValueRamp(Blade bl, vec3 c, float up) {
  float rootFloor = mix(uCarpetRootDark, uTuftRootDark, bl.isTussock);
  c *= mix(rootFloor, 1.0, smoothstep(0.0, 0.7, up));
  c = mix(c, bl.soil * 0.9, (1.0 - bl.isTussock) * (1.0 - smoothstep(0.0, 0.3, up)) * 0.45);
  c *= 1.0 + 0.1 * smoothstep(0.8, 1.0, up);
  return c;
}

/** Straw tips: the top 18-32 % of the blade (fh.y picks its start), only on
 * genuinely dry ground (raw field > 0.75..0.95), stragglers, or the blade's
 * height noise. A seed stem darkens toward olive over its last rows. */
vec3 bladeStrawTips(Blade bl, vec3 c, float up) {
  /* The band is uDryTip = (pale fraction, per-blade spread): the shipped
   * (0.25, 0.07) reproduces the old literal 0.68..0.82 exactly, and a
   * composition moves only the pale fraction (docs/G13_HABITAT.md 4 H3). */
  float tipFrom = 1.0 - mix(uDryTip.x - uDryTip.y, uDryTip.x + uDryTip.y, bl.fh.y);
  float tipDry =
      smoothstep(tipFrom, 1.0, up) *
      clamp(0.45 * bl.dryT * smoothstep(0.75, 0.95, bl.dryRaw) + 0.05 * bl.h.z + 0.45 * bl.straggler, 0.0, 1.0);
  float seedTip = bl.isSeed * smoothstep(uSeedTipFrom, uSeedTipFrom + 0.12, up);
  return mix(c, uStrawColour, clamp((tipDry * 0.45 + seedTip * 0.20) * (1.0 - nearStrawK(bl)), 0.0, 1.0));
}

/** The blade's albedo at one vertex, before the form-window blend below.
 * Every \`up\`-keyed ramp is sampled at THIS vertex's \`up\`. */
vec3 bladeColourRaw(Blade bl, float up, float upB) {
  vec3 c = bladePalette(bl, upB);
#ifndef MOSS
  c = bladeVariation(bl, c);
  c = bladeValueRamp(bl, c, up);
  c = bladeStrawTips(bl, c, up);
#endif
  c *= 1.0 + uMacro.x * 2.2 * bl.macro.x; // the ground's own brightness swing
  c *= uColourGain;                         // moss runs brighter than the ground
  c *= uTonePull;                  // arm \`?gTone=1\`: the darker/greener pull (tone.ts)
  return mix(c, bl.soil * uTonePull, uGroundPull); // a fixed share of its own soil (pulled too)
}

/** Stage 9 entry: the final per-vertex albedo (linear).
 *
 * \`bl.linT\` (bladeFades) straightens the curved tier-0 blade into the far
 * tier's 2-row flat quad over the form window \`[0.6 b1, b1]\`; bladeVertex.glsl
 * follows it for the SHAPE (q2/q3/q4/bShape -> linear-in-up), but the COLOUR is
 * per vertex, so a 2-row blade samples the root -> tip ramps (palette tip tone,
 * bladeValueRamp root darkening + soil pull, straw tips) LINEARLY while the
 * 7-row curved blade samples them finely. The flat blade reads ~20 % darker
 * mid-blade, so a patch that re-tiers at a rebuild darkens as a straight-edged
 * wedge (docs/G9_SEAMLESS_GRASS.md §1: colour must not depend on a tier).
 *
 * At \`linT = 1\` the far quad's own colour IS \`mix(colourAt0, colourAt1, upB)\`:
 * its two vertices (upB 0 and 1) interpolate the ramps linearly, and \`mix\` is
 * affine so the fragment reproduces it exactly for any row count. Blending the
 * curved colour toward that value makes the swap colourless. Near blades
 * (\`linT = 0\`) and far flat blades (\`linT = 1\`) are byte-identical to before;
 * only tier-0 blades inside the fade window change, and only toward what they
 * are about to become. */
vec3 bladeColour(Blade bl, float up, float upB) {
  vec3 c = bladeColourRaw(bl, up, upB);
  if (bl.linT > 0.0) {
    vec3 cRoot = bladeColourRaw(bl, 0.0, 0.0);
    vec3 cTip = bladeColourRaw(bl, 1.0, 1.0);
    c = mix(c, mix(cRoot, cTip, clamp(upB, 0.0, 1.0)), bl.linT);
  }
  /* R2e (planner 02:56): the stone shades the sward at its foot - strongest at the
   * root, gone at the tip, because that is where a low stone actually blocks the
   * sky. \`uSkirtShade\` 0 (every shipped field) multiplies by exactly 1.0. */
  return c * (1.0 - bladeSkirtShade(bl) * (1.0 - up));
}
`,he=`/* grass/bladeCrease.glsl - the mask of the dark crease on a blade's axis
 * (config/grass/bladeDetail.ts, arm \`?gCrease=1\`).
 *
 * A leaf is a folded tube: the two shoulders catch the key and the axis between
 * them stays dark. Our blades are flat ribbons whose only across-width shading
 * is the wide midrib-to-edge fold, so a face-on blade is one flat value. This
 * mask is the missing narrow core. It is its own chunk because both the albedo
 * (bladeFragAlbedo) and the isolation view (?dbg=53, bladeFragDebug) need the
 * SAME line - the view exists to show this stage alone.
 *
 * Spaces: vAcross is the blade's across-width coordinate, -1 at one edge, +1 at
 * the other, screen-independent. uCrease is (halfWidth, dark, minPx).
 * Invariant: uCrease == (0,0,0) => the mask is 0 everywhere except the exact
 * axis pixel, and every caller multiplies it by uCrease.y (0), so the off arm
 * is byte-identical.
 * How to change safely: the width gate must stay in screen space (fwidth) - a
 * world-space gate would keep drawing a sub-pixel line on far blades and it
 * aliases to dots. */

/** 1 on the axis core, 0 outside it or below uCrease.z px of blade width. */
float bladeCreaseMask() {
  float across = abs(vAcross);
  // fwidth(across) is the across-blade change per pixel, so the blade is about
  // 2/fwidth pixels wide; the core is two pixels of that change wide at least,
  // so it never thins below one pixel before the width gate removes it.
  float perPx = max(fwidth(across), 1e-4);
  float core = 1.0 - smoothstep(uCrease.x, uCrease.x + 2.0 * perPx, across);
  return core * smoothstep(uCrease.z, max(2.0 * uCrease.z, uCrease.z + 0.5), 2.0 / perPx);
}
`,ge=`/* grass/bladeDryness.glsl - stage 5: how dry this blade is, and the floor
 * colour under it.
 *
 * Every input is a WORLD function (position, hash): no distance term, so a
 * blade's colour cannot change as the player walks toward it.
 * Writes: bl.dryRaw   world dryness 0..1 (the drift field + per-slot noise)
 *         bl.dryT     dryRaw capped at uDryFieldMax (tints green blades)
 *         bl.straggler 0..1 random dead-blade draw (uDryMix of the slots)
 *         bl.straw    0/1 - this blade is straw-coloured. Straw is a per-blade
 *                     SHARE (meadowStrawShare(dryRaw) of the blades, picked by
 *                     the blade's own hash k.y), never a whole field turning gold.
 *         bl.soil     the floor colour under the blade (linear)
 * The ground shader paints its floor with the SAME meadowBase/meadowStrawShare
 * (lib/meadow.glsl), so the coverage-weighted blade mean equals the floor.
 * Inside a moss cushion (stubW) there is no straw: the stub is a green shoot. */

void bladeDryness(inout Blade bl) {
#ifdef MOSS
  // moss reads the macro dry/wet field: the dome is one colour, no stragglers
  bl.dryT = min(uDryFieldMax, smoothstep(uDryRamp.x, uDryRamp.y,
      bl.macro.y + (bl.h.w - 0.5) * 0.25));
  bl.straggler = 0.0;
  bl.straw = bl.dryT;
  bl.soil = bl.atlasB.rgb;
#else
  float dryField = grassClump(bl.xz / uFieldScaleM + 41.0);
  bl.dryRaw = smoothstep(uDryRamp.x, uDryRamp.y, dryField - 0.62 + (bl.h.w - 0.5) * 0.25);
  bl.dryT = min(uDryFieldMax, bl.dryRaw);
  bl.straggler = smoothstep(-0.03, 0.03, bl.k.y - (1.0 - uDryMix));
  bl.dryT *= 1.0 - bl.stubW;
  bl.straggler *= 1.0 - bl.stubW;
  bl.straw = step(bl.k.y, meadowStrawShare(bl.dryRaw)) * (1.0 - bl.stubW);
  #ifdef NEAR
  bl.soil = meadowBase(bl.xz, bl.dryRaw);
  #else
  // atlas B is the raw scan albedo; uSoilTint pulls it to the meadow floor colour
  bl.soil = mix(bl.atlasB.rgb, meadowBase(bl.xz, bl.dryRaw), uSoilTint);
  #endif
#endif
}
`,_e=`/* grass/bladeFootprint.glsl - RL2.13: the blade's OWN footprint on the screen, and the
 * two fades a blade SMALLER THAN A PIXEL needs.
 *
 * Why: what the user complains about in real mode is not colour, it is texture - "crisp
 * not smooth grass compare with live, really not comfortable in eye even antialiasing and
 * resolution set to max" (docs/realism/R2_FIX.md RL2.13). The instrument is
 * tools/hf_box.py - mean abs 4-neighbour Laplacian / mean grey over a box: at u3crisp live
 * 8.08/28.45 = 0.284, real 19.61/45.42 = 0.432. Two things a blade draws are high
 * frequency BY CONSTRUCTION once the blade is a hairline:
 *   - a Blinn highlight is a function of the NORMAL, and the pixels of a hairline blade
 *     each carry a slightly different one (the rounding \`vRound\`, the wind, the per-blade
 *     tilt), so the lobe is a per-pixel coin flip;
 *   - the blade's cross-width pattern - the baked strip (midrib, veins, speckle) and the
 *     analytic fold that copies it - is 32 texels across a centimetre of leaf, so one
 *     pixel of a distant blade is an arbitrary phase of it: a coin flip between a lit rib
 *     and a dark vein.
 * A real blade narrower than the eye's resolution reflects its whole width as ONE value:
 * both patterns average out. Fading them with the footprint is not a trick that hides a
 * bug, it is what a minified surface does, and it costs a smoothstep where a mip chain
 * would need a filtered texture.
 *
 * Uniforms (render/grass/grassLight.ts and grassMaterial.ts, values in
 * config/realismGrassFootprint.ts):
 *   uSpecFade  = (px lo, px hi) - below \`lo\` a lobe is noise, above \`hi\` the blade owns one;
 *   uStripFade = the strip contrast KEPT per mip level of minification; 0 = the arm off,
 *                and the fetch stays exactly CP2.4's.
 * In: vAcross, the signed across-width coordinate (-1..1) declared by grass.frag.glsl.
 * Out: bladeScreenPx() - the card's projected width in pixels;
 *      bladeLobeFade() - the share of a per-pixel highlight this pixel keeps;
 *      stripDetail(uv) - the share of the baked strip's CONTRAST this pixel keeps.
 * Invariants: every fade returns the LITERAL 1.0 when its arm is not compiled (any live
 *   URL, \`?rk=SPEC\`, \`uStripFade\` 0), so the caller's \`x * 1.0\` folds away and a live program is yesterday's - the live golden stays
 *   0.000. The measure is \`fwidth\`, not a distance: right at any focal length, any blade
 *   length, and on the near lattice.
 * How to change safely: this is the SAME projected width the hairline rule uses in
 *   grass.frag.glsl - keep it one owner, or a blade is a hairline by one test and
 *   full-width by the other. Widening the lobe window dims the tips of NEAR blades too,
 *   which is CP2.5's p98 gate - re-measure it, not just HF. */
uniform vec2 uSpecFade;  // (px lo, px hi); READ only under REAL_SPEC
uniform float uStripFade; // strip contrast KEPT per mip level; 0 = the arm off
/* The strip's resolution in texels: 256 along the blade, 32 across (bladeStripBake.ts).
 * A definition, not a tunable - it is what a hardware sampler would divide by. */
const vec2 STRIP_PX = vec2(256.0, 32.0);

/** The blade card's projected width in pixels: vAcross runs -1..1 across the card, so
 * 2/fwidth(|vAcross|) is how many pixels it spans. */
float bladeScreenPx() {
  return 2.0 / max(fwidth(abs(vAcross)), 1e-4);
}

/** The share of the STRIP's contrast this pixel keeps - the job a mip chain does, done as a
 * fade to the strip's own mean so the texture needs no filtered copy. \`stUv\` is the exact
 * coordinate the fetch uses (u along the blade, v across, both 0..1), so \`STRIP_PX *
 * fwidth(stUv)\` is the strip's texels per screen pixel on each axis; their max is the mip
 * level a hardware sampler would pick, and contrast rides down \`uStripFade\` per level like
 * a chain that averaged the tile - a mip's box filter IS that mean, which is why the fade
 * targets \`uStripMean\`. 0 returns 1 without touching the derivatives: the OFF arm costs
 * nothing and \`?rk=STRIP\` stays a bit-exact A/B. */
float stripDetail(vec2 stUv) {
  if (uStripFade <= 0.0) return 1.0;
  vec2 tex = STRIP_PX * fwidth(stUv);
  float lod = log2(max(max(tex.x, tex.y), 1.0));
  return exp2(-uStripFade * lod);
}

/** The share of a per-pixel highlight (the blade's \`uSpecular\` Blinn lobe, the CP2.5 tip
 * sheen) that survives here. */
float bladeLobeFade() {
#if defined(REAL_SPEC) && !defined(KILL_REAL_SPEC)
  return smoothstep(uSpecFade.x, uSpecFade.y, bladeScreenPx());
#else
  return 1.0; // live and \`?rk=SPEC\`: the multiply folds away, byte-identical to before
#endif
}
`,ve=`/* grass/bladeFragAlbedo.glsl - the blade's own albedo at one pixel: the
 * per-blade palette from the vertex, shaded along the stem and across the
 * width, then wetted. The straw/green choice and the ground pull already
 * happened in the vertex shader: the palette is per blade, and reading the
 * macro field per pixel would make one blade two colours. */

/* CP2.4: the blade strip. Declared HERE because this chunk is the only reader
 * (grass.frag.glsl includes it once); the values come from grassMaterial.ts's
 * stripUniforms(), where uBladeStrip is the shared U object the boot bake fills. */
uniform sampler2D uBladeStrip; // R = luminance gain x 0.5, G = tip mask, B = root mask
uniform vec3 uStripMean; // RL2.13: that strip's box mean (R decoded, G, B) - the fade target
uniform vec4 uStripK;          // (strength, tip-brown darkening, root-yellow gain, spare)
uniform vec3 uTipBrown;        // LINEAR dead-tip colour (grass.strip.tipBrown)
uniform vec3 uRootYellow;      // per-channel gain at the root (grass.strip.rootYellow)
/* RL2.4b: the olive blade tint the user chose (09:40), from tintUniforms(). */
uniform vec3 uTintToward;      // linear per-channel multiplier to mix toward
uniform float uTintK;          // how much of it the blade takes (0 = identity)

/** Root dark, tip lit: the vertical gradient is what makes a field of flat
 * ribbons read as volume instead of as wallpaper. \`up\` is clamped vUp. */
vec3 bladeFragAlbedo(float up) {
  vec3 albedo = vColour * mix(uRootShade, uTipShade, up);
  /* a face-on card is one flat
   * value across its width. Fold it: albedo *= mix(midrib, edge, |vAcross|) -
   * a lit midrib down darker folded edges, so even a fully face-on blade has
   * a lengthwise spine. The vAcross/vRound normal round (bladeFragLight)
   * lights this albedo band, so the fold reads with the key, not as a decal. */
#ifndef MOSS
  float across = abs(vAcross);
  albedo *= mix(1.0, mix(uMidribGain, uBladeEdge, min(across, 1.0)), uFoldScale);
  /* The crease: the narrow dark core on the axis (bladeCreaseMask), on top of
   * the wide fold ramp above - the ramp gives the shoulders, this gives the
   * line between them, which is what makes a field of ribbons read as leaves. */
  albedo *= 1.0 - uCrease.y * bladeCreaseMask();
#endif
#ifdef MOSS
  albedo = bladeMossGrain(albedo);
#endif
#if defined(REAL_GRASS_STRIP) && !defined(MOSS) && !defined(KILL_REAL_GRASS_STRIP)
  /* CP2.4 R2 (planner dcc129a): the blade's OWN surface, baked once at boot into a
   * 256x32 strip (render/grass/bladeStripBake.ts) - midrib, veins and per-column
   * speckle in R, the browned-tip mask in G, the yellowed-root mask in B. One fetch
   * per pixel, \`u\` along the blade and \`v\` across it, so \`vAcross\` (-1..1 at the
   * fold) maps to the strip's half-width by * 0.5 + 0.5.
   * R is DECODED with * 2.0: an RGBA8 target clamps at 1.0 and the midrib's gain is
   * above 1, so the bake stores gain x 0.5 (STRIP_GAIN_ENCODE). Forget the decode
   * and the whole sward halves in brightness - pinned by bladeStripBake.test.ts.
   * The brown keeps the blade's own value pattern (divided by its own mean, so the
   * tip becomes dead-coloured without erasing the light already on it) and is then
   * darkened: a dead tip reflects less than the living blade it replaces. The root
   * is a per-channel GAIN, not a replacement - yellow at the base is a shift toward
   * red, not a new pigment. All three terms ride uStripK, so ?rk=STRIP (or the OFF
   * arm) collapses them to their identities and the build is bit-for-bit CP2.3.
   * MOSS is excluded: a dome reading a texture shaped like a leaf is a bug, not a
   * look. */
  vec2 stUv = vec2(up, vAcross * 0.5 + 0.5);
  vec4 st = texture2D(uBladeStrip, stUv);
  /* RL2.13: the FOOTPRINT fade of the strip's CONTRAST. On a blade a few pixels wide this
   * one fetch samples an arbitrary phase of a 256x32 pattern no eye can resolve - a speckle
   * of light and dark columns, the "crisp, sparkly" grass (tools/hf_box.py 0.384 vs live
   * 0.284). \`stripDetail\` (grass/bladeFootprint.glsl) is the mip level that fetch would pick
   * and the pattern rides to the strip's OWN mean as it rises; at detail 1 every line below
   * is bit-for-bit CP2.4.
   * The root mask stays unfaded: a smooth ramp along \`up\` has no high frequency to alias. */
  float detail = stripDetail(stUv);
  float rib = mix(uStripMean.x, st.r * 2.0, detail);
  float tipMask = mix(uStripMean.y, st.g, detail);
  albedo *= mix(1.0, rib, uStripK.x);
  /* vec3(1.0 / 3.0) is the box mean, a definition, and 1e-3 is a divide guard -
   * neither is a tunable; every number that IS one lives in grass.strip. */
  vec3 brown = uTipBrown * (albedo / max(dot(albedo, vec3(1.0 / 3.0)), 1e-3)) * uStripK.y;
  albedo = mix(albedo, brown, tipMask * uStripK.x);
  albedo = mix(albedo, albedo * uRootYellow, st.b * uStripK.z);
#endif
#if defined(REAL_GRASS_TINT) && !defined(MOSS) && !defined(KILL_REAL_GRASS_TINT)
  /* RL2.4b: the olive hue the user chose 09:40 from the CP2.4b pair (the sward's hue is
   * the user's call - "keep the colour" - and this is that call). One mix toward a
   * warmer colour, then each pixel's own box-mean luminance is put back, so the field
   * cannot brighten or dim: the change is hue only, which is exactly what the refs ask
   * for (near box G/R 1.20-1.40 against our 1.72). MOSS is excluded - the dome is not
   * a blade and its colour is a different decision. vec3(1.0 / 3.0) is a box mean and
   * 1e-3 a divide guard, both definitions, not tunables. */
  albedo = max(albedo, 0.0); // RP3 08:25: the tip-brown above can feed a <=0 channel
  float l0 = dot(albedo, vec3(1.0 / 3.0));
  albedo = mix(albedo, albedo * uTintToward, uTintK);
  albedo *= min(l0 / max(dot(albedo, vec3(1.0 / 3.0)), 1e-3), 1.25); // RP3: cap the ratio
  albedo = min(albedo, vec3(1.0)); // RP3: a ~0 mean was blowing a sub-pixel blade to white/red
#endif
  return wetAlbedo(albedo, vNormal.y);
}
`,ye=`/* grass/bladeFragDebug.glsl - the blade ISOLATION views, so the gate can
 * measure floor and blades SEPARATELY (the frame average hid the worm cam's
 * straw-on-mint split). Shared uDebugView (\`?dbg=N\`), called after the dissolve
 * so the alpha cutout still shapes the mask:
 *   51 - flat grey: every blade pixel, for the blade-mean mask (measure
 *        the grass-ON frame over these pixels);
 *   52 - population map: green = green blade, yellow = straw blade, the
 *        straw SHARE count (gate 15-40 % in the near 0-10 m).
 *   53 - the crease alone (\`?gCrease=1\`): 0.6 grey blade with the dark axis
 *        core, so the line's width and the distance at which the minPx gate
 *        drops it can be measured instead of eyeballed.
 * 0.6 grey and the pure hues survive the early return untonemapped as
 * 153 / (0,153,0)-ish sRGB, far from any ground or sky value; the post
 * DOF blurs the edge by a pixel, the threshold absorbs it. */
bool bladeFragDebug(out vec4 color) {
  if (uDebugView == 51) { color = vec4(vec3(0.6), 1.0); return true; }
  if (uDebugView == 52) {
    color = vec4(mix(vec3(0.0, 0.6, 0.0), vec3(0.6, 0.6, 0.0), vStraw), 1.0);
    return true;
  }
  if (uDebugView == 53) { color = vec4(vec3(0.6 - 0.35 * bladeCreaseMask()), 1.0); return true; }
  return false;
}
`,be=`/* grass/bladeFragLight.glsl - thin-foliage shading. The old model (unflipped
 * diffuse with |N.L| x uBackDiffuse on the back) still went black whenever the
 * key light ran along the view axis, so it is replaced by the half-lambert wrap
 * below.
 *   - diffuse: half-lambert, never black (see note at the term);
 *   - ambient uses an UP-biased normal (n + uAmbUp·y, CP1.7; the literal was 1.5), so a blade
 *     always reads
 *     the sky half, never the dark ground bounce;
 *   - the camera-side flip survives ONLY for the sheen lobes at the end;
 *   - two look arms live in their own chunks: the vein ripple
 *     (bladeVein.glsl) and the thin-blade transmission lobe
 *     (bladeBacklight.glsl); both are the identity when their arm is off. */
// Guarded exactly like the declaration in grass/bladeShadow.glsl and the write in grass.vert.
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW) && !defined(KILL_REAL_VEGSHADOW)
varying float vRootShade; // written in grass.vert from sunShadowAt() at the blade's root
#endif
#include "grass/bladeSkyAo.glsl" // CP1.9s: vSkyAo, the sky the blade's root sees

vec3 bladeFragLight(vec3 albedo, float up) {
  vec3 nGeom = bladeVeinNormal(normalize(vNormal + vRound * vAcross));
  vec3 viewDir = normalize(cameraPosition - vWorld);
  vec3 n = nGeom * (dot(nGeom, viewDir) < 0.0 ? -1.0 : 1.0);
  float ao = mix(uRootAo, 1.0, up);
#ifdef G_SHADE
  // sward shade: a dense sward is dark inside even at the tip - the AO the spec's
  // "AO x density" asks for, driven by the same density draw that kept the blade.
  ao *= mix(1.0, uDensDark, clamp(vDens, 0.0, 1.0));
#endif

  vec3 key = vegKeyLight(vWorld.xz);
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW) && !defined(KILL_REAL_VEGSHADOW)
  // CP1.6: the sward in the sun's shadow - the fetch already happened per blade in the vertex.
  key *= vRootShade;
#endif
#ifdef G_SHADE
  key *= vSun; // sward shade: trees shade the grass (canopy field at the root)
#endif
  float ndl = dot(nGeom, uKeyDir);
  /* the blades are
   * camera-facing quads, so with the sun along the view axis every blade
   * normal is ~perpendicular to the key light - ndl ~= 0 on the WHOLE field,
   * and abs()/back-diffuse cannot rescue a normal orthogonal to the light.
   * Those blades fell to hemisphere-ambient-only: dark albedo x 0.05 ambient
   * = sRGB 7 = the black cards. Half-lambert (Burley's wrap): diffuse =
   * (ndl*0.5+0.5)^2 - 0.25 at ndl=0 (no black anywhere), still 1.0 on the
   * sun side, and the falloff to 0 on the true back keeps the sun side the
   * bright side. */
#ifdef MOSS
  /* the cushion is a real domed
   * surface, not a camera card, so it keeps a Lambert-ish term - but with the
   * wrap (ndl+0.4)/1.4 a face at ndl=0 still reads 0.29 of the key, never the
   * 30 %-lit floor the old model let a tilted cushion fall under. Together
   * with the tilt cap in ground.glsl this removes the dark half of the
   * camouflage print. */
  float diffuse = clamp((ndl + 0.4) / 1.4, 0.0, 1.0);
#else
  float hl = max(ndl * 0.5 + 0.5, 0.0);
  float diffuse = hl * hl;
#endif
  /* CP1.7: the up-bias is \`uAmbUp\`, not the literal 1.5 this line carried. A sward is a
   * volume with one opening - the sky - so the lower half of the interior should see its
   * neighbours, not the hemisphere. Pulling the ambient normal less hard toward +Y darkens
   * the interior AND it is the ONLY term here that touches the tips, which is why it is the
   * knob to raise back if p98 (the lit tips) falls (docs/TUNING.md, docs/realism CP1.7). */
  vec3 nAmb = normalize(nGeom + vec3(0.0, uAmbUp, 0.0));
  // CP1.9s: the skyline eats part of the dome this blade's root sees. Ambient only -
  // \`key\` and the transmission lobe (grass/bladeSpecGroup.glsl) keep every lumen they
  // have today; the two Blinn lobes fade with the blade's footprint (bladeFootprint).
  vec3 amb = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * nAmb.y) * clamp(ao, 0.0, 1.0) * vSkyAo;
  vec3 lit = albedo * (amb + key * diffuse);

  // Back-lit translucency: the sun through a blade, strongest at the tip and
  // only when looking toward the sun - the one term that makes a grass field
  // glow at sunset instead of going flat grey.
  float back = pow(max(dot(viewDir, -uKeyDir), 0.0), 2.0);
  /* the pure sun-gated
   * term left a blade lit ONLY by the hemisphere ambient whenever the view
   * was off-axis from the sun - on the dark macro patches that is sRGB 7.
   * A thin blade transmits some key light from any view angle: keep the
   * sun-facing lobe, add a constant wrap floor. */
  lit += key * albedo * uTranslucency * up * (0.35 + 0.65 * back);
  /* The transmission + sheen group: its own chunk (grass/bladeSpecGroup.glsl), because
   * the three lobes are one decision and \`?rk=SPEC\` kills all three at once. */
  lit += bladeSpecGroup(key, albedo, nGeom, n, viewDir, up);
  return lit;
}
`,xe=`/* grass/bladeFragMoss.glsl - the moss cushion's borrowed ground GRAIN (MOSS
 * variant only). A cushion is ground, so it borrows the GRAIN of one ground
 * scan. \`uMossGrain\` is the switch (0 until the pack resolves the slice),
 * \`uMossSlice\` the array layer, \`uMossGrainNorm\` 1 / that slice's measured mean
 * so the texel brings detail and not brightness, \`vTuftUv\` the uv the vertex
 * built from world position plus a per-tuft offset.
 * \`uMatAlbedo\` is declared here rather than pulled from lib/ground.glsl: this
 * pass needs one fetch, not the whole ground shader, and a chunk may be included
 * only once. The material shares the U.uMatAlbedo OBJECT, so a tuft samples the
 * same pack the ground wears (the library writes that object when the pack
 * lands). */
#ifdef MOSS
uniform sampler2DArray uMatAlbedo;
uniform float uMossGrain;
uniform float uMossSlice;
uniform vec3 uMossGrainNorm;
varying vec2 vTuftUv;

// Exact sRGB -> linear per channel: the local twin of ground.glsl's \`groundSrgb\`,
// same curve, same pack, so the tuft decodes the texel the way the ground does.
vec3 tuftSrgb(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}

/* One fetch from the array the terrain itself samples, its slice mean divided
 * out so only the GRAIN lands on the palette colour. No normal map and no
 * second fetch - the shape comes from the dome normal the vertex already
 * blended onto the ground. */
vec3 bladeMossGrain(vec3 albedo) {
  if (uMossGrain <= 0.5) return albedo;
  vec3 grain = tuftSrgb(texture2D(uMatAlbedo, vec3(vTuftUv, uMossSlice)).rgb);
  return min(albedo * grain * uMossGrainNorm, vec3(4.0));
}
#endif
`,Se=`/* grass/bladeFrame.glsl - stage 7: which way the blade faces, and the wind.
 *
 * Returns a BladeFrame (bladeState.glsl).
 * Facing: the three fans are 120 deg apart with a quarter-turn of jitter each
 *   (coplanar blades read as one flat card). Edge-on blades yaw their WIDTH
 *   axis toward the viewer by up to uFaceYawBlend (the Ghost of Tsushima
 *   coverage trick), gated in from 2-6 m because right at the camera the view
 *   vector swings per blade and would shimmer. The yaw target takes the sign of
 *   the blade's own face, and every displacement uses face0 (the fixed world
 *   facing): otherwise the whole mat leans one way and swings with the camera.
 * Wind: a steady lean with the wind plus each blade's own flutter (a pure sine
 *   would sway the field in lockstep), plus the gust field (lib/wind.glsl). */

/* R2b (planner 01:17): the sward right at a stone's foot lies AGAINST it. The
 * foot ring is a scalar window (uSkirtMask .g), so the direction comes from the
 * ring's own gradient: four extra texel taps, and the stone is up the fall-off,
 * i.e. in -grad. No lab, no rock in the window => weight 0 and the wind bend
 * comes back exactly, which is what keeps the shipped sward untouched. */
void bladeSkirtLean(Blade bl, out vec2 dir, out float w) {
  vec2 suv = (bl.xz - uSkirtWin.xy) / uSkirtWin.z;
  float e = 0.5 / uSkirtWin.z; // one mask texel (MASK_TEXEL_M) in uv
  float inWin = step(0.0, suv.x) * step(suv.x, 1.0) * step(0.0, suv.y) * step(suv.y, 1.0);
  vec2 uv = clamp(suv, 0.0, 1.0);
  w = texture(uSkirtMask, uv).g * inWin * (1.0 - uKind);
  float gx = texture(uSkirtMask, clamp(uv + vec2(e, 0.0), 0.0, 1.0)).g -
             texture(uSkirtMask, clamp(uv - vec2(e, 0.0), 0.0, 1.0)).g;
  float gz = texture(uSkirtMask, clamp(uv + vec2(0.0, e), 0.0, 1.0)).g -
             texture(uSkirtMask, clamp(uv - vec2(0.0, e), 0.0, 1.0)).g;
  vec2 away = vec2(gx, gz) * inWin;
  float len = length(away);
  dir = len > 0.0 ? -away / len : vec2(0.0);
}

BladeFrame bladeFrame(Blade bl) {
  BladeFrame fr;
#ifdef G_TUFT
  // tuft fans: K stem fans evenly over the circle, the leaf between fans 0
  // and 1, and the same per-blade yaw jitter (it overlaps neighbours at
  // K = 12 on purpose - an even 12-fan wheel reads as a wheel).
  float fanYaw = (aFan * TAU) / uTuftFans + bl.isLeaf * (TAU / (2.0 * uTuftFans)) +
    (bl.fh.x - 0.5) * 1.6;
#else
  float fanYaw = (aFan * TAU) / 3.0 + (aFan > 2.5 ? TAU / 6.0 : 0.0) + (bl.fh.x - 0.5) * 1.6;
#endif
#ifdef REAL_CARDS
  // CP2.9a BAKE arm only (uBakeYawK is 0 on the live page, 1 in the bake):
  // randomise the yaw per blade so the 90 deg atlas view is a dense fringe,
  // not an edge-on rake. The branch never runs live, so live plates cannot move.
  if (uBakeYawK > 0.0) bl.g.x = fract(bl.g.x + (bl.fh.y - 0.5) * uBakeYawK);
#endif
  /* \`fan\` is the blade's BEND direction: the splay, carpet bend and lean all push
   * the upper rows along face0 = fan. The WIDTH axis is the fan turned 90 deg, so a
   * blade bends over its flat face like a real leaf. Width along the bend (the old
   * code) folds a bent blade's upper half onto its own spine: a zero-width ribbon
   * that rasterizes as a long dotted hairline from EVERY view, which no pixel-width
   * floor or edge-on boost can widen (the 12-02/12-03 "dotted wires"). The yaw is
   * a uniform hash per blade, so upright blades are statistically unchanged. */
  vec2 fan = vec2(cos(bl.g.x * TAU + fanYaw), sin(bl.g.x * TAU + fanYaw));
  vec2 face = vec2(-fan.y, fan.x);
  vec2 toCam = cameraPosition.xz - bl.xz;
  float camLen = max(length(toCam), 1e-3);
  vec2 faceTarget = vec2(-toCam.y, toCam.x) / camLen;
  faceTarget *= dot(face, faceTarget) < 0.0 ? -1.0 : 1.0;
  fr.face0 = fan;
  float edgeOn = abs(dot(face, toCam / camLen));
  fr.face = normalize(mix(
      face,
      faceTarget,
      uFaceYawBlend * (1.0 - uKind) * edgeOn * smoothstep(2.0, 6.0, bl.d)
    ));
  fr.right = vec3(fr.face.x, 0.0, fr.face.y);
  fr.side = vec3(fr.right.z, 0.0, -fr.right.x);
  float gust = windGustAt(bl.xz, uWindDir, uWindSpeed, uTime);
  float speed = uWindSpeed * (1.0 + uGust * gust);
  float phase = bl.g.y * TAU + (bl.k.x - 0.5) * uPhaseJitter * TAU;
  vec2 rockDir;
  float rockW;
  bladeSkirtLean(bl, rockDir, rockW);
  fr.sway = uLeanPerMps * speed * (0.7 + 0.5 * sin(uTime * uSwayRate + phase)) +
            gust * uGustLean + uSkirtLean * rockW;
  fr.curl = (bl.k.x - 0.5) * 2.0 * uCurl;
  vec3 windV = vec3(uWindDir.x, 0.0, uWindDir.y) + vec3(fr.face0.x, 0.0, fr.face0.y) * 0.25;
  /* at full foot weight the bend points at the stone, at zero it is exactly the
   * wind bend - a mix, not an add, so no direction is ever doubled */
  fr.bendDir = normalize(windV * (1.0 - rockW) + vec3(rockDir.x, 0.0, rockDir.y) * rockW);
#ifdef REAL_GRASS_SHAPE
  /* CP2.2d (planner d391dc0): the arch direction belongs to the frame, not to the
   * two stages that use it. A lodged blade pushes its tip along its OWN yaw, a
   * free one along the wind bend, and the mix is the CP2.1 rule; computing it here
   * once is what takes the duplicate normalize/cos/sin out of every vertex. */
  fr.archDir = normalize(mix(vec2(cos(bl.lodgeYaw), sin(bl.lodgeYaw)), fr.bendDir.xz, 0.25));
#endif
  return fr;
}
`,Ce=`/* grass/bladeGround.glsl - stage 3: the ground under the blade, and the
 * density draw.
 *
 * Reads: bl.xz, bl.d, bl.isTussock, bl.k.z; the patch atlases (or the NEAR tile).
 * Writes: bl.groundY, bl.gN, bl.atlasA, bl.atlasB, bl.macro.
 * Returns false on sea / too-steep ground, or when the density draw rejects.
 * Invariant: the height is \`cutsBlend\` of the patch's three LOD-cut channels,
 *   the exact expression terrain.vert evaluates at the same XZ, so a blade can
 *   never float above or sink under the ground while the cuts cross-fade. The
 *   channels are stored MINUS iBaseY (RGBA16F has 11 mantissa bits: an absolute
 *   700 m height would quantise to ~0.35 m steps).
 * How to change safely: keep the atlas fetch identical to the CPU twin
 *   \`sampleBlock\` in src/world/scatter/grass.ts. */

#ifdef NEAR
/** NEAR: the CPU-baked tile (height, normal xz, density), bilinear between
 * texel centres. No cut blend: inside the window the terrain draws the full cut. */
void bladeGroundSample(inout Blade bl) {
  vec2 tuv = clamp((bl.xz - uTileOrigin) * uTileUvPerM + uTileHalf,
                   uTileHalf, vec2(1.0) - uTileHalf);
  vec4 t = texture2D(uNearTile, tuv);
  bl.atlasA = t; // the density draw reads .a
  bl.atlasB = vec4(0.0); // no scan chroma: the NEAR soil is meadowBase
  bl.groundY = t.r + uTileBaseY;
  bl.gN = normalize(vec3(t.g, 1.0, t.b));
}
#else
/** Patch atlas: bilinear in the patch's 9x9 grid (texel i = local i * stepM),
 * slope from one sample over in x and z, clamped to the block so a blade in the
 * patch's last half-metre never reads its neighbour's ground. */
void bladeGroundSample(inout Blade bl) {
  float stepM = uPatchM / (uGridN - 1.0);
  vec2 guv = clamp((bl.xz - iOriginXZ) / stepM + 0.5, vec2(0.5), vec2(uGridN - 0.5));
  vec2 base = iBlockAB.xy * uAtlasScale;
  vec2 bs = uAtlasScale;
  bl.atlasA = texture2D(uAtlasA, base + guv * bs);
  bl.atlasB = texture2D(uAtlasB, iBlockAB.zw * uAtlasScale + guv * bs);
  bl.groundY = cutsBlend(bl.atlasA.rgb, bl.xz, uCamXZ) + iBaseY;
  vec2 gxE = min(guv + vec2(1.0, 0.0), vec2(uGridN - 1.0));
  vec2 gzE = min(guv + vec2(0.0, 1.0), vec2(uGridN - 1.0));
  float hx = cutsBlend(texture2D(uAtlasA, base + gxE * bs).rgb,
                       bl.xz + vec2(stepM, 0.0), uCamXZ) + iBaseY;
  float hz = cutsBlend(texture2D(uAtlasA, base + gzE * bs).rgb,
                       bl.xz + vec2(0.0, stepM), uCamXZ) + iBaseY;
  bl.gN = normalize(vec3(-(hx - bl.groundY) / stepM, 1.0, -(hz - bl.groundY) / stepM));
}
#endif

/** Density draw: the ground's own rule (atlas a) x the drift field. The carpet
 * keeps at least uCarpetDensFloor of the rule wherever grass is allowed (a dry
 * patch turns straw-green instead of bald), fading only with the far term. */
bool bladeDensityKeep(Blade bl) {
  float density = clamp(mix(bl.atlasA.a, bl.atlasB.a, uKind) * uDensityScale, 0.0, 1.0);
  float field = mix(uFieldDens.x, uFieldDens.y, grassClump(bl.xz / uFieldScaleM));
  float floorOn = uCarpetDensFloor * (1.0 - smoothstep(2.0 * bladeR0M(), uFarM, bl.d));
  density *= mix(max(field, floorOn), field, bl.isTussock);
  bl.dens = density; // sward shade: the in-sward AO reads the draw the cull did
  return !(bl.k.z > density);
}

bool bladeGround(inout Blade bl) {
  bladeGroundSample(bl);
  if (bl.groundY < uMinY || bl.gN.y < uMinNy) return false;
  if (!bladeDensityKeep(bl)) return false;
  bl.macro = groundMacro(bl.xz);
  return true;
}
`,we=`/* grass/bladeHash.glsl - the blade identity hash and the R2 slot sequence.
 *
 * A blade stores nothing: everything about it (place, size, colour, yaw) is a
 * pure function of (patch index, slot). That is what lets a tier change THIN the
 * field (slots drop out) instead of re-shuffling it, which would pop the meadow.
 *
 * Provides:
 *   TAU, R2_X, R2_Z            constants
 *   grassHash(patchIdx, slot, salt) -> vec4 in [0,1)
 * CPU twin: \`grassHash\` in src/world/scatter/grass.ts; grass.test.ts pins this
 *   body against it for 1000 (patch, slot, salt) triples.
 * How to change safely: change both twins together and keep the two mix rounds
 *   AND the salt. The salts are what make the jitter, height, yaw and density
 *   streams independent. With one round, or no salt, the jitter becomes a
 *   constant (rows on the lattice) and the density draw equals the height (only
 *   tall blades survive). Never hash a raw world float: blades would move when
 *   the patch origin's rounding changes. */

#define TAU 6.28318530718
/* R2 (rank-1 golden-ratio) multipliers: irrational, so the sequence never
 * repeats and any prefix of it is low-discrepancy (a tier is a prefix). */
#define R2_X 0.7548776662
#define R2_Z 0.569840291

/** (patch, slot, salt) -> four independent values in [0,1).
 * Inputs are the integer patch index folded into a 2048-patch ring and the
 * integer slot, so no argument is a large world float (float32 would run out of
 * fraction bits). The name is \`patchIdx\` because GLSL ES reserves \`patch\`. */
vec4 grassHash(vec2 patchIdx, float slot, float salt) {
  vec3 p = fract(
    vec3(
      mod(patchIdx.x + 1024.0, 2048.0) * 0.1031,
      mod(patchIdx.y + 1024.0, 2048.0) * 0.103,
      slot * 0.0973
    )
  );
  float c1 = 33.33 + salt * 7.19;
  float d1 = p.x * (p.y + c1) + p.y * (p.z + c1) + p.z * (p.x + c1);
  p = fract(p + d1);
  float c2 = 11.13 + salt * 3.71;
  float d2 = p.x * (p.z + c2) + p.y * (p.x + c2) + p.z * (p.y + c2);
  p = p + d2;
  return fract(vec4((p.x + p.y) * p.z, (p.y + p.z) * p.z, (p.z + p.x) * p.y, (p.x + p.y) * p.x));
}
`,Te=`/* grass/bladeHeight.glsl - stage 4: what kind of plant this fan blade is, and
 * how tall it is.
 *
 * A slot is one TUFT: fans 0/1/2 are three unequal blades 120 deg apart, and on
 * the near tier fan 3 is a LEAF growing out of fan 0's stem. A uSeedStemShare of
 * tufts make fan 0 a narrow, tall seed stem.
 * Stages, in call order:
 *   bladeFormFlags   -> fanSel, isLeaf, isSeed, fh
 *   bladeBaseHeight  -> height from the hash, drift field, population, thinning
 *   bladeFades       -> shortKind, linT; edge shrink and fan-2 fade (no pops)
 *   bladeStem        -> stemH; clump field, dryness and tall-stem scale
 *   bladeFinalHeight -> leaf/seed/fan scale, ceiling, moss stub, flower tuck
 * Every distance fade here SHRINKS blades continuously: a range change never
 * switches a blade on or off at full height.
 * How to change safely: the stem height a leaf is rooted on must get every
 *   scale the visible stem gets, or the leaf floats above its stem. */

void bladeFormFlags(inout Blade bl) {
  bl.fanSel = vec3(step(aFan, 0.5), step(0.5, aFan) * step(aFan, 1.5), step(1.5, aFan));
  // uKind gates both: for moss \`aFan\` is a ring-corner index, not a fan
  bl.isLeaf = step(2.5, aFan) * (1.0 - uKind);
  float seed = step(1.0 - uSeedStemShare, grassHash(iIdx, aBlade, 6.31).x) * (1.0 - uKind);
  bl.isSeed = seed * step(aFan, 0.5);
  // per-fan-blade variety: x = yaw jitter, y = height jitter, z = splay, w = hue
  bl.fh = grassHash(iIdx, aBlade * 3.0 + aFan, 4.0);
#ifdef G_TUFT
  // tuft fans: K stem blades and the LEAF at fan K. The fan-hash stride and the
  // leaf test follow K; fanSel CYCLES the three-step height ladder over the K
  // stems (a 12-blade tuft still has tall/mid/short variety), the leaf keeps
  // the third step exactly as today.
  bl.isLeaf = step(uTuftFans + 0.5, aFan) * (1.0 - uKind);
  float fanI = mod(aFan, 3.0);
  bl.fanSel = mix(
    vec3(step(fanI, 0.5), step(0.5, fanI) * step(fanI, 1.5), step(1.5, fanI)),
    vec3(0.0, 0.0, 1.0),
    bl.isLeaf
  );
  bl.fh = grassHash(iIdx, aBlade * uTuftFans + aFan, 4.0);
#endif
}

/** Height from the slot hash, the drift field and the population (tussock
 * per-clump height, or the short carpet), then the thinning terms. */
void bladeBaseHeight(inout Blade bl) {
  // CP2.1 R2: the draw is kept (bl.lenFrac) so the arch length-bias reuses it - a
  // second pow per vertex measured 0.2 ms of the 0.8 ms CP2.1 first costed.
  /* CP2.2c R2: the length spread is a NEAR look - it is judged in the c1 3x crop
   * and the worm crop, never past ~12 m - and past the fan-3 window it costs real
   * money (CP2.2 measured +3.13 ms at c1: the far population grows and shades more
   * pixels, and the far field is most of the frame). So the exponent fades back to
   * the KIND's own over uFan3Fade and every blade past it is exactly live's.
   * Unarmed both uniforms carry the kind's exponent, so the mix returns it
   * unchanged and this is the live math; the near lattice has no fan-3 window (the
   * 1e6 sentinel from formFadeRanges), so its blades keep the spread at full. */
  float lenExp = mix(uHeightExp, uHeightExpFar, smoothstep(uFan3Fade.x, uFan3Fade.y, bl.d));
  bl.lenFrac = pow(bl.h.z, lenExp);
  bl.height = mix(uHeightRange.x, uHeightRange.y, bl.lenFrac);
  bl.height *= mix(uFieldHeight.x, uFieldHeight.y, grassClump(bl.xz / uFieldScaleM + 13.7));
  bl.height *= 1.0 + (grassRotNoise(bl.xz, uPatchVar.x, 73.9) - 0.5) * uPatchVar.z; // plant groups
  /* Wet ground grows the sward tall, dry ground short (docs/G13_HABITAT.md 4
   * H3): the SAME baked moisture channel the ground and the moss cull read,
   * sampled at the blade root. uMoistHeight (1,1) - the shipped tuning - makes
   * this exactly 1, and it is 1 for every composition that says nothing. */
  bl.height *= mix(uMoistHeight.x, uMoistHeight.y, texture(uField, bl.xz * uFieldInv + 0.5).r);
  bl.height *= mix(mix(uCarpetHeight.x, uCarpetHeight.y, bl.g.w),
                   mix(uClumpHeight.x, uClumpHeight.y, hash12(bl.cell + 5.71)), bl.isTussock);
  // a thin field grows fewer, bigger plants (capped at uWidthBoostMax)
  float inv = min(inversesqrt(max(bl.share, 0.01)), uWidthBoostMax);
  bl.height *= mix(1.0, inv, uSparseHeightGain);
  // grow-in: the next slot to drop shrinks out over the last 12 % of the share
  bl.height *= smoothstep(0.0, 0.12 * bl.share, bl.share - bl.rank);
  bl.height *= bl.nearFanGrow;
}

/** Range fades. Short-range kinds (farM <= 20 m) end by shrinking each blade at
 * its own threshold eT instead of a screen-door dither (a dither at 3-8 m is a
 * crawling speckled ring). linT straightens the curved tier-0 shape into the
 * far tier's flat quad over uFormLin, and fan 2 shrinks out over uFan2Fade, so
 * both tier swaps happen on blades that already look like the next tier
 * (CPU twin: grassLayout.formFadeRanges - it computes the windows per kind,
 * moss included; the walk margin puts every blade past the window's end
 * before its patch can switch tier, which is what makes the swap invisible). */
void bladeFades(inout Blade bl) {
  bl.shortKind = step(uFarM, 20.0) * (1.0 - uKind);
  float edgeT = clamp((uFarM - bl.d) / max(uFadeM, 1e-3), 0.0, 1.0);
  float eT = grassHash(iIdx, aBlade, 7.77).x;
  bl.height *= mix(1.0, smoothstep(eT * 0.8, eT * 0.8 + 0.2, edgeT), bl.shortKind);
  bl.linT = smoothstep(uFormLin.x, uFormLin.y, bl.d);
  bl.height *= mix(1.0, 1.0 - smoothstep(uFan2Fade.x, uFan2Fade.y, bl.d),
                   step(1.5, aFan) * step(aFan, 2.5));
  // moss fan 3 (the dome's 4th corner, gone at the tier-1 swap) shrinks out
  // over uFan3Fade; the grass fan 3 is the LEAF and already fades down its
  // stem (bladeStem shootFade), so this line is moss-only.
  bl.height *= 1.0 - uKind * step(2.5, aFan) * smoothstep(uFan3Fade.x, uFan3Fade.y, bl.d);
#ifdef G_TUFT
  // tuft fans: past tier 0/1 the flat tier draws only 3 fans, so stem fans
  // 3..K-1 must already be gone at the tier swap. Each shrinks to height 0 in
  // its own window inside uFormLin (which ENDS at the first flat tier),
  // staggered by fan index + a per-slot hash so the tuft loses blades one at
  // a time - a fade, never a pop. The near kind has no lin window (off), so
  // its K fans live to the window edge, which is the point of the mode.
  float kStag = clamp((aFan - 3.0) / max(uTuftFans - 4.0, 1.0), 0.0, 1.0);
  float kEnd = mix(uFormLin.x, uFormLin.y,
                   kStag * 0.85 + 0.15 * grassHash(iIdx, aBlade, 8.31).z);
  bl.height *= 1.0 - step(2.5, aFan) * (1.0 - bl.isLeaf) * (1.0 - uKind) *
               smoothstep(kEnd - 1.5, kEnd, bl.d);
#endif
}

/** Fan 0's stem height and the plant-scale multipliers it shares with the
 * blade: a 2-scale clump field (taller drifts, scuffed spots), drier ground
 * grows shorter, and a uTallStemShare of stems poke through the mat. The leaf
 * fades out over 0.6..1 x r0 by sliding back down its stem. */
void bladeStem(inout Blade bl) {
  bl.stemH = bl.height * uTuftHeights.x;
  float shootFade = 1.0 - bl.isLeaf * smoothstep(0.6 * bladeR0M(), bladeR0M(), bl.d);
  bl.stemH *= shootFade;
#ifndef MOSS
  float clump = grassClump(bl.xz * 0.4) * 0.65 + grassClump(bl.xz * 1.25 + 17.0) * 0.35;
  float stemScale =
    mix(uClumpRange.x, uClumpRange.y, clump) *
    mix(1.0, 0.7, smoothstep(uDryRamp.x, uDryRamp.y, bl.macro.y)) *
    (1.0 + step(1.0 - uTallStemShare, bl.g.w) * (uTallStemGain - 1.0));
  bl.height *= stemScale;
  bl.stemH *= stemScale;
  bl.height *= shootFade;
  bl.height *= 0.7 + 0.6 * bl.fh.y;
#endif
}

/** Flower short-sward window: under a rosette the turf draws at uForbTuck x the
 * height (tucked, not mown - lower values cut a visible bare ring). The mask
 * fades out over the outer half of its window so a window shift never pops. */
float bladeForbTuck(Blade bl) {
  vec2 fuv = (bl.xz - uForbMaskWin.xy) / uForbMaskWin.z;
  float inWin = step(0.0, fuv.x) * step(fuv.x, 1.0) * step(0.0, fuv.y) * step(fuv.y, 1.0);
  float edge = 1.0 - smoothstep(0.25, 0.5, max(abs(fuv.x - 0.5), abs(fuv.y - 0.5)));
  float forbM = texture(uForbMask, clamp(fuv, 0.0, 1.0)).r * inWin * edge * (1.0 - uKind);
  return mix(1.0, uForbTuck, forbM);
}

/** The rock's skirt: grass stands TALLER in the ring at a stone, which is where
 * a boulder holds snow, litter and morning water (docs/G13_HABITAT.md 4 H4). The
 * weight comes from the same 0.5 m window the flower bake's ring is drawn from, so
 * the thick flowers, the taller grass and the darker soil are one shape.
 * \`uSkirtRaise\` is the EXTRA fraction at full weight and 0 = off, so with no
 * composition - the shipped world - this multiplies by exactly 1.0. */
float bladeSkirtRaise(Blade bl) {
  vec2 suv = (bl.xz - uSkirtWin.xy) / uSkirtWin.z;
  float inWin = step(0.0, suv.x) * step(suv.x, 1.0) * step(0.0, suv.y) * step(suv.y, 1.0);
  float edge = 1.0 - smoothstep(0.25, 0.5, max(abs(suv.x - 0.5), abs(suv.y - 0.5)));
  vec4 m = texture(uSkirtMask, clamp(suv, 0.0, 1.0)) * inWin * edge * (1.0 - uKind);
  /* R2 (planner 00:16): the sward stands taller in the wide shelter ring (R) and
   * DIPS right against the stone (G), so the blades lie down along its foot
   * instead of standing through the base of the model - that dip is what closes
   * the seam between the rock and the ground. */
  return 1.0 + uSkirtRaise * m.r - uSkirtTuck * m.g;
}

/** R2e (planner 02:56): the stone's occlusion, applied to the BLADE rather than
 * to the ground - the refs show grass growing to the stone, shorter and DARKER in
 * its shadow, with only a thin line of soil at the contact. Same G weight the
 * lean and the tuck read, so the dip, the lean and the shade are one shape;
 * \`uSkirtShade\` is 0 with no composition, which leaves the colour untouched. */
float bladeSkirtShade(Blade bl) {
  vec2 suv = (bl.xz - uSkirtWin.xy) / uSkirtWin.z;
  float inWin = step(0.0, suv.x) * step(suv.x, 1.0) * step(0.0, suv.y) * step(suv.y, 1.0);
  float edge = 1.0 - smoothstep(0.25, 0.5, max(abs(suv.x - 0.5), abs(suv.y - 0.5)));
  float g = texture(uSkirtMask, clamp(suv, 0.0, 1.0)).g * inWin * edge * (1.0 - uKind);
  return uSkirtShade * g;
}

/** A SOFT ceiling: below 60 % of uHeightCeil a height is untouched; above, it is
 * compressed by 1 - exp(-x) toward the ceiling, so it never passes it but every blade
 * keeps its own height. The hard min() cut every tall tuft to the SAME 0.75 m and the
 * sward read as a trimmed hedge (user 12-28: "grass height is being trimmed"). */
float bladeSoftCeil(float h) {
  float knee = 0.6 * uHeightCeil;
  float room = max(uHeightCeil - knee, 1e-3);
  return min(h, knee) + room * (1.0 - exp(-max(h - knee, 0.0) / room));
}

/** Leaf length (a range per leaf), seed stem height, per-fan scale, then the
 * ceiling (the clump x tall-stem x seed gains multiply, so the product needs a
 * cap), the moss stub (0.3 x, a cm shoot) and the flower tuck. */
void bladeFinalHeight(inout Blade bl) {
  bl.height *= mix(1.0, mix(uLeafLength.x, uLeafLength.y, bl.fh.z), bl.isLeaf) *
               mix(1.0, uSeedStemHeight, bl.isSeed);
  bl.height *= dot(uTuftHeights, bl.fanSel);
  bl.height = bladeSoftCeil(bl.height);
  bl.stemH = bladeSoftCeil(bl.stemH);
#ifndef MOSS
  bl.height *= mix(1.0, 0.3, bl.stubW);
  bl.stemH *= mix(1.0, 0.3, bl.stubW);
  float tuck = bladeForbTuck(bl);
  bl.height *= tuck;
  bl.stemH *= tuck;
  float raise = bladeSkirtRaise(bl);
  bl.height *= raise;
  bl.stemH *= raise;
#endif
#ifdef REAL_GRASS_SHAPE
  /* RL2.1 CP2.1 (docs/realism/R2_grass.md): a blade bends over under its own
   * weight (arch) and a share of them lie across (lodge). Every draw is per
   * BLADE (\`aBlade\`, not the fan slot) so a blade's three fans always lodge
   * TOGETHER - a per-fan hash would split one blade across two directions.
   * The lodge yaw is the blade's own hash, never the wind or face frame: a
   * shared frame is a comb. OFF values (uArch = 0, uLodge.x = 0) make every
   * term here exactly 0 and leave live byte-identical by arithmetic. */
  /* ONE hash call, four independent draws out of its vec4 (grassHash's whole
   * point). Three separate calls were the first version and cost 0.8 ms at c1,
   * over the brief's 0.3 ms bar; the four values are unchanged in meaning. */
  // .x arch, .y lodge test, .z lodge degrees, .w lodge yaw - salt 21 and the .y test
  // are the CPU twin's (world/scatter/grassBlade.ts bladeOf), keep them in step.
  vec4 shape = grassHash(iIdx, aBlade, 21.0);
  float lodged = step(1.0 - uLodge.x, shape.y);
  float arch = mix(uArch.x, uArch.y, shape.x) *
               mix(1.0 - uArch.z, 1.0 + uArch.z, bl.lenFrac);
  bl.arch = mix(arch, uArch.y, lodged); // a lodged blade follows the ground
  bl.lodgeYaw = shape.w * TAU;
  bl.lodgeRad = lodged * radians(mix(uLodge.y, uLodge.z, shape.z));
  bl.height *= mix(1.0, uLodge.w, lodged);
  bl.stemH *= mix(1.0, uLodge.w, lodged);
#endif
}
`,Ee=`/* grass/bladeLod.glsl - row-snap blade LOD (\`?gLod=1\`): screen-budget segment LOD.

   A 7-row curved blade drawn 8 px tall wastes 6 of its segments; the rasterizer
   pays a vertex + triangle per row no pixel can resolve. This snaps the vertex's
   \`up\` to a uniform lattice of nSeg levels, nSeg = projected blade height / 2 px
   (never a triangle edge below ~2 px), clamped to [1, 7] - the far end collapses
   the blade to a single quad, the same shape ROWS_FLAT already draws, but by
   projected size instead of tier index.

   No pops: nSeg is CONTINUOUS (no rounding), so the lattice levels slide as the
   blade nears or leaves; and the snap is blended by w over [60, 90] px so above
   90 px the blade keeps its exact rows (the golden image is untouched near the
   camera). Density drop stays the vKeep dissolve - this file only changes the
   per-blade segment count, never the blade count.

   Inputs: \`up\` (position.y, 0 root .. 1 tip .. 1.25 tip-overshoot row) and the
   projected blade height in pixels. Output: the snapped \`up\`.
   Invariants: the tip-overshoot row (up > 1) never moves (the tip height is the
   silhouette); body rows snap both ways but clamp at 1.0, so two rows landing on
   one level form a zero-area quad the rasterizer drops.
   How to change safely: keep nSeg continuous - rounding it re-introduces the pop
   line the blend exists to remove. Keep the tip row fixed or tips jitter. */

#ifdef G_LOD
/** Pixels of projected blade height one triangle edge is allowed to cover. */
const float G_LOD_PX_PER_SEG = 2.0;
/** len(ROWS_CURVE) - the blade's own row count is the ceiling. */
const float G_LOD_MAX_SEG = 7.0;
/** Above this projected height the blade keeps every row (identity). */
const float G_LOD_NEAR_PX = 60.0;

float bladeLodNSeg(float pxHeight) {
  return clamp(pxHeight / G_LOD_PX_PER_SEG, 1.0, G_LOD_MAX_SEG);
}

/** Snap \`up\` to the nSeg lattice, blended to identity for near blades. */
float bladeLodUp(float up, float pxHeight) {
  float nSeg = bladeLodNSeg(pxHeight);
  float q = min(floor(up * nSeg + 0.5) / nSeg, 1.0);
  q = up > 1.0 ? up : q; // the tip-overshoot row is the silhouette: never move it
  float w = 1.0 - smoothstep(G_LOD_NEAR_PX, G_LOD_NEAR_PX * 1.5, pxHeight);
  return mix(up, q, w);
}
#endif
`,De=`/* grass/bladeMoss.glsl - stage 2: how a GRASS blade reacts to the moss under it.
 *
 * The moss mat is painted by the ground shader with lib/moss.glsl; this stage
 * calls the SAME mossBias + mask maths at the blade root, so blades and the
 * painted mat cannot disagree about where moss is.
 * Reads: bl.xz, bl.isTussock, bl.k.w; uField (r = moisture, g = canopy).
 * Writes: bl.stubW   0..1 - inside a cushion a blade is a short upright stub
 *         bl.mossMask 0..1 - the fine paint mask (darkens the blade colour)
 * Returns false for a tussock culled by the mask (thinnest at the cushion core,
 *   none at its frayed edge - grass thins gradually, no hard plate).
 * Never runs for the MOSS kind: its domes ARE the moss.
 * Inputs are world-position only (viewZ = 0, no camera term), so stub state can
 *   never change as the player walks.
 * Cost note: the fine mask needs one more noise octave, and it can only fire
 *   when gfbm + 1.8 * bias > 0.46, so open meadow skips it.
 * How to change safely: any change to the mask maths must be made in
 *   lib/moss.glsl (mossMaskAt) at the same time; this is a hand-inlined copy
 *   that shares the warp + fbm between the coarse and fine fields. */

/** Moss bias at the blade root from the baked field (canopy + moisture). The
 * rock and wet-hollow terms of the ground's bias are absent here; both only
 * shrink the bias, so this cull is at most slightly wider than the mat. */
float bladeMossBias(vec2 xz) {
  vec2 fld = texture(uField, xz * uFieldInv + 0.5).rg;
  // proxies: forest floor = canopied AND damp; hollow = open AND damp
  float open = 1.0 - smoothstep(0.15, 0.45, fld.g);
  return mossBias(fld.r, 0.0,
    open * smoothstep(0.6, 0.85, fld.r),
    open, smoothstep(0.4, 0.8, fld.g) * smoothstep(0.5, 0.8, fld.r));
}

bool bladeMossField(inout Blade bl) {
  /* Single exit: the GLSL->TSL rewrite mis-nests an early \`return false\` inside
   * the outer \`if\` and drops the trailing \`return true\` into the same branch,
   * which culled every non-moss blade on WebGPU. \`keep\` is identical in both. */
  bool keep = true;
#ifndef MOSS
  float bias = bladeMossBias(bl.xz);
  vec2 warp = (vec2(grassClump(bl.xz / 8.0), grassClump(bl.xz / 8.0 + 41.3)) - 0.5) * 3.0;
  vec2 wp = bl.xz + warp;
  float fbm = (grassClump(wp / 2.5) + 0.5 * grassClump(wp * (2.7 / 2.5) + 13.1)) / 1.5;
  // the stub rides the COARSE cushion field: the fine mask can flip across one
  // 10 cm blade step, the coarse band dissolves the stub ring over ~0.5 m
  bl.stubW = smoothstep(0.1, 0.75, smoothstep(0.6, 0.95, fbm + bias));
  if (fbm + 1.8 * bias > 0.46) {
    float pf = (fbm + 0.8 * grassClump(wp / 1.3)) / 1.8;
    float band = 1.0 - smoothstep(0.10, 0.35, abs(pf + bias - 0.70));
    pf += (grassClump((wp) / 0.3) - 0.5) * 0.18 * band;
    bl.mossMask = smoothstep(0.55, 0.85, pf + bias);
    if (bl.isTussock > 0.5 && bl.k.w < bl.mossMask * 0.85) keep = false;
  }
#endif
  return keep;
}
`,Oe=`/* grass/bladePlace.glsl - stage 1: where a slot's blade stands, and whether it
 * is drawn at this distance.
 *
 * Reads: attributes aBlade/aFan (+ iIdx/iOriginXZ/iQuality, or NEAR's aWrapO),
 *   uniforms in bladeUniforms.glsl "placement".
 * Writes: bl.h/g/k, xz, cell, isTussock, d, nearFanGrow, share, rank.
 * Returns false when the blade is rejected (the caller leaves gl_Position
 *   outside the clip volume, so a rejected blade costs no fragments).
 * CPU twin: \`bladeOf\` in src/world/scatter/grass.ts (same order, same hashes).
 * Debug: \`?dbg=\` population views in grass.frag.glsl.
 * How to change safely: the rank test must stay a pure function of (slot, d),
 *   so a tier is a PREFIX of one sequence and thins in place. */

/** Root position of this slot: R2 point + jitter in its patch, or the NEAR
 * lattice point wrapped into the camera window. */
vec2 bladeRootXZ(Blade bl) {
#ifdef NEAR
  // The fixed-world lattice point wrapped into the camera's window (CPU twin
  // nearWrap.ts): planted, never riding with the camera, and it only wraps at
  // the window edge, past the end of the fade.
  return uWinMin + mod(aWrapO - uWinMin, vec2(uW)) + (bl.h.xy - 0.5) * uJitterM;
#else
  // R2 with a per-patch offset: a lattice would draw the same cell centres in
  // every patch, which reads as rows and as the 8 m patch grid.
  vec2 off = grassHash(iIdx, 0.0, 5.0).xy;
  vec2 r2 = fract(off + (aBlade + 0.5) * vec2(R2_X, R2_Z));
  vec2 local = fract(r2 + (bl.h.xy - 0.5) * (0.6 / sqrt(uBladesNear))) * uPatchM;
  return iOriginXZ + local;
#endif
}

#ifdef HABITAT_CLUMP
/** The tuft's outline, concentric square -> disk. A blade sits at angle th and
 * radius r in cell units; the SQUARE cell's boundary radius in that direction is
 * 0.5/max(|cos th|,|sin th|) and the inscribed disk's is 0.5, and uClumpRound
 * mixes the two. The point is then pushed back to the disk's 0.5, so at round=1
 * the corners draw in and a block becomes a clump of the same area, and the whole
 * sward stops reading as a checkerboard. uClumpShape.xy put x sine lobes (y of
 * them, phase from the cell) on that radius, so the edge is a plant, not a coin. */
vec2 bladeClumpRound(vec2 q, vec2 cell) {
  float r = length(q);
  if (r <= 1.0e-4) return q;
  vec2 dir = q / r;
  float rad = mix(0.5 / max(abs(dir.x), abs(dir.y)), 0.5, uClumpRound);
  rad *= 1.0 + uClumpShape.x * sin(uClumpShape.y * atan(dir.y, dir.x) + hash12(cell + 7.7));
  return dir * min(r, rad) * (0.5 / max(rad, 1.0e-3));
}

/** Where the sward gives out. The shipped rule is a coin flip PER CELL, and a coin
 * flip on a SQUARE cell cuts square holes on a grid; with a field cell named the
 * cut is taken at the BLADE, so the bare ground's edge is the fbm's own contour -
 * a patch of ground, never a square. */
bool bladeClumpEmpty(vec2 cell, vec2 xz) {
  if (uClumpShape.z <= 0.0) return hash12(cell + 37.13) < uClumpEmpty;
  return fbm2(xz / uClumpShape.z) < uClumpShape.w;
}
#endif

/** Clumping: a uTussockShare of the slots are tussocks, pulled toward the
 * jittered centre of their clump cell; empty cells reject their tussocks. The
 * cell is world-aligned (not patch-aligned), so clumps cross patch lines. */
bool bladeClump(inout Blade bl) {
  float pop = grassHash(iIdx, aBlade, 8.17).w;
  // clump zones: tufts thick in some places, plain carpet in others (uClumpZone)
  float zone = smoothstep(0.25, 0.75, grassRotNoise(bl.xz, uClumpZone.x, 61.7));
  bl.isTussock = step(pop, uTussockShare * mix(uClumpZone.y, uClumpZone.z, zone));
  bl.cell = floor(bl.xz / uClumpCellM);
  /* Single exit: the GLSL->TSL rewrite nests a trailing \`return true\` INSIDE
   * the outer \`if (isTussock > 0.5)\`, so every non-tussock blade reads false
   * and is culled on WebGPU (clumps with bare gaps, 65% of the sward gone).
   * \`keep\` is identical in GLSL and TSL; \`else if\` keeps the empty-cell reject
   * mutually exclusive with the pull. */
  bool keep = true;
  if (bl.isTussock > 0.5) {
#ifdef HABITAT_CLUMP
    vec2 cA = hash22(bl.cell);
    vec2 centre = (bl.cell + 0.5 + (cA - 0.5) * uClumpJitter) * uClumpCellM;
    if (bladeClumpEmpty(bl.cell, bl.xz)) {
      keep = false;
    } else if (uClumpPull > 0.0) {
      float size = mix(uClumpSize.x, uClumpSize.y, hash12(bl.cell + 13.31));
      vec2 off = bl.xz - centre;
      if (uClumpRound > 0.0) off = bladeClumpRound(off / uClumpCellM, bl.cell) * uClumpCellM;
      bl.xz = centre + off * (1.0 - uClumpPull) * size;
    }
#else
    if (hash12(bl.cell + 37.13) < uClumpEmpty) {
      keep = false;
    } else if (uClumpPull > 0.0) {
      vec2 cA = hash22(bl.cell);
      float size = mix(uClumpSize.x, uClumpSize.y, hash12(bl.cell + 13.31));
      vec2 centre = (bl.cell + 0.5 + (cA - 0.5) * uClumpJitter) * uClumpCellM;
      bl.xz = centre + (bl.xz - centre) * (1.0 - uClumpPull) * size;
    }
#endif
  }
  return keep;
}

/** NEAR lattice only: past the density knee, fans 1-2 dissolve per slot and
 * fan over [r0, r0 + 1.5 m], growing out of the sward instead of popping. */
bool bladeNearFanKeep(inout Blade bl) {
#ifdef NEAR
  if (bl.d > uFarM) return false; // window corners lie outside the far fade
  if (aFan > 0.5) {
    vec4 f4 = grassHash(iIdx, aBlade, 4.71);
    float fKeep = aFan < 1.5 ? f4.x : f4.y;
    float fCut = smoothstep(bladeR0M(), bladeR0M() + 1.5, bl.d);
    if (fKeep < fCut) return false;
    bl.nearFanGrow = smoothstep(fCut, fCut + 0.15, fKeep);
  }
#endif
  return true;
}

/** Stage 1 entry: hashes, root position, clumping, distance share.
 * share(d) = iQuality * clamp((r0/d)^2, uRankSMin, 1) (CPU twin:
 * grassLayout.ts); a slot survives iff its rank in the R2 sequence is below it. */
bool bladePlace(inout Blade bl) {
  bl.h = grassHash(iIdx, aBlade, 1.0);
  bl.g = grassHash(iIdx, aBlade, 2.0);
  bl.k = grassHash(iIdx, aBlade, 3.0);
  bl.xz = bladeRootXZ(bl);
  if (!bladeClump(bl)) return false;
  bl.d = distance(bl.xz, uCamXZ);
  if (!bladeNearFanKeep(bl)) return false;
  /* CP2.5c: the formula moved to lib/bladeCover.glsl so the ground can stand in for the
   * blades with the SAME fade. max(share, uRankSMin) is the old clamp verbatim:
   * bladeShareAt is exactly 1 inside r0 and (r0/d)^2 < 1 outside it, so the clamp to 1
   * was already a no-op. uBladeCover.x is set next to uRankSMin in grassSystem.ts. */
  bl.share = iQuality * max(bladeShareAt(bl.d), uRankSMin);
  bl.rank = (aBlade + 0.5) / uBladesNear;
  bool kept = bl.rank <= bl.share;
#ifdef REAL_CARDS
  /* RP4 (planner 08:45): the clump-card hand-over is DELETED - no 2D crossed-quad
   * grass faraway. The blades are never cut for a card; they run whole to their own
   * farM and the aerial/reveal fades below carry them out (dithered, no pop). The
   * REAL_CARDS define stays: it also gates the ground shell/floor real terms and uAir. */
  /* FIX.1 (planner 04:15, the user's aer1 plate): above AIR_FADE_V1.farM of ground
   * nothing here is geometry. The share shrinks, so blades drop out in RANK order -
   * the same thinning bladeShareAt() already does with distance, so the fade adds no
   * new pop and no new hash. \`kept &&\` is load-bearing: without it this would hand
   * back the slots the card cut just took. uAir is exactly 0 at eye level, which is
   * what leaves every walking plate (c1/h1/f1/m1/tt1) untouched. */
  if (kept && uAir > 0.0) {
    kept = bl.rank <= bl.share * (1.0 - uAir);
  }
#endif
  /* RL2.9c (config/grass/reveal.ts): the arrival ramp. A patch's instance record is
   * written the first rebuild after it passes the draw tests, so without this the
   * whole patch is at full strength in that one frame - the pop the detector counts
   * (real 12-16 screen regions on the c1 walk vs live's 3, and NO kill arm - CARDS,
   * MINPX, STANDIN, AIR, PLUME, SWARD - took the count to live's, so the owner is
   * the arrival itself, not a feature riding on it). The ramp multiplies the
   * patch's SHARE and the rank gate is re-tested, so a half-revealed patch draws
   * exactly the blades a patch of that share draws: the same R2 rank order the
   * distance fade already uses, so no new hash and no new dither. \`kept &&\` is
   * load-bearing, as with uAir: it must not hand back the slots the card cut just
   * took. uGrassRevealS is 0 on a live page and under \`?rk=REVEAL\`, so live skips
   * the multiply (and x 1.0 is exact anyway) and its plates stay bit-identical; the
   * NEAR lattice pins iBirth = -1000, which is 1 on the first compare. */
  if (kept && uGrassRevealS > 0.0) {
    kept = bl.rank <= bl.share * grassReveal(iBirth);
  }
  return kept;
}
`,ke=`/* grass/bladeReveal.glsl - the arrival ramp for a streamed grass patch (RL2.9c).
 *
 * Why: the patch stream writes an instance record when a patch first passes the
 * draw tests, i.e. mid-walk, and the rebuild only happens every \`rebuildDistM\`
 * metres. Without a ramp the whole patch is at full strength in the first frame
 * that carries it - the pop the detector measures as a screen region whose grass
 * pixels jump and hold (docs/realism/R2_FIX.md RL2.9c). This is the grass twin of
 * lib/vegReveal.glsl (rock/shrub/tree on the shared cell stream), kept separate
 * because that chunk OWNS the \`uTime\` declaration and the blade program declares
 * its own in grass/bladeUniforms.glsl - a second declaration in one program is a
 * compile error. Same law, same clock (U.uTime), same keep-gate multiply.
 *
 * Inputs: uTime (seconds since boot, from grass/bladeUniforms.glsl),
 *         uGrassRevealS (window seconds, 0 = off; config/grass/reveal.ts),
 *         iBirth (per-instance attribute: the uTime second this patch started
 *         drawing; grassPatchCache stamps it, grassTierDraw carries it).
 * Output: grassReveal(birth) - 1 solid, 0 not yet. Space: none (time only).
 * Invariants: the caller multiplies this into the patch's SHARE and re-tests
 *         \`rank <= share * ramp\`, so a half-revealed patch draws exactly the
 *         blades a patch of that share would draw - the same rank order the
 *         distance fade already uses, so the ramp adds no new dither pattern and
 *         no new hash. uGrassRevealS = 0 (live, \`?rk=REVEAL\`) returns 1 and the
 *         caller skips the multiply entirely, which is what keeps live bit-exact.
 * How to change safely: the attribute is written by writeRecord (I_BIRTH);
 *         change REC, the offsets and the attribute list there together. */
#ifndef STRAND_BLADE_REVEAL_GLSL
#define STRAND_BLADE_REVEAL_GLSL

/** 1 = fully arrived, 0 = not yet. Patches that landed long ago (every
 * settled frame) short-circuit to 1 on the first compare.
 * \`birth <= 0\` means "no arrival": the bake records, the NEAR lattice, and any
 * geometry drawn with this material that carries no iBirth attribute (an
 * unbound attribute reads 0) all take it - a boot-time bake must never see a
 * half-revealed field.
 * Tried and dropped: a per-patch PHASE (hash(iIdx) * uGrassRevealS added to the
 * start), so a rebuild's whole ring would not ramp in unison. It measured
 * 19/12 pop regions against this plain ramp's 12/12 - inside the detector's own
 * run-to-run spread (12-16 on the SAME build), so it buys nothing and costs a
 * hash; the ring is not what the c1 detector sees. */
float grassReveal(const in float birth) {
  if (uGrassRevealS <= 0.0 || birth <= 0.0) return 1.0;
  return smoothstep(birth, birth + uGrassRevealS, uTime);
}
#endif
`,Ae=`/* grass/bladeShadow.glsl - the sward in the sun's shadow (RL1 CP1.6,
 * docs/realism/R1_light_shadow.md). Purpose: one lookup PER BLADE, at its root, written to a
 * varying and multiplied into the key in bladeFragLight - the spec's "no grass in the shadow
 * map, grass receives at the root", so a blade never pays a fragment-side fetch and the sward
 * cannot acne against itself.
 * Inputs: the placed Blade (needs \`groundY\` and the ground normal \`gN\`, both written by
 * bladeGround) and the sun. Outputs: \`vRootShade\`, only declared under REAL_SHADOW.
 * Invariants: compiled only under \`REAL_SHADOW\` and not \`KILL_REAL_SHADOW\`, so a live program
 * carries no varying and no fetch; \`uKeyDir\` is declared BEFORE lib/shadow.glsl because that
 * chunk's body reads it and the grass vertex stage never includes lib/vegLight.glsl; the bias
 * slide follows the GROUND normal - the surface the caster occluded - not the blade's own,
 * which faces the camera. How to change safely: include this after bladeState.glsl (it takes
 * the Blade type) and after bladeGround has run; do not move the lookup to the fragment stage
 * without re-measuring \`r:grass\`, which is the whole reason it is per-blade. */
// The same guard as the write in grass.vert.glsl and the multiply in bladeFragLight.glsl:
// the varying is declared, written and read under one condition or the program will not link.
// \`?rk=vegshadow\` switches the vegetation receive off and leaves the terrain shadow and the
// passes running - the arm that says what the sward receive costs (CP1.6).
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW) && !defined(KILL_REAL_VEGSHADOW)
uniform vec3 uKeyDir;
#include "lib/shadow.glsl"
varying float vRootShade;

/** The sun's shadow at this blade's root: 1 = lit, 0 = under a stone or a flower. */
float bladeRootShade(const Blade bl) {
  vec3 rootW = vec3(bl.xz.x, bl.groundY, bl.xz.y);
  return sunShadowAt(rootW, bl.gN, -(viewMatrix * vec4(rootW, 1.0)).z, SHADOW_VEG_PCF);
}
#endif
`,je=`/* grass/bladeSheen.glsl - CP2.5 (docs/realism/R2_grass.md CP2.5): the TIP sheen.
 * Purpose: one specular lobe that lives on the top of a blade. The blade's own \`uSpecular\`
 * lobe (bladeFragLight.glsl) covers the whole card at shininess 22; the sward still read
 * flat at the top because p98 - the brightest 2 % of the near box, i.e. the lit tips - sat
 * under the SHADING s13 window while p2 and p50 were being pushed down by CP1.7's cavity.
 * This is the term that answers the tips without touching exposure: the cavity darkens the
 * interior, transmission lights the back, this catches the eye's side of the top third.
 *
 * Uniforms: uSheen (from grass.frag.glsl, \`grass.light\`: GRASS_LIGHT_OFF = (0, 1)) =
 *   (gain, Blinn exponent). gain 0 returns black, which is the live arm and an exact
 *   identity add, so \`?rk=SWARD\` is a one-query A/B of this term with the rest of the group.
 * In: key the shaded key light (canopy- AND shadow-dimmed: a blade in shade gets no sheen,
 *   because \`key\` already carries \`vSun\` and the cascade shade), n the CAMERA-FLIPPED
 *   geometric normal, hv the sun/view half-vector, up 0 at root 1 at tip.
 * Out: the light to ADD (linear).
 * How to change safely:
 *   - \`n\` is flipped on purpose. A highlight has to exist on the side the eye is on;
 *     transmission is about the SUN and keeps the geometric normal (bladeBacklight.glsl).
 *   - keep the exponent ABOVE the blade's own 22. Two lobes at the same width are one
 *     broader glare, which is the flat grey this term exists to break.
 *   - keep the \`up\` gate. A sheen on the root is a sheen in the dark interior: it lifts p50
 *     (the body of the sward) and destroys the depth CP1.7 bought.
 *   - the MOSS cushion never gets it, and that decision lives HERE, not at the call site
 *     (bladeFragLight.glsl is at the 70-line function cap). A cushion is a domed surface
 *     with a real normal and already carries \`uSpecular\`; a tip sheen on it is a highlight
 *     on the wrong geometry. This chunk is compiled through grass.frag.glsl's variant list
 *     (tools/glsl_check.mjs), which carries both \`MOSS\` and \`G_SHADE\`, so neither branch of
 *     this file can go uncompiled. */
uniform vec2 uSheen; // (gain, Blinn exponent); x = 0 is the live arm

vec3 bladeTipSheen(vec3 key, vec3 n, vec3 hv, float up) {
#ifdef MOSS
  return vec3(0.0);
#else
  if (uSheen.x <= 0.0) return vec3(0.0);
  // Same warm-white bias the blade's own lobe uses, so the two read as one material.
  return key * uSheen.x * pow(max(dot(n, hv), 0.0), uSheen.y) * up * vec3(1.0, 0.98, 0.92);
#endif
}
`,Me=`#ifndef STRAND_BLADE_SKY_AO_GLSL
#define STRAND_BLADE_SKY_AO_GLSL
/* grass/bladeSkyAo.glsl - CP1.9s (ADOPT_PETALWAKE section C): how much of the sky a
 * blade's ROOT sees. The eight skyline tangents of the CP1.8 bake say how much of the
 * sky dome a hollow or the foot of a slope loses, and a sward is lit mostly by that
 * dome - so the term is worth having. It is a texture pair, so it is fetched ONCE PER
 * BLADE in grass.vert, the way CP1.6 carries the root's shadow, and never per fragment.
 * Outputs: \`vSkyAo\`, a multiplier for the blade's hemisphere ambient ONLY.
 * Invariants: exactly 1.0 in live mode, under ?rk=HORIZON, and before the bake runs
 * (uHorizon.w = 0), so the frame is the pre-CP1.9s frame; the key, the transmission lobe
 * and the sheen never see it. The guard here, the write in grass.vert.glsl and the use
 * in grass/bladeFragLight.glsl stay in step. The declaration is deliberately UNGUARDED
 * (so the two stages cannot drift apart across a kill): under a kill or before the bake
 * the writer returns the constant 1.0, the compiler drops the dead varying, and the
 * live program is the pre-CP1.9s program. */
varying float vSkyAo;
#endif
`,Ne=`/* grass/bladeSpecGroup.glsl - the blade's TRANSMISSION + SHEEN group: three lobes that
 * are ONE material decision (a highlight on a blade), so they are compiled, killed and
 * priced together.
 *   - grass/bladeBacklight.glsl: the sun THROUGH a thin blade,
 *   - the blade's own Blinn lobe (\`uSpecular\`, shininess 22 - a waxy tube, not a mirror),
 *   - grass/bladeSheen.glsl: the CP2.5 tip sheen.
 * Why one function: \`?rk=SPEC\` (debug/kills.ts \`REAL_KILLS\`, armed as \`REAL_SPEC\` by
 * render/grass/grassMaterial.ts) compiles all three out for the HF bisect
 * (tools/hf_box.py). The sparkle is a per-pixel event on a sub-pixel blade, so pricing the
 * three apart would only split one symptom into three.
 * Three arms, one branch each:
 *   KILL_REAL_SPEC -> nothing at all (the bisect arm);
 *   REAL_SPEC      -> the lobes, faded by the blade's footprint (bladeFootprint.glsl): a
 *      Blinn highlight on a blade narrower than ~2 px is a per-pixel coin flip, and a
 *      blade that small reflects its whole width as ONE value, so the lobe rides the
 *      footprint down. Transmission keeps every lumen - a broad wrap, not a lobe, and it
 *      is what stops a backlit sward going flat grey;
 *   neither (live) -> the pre-fade lines, so a live page keeps its own program.
 * In: key the shaded key light (canopy- and shadow-dimmed), albedo, nGeom the UNFLIPPED
 *   geometric normal (transmission cares which way the sheet faces the SUN), n the
 *   CAMERA-FLIPPED normal (a highlight exists on the side the eye is on), viewDir, up.
 * Out: the light to ADD (linear).
 * How to change safely: keep the branch order - the kill must beat the arm, or \`?rk=SPEC\`
 * would render the faded arm instead of nothing. Keep the live branch free of any fade
 * multiply, and re-run the live golden if you touch it. */
vec3 bladeSpecGroup(vec3 key, vec3 albedo, vec3 nGeom, vec3 n, vec3 viewDir, float up) {
  vec3 hv = normalize(uKeyDir + viewDir);
#if defined(KILL_REAL_SPEC)
  return vec3(0.0); // \`?rk=SPEC\`: no transmission, no lobes
#elif !defined(REAL_SPEC)
  vec3 add = bladeBacklight(key, albedo, nGeom, viewDir, up);
  add += key * pow(max(dot(n, hv), 0.0), 22.0) * uSpecular * vec3(1.0, 0.98, 0.92);
  add += bladeTipSheen(key, n, hv, up);
  return add;
#else
  float lobeFade = bladeLobeFade();
  vec3 add = bladeBacklight(key, albedo, nGeom, viewDir, up);
  add += key * pow(max(dot(n, hv), 0.0), 22.0) * uSpecular * vec3(1.0, 0.98, 0.92) * lobeFade;
  add += bladeTipSheen(key, n, hv, up) * lobeFade;
  return add;
#endif
}
`,Pe=`/* grass/bladeState.glsl - the per-blade state every grass stage reads and writes.
 *
 * The vertex shader is a pipeline of stages (see grass.vert.glsl main()). Each
 * stage takes \`inout Blade bl\` and fills the fields listed as its outputs here,
 * so a field has exactly one writer and "where does X come from" has one answer.
 *
 * Field          written by            meaning
 * h, g, k        bladePlace            hash streams (salts 1, 2, 3):
 *                                        h = jitter.xy, height draw, width draw
 *                                        g = yaw, sway phase, droop draw, carpet height draw
 *                                        k = curl, straw draw, density draw, spare (hue/cross/moss cull)
 * fh             bladeFormFlags        per-FAN-blade hash: yaw jitter, height jitter, splay, hue
 * xz             bladePlace            world XZ of the blade's root, metres
 * d              bladePlace            distance root -> camera XZ, metres
 * cell           bladePlace            the clump cell (floor(xz / uClumpCellM))
 * isTussock      bladePlace            1 = clumped tussock blade, 0 = base carpet blade
 * share, rank    bladePlace            distance share and this slot's rank in it
 * nearFanGrow    bladePlace            NEAR lattice: fan 1/2 grow-in weight (1 elsewhere)
 * stubW          bladeMossField        0..1 how far this blade is a short moss stub
 * mossMask       bladeMossField        0..1 the fine moss paint mask at the root
 * groundY, gN    bladeGround           ground height (m) and unit normal at the root
 * atlasA, atlasB bladeGround           patch atlas samples (A: cut heights + grass
 *                                        density, B: ground albedo + moss density)
 * isLeaf, isSeed bladeFormFlags        this fan blade is a leaf / a seed stem
 * fanSel         bladeFormFlags        one-hot fan 0/1/2 selector
 * shortKind      bladeFades            1 for the short-range kinds (edge shrink, no dither)
 * linT           bladeFades            0 = curved tier-0 shape, 1 = straight far quad
 * height         bladeBaseHeight ..    blade height, metres (several stages scale it)
 * stemH          bladeStem ..          fan 0's stem height: a leaf is rooted on it
 * macro          bladeStem/Dryness     groundMacro(xz): the ground's colour field
 * dryRaw, dryT   bladeDryness          world dryness, and its capped value
 * straggler      bladeDryness          0..1 random dead-blade draw
 * straw          bladeDryness          0/1 this blade is straw-coloured
 * soil           bladeDryness          the floor colour under the blade (linear)
 * leafRootFrac,
 * leafRoot, lean bladeLeafFrame        leaf root (fraction / metres up the stem), lean (rad)
 * width          bladeWidth            half-width at the root, metres
 */

struct Blade {
  vec4 h;
  vec4 g;
  vec4 k;
  vec4 fh;
  vec2 xz;
  float d;
  vec2 cell;
  float isTussock;
  float share;
  float rank;
  float nearFanGrow;
  float stubW;
  float mossMask;
  float groundY;
  vec3 gN;
  vec4 atlasA;
  vec4 atlasB;
  float isLeaf;
  float isSeed;
  vec3 fanSel;
  float shortKind;
  float linT;
  float height;
  float stemH;
  vec4 macro;
  float dryRaw;
  float dryT;
  float straggler;
  float straw;
  vec3 soil;
  float leafRootFrac;
  float leafRoot;
  float lean;
  float width;
  float dens; // the patch density this slot's draw passed (sward-shade in-sward AO)
  float arch;     // CP2.1 R2: tip drop as a fraction of the blade's OWN length
  float lodgeYaw; // CP2.1 R2: a lodged blade's own yaw - never the wind's
  float lodgeRad; // CP2.1 R2: lean of a lodged blade from vertical, radians
  float lenFrac;  // CP2.1 R2: the height draw, kept so the arch bias costs no second pow
  /** CP2.2d: cos(bl.lean), cached where lean is born (bladeLeafFrame). The rise
   * rate needs it in TWO stages per vertex (bladeRiseY and bladeNormal), so the
   * per-vertex \`cos\` was paid twice for every blade in the field. */
  float cosLean;
};

/** The per-blade wind/facing frame (bladeFrame), shared by every vertex. */
struct BladeFrame {
  vec2 face0;    // the blade's fixed world facing: every DISPLACEMENT uses this
  vec2 face;     // the WIDTH axis: face0 turned 90 deg, yawed toward the viewer
  vec3 right;    // width axis (face as a 3D vector)
  vec3 side;     // in-plane perpendicular (moss dome depth)
  vec3 bendDir;  // wind bend direction (wind + a quarter of the face)
  float sway;    // wind lean + flutter, radians-ish gain on the height
  float curl;    // static curl, fraction of the height
  /** CP2.2d: the direction the CP2.1 arch pushes the tip toward, computed ONCE
   * here because both consumers get \`fr\`: bladeVertex (the position) and
   * bladeNormal (the light). It was a normalize + a cos + a sin at each of them,
   * i.e. twice per vertex on ~1 M blade vertices (RL2.2b2: the c1 millisecond).
   * Only written and read under REAL_GRASS_SHAPE. */
  vec2 archDir;
};

/** A zeroed blade: every field has a defined value before its stage runs. */
Blade bladeZero() {
  return Blade(vec4(0.0), vec4(0.0), vec4(0.0), vec4(0.0), vec2(0.0), 0.0, vec2(0.0),
               0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, vec3(0.0, 1.0, 0.0), vec4(0.0),
               vec4(0.0), 0.0, 0.0, vec3(0.0), 0.0, 0.0, 0.0, 0.0, vec4(0.0), 0.0,
               0.0, 0.0, 0.0, vec3(0.0), 0.0, 0.0, 0.0, 0.0, 0.0,
               0.0, 0.0, 0.0, 0.0, 0.0);
}
`,Fe=`/* bladeTrail.glsl - stage: the walked path takes the blade away (F1,
 * planner 05:58, docs/R_REVISE_0600.md).
 *
 * Why a stage and not the density grid: the grids answer one question per TEXEL
 * (nearTile, 0.375 m, bilinear) or per PATCH CORNER (grassPatch), and a bilinear
 * field of patch-size cells can never draw a 1 m path - the blades between the
 * samples kept standing on the strip the player walks on. The trail is analytic
 * and already on the GPU for the ground, so the blade asks it directly at its own
 * root. The CPU grid kill stays: it is a cost saver, not the look.
 *
 * Reads: bl.xz (the root, world metres) and bl.height. Writes: bl.height, so the
 * stage takes Blade \`inout\` like every other stage - by value the ramp is computed
 * and thrown away, and only the reject lands, which is a bare line down a strip
 * that should be bare across.
 *
 * It runs AFTER the fades and the near boost for the same reason: a blade the path
 * took must not be re-inflated by anything downstream.
 * Returns false exactly where the kill is 0, and main() then leaves the blade
 * outside the clip volume like every other rejected stage - no fragments, no
 * draw cost, and no half-blade standing where the ground says bare.
 * Identity with the lab off: uTrailCount 0 makes trailBladeMul return exactly 1,
 * so the shipped sward is bit-for-bit the sward it always grew.
 * How to change safely: this runs AFTER the fades and the near boost, so nothing
 * downstream re-inflates a blade the path took; the width the kill uses is the
 * same uTrailHalf table the dirt and the CPU scatter read. */
bool bladeTrailKill(inout Blade bl) {
  float mul = trailBladeMul(bl.xz, 0.5);
  if (mul <= 0.0) return false;
  bl.height *= mul;
  return true;
}
`,Ie=`/* grass/bladeUniforms.glsl - every uniform the grass vertex stages read.
 *
 * One declaration per uniform, grouped by the stage that reads it. Values come
 * from src/config/grass.ts through src/render/grass/grassMaterial.ts
 * (kindUniforms); src/render/materials/shaderUniforms.test.ts fails if a name
 * here is missing there (an unset uniform reads 0).
 * Wind (uWindDir/uWindSpeed/uGust/uTime) is declared at the end; cut blend
 * (uCuts), macro field (uMacro, uDryRamp) and moss (lib/moss.glsl) uniforms
 * are declared by their own lib chunks. */

// ---- placement (bladePlace) ----
uniform float uBladesNear;    // tier-0 slot count: sets the R2 jitter scale and the rank
uniform float uPatchM;        // patch edge, metres
uniform vec2 uCamXZ;          // camera XZ this frame (distance + cut blend)
uniform float uFarM;          // this kind's draw distance, metres
// CP2.5c: uRankR0 became uBladeCover.x (lib/bladeCover.glsl), which the ground reads too.
uniform float uRankSMin;      // share floor of the (r0/d)^2 curve
uniform float uTussockShare;  // fraction of slots that are clumped tussocks
uniform float uClumpCellM;    // clump cell edge, metres
uniform float uClumpPull;     // 0..1 how far a tussock moves to its cell centre
uniform float uClumpJitter;   // cell-centre jitter, fraction of the cell
uniform float uClumpEmpty;    // fraction of clump cells with no tussocks
uniform vec2 uClumpSize;      // per-clump spread multiplier range
uniform float uClumpRound;    // 0 = the square cell, 1 = its inscribed disk
uniform vec4 uClumpShape;     // lobe amp, lobe count, bare-field cell m, bare cut

// ---- ground and density (bladeGround) ----
uniform sampler2D uAtlasA;    // 9x9 RGBA16F per patch: rgb = cut heights - iBaseY, a = grass density
uniform sampler2D uAtlasB;    // 9x9 RGBA16F per patch: rgb = ground albedo, a = moss density
uniform vec2 uAtlasScale;     // 1 / atlas size in texels
uniform float uGridN;         // samples per patch edge (9)
uniform float uMinY;          // lowest ground Y that may carry this kind (sea + margin)
uniform float uMinNy;         // lowest ground normal .y (cos of the max slope)
uniform float uDensityScale;  // GUI density multiplier
uniform float uFieldScaleM;   // density/height drift field cell, metres
uniform sampler2D uField;     // baked world field: r = moisture, g = canopy
uniform float uFieldInv;      // 1 / uField's world size
uniform float uCanopyShade;   // sward shade: how deep the canopy over the root sinks the key
uniform vec2 uFieldDens;      // drift field density share range
uniform float uCarpetDensFloor; // min density share kept by the carpet
uniform float uKind;          // 0 = grass blades (atlas A), 1 = moss domes (atlas B)

// ---- height (bladeBaseHeight .. bladeFinalHeight) ----
uniform vec2 uHeightRange;    // tussock blade height range, metres
uniform float uHeightExp;     // height hash exponent (> 1 biases short)
uniform float uHeightExpFar;  // CP2.2c R2: the kind's own exponent, what the far
                              // field uses past uFan3Fade (identity when unarmed)
uniform vec2 uFieldHeight;    // drift field height multiplier range
uniform vec2 uMoistHeight;    // moisture -> height range, from uField.r; (1,1) = off
uniform vec2 uCarpetHeight;   // carpet height multiplier range
uniform vec2 uClumpHeight;    // per-clump tussock height multiplier range
uniform vec3 uTuftHeights;    // height scale of fan 0 / 1 / 2
// tuft fans (\`?gTuft=K\`, docs/G6_GRASS_POC.md): stem blades per tuft. Only
// declared under the define - the flags-off program is byte-identical to today.
#ifdef G_TUFT
uniform float uTuftFans;      // K: stem fans per slot (the leaf is fan K)
#endif
uniform float uWidthBoostMax; // cap on the sparse-field survivor boost
uniform float uSparseHeightGain; // 0..1 how much of that boost goes to height
uniform float uFadeM;         // edge fade length, metres
uniform vec2 uFormLin;        // d window (m) where the curved shape turns into the far quad
uniform vec2 uFan2Fade;       // d window (m) where fan 2 shrinks out before its tier drops it
uniform vec2 uFan3Fade;       // d window (m) where the 4th fan (moss dome corner) shrinks out
uniform vec2 uClumpRange;     // 2-scale clump field height multiplier range
uniform float uTallStemShare; // fraction of slots that are tall poke-through stems
uniform float uTallStemGain;  // their height multiplier
uniform float uHeightCeil;    // tallest plant allowed, metres
uniform float uSeedStemShare; // fraction of tufts whose fan 0 is a seed stem
uniform float uSeedStemHeight; // seed stem height multiplier
uniform vec2 uLeafLength;     // leaf length, fraction of the stem
uniform sampler2D uForbMask;  // short-sward mask around flowers (1x1 zero = off)
uniform vec3 uForbMaskWin;    // mask window (originX, originZ, sizeM)
uniform float uForbTuck;    // grass height multiplier inside the rosette mask

// ---- rock skirt (docs/G13_HABITAT.md 4 H4b): the ring at a stone ----
uniform sampler2D uSkirtMask; // ring window around stones (1x1 zero = off)
uniform vec3 uSkirtWin;       // window (originX, originZ, sizeM)
uniform float uSkirtRaise;    // EXTRA height at full ring weight (0 = off)
uniform float uSkirtTuck;     // height taken OFF at the stone's foot (0 = off)
uniform float uSkirtLean;     // R2b: tip lean (rad) against the stone at full foot weight
uniform float uSkirtShade;      // R2e: the stone's occlusion ON the blade (0 = off)

// ---- width (bladeWidth) ----
uniform vec2 uWidthRange;     // tussock blade width range, metres
uniform vec2 uCarpetWidth;    // carpet blade width range, metres
uniform float uMinPxWidth;    // screen-space width floor, pixels
uniform float uMinPxScale;    // scale on that floor, all kinds (config/perfLook.ts)
uniform float uRoundScale;    // scale on the across-blade normal roll (config/perfLook.ts)
uniform float uPxPerMetre;    // pixels a 1 m object spans at 1 m depth
uniform float uSeedStemWidth; // seed stem width multiplier
uniform float uLeafWidth;     // leaf width multiplier
uniform float uWidthTallFromM; // height (m) where tall blades start to narrow
uniform float uWidthTallScale; // width multiplier at 2x that height

// ---- leaf frame (bladeLeafFrame) ----
uniform vec2 uLeafRootFrac;   // leaf root, fraction of the stem height
uniform vec2 uLeafLeanDeg;    // leaf lean out of vertical, degrees

// ---- facing and wind (bladeFrame) ----
uniform float uFaceYawBlend;  // 0..1 yaw of edge-on blades toward the viewer
uniform float uSwayRate;      // flutter, rad/s
uniform float uLeanPerMps;    // wind lean per m/s of wind
uniform float uGustLean;      // extra lean from the gust field
uniform float uPhaseJitter;   // per-blade flutter phase spread
uniform float uCurl;          // static curl, fraction of the height

// ---- vertex geometry (bladeVertex) ----
uniform float uTuftR;         // tuft blade root offset from the slot centre, metres
uniform float uTaper;         // width fraction left at the tip (linear part)
uniform float uTipTaperFrom;  // \`up\` where the width collapses to a point
uniform vec2 uDroopRange;     // tip droop, fraction of the height
uniform vec3 uArch;           // CP2.1 R2: (min, max) tip drop as a fraction of length, + long-blade bias
uniform vec4 uLodge;          // CP2.1 R2: (share, degMin, degMax, length x) of blades lying across
uniform vec4 uWidthProf;      // CP2.2 R2: (bellyAt, rootK, tipFrom, tipK) of the width profile
uniform vec2 uCarpetBend;     // carpet tip reach, fraction of the height
uniform float uClumpLean;     // per-clump static lean at the tip, radians
uniform float uCrossShare;    // fraction of tussock blades with a crossing lean
uniform vec2 uCrossLeanDeg;   // that lean, degrees out of vertical
uniform float uLeafDroop;     // leaf tip drop, fraction of the leaf length
uniform float uGroundNormalMix; // how far the blade normal goes to the ground normal
uniform float uMossGrainScale;  // 1 / moss grain tile, 1/m

// ---- colour (bladeColour) ----
uniform vec3 uLushColour;     // green blade body, linear
uniform vec3 uStrawColour;    // dry blade, linear
uniform vec3 uTipColour;      // lush blade tip (two-tone), linear
uniform float uDryMix;        // fraction of random dead stragglers
uniform float uDryFieldMax;   // cap on the field-driven dryness
uniform float uDryYellowTint; // how far dryness tints green blades toward straw
uniform float uMossHollowDark; // wet-hollow / moss albedo multiplier (same as the ground)
uniform float uClumpHue;      // per-clump hue swing
uniform float uHueCurvGain;   // patch curvature (1/m) -> +-1 hue swing
uniform float uTuftRootDark;  // tussock root value floor
uniform float uCarpetRootDark; // carpet root value floor
uniform float uSeedTipFrom;   // \`up\` where a seed stem turns straw
uniform vec2 uDryTip;         // dry-tip band (pale fraction of the blade, per-blade spread); shipped (0.25, 0.07) = the old 0.68..0.82 band
uniform float uTonePatchM;    // habitat tone-patch wavelength (m); 0 = off (docs/G13_HABITAT.md 4 H3)
uniform vec4 uToneWarp;       // (warp of the lattice in cells, feather field scale, feather gain, straw strength); grass.ts
uniform vec3 uToneStraw;      // linear colour a dry sward turns toward; (1,1,1) = off
uniform float uGroundPull;    // share of the soil colour in the final blade colour
uniform float uSoilTint;      // how far the soil goes from the scan albedo to meadowBase
uniform float uColourGain;    // this kind's palette gain (moss runs brighter)
// ---- blade look arms (config/grass/bladeDetail.ts) ----
uniform vec2 uSpread;         // (lightness, hue) multipliers on the per-blade swing; (1,1) = off
uniform float uKink;          // sideways mid-height arc of the blade axis, metres; 0 = off

#ifdef NEAR
// ---- NEAR lattice program: a camera window over a fixed world lattice ----
uniform vec2 uWinMin;         // window west/north corner, world XZ
uniform float uW;             // window edge, metres
uniform float uJitterM;       // lattice jitter half-range, metres
uniform sampler2D uNearTile;  // RGBA16F: r = height - uTileBaseY, gb = normal xz, a = density
uniform vec2 uTileOrigin;     // tile west/north corner, world XZ
uniform vec2 uTileUvPerM;     // 1 / tile size, world metres -> uv
uniform float uTileBaseY;     // tile centre height, metres
uniform vec2 uTileHalf;       // half a texel in uv (bilinear centre offset)
#endif

#ifdef REAL_CARDS
// CP2.9a hand-over: uCardCut = (startM, fullM, endM - endFadeM, endM) while the
// atlas is live, (0,0,0,0) until it is (a failed or skipped bake leaves blades
// whole); uBakeYawK is the BAKE's per-blade yaw randomiser, 0 on the live page.
uniform vec4 uCardCut;
uniform float uBakeYawK;
uniform vec2 uClumpAtlasCfg; // zero until the atlas is live: the cut's kill switch
// R2 FIX.1 (config/grass/air.ts): the aerial fade, 0 at eye level, 1 above 30 m of
// ground. One object in U (shared/airFade.ts is its only writer); \`?rk=AIR\` pins 0.
uniform float uAir;
#endif
uniform vec2 uWindDir;
uniform float uWindSpeed;
uniform float uGust;
uniform float uTime;
// R2 RL2.9c (config/grass/reveal.ts): the arrival window for a patch that just
// streamed in. 0 = off - what a live page and \`?rk=REVEAL\` get, so live is bit-exact.
uniform float uGrassRevealS;

// 12-27 clump zones + plant groups (grassTypes clumpZone / patchVar).
uniform vec3 uClumpZone;       // scaleM, share mul lo, share mul hi
uniform float uClumpLight;     // per-tuft lightness swing (tussocks only)
uniform vec4 uPatchVar;        // scaleM, light swing, height swing, hue swing
/** Smooth 0..1 noise of ~scaleM on a domain rotated 37 deg, so the value-noise
 * lattice never lines up with the world axes (no rows). CPU twin: rotNoise in
 * world/scatter/grassBlade.ts. */
float grassRotNoise(vec2 xz, float scaleM, float seed) {
  vec2 q = xz / max(scaleM, 0.05);
  return grassClump(vec2(q.x * 0.8 - q.y * 0.6, q.x * 0.6 + q.y * 0.8) + seed);
}
`,Le=`/* grass/bladeVein.glsl - the lengthwise ridges (arm \`?gVein=1\`,
 * config/grass/bladeDetail.ts). A few furrows run the length of the blade, so
 * the surface turns across its width in a fine ripple. The tilt rides an fwidth
 * fade: once a ridge pair is under two pixels the whole term goes, or it moires
 * across the sward.
 *
 * Uniforms: uVein (from grass.frag.glsl) = (ridges across the full width,
 *   normal tilt); tilt 0 is the arm off, and the early return keeps the off arm
 *   out of the pixel cost and bit-identical to the unperturbed normal.
 * Varyings: vAcross -1..1 across the width, vRound the unit vector the normal
 *   tilts along (both from bladeVertex).
 * In/out: nGeom the rounded geometric normal in, the perturbed normal (length 1)
 *   out - the caller keeps owning the camera-side flip.
 * How to change safely: keep the off arm a literal identity return, or \`?gVein=0\`
 *   stops being the A/B off; keep the fwidth fade, or the ridges alias. */
vec3 bladeVeinNormal(vec3 nGeom) {
  if (uVein.y <= 0.0) return nGeom;
  float across = abs(vAcross);
  float ripple = cos(across * uVein.x * 3.1415927); // 1 on a crest, -1 in a furrow
  float resolves = 1.0 - clamp(fwidth(across) * uVein.x * 2.0, 0.0, 1.0);
  return normalize(nGeom + vRound * (ripple * uVein.y * resolves));
}
`,Re=`/* grass/bladeVertex.glsl - stage 8: this vertex's world position on the blade.
 *
 * The blade mesh gives each vertex position = (side -1..1, up 0..1.25, depth);
 * the curved tiers have several rows (grassLayout.ts rowsForTier: ROWS_CURVE),
 * the far tiers one quad (ROWS_FLAT).
 * Shape terms, applied in this order (each is one function below):
 *   root point + tuft offset          bladeRootPoint
 *   width x taper, wind bend          bladeBodyOffset
 *   splay, clump lean, carpet bend, droop   bladeTuftOffsets   (grass only)
 *   cone clamp (tip stays above ~51 deg)    bladeConeClamp     (tussocks only)
 *   rise, leaf reach, crossing lean, leaf droop  bladeRise
 * Row-shape terms (q2/q3/q4/bShape) have straight twins: at linT = 1 every row
 * lies on the line the far tier's 2-row quad draws, so the tier swap is invisible.
 * A leaf's \`up\` restarts at 0 but it sits leafRootFrac up its stem, so every
 * bend term uses the STEM's up (upB) and height (bendH): the leaf continues the
 * stem's curve through the joint instead of showing an elbow.
 * How to change safely: the cone clamp is ONE rigid factor from the tip's
 *   closed-form reach. A per-vertex clamp bends the polyline where it engages,
 *   which draws a mid-blade elbow. */

/* arm \`?gNear=1\`: edge-on width boost (config/grass/nearBoost.ts edgeWidthK).
 * OFF is 0 -> the branch never runs and the width math is byte-identical. */
uniform float uEdgeWidthK;

struct BladeRow {
  float up;     // this vertex's own up (0 root .. 1 tip, 1.25 on the tip row)
  float upB;    // the stem's up along a leaf (== up for a blade)
  float bendH;  // the height the stem terms use (a leaf's stem, a blade's own)
  float q2;     // up^2 (or up at linT 1)
  float q3;
  float q4;
  float bShape; // wind bend profile
  float width;  // this row's half-width before the taper: a leaf is 0 for its
                // first 2 cm (it lives inside the stem sheath, so the two
                // never show as an L)
};

BladeRow bladeRow(Blade bl, float up) {
  BladeRow r;
  r.up = up;
  r.upB = mix(up, bl.leafRootFrac + up * (1.0 - bl.leafRootFrac), bl.isLeaf);
  r.bendH = mix(bl.height, bl.stemH, bl.isLeaf);
  r.q2 = mix(r.upB * r.upB, r.upB, bl.linT);
  r.q3 = mix(r.upB * r.upB * r.upB, r.upB, bl.linT);
  r.q4 = mix(r.upB * r.upB * r.upB * r.upB, r.upB, bl.linT);
  r.bShape = mix(pow(max(r.upB - 0.15, 0.0) / 0.85, 1.6), r.upB, bl.linT);
  r.width = bl.width * mix(1.0, smoothstep(0.0, 0.02, up * bl.height), bl.isLeaf);
  return r;
}

/** The ground point, then the tuft footprint at the BASE only (a leaf starts
 * on the stem axis). The slot point stays the sampling point, so all fans of a
 * slot answer the same ground and thinning tests. */
vec3 bladeRootPoint(Blade bl, BladeFrame fr) {
  vec3 p = vec3(bl.xz.x, bl.groundY + 0.004, bl.xz.y);
  p.xz += fr.face0 * uTuftR * (1.0 - bl.isLeaf);
  return p;
}

/** Width with taper (linear to uTaper, then to a point from uTipTaperFrom),
 * moss ring-corner lumps, the wind bend, and the \`?gNear\` edge-on boost:
 * how square the width axis sits to the line from the camera to this blade,
 * clamped to uEdgeWidthK, divides the width, so a grazing blade thickens instead
 * of rasterizing as a sub-pixel dotted hairline (the worm-cam streaks). It reads
 * the camera POSITION, never its rotation: turning the view must not resize a
 * blade. Inside 1 m the line to the blade swings too fast to use, so the boost
 * fades out there (no shimmer at the feet). */
void bladeBodyOffset(Blade bl, BladeFrame fr, BladeRow r, inout vec3 p) {
  float width = r.width;
  if (uEdgeWidthK > 0.0) {
    vec2 toCam = cameraPosition.xz - bl.xz;
    float camLen = max(length(toCam), 1e-4);
    float square = abs(fr.right.x * toCam.y - fr.right.z * toCam.x) / camLen;
    width /= max(mix(1.0, square, smoothstep(0.3, 1.0, camLen)), uEdgeWidthK);
  }
#ifdef MOSS
  // lumps, not cones: every ring corner gets its own radius +-15 %
  float lump = 1.0 + (grassHash(iIdx, aBlade * 12.0 + aFan, 9.71).x - 0.5) * 0.3;
#else
  float lump = 1.0;
#endif
  float taper =
      mix(mix(1.0, uTaper, min(r.up, 1.0)) * (1.0 - smoothstep(uTipTaperFrom, 1.0, r.up)),
          1.0 - min(r.up, 1.0), bl.linT);
#ifdef REAL_GRASS_SHAPE
  /* RL2.2 CP2.2: the belly profile - narrow at the root, widest at uWidthProf.x,
   * pinched to a point from uWidthProf.z. It MULTIPLIES the taper above, which
   * stays the ceiling: a real blade is never fatter than a live one, so the hard
   * look limits (uBladeMax) and the screen floor keep meaning what they mean.
   * profEps is a guard, not a tunable: the OFF arm is (0, 1, 1, 0) and both
   * smoothsteps would divide by a zero-width range; with rootK 1 and tipK 0 the
   * factor is exactly 1.0 whatever the ramps return. */
  const float profEps = 0.001;
  float belly = smoothstep(0.0, max(uWidthProf.x, profEps), r.up);
  float pinch = smoothstep(min(uWidthProf.z, 1.0 - profEps), 1.0, r.up);
  taper *= mix(uWidthProf.y, 1.0, belly) * (1.0 - pinch * uWidthProf.w);
#endif
  /* X10SEA_R3 R2: the TIP taper drives the last rows to a point, and a row under
   * ~1 px rasterizes as a dotted hairline - the user's "dithered dots on the tip"
   * (a fragment shader cannot fix it: where the triangle misses every MSAA sample
   * there is no fragment at all). Floor the ROW width at half the root's
   * screen-space floor (bladeWidth.glsl's uMinPxWidth, 1.5 px full width) and let
   * the tip fade end the blade by ALPHA instead - \`vKeep\`/uTipFade, which
   * alpha-to-coverage resolves on WebGPU. */
  taper = max(taper, min(1.0,
      uMinPxWidth * uMinPxScale * 0.5 * max(bl.d, 0.1)
      / max(width * lump * uPxPerMetre, 1e-6)));
  p += fr.right * (position.x * width * lump * taper);
  p += fr.side * (position.z * width * lump * taper);
  p += fr.bendDir * ((fr.sway + fr.curl) * r.bendH * r.bShape);
}

/** Grass only: each fan splays out from the tuft centre, tussocks lean per
 * clump, carpet blades bend outward over the gaps (up^2, so the arc spreads
 * over the upper half instead of folding in the last segment), and every
 * blade droops under its own weight. Moss stubs (stubW) stand upright. */
void bladeTuftOffsets(Blade bl, BladeFrame fr, BladeRow r, inout vec3 p) {
#ifndef MOSS
  float splayC = (0.04 + 0.14 * bl.fh.z) * r.bendH;
  p.xz += fr.face0 * (splayC * r.q2);
  p.y -= splayC * 0.35 * r.q3;
  p.xz += (hash22(bl.cell + 53.7) - 0.5) * uClumpLean * r.bendH * r.q2 * bl.isTussock;
  float carpetBend = mix(uCarpetBend.x, uCarpetBend.y, bl.h.x) * r.bendH * (1.0 - bl.stubW);
  p.xz += fr.face0 * carpetBend * r.q2 * (1.0 - bl.isTussock);
  p.y -= carpetBend * 0.5 * r.q4 * (1.0 - bl.isTussock);
  float u1 = min(r.upB, 1.0);
  float droop = mix(uDroopRange.x, uDroopRange.y, bl.g.z) * r.bendH * mix(u1 * u1, u1, bl.linT) *
      (1.0 - bl.stubW);
  p.y -= droop;
#endif
}

/** Tussocks: scale every row's horizontal offset by the SAME factor so
 * the tip's reach stays within 0.8 x its rise (tip never below ~51 deg). The
 * tip reach is evaluated in closed form at upB = 1.
 * Twin of the forb clamp: inside the \`?gNear\` taper the GRASS gets the same
 * looser 1.3 x rise (~37 deg floor) - a drooped flat blade seen from the worm
 * cam is a sub-pixel tapered wire that rasterizes as a dotted hairline (the
 * streaks). The gate is the near-arm uniform
 * pair (uEdgeWidthK > 0 AND distance inside the taper), continuous in d, so
 * flags-off takes the false branch: byte-identical. */
void bladeConeClamp(Blade bl, BladeFrame fr, BladeRow r, inout vec3 p) {
#ifndef MOSS
  float grassGate = step(1e-4, uEdgeWidthK) * (1.0 - smoothstep(uNearBoost.z, uNearBoost.w, bl.d));
  if (bl.isTussock > 0.5 || grassGate > 0.0) {
    vec2 capRoot = bl.xz + fr.face0 * uTuftR;
    float splayTip = (0.04 + 0.14 * bl.fh.z) * r.bendH;
    float bendTip = (fr.sway + fr.curl) * r.bendH;
    vec2 clumpTip = (hash22(bl.cell + 53.7) - 0.5) * uClumpLean * r.bendH;
    vec2 tipOff = fr.face0 * splayTip + fr.bendDir.xz * bendTip + clumpTip;
    float droopTip = mix(uDroopRange.x, uDroopRange.y, bl.g.z) * r.bendH * (1.0 - bl.stubW);
    float riseTip = bl.leafRoot + mix(bl.stemH, bl.height * bl.cosLean, 1.0) -
        abs(bendTip) * 0.3 - splayTip * 0.35 - droopTip;
    float limTip = max(mix(0.8, 1.3, grassGate) * max(riseTip, 0.0), r.width);
    float kc = pow(1.0 + pow(length(tipOff) / max(limTip, 1e-5), 3.0), -1.0 / 3.0);
    p.xz = capRoot + (p.xz - capRoot) * kc;
  }
#endif
}

/** The rise rate d(y)/dt of the blade axis at row fraction \`up\`. Pulled out of
 * bladeRiseY for CP2.2b so the shading normal and the rise cannot drift apart -
 * the normal needs the tangent of the same curve the position comes from.
 * CP2.2d: \`bl.cosLean\` is the cached cosine (bladeLeafFrame), so the two callers
 * of this - the rise and the normal - no longer each pay a \`cos\` per vertex. */
float bladeRiseSlope(Blade bl, float up) {
  return mix(mix(bl.stemH, bl.height * bl.cosLean, smoothstep(0.0, 0.45, up)),
             bl.height * bl.cosLean, bl.linT);
}

/** The vertical rise, computed BEFORE the clamp (it must not see the clamp's
 * input) and added after it. A leaf's rise rate goes from its stem's speed to
 * its lean line over the first 45 % (no crease at the joint). */
float bladeRiseY(Blade bl, BladeFrame fr, BladeRow r) {
  float riseSlope = bladeRiseSlope(bl, r.up);
  return bl.leafRoot + riseSlope * r.up -
      abs((fr.sway + fr.curl) * r.bendH) * 0.3 * mix(r.bShape * r.up * r.up, r.up, bl.linT);
}

/** After the clamp: a leaf curves out of its stem (quadratic reach, C1 at the
 * root), a uCrossShare of tussock blades lean at uCrossLeanDeg so fans cross
 * their neighbours (added after the clamp on purpose: it is an intentional lean,
 * the clamp only stops accidental near-flat straw), and a leaf droops. */
void bladeLeanAfterClamp(Blade bl, BladeFrame fr, BladeRow r, inout vec3 p) {
  p.xz += fr.face0 * (bl.height * mix(r.up, r.up * r.up, bl.isLeaf) * sin(bl.lean));
  float crossW = step(1.0 - uCrossShare, bl.k.w) * bl.isTussock;
  float crossAng = crossW * radians(mix(uCrossLeanDeg.x, uCrossLeanDeg.y, fract(bl.k.w * 7.13)));
  p.xz += fr.face0 * (r.bendH * sin(crossAng) * r.up);
  p.y -= r.bendH * (1.0 - cos(crossAng)) * r.up;
  p.y -= bl.isLeaf * uLeafDroop * bl.height * r.up * r.up;
  /* A kink (arm \`?gKink=1\`): a blade's axis is not a straight line. sin(up*pi)
   * is zero at root and tip, so the arc attaches C0-continuous at both ends,
   * and the reach is per blade from its own cell hash. It runs AFTER the cone
   * clamp on purpose - like the crossing lean, it is an intentional bend, and
   * the clamp exists to stop accidental near-flat straw. */
  if (uKink > 0.0) {
    float arc = sin(min(r.upB, 1.0) * 3.1415927) * (hash12(bl.cell + 7.7) - 0.5);
    p.xz += fr.bendDir.xz * (arc * uKink * r.bendH);
  }
#ifdef REAL_GRASS_SHAPE
  /* RL2.1 CP2.1 arch: a parabola whose tip hangs \`bl.arch\` of the length below
   * the top, along the blade's own bend direction, so the sward arches WITH the
   * wind. The 0.5 lift keeps the curve near the blade's length (a bigger lift
   * makes the sward read shorter than it is). */
  float arch = bl.arch;
  /* RL2.1b (planner 05:30, user: "90% of the grass lies down the same way"): the arch
   * follows the blade's OWN hashed yaw (bl.lodgeYaw, drawn for every blade), with a
   * quarter of the wind's bend mixed in so a breeze still leans the sward a little.
   * fr.bendDir alone is one direction for the whole field - a comb.
   * CP2.2d: the vector itself is built once in bladeFrame (fr.archDir) because
   * bladeNormal needs the identical value; this stage no longer pays the
   * normalize/cos/sin a second time. */
  vec2 archDir = fr.archDir;
  p.xz += archDir * (arch * bl.height * r.up * r.up);
  p.y -= 0.5 * arch * bl.height * r.up * r.up;
  /* RL2.1 CP2.1 lodge: a rigid rotation of the blade about its ROOT into its own
   * hashed yaw - sin/cos of the same angle, so the tip stays exactly one blade
   * length from the root. It runs after the cone clamp on purpose: like the
   * crossing lean above it is an intentional lie-down, not accidental straw. */
  float lr = bl.lodgeRad;
  p.xz += vec2(cos(bl.lodgeYaw), sin(bl.lodgeYaw)) * (sin(lr) * r.bendH * r.up);
  p.y -= r.bendH * (1.0 - cos(lr)) * r.up;
#endif
}

/** Stage 8 entry: the world position of this vertex. */
vec3 bladeVertex(Blade bl, BladeFrame fr, BladeRow r) {
  vec3 p = bladeRootPoint(bl, fr);
  bladeBodyOffset(bl, fr, r, p);
  bladeTuftOffsets(bl, fr, r, p);
  float riseY = bladeRiseY(bl, fr, r);
  bladeConeClamp(bl, fr, r, p);
  p.y += riseY;
  bladeLeanAfterClamp(bl, fr, r, p);
  return p;
}
`,ze=`/* grass/bladeWidth.glsl - stage 6: the leaf's frame on its stem, and the
 * blade's width.
 *
 * Writes: bl.leafRootFrac, bl.leafRoot (m), bl.lean (rad) - all 0 for a blade;
 *         bl.width - HALF-width at the root, metres.
 * Width chain, in order (each step is one named config key):
 *   population width (carpet uCarpetWidth / tussock uWidthRange)
 *   -> hard look limits uBladeMax (max width, max width:length) - perfLook.ts
 *   -> screen-space floor uMinPxWidth (a sub-pixel blade shimmers)
 *   -> sparse-field survivor boost (min(uWidthBoostMax, 1/sqrt(share)))
 *   -> seed stem, leaf multipliers
 *   -> tall blades narrow (uWidthTallFromM .. 2x, down to uWidthTallScale)
 * How to change safely: the floor must stay before the bend (bladeVertex), or a
 *   leaning blade's base tears off. */

/* arm \`?gNear=1\`: the near-band boost (config/grass/nearBoost.ts). uNearBoost =
 * (heightK, widthK, taperNearM, taperFarM); OFF is (1,1,0,1) -> every mix below
 * is the identity. The boost is a function of CAMERA distance, not patch data:
 * a blade grows smoothly as you approach (no tier pop), hashes never move,
 * and blades past the taper cost the same as in the flags-off build. */
uniform vec4 uNearBoost;

float nearBoostH(float dM) {
  return mix(uNearBoost.x, 1.0, smoothstep(uNearBoost.z, uNearBoost.w, dM));
}
/* The two hard look limits (config/perfLook.ts, \`?gMaxW\`/\`?gMaxR\`):
 * uBladeMax = (maxWidthM, widthPerLength) where widthPerLength is 1/N for a
 * 1:N cap, both in FULL-width units, 0 = off (identity). Length is the blade's
 * final length (bl.height, already carrying every height scale). Applied to the
 * population width AND again after the multipliers, because the sparse-survivor
 * boost and the near boost widen: no wide short blade survives either way. The
 * screen-space floor below is deliberately outside the limits - it is a shimmer
 * guard, not a look choice, and its own worst on-screen ratio is measured
 * separately (docs/G8_PERF.md). */
uniform vec2 uBladeMax;

float bladeMaxCap(float w, float lengthM) {
  if (uBladeMax.x > 0.0) w = min(w, uBladeMax.x * 0.5);
  if (uBladeMax.y > 0.0) w = min(w, uBladeMax.y * max(lengthM, 0.0) * 0.5);
  return w;
}

void bladeLeafFrame(inout Blade bl) {
  bl.leafRootFrac = mix(uLeafRootFrac.x, uLeafRootFrac.y, bl.fh.y);
  bl.leafRoot = bl.isLeaf * bl.leafRootFrac * bl.stemH;
  bl.lean = bl.isLeaf * radians(mix(uLeafLeanDeg.x, uLeafLeanDeg.y, bl.fh.w));
  /* CP2.2d: the rise rate is read by two stages per vertex (bladeRiseY for the
   * position, bladeNormal for the tangent), so cache the cosine where lean is
   * born. Unconditional: the OFF arm reads the same rise rate, and cos is exact,
   * so no pixel moves. */
  bl.cosLean = cos(bl.lean);
}

void bladeWidth(inout Blade bl) {
  float w = mix(mix(uCarpetWidth.x, uCarpetWidth.y, bl.h.w),
                mix(uWidthRange.x, uWidthRange.y, bl.h.w), bl.isTussock) * 0.5;
  w = bladeMaxCap(w, bl.height);
  w = max(w, uMinPxWidth * uMinPxScale * max(bl.d, 0.1) / max(uPxPerMetre, 1e-3));
  w *= min(uWidthBoostMax, inversesqrt(max(bl.share, 0.01)));
  w *= mix(1.0, uSeedStemWidth, bl.isSeed);
  /* (12-13) no extra thinning for straw/straggler blades: the 0.6x made the long
   * pale strands the user calls 'very thin and very long'. Dry colour stays. */
  w *= mix(1.0, uLeafWidth, bl.isLeaf);
  w *= mix(1.0, uWidthTallScale, smoothstep(uWidthTallFromM, 2.0 * uWidthTallFromM, bl.height));
  /* arm \`?gNear=1\`: the width twin of the height boost (nearBoostH above). */
  w *= mix(uNearBoost.y, 1.0, smoothstep(uNearBoost.z, uNearBoost.w, bl.d));
  w = bladeMaxCap(w, bl.height);
  bl.width = w;
}
`,D=`/* grass.frag.glsl - shade a blade (or moss tuft) so it belongs to the
 * ground it grew out of: the albedo IS that ground's own colour, and the key,
 * ambient, wetness, cloud shade and aerial perspective are the same terms
 * shaders/terrain.frag.glsl and shaders/scatter.frag.glsl compute at the same
 * world point.
 * Spaces: world for lighting and fog, view depth for fog; vUp is blade-local
 *   (0 at the root, 1 at the tip, 1.25 at the point).
 * Inputs (varyings, from grass.vert.glsl):
 *   vWorld/vNormal world position and shading normal (blended toward the patch's
 *              ground normal in the vertex; flipped to the camera side here since
 *              the ribbon is DoubleSide - see the note at the shading block)
 *   vColour    the blade's own linear albedo: the plant palette (config/grass.ts
 *              lush/straw, mixed by the GROUND's macro dry field) x the macro
 *              brightness swing x a per-blade jitter, pulled toward the ground's
 *              own albedo under the blade. Computed in the vertex shader, because
 *              the palette is per blade, not per pixel.
 *   vViewZ     view depth for the fog
 *   vKeep      1 = solid, <1 = screen-door dissolve near the draw edge
 * Uniforms:
 *   uRootShade/uTipShade float albedo multipliers at the root and the tip
 *   uMidribGain/uBladeEdge float across-width fold: centre gain, edge shade
 *   uRootAo    float ambient occlusion at the root (the contact shadow)
 *   uTranslucency float back-lit glow strength at the tip
 *   (the straw/green choice and the ground pull happen in the vertex shader: the
 *    palette is per blade, and reading the macro field per pixel would make one
 *    blade two colours)
 * plus the shared key/sky/fog/cloud/rain bundle the lib chunks declare.
 * Outputs: linear HDR, fogged, then tone-mapped and encoded by the renderer's
 *   chunks, exactly like the terrain and the rocks.
 * Invariants:
 *   - the blade has NO albedo texture. Its colour is the ground's own mean
 *     albedo fetched per patch, so a field cannot be a different green from the
 *     soil under it, which is the failure mode of every stock grass shader.
 *   - the root is both darker in albedo and more occluded: the dark alone reads
 *     as dirt, the AO alone reads as a shadow map, and together they read as
 *     ground coming through the field (the PV-b gate is "the ground texture is
 *     mostly hidden within 20 m", i.e. the ground must still be *implied*).
 *   - the dissolve is a screen-door discard on a 4x4 ordered dither, decided
 *     before any lighting: blades are opaque, unsorted, depth-writing, so an
 *     alpha blend would need sorting and would brighten the fog behind them.
 *   - no specular on moss (uTranslucency/uWet are the only sheen): a shiny
 *     tuft reads as plastic.
 * How to change safely: the key and the aerial perspective are the shared
 *   chunks \`vegKeyLight\`/\`vegAtmosphere\` (lib/vegLight.glsl, lib/atmosFog.glsl)
 *   - materials disagreeing about the sun is the "vegetation from another
 *   game" artifact, so a lighting change lands in the chunk, not here.
 * Pipeline: dissolve -> bladeFragDebug -> bladeFragAlbedo -> bladeFragLight ->
 *   vegAtmosphere; the stages are grass/bladeFrag*.glsl, symptom map in
 *   docs/CODEMAP.md. */
#include "lib/vegFrag.glsl"

uniform float uRootShade;
uniform float uTipShade;
uniform float uMidribGain; // albedo gain on the blade's centre line
uniform float uFoldScale; // how much of the across-blade shading applies (config/perfLook.ts)
uniform float uBladeEdge; // albedo shade at |vAcross| = 1 (the fold)
/* The crease: (halfWidth, dark, minPx) - the dark core on the blade axis and
 * the blade screen width below which it is dropped (config/grass/bladeDetail.ts,
 * mask in grass/bladeCrease.glsl). (0,0,0) = the arm off. */
uniform vec3 uCrease;
/* The backlight lobe: (exponent, gain, tipShare) - how tight the sun-facing
 * lobe is, how much albedo an edge-on blade transmits, and how much of that is
 * tip-weighted (config/grass/bladeDetail.ts). gain 0 = the arm off. */
uniform vec3 uBack;
/* The veins: (ridges across the full width, normal tilt) - the fine lengthwise
 * furrows that tilt the shading normal across the blade, dropped when their
 * pitch aliases. tilt 0 = the arm off. */
uniform vec2 uVein;
/* The hairline rule: (px, fade) - the screen width at or below which a blade
 * counts as a hairline, and how far it trades its screen-door dots for solid
 * coverage at reduced tone (config/grass/bladeDetail.ts). fade 0 = the arm off. */
uniform vec2 uHair;
uniform float uRootAo;
/* RL1.7 CP1.7: the ambient up-bias \`k\` in \`normalize(n + (0,k,0))\` (grass/bladeFragLight).
 * It was the literal 1.5 until the sward's interior needed to move it without touching the
 * tips; live reads GRASS_V1.bladeAmbientUp, which IS 1.5, so the live field is unchanged. */
uniform float uAmbUp;
uniform float uTranslucency;
/* low specular sheen, Blinn at roughness ~0.6 - a
 * blade is a waxy tube, not a mirror. 0 for moss (a shiny tuft is plastic). */
uniform float uSpecular;
#ifdef G_SHADE
uniform float uDensDark; // sward shade: in-sward AO floor at full cover density
#endif
/* The soft tip: the last band of \`up\` dissolves on the
 * same 4x4 dither as the far edge, so a blade tip (and a moss crown) ends in noise
 * instead of a straight cut - the macro shot's "wall of pale blades with hard
 * silhouette edges". Blades are opaque and depth-writing, so this is the only soft
 * edge available without sorting; (from, to) in \`up\`, from config/grass.ts. */
uniform vec2 uTipFade;
/* isolation views (shared bag; terrain.frag declares the same). */
uniform int uDebugView;

varying float vUp;
varying vec3 vColour;
#ifdef G_SHADE
varying float vSun;  // canopy shade at the blade's root (sward shade)
varying float vDens; // patch grass density feeding the in-sward AO
#endif
/* the blade population draw, for view ?dbg=52. */
varying float vStraw;
/* signed across-width coordinate and the blade's rounding direction
 * (0 for moss). \`n = normalize(vNormal + vRound * vAcross)\` tilts the face
 * normal toward +-the blade's own width at the edges, so each flat card has a
 * LIT and a DARK side - the hard-ribbon complaint. */
varying float vAcross;
/** RL2.13e: the blade's own coin, from grass.vert.glsl (the keep rule below). */
varying float vCoin;
varying vec3 vRound;
/* Stages (one per file, like grass.vert.glsl): the moss grain, the crease mask,
 * the isolation views, the albedo, and the lighting. Order matters:
 * bladeFragAlbedo calls bladeMossGrain and bladeCreaseMask, bladeFragDebug
 * reports that same mask, and every stage reads the varyings declared above. */
#include "grass/bladeFragMoss.glsl"
#include "grass/bladeCrease.glsl"
#include "grass/bladeFootprint.glsl" // RL2.13: the projected blade width, read by the albedo and the lobes
#include "grass/bladeFragDebug.glsl"
#include "grass/bladeFragAlbedo.glsl"
#include "grass/bladeVein.glsl"
#include "grass/bladeBacklight.glsl"
#include "grass/bladeSheen.glsl" // CP2.5: the tip sheen (declared before bladeFragLight calls it)
#include "grass/bladeSpecGroup.glsl" // the transmission + sheen group, one define (RL2.13)
#include "grass/bladeFragLight.glsl"

void main() {
#ifdef KILL_ALLFRAG
  // cost-probe arm (debug/kills.ts \`?gk=ALLFRAG\`): solid colour before the
  // dissolve - the blade fragment's floor. Absent define: identical program.
  gl_FragColor = vec4(0.1, 0.3, 0.1, 1.0); return;
#endif
  // The dissolve first: a pixel that is not drawn must not pay for lighting. One
  // dither carries both fades - the far edge (vKeep) and the soft tip (uTipFade) -
  // because a second discard test would just be the same threshold twice.
  float keep = vKeep * (1.0 - smoothstep(uTipFade.x, uTipFade.y, vUp));
  /* A hairline blade (arm \`?gHair=1\`): once the card is a pixel or less wide its
   * own coverage is already fractional, so the screen-door dissolve stops being
   * an anti-alias and becomes a row of dots. Such a blade draws solid and trades
   * the dots for tone instead - a continuous line, dimmed by the share of the
   * pixel it misses. fwidth(vAcross) is the across-blade change per pixel, so
   * 2/fwidth is the blade's screen width. */
  float hair = 0.0;
  float hairGate = 0.0; // the WIDTH ramp alone, not scaled by the fade's gain
  if (uHair.y > 0.0) {
    float px = bladeScreenPx(); // RL2.13: the one projected-width owner (bladeFootprint)
    float thin = 1.0 - smoothstep(0.0, max(uHair.x, 1e-3), px);
    hair = uHair.y * thin;
    hairGate = thin;
  }
  /* RL2.13e: on a hairline blade the keep is a PER-BLADE decision, not a per-pixel 4x4
   * screen door - dissolve() on a stem narrower than a pixel is a row of pale dots, the
   * same disease as the RL2.11 dotted square, and a stem that thin either is there or is
   * not. The gate is the WIDTH ramp, not \`hair\`: the fade's gain dims the tone, and a
   * dot row is not dimmer for being pale - it is still a dot row. Both are 0 on live and on
   * every blade wide enough for the door to antialias, so the mix folds away there. */
  dissolve(mix(keep, step(vCoin, keep), hairGate));

  vec4 dbg;
  if (bladeFragDebug(dbg)) { gl_FragColor = dbg; return; }

  float up = clamp(vUp, 0.0, 1.0);
  vec3 lit = bladeFragLight(bladeFragAlbedo(up), up);
  lit *= 1.0 - hair; // the coverage the solid line trades the dots for, before fog
  // Aerial perspective: the one shared expression (lib/atmosFog.glsl).
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,O=`/* grass.vert.glsl - grow one blade (or moss tuft) of a grass patch on the drawn
 * terrain. One draw covers every patch of one LOD tier: the patch is the
 * INSTANCE, the blade is the VERTEX, and nothing about a blade is stored - it is
 * a pure function of (patch index, slot), see grass/bladeHash.glsl.
 *
 * Program variants (defines set by src/render/grass/grassMaterial.ts):
 *   (none)  grass blades on patch instances
 *   MOSS    moss domes (aFan is a ring-corner index, own normals, atlas B density)
 *   NEAR    the wrapped near lattice: instance = slot, ground from a CPU tile
 *
 * Pipeline (each stage is one file in src/shaders/grass/, state in bladeState.glsl):
 *   1 bladePlace       where the slot stands, clumping, distance share/rank
 *   2 bladeMossField   moss stub + moss mask at the root (grass only)
 *   3 bladeGround      ground height/normal, density draw, macro field
 *   4 bladeFormFlags .. bladeFinalHeight   plant kind and height
 *   5 bladeDryness     straw/dryness and the floor colour under the blade
 *   6 bladeLeafFrame, bladeWidth
 *   7 bladeFrame       facing and wind
 *   8 bladeTrailKill   the walked path takes the blade (bare strip, short margin)
 *   9 bladeColour      this vertex's albedo
 * A stage that rejects returns false; the blade then stays outside the clip
 * volume (no fragments, no CPU pass).
 * Symptom -> stage: docs/CODEMAP.md. CPU twin of stages 1-6: \`bladeOf\` in
 * src/world/scatter/grass.ts (grass.test.ts pins the hash).
 *
 * Attributes:
 *   position  vec3  x = side (-1 left, +1 right), y = up (0 root .. 1.25 tip),
 *                   z = depth (moss). Rows per tier: grassLayout.ts rowsForTier.
 *   aBlade    float the slot in the patch, 0 .. tierBlades-1
 *   aFan      float the tuft blade (0, 1, 2; 3 = the near tier's leaf), or for
 *                   moss the ring-corner index
 * Instanced (per patch): iOriginXZ (west/north corner, m), iIdx (corner / patchM,
 *   the hash input), iBlockAB (atlas A/B block origins, texels), iBaseY (cut
 *   height at the patch centre, m), iNormal (mean ground normal), iQuality (the
 *   patch's share of its tier's slots), iCurv (patch Laplacian, 1/m).
 * Outputs: vWorld/vNormal (world), vUp (0..1.25 along the stem), vColour
 *   (linear albedo), vStraw (straw draw, debug view 52), vViewZ (fog depth),
 *   vKeep (screen-door keep, 1 = solid), vAcross/vRound (rounded-blade normal
 *   in the fragment), vTuftUv (moss grain uv). */
#include "lib/cuts.glsl"
#include "lib/wind.glsl"
#include "lib/hash.glsl"
#include "lib/macro.glsl"   // the ground's colour field: blades wear the same one
#include "lib/moss.glsl"
#include "lib/meadow.glsl"
#include "lib/trailBump.glsl" // the tread's relief and pebbles; needs the noise prototypes
#include "lib/trail.glsl" // F1: the walked path, analytic, per blade
#include "grass/bladeHash.glsl"
#include "grass/bladeState.glsl"
#include "grass/bladeUniforms.glsl"
#include "grass/bladeLod.glsl"
#include "lib/horizon.glsl" // CP1.9s: the sky-visibility map, fetched per blade below
#include "grass/bladeShadow.glsl" // CP1.6: after bladeState - the chunk takes the Blade type // row-snap LOD: ?gLod=1 snaps \`up\` to a screen-budget lattice
#include "grass/bladeSkyAo.glsl" // CP1.9s: the varying the fragment reads

#ifdef NEAR
attribute vec2 aWrapO; // the slot's fixed world XZ on the window-period lattice
attribute float aSlot; // the slot index: the hash identity
attribute float aFan;
#define aBlade aSlot
#define iIdx vec2(mod(aSlot, 1024.0), floor(aSlot / 1024.0))
#define iQuality 1.0
#define iCurv 0.0
#define iBirth -1000.0
#else
attribute float aBlade;
attribute float aFan;
attribute vec2 iOriginXZ;
attribute vec2 iIdx;
attribute vec4 iBlockAB;
attribute float iBaseY;
attribute vec3 iNormal;
attribute float iQuality;
attribute float iCurv;
attribute float iBirth;
#endif

varying vec3 vWorld;
varying vec3 vNormal;
varying float vUp;
varying vec3 vColour;
varying float vStraw;
varying float vViewZ;
varying float vKeep;
/* RL2.13e: this blade's OWN coin (grass/bladeHash.glsl, no time term), so a hairline
 * blade's keep resolves once per blade instead of as a per-pixel 4x4 screen door. */
varying float vCoin;
varying float vAcross;
varying vec3 vRound;
#ifdef G_SHADE
varying float vSun;  // key multiplier: the canopy over this blade's root
varying float vDens; // the patch's grass density: dense sward is darker inside
#endif
#ifdef MOSS
varying vec2 vTuftUv;
#endif

#include "lib/bladeCover.glsl" // CP2.5c: the ONE blade distance fade, shared with the ground
#include "grass/bladeReveal.glsl" // RL2.9c: the arrival ramp a streamed patch crosses
#include "grass/bladePlace.glsl"
#include "grass/bladeMoss.glsl"
#include "grass/bladeGround.glsl"
#include "grass/bladeHeight.glsl"
#include "grass/bladeDryness.glsl"
#include "grass/bladeWidth.glsl"
#include "grass/bladeFrame.glsl"
#include "grass/bladeVertex.glsl"
#include "grass/bladeColour.glsl"
#ifdef HABITAT_TRAIL
#include "grass/bladeTrail.glsl" // F1: the blade kill stage
#endif

/** The shading normal: the blade face (or the moss dome's radial normal,
 * radial at the base and up at the crown), mixed toward the ground normal. */
vec3 bladeNormal(Blade bl, BladeFrame fr, float up) {
  vec3 faceN = vec3(-fr.face.y, 0.0, fr.face.x);
/* RL2.2e (planner 9abdfbb): this block is its own feature - REAL_GRASS_TNORMAL,
 * shipped OFF (config grass.shape.tangentNormal false, \`?rk=TNORMAL\` for the A/B).
 * It needs the shape values, so it sits INSIDE the shape group; with it off an
 * arched blade keeps its tip-heavy rows and its curved silhouette but lights as an
 * upright face again, which is the live look. archDir stays on the frame because
 * bladeLeanAfterClamp bends with it too. */
#if defined(REAL_GRASS_SHAPE) && defined(REAL_GRASS_TNORMAL)
  /* CP2.2b R2 (planner 05:30): the arch tilts the blade's AXIS, and the normal
   * stayed the upright face - so every row of an arched blade lit as its own
   * facet and the polyline read as an elbow. The arch displaces the side by
   * arch * h * t^2, so its tangent is d(side)/dt = 2 arch h t, and the axis at t
   * is cos(th) * up + sin(th) * archDir with th the angle whose rise is the rise
   * rate and whose run is that tangent. faceN is exactly cross(fr.right, up), so
   * the tilted face normal is cross(fr.right, axis) = cos(th) * faceN + sin(th) *
   * cross(fr.right, archDir) - one rotation, no branch. cross of two horizontal
   * vectors is vertical, which is why the second term is a pure Y: an arched
   * blade's face turns up toward the sky. arch 0 (the OFF arm) makes the pair
   * (1, 0) and this is the old normal.
   * CP2.2d (planner d391dc0): the angle is never FORMED. normalize(vec2(rise, run))
   * is exactly (cos th, sin th), so the atan and the cos/sin of it leave; the cross
   * is written as the one component it can have; and archDir arrives on the frame,
   * built once in bladeFrame for both stages that need it. Same maths, no trig. */
  vec2 cs = normalize(vec2(max(bladeRiseSlope(bl, up), 1e-4), 2.0 * bl.arch * bl.height * up));
  float tiltY = fr.right.z * fr.archDir.x - fr.right.x * fr.archDir.y;
  faceN = normalize(cs.x * faceN + vec3(0.0, cs.y * tiltY, 0.0));
#endif
  if (uKind > 0.5) {
    vec3 radial =
      normalize(fr.right * position.x + fr.side * position.z + vec3(0.0, 1e-4, 0.0));
    faceN = normalize(mix(radial, vec3(0.0, 1.0, 0.0), 0.35 + 0.5 * min(up, 1.0)));
  }
#ifdef NEAR
  vec3 groundN = bl.gN;
#else
  vec3 groundN = iNormal;
#endif
  return normalize(mix(faceN, groundN, uGroundNormalMix));
}

void main() {
  gl_Position = vec4(0.0, 0.0, 2.0, 1.0); // outside the clip volume until accepted
  Blade bl = bladeZero();
  if (!bladePlace(bl)) return;
  if (!bladeMossField(bl)) return;
  if (!bladeGround(bl)) return; // sea / steep / density draw
#ifdef G_SHADE
  // sward shade: sun once per blade at the ROOT (spec: no grass in the shadow map).
  // This project has no sun shadow map; the canopy field (uField.g) is the
  // sun occluder the terrain itself dims the ground with, so a blade reads
  // the same shade its root stands in.
  vSun = 1.0 - uCanopyShade * clamp(texture(uField, bl.xz * uFieldInv + 0.5).g, 0.0, 1.0);
  vDens = bl.dens;
#endif
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW) && !defined(KILL_REAL_VEGSHADOW)
  // CP1.6: outside G_SHADE on purpose - \`?gShade=0\` switches the canopy term off, not the shadow.
  vRootShade = bladeRootShade(bl);
#endif
  vSkyAo = horizonAmbient(bl.xz); // CP1.9s: one fetch pair per BLADE at bl.xz, not per pixel
  bladeFormFlags(bl);
  bladeBaseHeight(bl);
  bladeFades(bl);
  bladeStem(bl);
  bladeDryness(bl);
  bladeFinalHeight(bl);
  // arm \`?gNear=1\`: taller near blades, camera-tapered (bladeWidth.glsl twin).
  bl.height *= nearBoostH(bl.d);
  // F1 (planner 05:58): the walked strip is BARE ground, not short grass. Last
  // height stage on purpose - nothing after it may re-inflate a blade the path
  // took - and a full reject at the kill, not a thin blade left standing.
  // HABITAT_TRAIL (planner 07:04): compiled ONLY while the lab trail is armed, so
  // the shipped program is the program that produced the live reference - the
  // branch alone re-scheduled the blade-root float math and moved the live shots.
#ifdef HABITAT_TRAIL
  if (!bladeTrailKill(bl)) return;
#endif
  bladeLeafFrame(bl);
  bladeWidth(bl);
  float up = position.y;
  BladeFrame fr = bladeFrame(bl);
#ifdef G_LOD
  // row-snap LOD: snap this vertex's row to the screen-budget lattice (identity >90 px).
  BladeRow row = bladeRow(bl, bladeLodUp(up, bl.height * uPxPerMetre / max(bl.d, 0.1)));
#else
  BladeRow row = bladeRow(bl, up);
#endif
  vec3 p = bladeVertex(bl, fr, row);

  vWorld = p;
#ifdef MOSS
  // the borrowed ground grain, shifted per tuft so cushions never repeat one patch
  vTuftUv = p.xz * uMossGrainScale + grassHash(iIdx, aBlade, 7.13).xy * 3.7;
#endif
  vNormal = bladeNormal(bl, fr, row.up);
  vAcross = position.x;
#ifdef G_SHADE
  vRound = fr.right * 0.55 * uRoundScale * (1.0 - uKind); // +-31 deg edge roll (sward shade)
#else
  vRound = fr.right * 0.4 * uRoundScale * (1.0 - uKind);
#endif
  vUp = row.upB;
  vStraw = bl.straw;
  vColour = bladeColour(bl, row.up, row.upB);
  vViewZ = -(viewMatrix * vec4(p, 1.0)).z;
  vKeep = mix(clamp((uFarM - bl.d) / max(uFadeM, 1e-3), 0.0, 1.0), 1.0, bl.shortKind);
  vCoin = grassHash(iIdx, aBlade, 7.13).z;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`,Be=`/* ground/groundBlend.glsl - stage 2 of groundShade: blend the picked layers.
 *
 * Two accumulators run side by side so texFade can mix them without a contour:
 *   textured: each slot's fetched sample x w2 (rule weight x slot fade, height-
 *     sharpened near: McCutcheon "Advanced Texture Blending" with the cut rule
 *     s_i = max(w_i + h_i * sharp - (max_j w_j - cut), 0))
 *   stored mean: every slot's measured mean colour/roughness/AO at its FULL rule
 *     weight (no fetch; dropping slots there made far blends winner-takes-all).
 * Cost: past avgToM nothing is fetched (useTex false). The dominant slot inside
 * the far ramp samples both tile sizes and mixes the RESULTS (a uv rescale by
 * distance would make the texture swim as the camera walks). Hex runs on the
 * two dominant slots only. Budget gate: \`npm run bench:3060\` ground pass <= 3 ms. */

/** The distance budget's weight of slot i (rank, not material id). */
float groundSlotFade(int i, GroundFades f) {
  return ABB(16) ? 1.0 : (i == 0 ? 1.0 : (i == 1 ? f.fade2 : f.fade34));
}

/** One textured slot: triplanar on a face, a dual-scale ground sample inside
 * the far ramp (dominant slot only), else one ground sample. */
void groundSlotSample(int i, int layer, GroundIn gi, GroundFades f,
                      out vec3 la, out float lh, out vec3 lnWorld, out vec2 lsr, out float lSlot) {
  vec2 lnxy;
  float tileNear = uMatTile[layer].x;
  float layerHex = i < 2 ? f.hexMix : 0.0;
  if (f.triMix > 0.0) {
    groundLayerTriplanar(layer, gi.world, f.planeW, f.triHexMix, la, lh, lnWorld, lsr, lSlot);
  } else if (f.farMix > 0.02 && f.farMix < 0.98 && i == 0) {
    vec3 fbA;
    float fbH;
    vec2 fbN;
    vec2 fbS;
    float fbSlot;
    groundLayerSample(layer, gi.world.xz, tileNear, layerHex, la, lh, lnxy, lsr, lSlot);
    groundLayerSample(layer, gi.world.xz, uMatTile[layer].y, layerHex, fbA, fbH, fbN, fbS, fbSlot);
    la = mix(la, fbA, f.farMix);
    lh = mix(lh, fbH, f.farMix);
    lsr = mix(lsr, fbS, f.farMix);
    lnxy = mix(lnxy, fbN, f.farMix);
    lnWorld = vec3(lnxy.x, sqrt(max(0.0, 1.0 - dot(lnxy, lnxy))), lnxy.y);
  } else {
    groundLayerSample(layer, gi.world.xz, tileNear, layerHex, la, lh, lnxy, lsr, lSlot);
    lnWorld = vec3(lnxy.x, sqrt(max(0.0, 1.0 - dot(lnxy, lnxy))), lnxy.y);
  }
}

void groundBlendLayers(GroundIn gi, GroundRules gr, GroundFades f, out GroundBlend b) {
  b.hs = 0.0;
  b.alb = vec3(0.0);
  b.det = vec3(0.0);
  b.sr = vec2(0.0);
  b.srW = vec2(0.0);
  b.avg = vec3(0.0);
  b.avgSR = vec3(0.0);
  b.variantSlot = 0.0;
  // the strongest faded rule weight, known before any fetch (the cut rule needs it)
  float wMax = 0.0;
  for (int i = 0; i < SPLAT_TOP; i++) {
    if (i >= gr.n) break;
    wMax = max(wMax, gr.weights[i] * groundSlotFade(i, f));
  }
  float bestW2 = -1.0;
  // the sharpening is a NEAR effect: far, the height channel is a texel wide and
  // would draw a hard iso-weight contour instead of sharpening an edge
  float sharp = ABB(1) ? 0.0 : 1.0 - smoothstep(BLEND_SHARP_NEAR_M, BLEND_SHARP_FAR_M, gi.viewZ);
  for (int i = 0; i < SPLAT_TOP; i++) {
    if (i >= gr.n) break;
    int layer = int(gr.layerIds[i]);
    float wAvg = gr.weights[i];
    b.avg += uMatAvgCol[layer].rgb * uMatTint[layer] * wAvg;
    b.avgSR += vec3(uMatAvgRough[layer], uMatAvgCol[layer].a, 1.0) * wAvg;
    float w = gr.weights[i] * groundSlotFade(i, f);
    if (w <= 0.0) continue;
    if (!f.useTex) continue;
    vec3 la;
    float lh;
    vec3 lnWorld;
    vec2 lsr;
    float lSlot;
    groundSlotSample(i, layer, gi, f, la, lh, lnWorld, lsr, lSlot);
    float wSharp = max(w + lh * uMatHBlend[layer] * sharp - wMax + uGroundA.w * sharp, 0.0);
    float w2 = mix(w, wSharp, sharp);
    if (ABB(2)) la = uMatAvgCol[layer].rgb * uMatTint[layer];
    b.hs += w2;
    if (w2 > bestW2) {
      bestW2 = w2;
      b.variantSlot = lSlot;
    }
    b.alb += la * w2;
    b.det += lnWorld * w2;
    b.sr += lsr * w2;
    b.srW += vec2(w2);
  }
  b.hs = max(b.hs, 1e-4);
}

/** Mix textured and stored mean by texFade; the far stored mean gets a slow
 * 300/520 m world-XZ tint (otherwise a far hillside is one flat plate with a
 * hard line wherever the rule mix changes). The normal takes the texture
 * detail fully within 8 m, easing to GROUND_NORMAL_DETAIL by 40 m. */
void groundResolve(GroundIn gi, GroundRules gr, GroundFades f, GroundBlend b,
                   inout GroundOut go, inout GroundDebug dbg) {
  float avgW = max(b.avgSR.z, 1e-4);
  vec2 xz = gi.world.xz;
  float avgN = biomeShift(xz, vec2(300.0, 520.0)) + biomeShift(xz, vec2(520.0, 300.0)) - 1.0;
  vec3 avgTint = mix(vec3(0.78, 0.88, 1.24), vec3(1.22, 1.05, 0.82),
                     clamp(avgN * 0.5 + 0.5, 0.0, 1.0));
  dbg.avg = b.avg / avgW;
  dbg.weights = vec4(gr.weights[0], gr.weights[1], gr.weights[2], gr.weights[3]);
  dbg.layers = vec4(gr.layerIds[0], gr.layerIds[1], gr.layerIds[2], gr.layerIds[3]);
  dbg.hs = b.hs;
  dbg.n = float(gr.n);
  dbg.useTex = f.useTex ? 1.0 : 0.0;
  dbg.tex = b.alb / b.hs;
  dbg.fade = f.texFade;
  dbg.sel = vec3(b.variantSlot, float(go.layerOut),
                 dot(uMatTint[go.layerOut], vec3(0.2126, 0.7152, 0.0722)));
  go.variantSlot = b.variantSlot;
  go.albedo = mix(b.avg / avgW, b.alb / b.hs, f.texFade);
  if (!OFFB(1)) go.albedo *= mix(vec3(1.0), avgTint, GROUND_AVG_NOISE * f.farMix);
  float nDetail = mix(1.0, GROUND_NORMAL_DETAIL,
                      smoothstep(GROUND_NORMAL_FULL_M, GROUND_NORMAL_FAR_M, gi.viewZ));
  go.nrm = normalize(mix(gi.meshNormal, b.det / b.hs, nDetail * f.texFade));
  go.sr = mix(b.avgSR.xy / avgW, b.sr / max(b.srW.x, 1e-4), f.texFade);
}
`,Ve=`/* ground/groundDetail.glsl - stage 3 of groundShade: the scales a tile cannot
 * carry, all pure functions of world XZ (they cannot seam at tile/LOD borders).
 *   groundMicro  procedural cm grain (luminance + a 2 cm bump) inside uMicro.w;
 *                value noise on a uHexB.z metre lattice has no motif to repeat
 *   groundBiome  the ~30 m warm/cool drift of one material (uBiome)
 *   groundMacroTerms  the 50-300 m brightness swing and the dry/wet hue shift
 *                from lib/macro.glsl, plus fwidth-limited 8 m..1 m fine grain
 *                (each octave fades out below ~3 px, so it never aliases).
 *                The grass palette reads the SAME macro field, so blades and
 *                ground change colour together. */

void groundMicro(GroundIn gi, inout GroundOut go) {
  float microFade = 1.0 - smoothstep(uMicro.z, max(uMicro.w, uMicro.z + 1.0), gi.viewZ);
  if (microFade > 0.02 && !OFFB(4)) {
    vec2 xz = gi.world.xz;
    float lat = max(uHexB.z, 0.05);
    float e = lat * 0.5;
    float g1 = gNoise(xz / lat);
    float g2 = gNoise(xz / (lat * 0.32) + 31.7);
    go.albedo *= 1.0 + uMicro.x * ((g1 * 0.65 + g2 * 0.35) - 0.5) * 2.0 * microFade;
    // the bump is the noise's central difference over half a lattice cell
    float gx = gNoise((xz + vec2(e, 0.0)) / lat) - gNoise((xz - vec2(e, 0.0)) / lat);
    float gz = gNoise((xz + vec2(0.0, e)) / lat) - gNoise((xz - vec2(0.0, e)) / lat);
    vec2 tilt = vec2(gx, gz) * (MICRO_BUMP_M / (2.0 * e));
    go.nrm = normalize(mix(go.nrm, normalize(vec3(tilt.x, 1.0, tilt.y)), uMicro.y * microFade));
  }
}

void groundBiome(GroundIn gi, inout GroundOut go) {
  float bio = biomeShift(gi.world.xz, uBiome.yz);
  go.albedo *= mix(
    vec3(1.0 - uBiome.x, 1.0 - uBiome.x * 0.85, 1.0 + uBiome.x * 0.8),
    vec3(1.0 + uBiome.x, 1.0 - uBiome.x * 0.35, 1.0 - uBiome.x * 0.7),
    bio);
}

/** Fine grain octaves: 8 m down to 1 m, each faded by its pixel footprint. */
float groundFineGrain(GroundIn gi, vec4 m) {
  float px = max(fwidth(gi.world.x) + fwidth(gi.world.z), 1e-4);
  vec2 g = gi.world.xz / 8.0 + m.zw * 0.8;
  float wl = 8.0;
  float fine = 0.0;
  if (!gi.noFineGrain) {
    for (int o = 0; o < 4; o++) {
      float keep = 1.0 - smoothstep(wl * 0.12, wl * 0.3, px);
      // wl shrinks x0.49 per octave, so keep only falls: once it is 0 the
      // remaining octaves add exactly 0.0 - skip their gNoise (far ground
      // pixels ran 4 noise calls for a zero result; byte-identical).
      if (keep <= 0.0) break;
      fine += (gNoise(g) - 0.5) * keep * (o == 0 ? 1.0 : 0.8);
      g = mat2(1.7, 1.1, -1.1, 1.7) * g + 9.1;
      wl *= 0.49;
    }
  }
  return fine;
}

void groundMacroTerms(GroundIn gi, GroundFades f, vec4 m, inout GroundOut go) {
  if (uMacro.x > 0.0) {
    float fine = groundFineGrain(gi, m);
    if (!gi.noMacroBlock) {
      go.albedo *= 1.0 + uMacro.x * 1.4 * fine * (1.0 - f.texFade * 0.7);
      go.albedo *= 1.0 + uMacro.x * 2.2 * m.x;
      go.albedo *= vec3(1.0 + m.y * 0.35, 1.0 + m.y * 0.18, 1.0 - m.y * 0.3);
    }
  }
}

/** Grassy far slopes: an anisotropic streak normal (6 m downhill x 0.8 m
 * across) so the hill catches light in long soft bands, and a faint yellow
 * sheen. Only on grass ground (gd) and only where the tile has blurred (farMix). */
void groundFarStreaks(GroundIn gi, GroundFades f, float gd, inout GroundOut go) {
  if (gd > 0.02 && f.farMix > 0.02) {
    vec2 down = length(go.nrm.xz) > 1e-3 ? normalize(go.nrm.xz) : vec2(1.0, 0.0);
    vec2 perp = vec2(-down.y, down.x);
    float s = dot(gi.world.xz, down);
    float t = dot(gi.world.xz, perp);
    float e = 0.4;
    float dT = gNoise(vec2((t + e) / 0.8, s / 6.0)) - gNoise(vec2((t - e) / 0.8, s / 6.0));
    vec2 tilt = perp * (dT * (0.05 / (2.0 * e)));
    go.nrm = normalize(mix(go.nrm, normalize(go.nrm + vec3(tilt.x, 0.0, tilt.y)), gd * f.farMix * 0.8));
    go.albedo *= mix(vec3(1.0), vec3(1.06, 1.04, 0.86), gd * f.farMix * 0.5);
  }
}

/** Where the tile is sub-pixel, pull the colour toward its own luminance, so
 * the distance reads as one surface instead of coloured noise. */
void groundFarDesat(GroundFades f, inout GroundOut go) {
  float lum = dot(go.albedo, vec3(0.2126, 0.7152, 0.0722));
  go.albedo = mix(go.albedo, vec3(lum), uGroundC.y * f.farMix);
}
`,He=`/* ground/groundGrassFloor.glsl - stage 4 of groundShade: the ground UNDER grass.
 *
 * A meadow is mostly gap once blades thin out, and a bare-soil gap makes the
 * field read as sticks on dirt (the Ghost of Tsushima trick: paint the grass
 * colour into the ground). Where the splat rules grow grass (gd), the floor IS
 * the coverage-weighted blade mean at this xz (bladeMeanCol, lib/meadow.glsl,
 * the SAME colours and dry field the blades use), at every distance, which also
 * carries the green past the blade ring so no ring edge shows. Then:
 *   turf   (< 8 m) the gaps are short turf: the turf scan's LUMINANCE (never its
 *          soil-brown chroma) on the floor colour, or procedural ticks with a
 *          hashed per-0.3 m orientation when the pack has no turf slice;
 *   thatch floor (REAL_GROUND, R3 CP3.2) the floor colour is pulled onto the winning
 *          layer's scan and its AO - in a meadow the gap is dead material, not paint;
 *   canopy AO  a dense sward shades its own gaps, gated by the blades' drift
 *          field so a sparse drift cell keeps its sunlight.
 * Debug: \`?dbg=33\` gd, \`?dbg=34\` floor colour, \`?dbg=35\` layer density, \`?turf=0\`. */

#ifdef REAL_CARDS
/* Declared here, not in groundShell.glsl: lib/ground.glsl includes THIS file first,
 * so one declaration serves both - and a second one in the same program is a GLSL
 * redeclaration. CP2.10 landed the stroke/shell mean on the card atlas mean; FIX.1c
 * made that a dial: \`uAerialAlbedo\` is what the aerial ground is pulled TO
 * (config/grass/aerial.ts - the atlas mean, the lit TIP rows of the same atlas, or a
 * fixed live-matching colour) and \`uAerialAlbedoK\` is how hard (0.5 = CP2.10's 0.5). */
uniform vec3 uAerialAlbedo;
uniform float uAerialAlbedoK;
/* R2 FIX.1 (config/grass/air.ts): the aerial fade, 0 at eye level, 1 above 30 m of
 * ground. Real-only, and \`?rk=AIR\` pins it to 0 on the CPU, so no kill define here. */
uniform float uAir;
#endif

/** Grass share of this pixel: the rule weights x each layer's grass density. */
float groundGrassCover(GroundRules gr) {
  float gd = 0.0;
  for (int i = 0; i < SPLAT_TOP; i++) {
    // ids are floats: round, never truncate (3.9999 -> 3 read the wrong layer)
    gd += gr.weights[i] * uGrassDensityByLayer[int(gr.layerIds[i] + 0.5)];
  }
  return clamp(gd, 0.0, 1.0);
}

/** The floor colour: blade mean for this xz's dryness, with 3 m value noise
 * and the ground's macro brightness swing (no hue drift). */
vec3 groundGrassFloorCol(vec2 xz, vec4 m, float detail) {
  float gapDry = smoothstep(uDryRamp.x, uDryRamp.y, grassClump(xz / uFieldScaleM + 41.0) - 0.62);
  vec3 grassCol = bladeMeanCol(uLushColour, uStrawColour, gapDry);
  // the mean of (0.8 + 0.4*gNoise) is 1.0, so fading its AMPLITUDE to 1.0 cannot
  // shift the colour - only the 3 m mottle goes. Skip gNoise when detail is
  // exactly 0 (past mossUnderFade.y) so the far floor pays no noise (item 3).
  float n = detail > 0.0 ? mix(1.0, 0.8 + 0.4 * gNoise(xz / 3.0), detail) : 1.0;
  grassCol *= n * (1.0 + uMacro.x * 2.2 * m.x);
  return grassCol;
}

/** Near turf texture in the gaps (fades out 4-8 m). */
void groundTurf(GroundIn gi, float gd, vec3 grassCol, inout vec3 albedo, float guFade) {
  vec2 xz = gi.world.xz;
  float turfFade = gd * uTurfOn * guFade * (1.0 - smoothstep(4.0, 8.0, gi.viewZ));
  if (turfFade <= 0.0) return;
  if (uTurfPhoto.w > 0.5) {
    // turf scan luminance / its mean, over a smooth 2 m rotation field
    float ra = gNoise(xz / 2.0) * 6.2831853;
    mat2 rrot = mat2(cos(ra), -sin(ra), sin(ra), cos(ra));
    vec2 tuv = (rrot * xz) / uTurfPhoto.y;
    float lum = dot(texture2D(uMatAlbedo, vec3(tuv, uTurfPhoto.x)).rgb, vec3(0.3, 0.59, 0.11));
    vec3 turfCol = grassCol * (0.55 + 1.0 * lum / uTurfPhoto.z);
    albedo = mix(albedo, turfCol, turfFade * 0.85);
  } else {
    // procedural ticks, ~3.6 cm cells, each 0.3 m cell on its own axis
    vec2 orient = floor(xz / 0.3);
    float ang = hash12(orient + 11.3) * 6.2831853;
    mat2 rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
    vec2 tf = (rot * xz) * 28.0;
    vec2 tcell = floor(tf);
    vec2 hh = hash22(tcell);
    float tx = fract(tf.x + hh.y * 0.5);
    float tick = smoothstep(0.1, 0.32, tx) * (1.0 - smoothstep(0.34, 0.6, tx)) * step(0.55, hh.x);
    vec3 turfCol = grassCol * (0.5 + 0.75 * tick);
    albedo = mix(albedo, turfCol, turfFade * 0.55);
  }
}

/** The lab's softening at the FINAL albedo (R-F2r, planner 11:37), after the
 * skirt and the path's dirt and before the shore paint. The same term inside
 * groundUnderGrass never reached the far hillside - the detail is faded by guFade
 * and the turf term ends at 8 m - which is why F2o moved nothing. A gap becomes a
 * darker shade of the LIVE lush blade colour instead of soil; the grass-cover term
 * leaves bare rock and dirt rows to themselves, and the trail pair (core, edge)
 * leaves the worn strip its dirt. uLabGround is (shade, weight); the live field ships (0,0),
 * an identity, so the live frame is byte-identical (golden terrain 0.000). */
vec3 labSoftenFinal(vec3 col, float cover, vec2 trail) {
  if (uLabGround.y <= 0.0) return col;
  // the whole worn strip is protected - the trodden CORE as much as its edge
  float w = clamp(uLabGround.y * cover * (1.0 - max(trail.x, trail.y)), 0.0, 1.0);
  return mix(col, uLushColour * uLabGround.x, w);
}

/* CP2.5c 3 + RL2.5c-3: the canopy the ground STANDS IN FOR, past the blade range. Past the
 * blades the floor is no longer the thing UNDER a canopy, it IS the canopy seen from above,
 * so it takes the three things a canopy has and a bare floor lacks: the LIGHT (a half-lambert
 * lift through bladeFragLight's own wrap - a lift, never a cut), the HUE the blades render at
 * (the live seam measures as a hue gap, not a light gap: near G/R 1.58 vs far ground 1.22 at
 * c1, luminance only 8 % apart), and the TEXTURE the blades used to carry - one baked fBm tile
 * (render/materials/noiseTex.ts), three independent fields at three scales, because the
 * no-procedural-fragment-noise rule makes the fix a lookup, not a hash stack
 * (ADOPT_PETALWAKE.md section 3 F). Its own function only because groundUnderGrass sits at
 * the fn-length cap; every term is an exact identity inside r0, where cover is 1.
 * NOT a second canopy albedo: groundGrassFloorCol already wears \`bladeMeanCol\`
 * (lib/meadow.glsl), the coverage-weighted mean of these very blades as rendered, and mixing
 * toward a measured lit crop of the sward ([58.1, 86.4, 36.3] at c1) added their light a
 * second time - +37 % at 20 m, the mirror image of the bug. Values per mode in
 * src/config/grass/standIn.ts; \`?tk=STANDIN\` compiles all of this out, \`?tk=MOTT\` only 3. */
void groundStandIn(GroundIn gi, float gd, float cover, inout GroundOut go) {
  float siK = gd * (1.0 - cover);
  if (siK <= 0.0) return;
  float ndl = clamp(dot(gi.meshNormal, uKeyDir), 0.0, 1.0);
  float wrap = (ndl + uStandInLift.y) / (1.0 + uStandInLift.y);
  go.albedo *= 1.0 + uStandInLift.x * siK * wrap;
  go.albedo *= mix(vec3(1.0), uStandInTint, siK);
#ifdef REAL_CARDS
  /* FIX.1 (planner 04:15) / FIX.1c (planner 21:50): from a plane the stand-in IS the
   * crop, so past the fade it wears the AERIAL ALBEDO instead of the floor's own
   * interior - this line is the aerial luminance gate (real/live 0.85-1.05 at
   * aer2b/aer3b/aerDb). FIX.1b measured the atlas mean as the DARK side of that gate,
   * which is why the colour is \`uAerialAlbedo\` now and not the atlas mean.
   * Before the mottle, so the macro variation still rides on it; weighted by siK,
   * so only ground that stands in for a canopy is pulled; and \`uAir\` is 0 at eye
   * level, which is what leaves every walking plate byte-identical. */
  go.albedo = mix(go.albedo, uAerialAlbedo, siK * uAir * uAerialAlbedoK);
#endif
#ifndef KILL_MOTT
  /* The factor is a TILE-SPAN factor, not a feature size: uv = world.xz x (f / NOISE_TILE_M),
   * so f 0.55 makes one tile span 465 m (the patchwork the fog has not flattened), 1.7 spans
   * 150 m (the meadow's drift) and 9 spans 28 m - and the tile's own lattice bottoms out at
   * 8 texels, so the finest thing at that factor is ~0.9 m. 0.70 + 0.62 m is a hollow at m 0
   * and a crest at m 1 (the brief's numbers), blended by siK x uStandInMott, so the floor
   * UNDER the blades keeps the 3 m mottle groundGrassFloorCol already paints.
   * The \`uStandInMott > 0\` test is a COST gate, not a look gate (measured 11-11 13:31, c1
   * ?real=1, ABAB on the deployed preview, GPU \`main\`): three fetches cost +0.278 ms at
   * mott 1 (4 pairs, spread 0.206), over the brief's 0.2 ms ceiling, and buy +2.4 % band mean
   * and +1 % detail on the one band where ground is visible past the blades. The test is a
   * uniform branch, coherent across the draw, so at mott 0 the fetches never issue and the
   * term is free. The dial is one line in config/grass/standIn.ts.
   * FIX.1 (planner 04:15 step 4): the light variation an aerial view reads has to
   * come from THIS macro mottle, not from a new noise stack - so in real the dial
   * is on but multiplied by \`uAir\`: at eye level the branch is false and the three
   * fetches still never issue (c1 cost +0), above 30 m of ground they paint the
   * drift-scale patchwork the flat atlas mean would otherwise flatten away. */
  float mottK = uStandInMott;
#ifdef REAL_CARDS
  mottK *= uAir;
#endif
  if (mottK > 0.0) {
    float m = texture(uNoiseTex, gi.world.xz * (0.55 / NOISE_TILE_M)).r * 0.5
            + texture(uNoiseTex, gi.world.xz * (1.70 / NOISE_TILE_M)).b * 0.3
            + texture(uNoiseTex, gi.world.xz * (9.00 / NOISE_TILE_M)).a * 0.2;
    go.albedo *= mix(1.0, 0.70 + 0.62 * m, siK * mottK);
  }
#endif
}

/* R3 CP3.2 - the THATCH FLOOR under the sward (docs/realism/R3_ground.md, real only).
 * \`groundGrassFloorCol\` paints the coverage-weighted blade MEAN, which is what a closed
 * canopy looks like from above but not what a GAP is: between the blades the eye lands on
 * last year's dead material. CP3.1 put that material in the table (\`meadow_thatch\`,
 * 101,84,51 sRGB, preference 1.15) and it WINS the splat in exactly those tiles, so the
 * ground's own resolved colour coming in here - before the grass paint overwrites it -
 * already IS that scan's fetch at this pixel, and \`ao\` is the same blend's AO out of the
 * packed \`srao\` array: the grain's own cavity depth, which is where the brief's gap-box
 * p2 < 20 comes from rather than from a darkening.
 * Both dials at 0 are the identity; the live program compiles this function and its uniform
 * out (\`uFloor\`, declared inside the same guard), so the shipped frame is byte-identical.
 * \`?rk=GROUND\` is the attribution arm - the first term that define has ever owned.
 * Its own function because the caller sits at the fn-length cap, like groundStandIn. */
#if defined(REAL_GROUND) && !defined(KILL_REAL_GROUND)
vec3 groundThatchFloor(vec3 floorCol, vec3 resolvedAlb, float resolvedAo, float cover) {
  if (uFloor.x <= 0.0 && uFloor.y <= 0.0) return floorCol; // uniform branch, no cost at 0
  /* RL3.R (user aerial review 11-14): x \`cover\`. A thatch gap is a hole BETWEEN blades, and
   * past the blade range there are no blades - \`cover\` is the blades' own distance fade
   * (lib/bladeCover.glsl, the same one CP2.5c's stand-in takes over at). Without it the term
   // painted the whole far meadow with the gap colour and the world flew brown. Both dials
   * fade: \`resolvedAo\` is the same scan's cavity depth, so it is as far away as the colour. */
  vec3 col = mix(floorCol, resolvedAlb, uFloor.x * cover); // floor -> the winning scan
  col *= mix(1.0, resolvedAo, uFloor.y * cover); // the scan's AO deepens the gaps
  return col;
}
#endif

/** Stage 4 entry. Returns the floor luminance and the canopy AO applied, which
 * the moss paint clamps against (moss may never glow above the meadow).
 * \`guFade\` is now the DETAIL fade: it scales only the 3 m floor mottle
 * (groundGrassFloorCol), not the colour or the shade. The colour keeps running
 * past mossUnderFade.y so the green does not stop (item 3); the caller no
 * longer skips this stage on guFade. */
/* groundUnderGrass notes (moved out of the body to keep it under the function cap;
 * the program is unchanged):
 * - RL3.R gapK: the GAP term does not use the raw square. \`cover\` is (r0/d)^2, so it is
 *   down at 0.05 while the blades are still perfectly resolvable - mixing the thatch by it
 *   alone took the near gaps' thatch with the far brown (m1's gap box went to G/R 1.89, the
 *   pre-CP3.2 value). \`gapK\` is the same fade read as a WINDOW: full thatch wherever the
 *   sward is still drawn at anything above a trace, and the ground's own grass colour
 *   everywhere past the draw range, which is where the user saw brown from the air.
 * - CP1.7 cavity floor: the canopy AO shades the floor by blade share x the drift field, a
 *   smooth field that stays weak wherever the sward is actually closed; the COVER term is
 *   where the sward closes (gd past 0.6) the floor no longer sees the sky, so it takes one
 *   more multiply. 0.6/0.9 is the brief's band: below 0.6 the floor is still a gap you can
 *   see the sky from, so it keeps its light. It multiplies \`albedo\` only, not the
 *   \`groundAo\` the moss paint clamps against: moss is a cushion ON the floor, lit from
 *   above, and CP1.7 is about what is UNDER the blades. */
void groundUnderGrass(GroundIn gi, float gd, vec4 m, float thatchW, inout GroundOut go,
                      inout GroundDebug dbg, out float grassColLum, out float groundAo,
                      float guFade) {
  grassColLum = 0.0;
  groundAo = 1.0;
  /* published for the final albedo pass in terrain.frag (the lab's softening,
   * which has to run where the detail fade and the 8 m turf window are gone). */
  go.grassCover = gd;
  if (uGrassGroundTint > 0.0 && !OFFB(2)) {
    vec3 grassCol = groundGrassFloorCol(gi.world.xz, m, guFade);
    /* CP2.5c (docs/realism/R2_grass.md): \`cover\` is the blades' OWN distance fade
     * (lib/bladeCover.glsl, the formula bladePlace ranks slots by): 1 inside r0, 0 where
     * nothing is drawn. A cavity only exists where there ARE blades, and the canopy
     * stand-in below takes over exactly where they stop being drawn - one fade, so no ring
     * opens at either end. Both modes, one path; the OFF arm pins cover at 1.
     * RL3.R moved it up here: the thatch term below is a GAP term and needs it too. */
#if defined(KILL_STANDIN) || defined(KILL_REAL_STANDIN)
    float cover = 1.0; // \`?tk=STANDIN\` / \`?rk=STANDIN\`: CP2.5's ground, pixel for pixel
#else
    float cover = bladeCoverAt(gi.viewZ);
#endif
    // gapK: the cover fade read as a WINDOW (see the header, RL3.R).
    float gapK = smoothstep(0.0, 0.12, cover);
#if defined(REAL_GROUND) && !defined(KILL_REAL_GROUND)
    /* CP3.2: the gap is thatch, not paint. \`go\` still holds the ground's OWN resolved
     * colour and (roughness, AO) - the thatch won the splat here - and the next line
     * overwrites them, so this is the only place the scan is still in hand. */
    grassCol = groundThatchFloor(grassCol, go.albedo, go.sr.g, gapK);
    /* RL3.R (user aerial review 11-14, "grassy area brown (far ground) is wrong"): the
     * meadow_thatch row has the ROLE of grass_ground - it is grass ground that happens to be
     * photographed - so where the blades stop being drawn and the gap stops being visible the
     * layer has to carry the GRASS colour again. \`grassCol\` is exactly what the live page
     * paints there (the coverage-weighted blade mean), so fading by \`thatchW * (1 - cover)\`
     * puts the far meadow back green and leaves the near gaps - cover 1 - as thatch.
     * \`thatchW\` is 0 unless the winning row IS thatch, so scree and forest_litter, which are
     * bare and forest ground and may be brown, are untouched. */
    go.albedo = mix(go.albedo, grassCol, thatchW * (1.0 - gapK));
#endif
    grassColLum = dot(grassCol, vec3(0.2126, 0.7152, 0.0722));
    dbg.grassCol = grassCol * 0.5;
    go.albedo = mix(go.albedo, grassCol, gd * uGrassGroundTint);
    groundTurf(gi, gd, grassCol, go.albedo, guFade);
#if defined(REAL_SWARD) && !defined(KILL_REAL_SWARD)
    // CP1.7: the cavity floor's COVER term (see the header).
    // CP2.5c: x cover - past the blade range there is no cavity to darken (user 09:40:
    // "close the grass is green, where the grass is hidden it shows dark green").
    go.albedo *= mix(1.0, uFloorDark, smoothstep(0.6, 0.9, gd) * cover);
#endif
    // canopy shade only where there are real blades: blade share falls as
    // (r0/d)^2 (~3 % at 40 m), so fade the darkening over uFloorShadeBand, not
    // out to the old mossUnderFadeM. drift (the blades' density field) is read
    // only inside the band, so the far floor pays one grassClump, not two.
    float aoBand = 1.0 - smoothstep(uFloorShadeBand.x, uFloorShadeBand.y, gi.viewZ);
    if (aoBand > 0.0) {
      float drift = mix(uFieldDens.x, uFieldDens.y, grassClump(gi.world.xz / uFieldScaleM));
      // CP2.5c: the canopy AO is the cavity's other term, so it fades with cover too.
      float aoK = clamp(gd * drift * uFloorShadeRamp * aoBand * cover, 0.0, 1.0);
      groundAo = mix(1.0, uCanopyAo * uFloorShadeK, aoK);
      go.albedo *= groundAo;
    }
#ifndef KILL_STANDIN
    // CP2.5c 3 + RL2.5c-3: light, hue and texture for the canopy this ground stands in for.
    // Its own function (the caller is at the fn cap); inside r0 it is an exact identity.
    groundStandIn(gi, gd, cover, go);
#endif
  }
}
`,Ue=`/* ground/groundLayerForms.glsl - the anti-repeat forms of one layer read:
 * hex-tiled, triplanar, and the ground-plane sampler that hands hex over to the
 * per-cell form. See ground/groundLayers.glsl for the shared contract. */

/** Albedo of one hex copy through its slice pivot (pulls a variant scan onto
 * its base layer's mean and spread), clamped >= 0 (a negative bias would
 * otherwise feed sqrt(negative) = NaN into the luminance weight). */
vec3 groundHexAlbedo(vec2 s, float l) {
  return max(groundSrgb(texture2D(uMatAlbedo, vec3(s, l)).rgb) * uMatVarGain[int(l)] +
             uMatVarBias[int(l)], vec3(0.0));
}

/** The layer through the hex frame (lib/hextile.glsl): three rotated, offset
 * copies, each from the scan its cell picked, blended by w^uHexA.z x luminance
 * (the paper's weights, in sqrt space where its constants were tuned). Variant
 * scans only on the NEAR tile: on the far tile one hex cell is as big as a
 * variant patch and every cell would flip scans (a honeycomb). */
void groundLayerHex(
    int layer, vec2 p, float tileM, out vec3 alb, out float hgt, out vec2 nxy, out vec2 sr,
    out float slotOut) {
  vec3 w;
  vec2 s1, s2, s3, v1, v2, v3;
  mat2 r1, r2, r3;
  // hexFrame works in FRAME units; one texture tile stays tileM metres across
  float k = hexUvScale(uHexA.y);
  hexFrameIds(p / (tileM * k), w, s1, s2, s3, r1, r2, r3, v1, v2, v3);
  s1 *= k;
  s2 *= k;
  s3 *= k;
  float cellToM = tileM * k;
  bool nearTile = tileM < uMatTile[layer].x * 1.5;
  float l1 = float(layer), l2 = float(layer), l3 = float(layer);
  float k1 = 0.0, k2 = 0.0, k3 = 0.0;
  if (nearTile && !ABB(8)) {
    groundSlice(layer, hexCen(v1) * cellToM, l1, k1);
    groundSlice(layer, hexCen(v2) * cellToM, l2, k2);
    groundSlice(layer, hexCen(v3) * cellToM, l3, k3);
  }
  vec3 a1 = groundHexAlbedo(s1, l1);
  vec3 a2 = groundHexAlbedo(s2, l2);
  vec3 a3 = groundHexAlbedo(s3, l3);
#ifdef KILL_NORM
  // cost-probe arm (\`?tk=NORM\`): the three detail reads of the hex frame go,
  // the three albedo reads stay; the neutral texel keeps height 0.5 and a flat
  // normal, so the blend and the shading normal are still produced.
  vec3 d1 = vec3(0.5);
  vec3 d2 = vec3(0.5);
  vec3 d3 = vec3(0.5);
#else
  vec3 d1 = texture2D(uMatDetail, vec3(s1, l1)).rgb;
  vec3 d2 = texture2D(uMatDetail, vec3(s2, l2)).rgb;
  vec3 d3 = texture2D(uMatDetail, vec3(s3, l3)).rgb;
#endif
  vec3 lum = sqrt(vec3(
    dot(a1, vec3(0.299, 0.587, 0.114)),
    dot(a2, vec3(0.299, 0.587, 0.114)),
    dot(a3, vec3(0.299, 0.587, 0.114))));
  vec3 W = mix(vec3(1.0), lum, 0.6) * pow(w, vec3(uHexA.z));
  W /= max(W.x + W.y + W.z, 1e-5);
  slotOut = W.x >= W.y ? (W.x >= W.z ? k1 : k3) : (W.y >= W.z ? k2 : k3);
  alb = max(W.x * a1 + W.y * a2 + W.z * a3, vec3(0.0)) * uMatTint[layer];
  hgt = dot(W, vec3(d1.b, d2.b, d3.b));
  // each copy's normal comes back rotated by its own cell rotation
  nxy = r1 * (d1.xy * 2.0 - 1.0) * W.x + r2 * (d2.xy * 2.0 - 1.0) * W.y +
        r3 * (d3.xy * 2.0 - 1.0) * W.z;
#ifdef KILL_SRAO
  // cost-probe arm (\`?tk=SRAO\`): the three (roughness, AO) reads go; albedo and
  // detail stay fetched, and the shipped means' roughness/AO stand in.
  sr = vec2(0.6, 1.0);
#else
  sr = texture2D(uMatSRAO, vec3(s1, l1)).rg * W.x + texture2D(uMatSRAO, vec3(s2, l2)).rg * W.y +
       texture2D(uMatSRAO, vec3(s3, l3)).rg * W.z;
#endif
}

/** One triplanar plane: hex near (hexMix > 0.02), per-cell otherwise. */
void groundPlane(int layer, vec2 uv, float tileM, float hexMix,
                 out vec3 a, out float h, out vec2 nxy, out vec2 s, out float k) {
  if (hexMix > 0.02) groundLayerHex(layer, uv, tileM * 2.0, a, h, nxy, s, k);
  else groundLayer(layer, groundUv(uv, tileM, 0.0), a, h, nxy, s, k);
}

/** The layer on the three axis planes (detail follows a face instead of
 * smearing down it). Planes with zero weight are not sampled; the caller keeps
 * at most two. Each plane's tangent normal maps back with the face's own sign. */
void groundLayerTriplanar(
    int layer, vec3 p, vec3 w, float hexMix,
    out vec3 alb, out float hgt, out vec3 nWorld, out vec2 sr, out float slotOut) {
  float tileM = uMatTile[layer].x;
  vec3 a1 = vec3(0.0), a2 = vec3(0.0), a3 = vec3(0.0);
  float h1 = 0.0, h2 = 0.0, h3 = 0.0;
  vec2 n1xy = vec2(0.0), n2xy = vec2(0.0), n3xy = vec2(0.0);
  vec2 s1 = vec2(0.0), s2 = vec2(0.0), s3 = vec2(0.0);
  float k1 = 0.0, k2 = 0.0, k3 = 0.0;
  if (w.x > 0.0) groundPlane(layer, p.zy, tileM, hexMix, a1, h1, n1xy, s1, k1);
  if (w.y > 0.0) groundPlane(layer, p.xz, tileM, hexMix, a2, h2, n2xy, s2, k2);
  if (w.z > 0.0) groundPlane(layer, p.xy, tileM, hexMix, a3, h3, n3xy, s3, k3);
  alb = a1 * w.x + a2 * w.y + a3 * w.z;
  hgt = h1 * w.x + h2 * w.y + h3 * w.z;
  sr = s1 * w.x + s2 * w.y + s3 * w.z;
  slotOut = w.x >= w.y ? (w.x >= w.z ? k1 : k3) : (w.y >= w.z ? k2 : k3);
  vec3 s = sign(p);
  nWorld = normalize(
    vec3(s.x, -n1xy.y, -n1xy.x) * w.x +
    vec3(-n2xy.x, s.y, -n2xy.y) * w.y +
    vec3(-n3xy.x, -n3xy.y, s.z) * w.z);
}

/** One layer on the GROUND plane at one tile size: hex where the repeat is
 * resolvable, per-cell beyond, and a blend of the two results across the
 * handover (a rotation step at every cell edge would otherwise be a grid line). */
void groundLayerSample(
    int layer, vec2 p, float tileM, float hexMix,
    out vec3 alb, out float hgt, out vec2 nxy, out vec2 sr, out float slotOut) {
  if (ABB(4)) { // A/B: plain world uv, no anti-repeat frame at all
    groundLayer(layer, p / max(tileM, 1e-3), alb, hgt, nxy, sr, slotOut);
    slotOut = 0.0;
    return;
  }
  if (hexMix > 0.02) {
    groundLayerHex(layer, p, tileM, alb, hgt, nxy, sr, slotOut);
    if (hexMix < 1.0) {
      vec3 pa;
      float ph;
      vec2 pnxy;
      vec2 psr;
      float plainSlot; // the per-cell form never switches scan
      groundLayer(layer, groundUv(p, tileM, uGroundC.x), pa, ph, pnxy, psr, plainSlot);
      alb = mix(pa, alb, hexMix);
      hgt = mix(ph, hgt, hexMix);
      nxy = mix(pnxy, nxy, hexMix);
      sr = mix(psr, sr, hexMix);
    }
  } else {
    groundLayer(layer, groundUv(p, tileM, uGroundC.x), alb, hgt, nxy, sr, slotOut);
  }
}
`,We=`/* ground/groundLayers.glsl - sample ONE material layer at one place.
 *
 * Every reader returns the same five things: linear albedo, height ramp,
 * tangent normal xy (or a world normal for triplanar), scanned (roughness, AO),
 * and the scan slot it drew (0 = the layer's base scan) for debug view 5.
 * Forms, cheapest last:
 *   groundLayerHex        three hex-cell copies (Mikkelsen, "Practical
 *                         Real-Time Hex-Tiling", JCGT 2022) with variant scans
 *   groundLayerTriplanar  the same on the two dominant axis planes (faces)
 *   groundLayerSample     ground plane: hex near, per-cell rotation far, and a
 *                         blend of the two RESULTS across the handover
 *   groundLayer           one plain fetch at a uv
 * Albedo bytes are sRGB, every other channel linear, so the decode is here on
 * RGB only (an sRGB format would decode the height ramp too).
 * How to change safely: albedo, height, normal AND roughness/AO must use the same
 * weights and uvs; an AO read on a different grid prints that grid into the light. */

/** ~30 m biome colour drift, 0..1. Twin of biomeShift() in world/materials/warp.ts. */
float biomeShift(vec2 p, vec2 periodM) {
  return 0.5 +
    (sin(6.28318530718 * (0.6 * p.x + 0.8 * p.y) / periodM.x) +
     0.5 * sin(6.28318530718 * (-0.87 * p.x + 0.5 * p.y) / periodM.y)) / 3.0;
}

/** Exact sRGB -> linear, per channel. */
vec3 groundSrgb(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}

/** Canopy slope cut: nothing stands on a flank. CPU twin MaterialFields.forestSlopeCut. */
float forestSlopeCut(float slopeDeg) {
  return 1.0 - smoothstep(uForestSlope.x, uForestSlope.x + uForestSlope.y, slopeDeg);
}

/** Signed curvature -1..1 (+ convex), baked per world position into uHeight.a
 * by workers/terrainJob.ts with the CPU rule bake's own taps, so tile and LOD
 * borders carry the same number (differencing here broke at every border). */
float groundCurvature(vec2 tex) {
  return texture2D(uHeight, tex).a;
}

/** Ground-plane uv with the per-cell anti-repeat: one of four 90 deg rotations
 * and a mirror for a share of cells (the only changes that keep tile edges on
 * integer uv, so neighbours still meet at a wrap), plus a slow seamless drift. */
vec2 groundUv(vec2 p, float tileM, float flipShare) {
  vec2 cell = floor(p / tileM);
  float h = hash12(cell);
  vec2 local = p - cell * tileM;
  vec2 q = local;
  if (h >= 0.25) {
    q = (h < 0.5) ? vec2(-local.y, local.x) : ((h < 0.75) ? -local : vec2(local.y, local.x));
  }
  if (h > 1.0 - flipShare) q.x = -q.x;
  vec2 drift = vec2(gNoise(p / (tileM * 5.0)), gNoise(p / (tileM * 5.0) + 17.31)) - 0.5;
  return q / tileM + drift * 0.24;
}

/** One plain fetch of \`layer\` at \`uv\`. Only the hex frame switches scans, so
 * the slot is always 0 here. */
void groundLayer(int layer, vec2 uv, out vec3 alb, out float hgt, out vec2 nxy, out vec2 sr,
                 out float slotOut) {
  vec3 at = vec3(uv, float(layer));
  slotOut = 0.0;
  // cost-probe arms: \`?tk=NORM\` drops the detail (normal + height) read and
  // keeps albedo and (roughness, AO); \`?tk=SRAO\` drops the (roughness, AO) read
  // and keeps the other two. The uv stays live through the fetches that remain,
  // and every output is still written, so an arm prices its own sampler set.
#ifdef KILL_NORM
  nxy = vec2(0.0);
  hgt = 0.5;
#else
  nxy = texture2D(uMatDetail, at).xy * 2.0 - 1.0;
  hgt = texture2D(uMatDetail, at).b;
#endif
  alb = groundSrgb(texture2D(uMatAlbedo, at).rgb) * uMatTint[layer];
#ifdef KILL_SRAO
  sr = vec2(0.6, 1.0);
#else
  sr = texture2D(uMatSRAO, at).rg;
#endif
}

/** Which scan a hex cell shows: a smooth value-noise field at the cell centre
 * (one scan per irregular 10-30 m patch) plus a per-cell hash of +-uVarJitter/2,
 * so a patch border is ragged at cell scale instead of a clean iso-line. */
void groundSlice(int layer, vec2 cellM, out float slice, out float slot) {
#ifdef KILL_VARIANT
  // cost-probe arm (\`?tk=VARIANT\`, CP1.11g): every hex cell shows the layer's OWN scan,
  // so this arm prices the variant patches themselves - the 22 m noise patches whose
  // \`floor()\` edge is a hard rim, and the pivot that pulls each variant onto the base.
  slice = float(layer);
  slot = 0.0;
  return;
#endif
  /* P2a-R (docs/P2_REAL_GROUND.md, the foggy-pine-trail way: two surfaces, one weight):
   * inside the walked strip the dirt and pebble rows show the SCANNED trail surface -
   * the same hex frame, mip chain, normal, roughness and AO any other ground gets -
   * instead of a painted procedural grain. Unarmed the table is (0, .) and nothing here
   * moves, so every live pixel is the pixel it was. */
  vec2 ts = uMatTrailScan[layer];
  // \`?tk=TRAILSCAN\` prices the scanned tread with the frame still computed (P3j item 2).
#ifndef KILL_TRAILSCAN
  if (ts.x > 0.0 && gTrailSet && gTrail.edge > ts.y) {
    slice = ts.x - 1.0;
    slot = 1.0;
    return;
  }
#endif
  vec2 vt = uMatVar[layer];
  if (vt.y < 1.5) {
    slice = float(layer);
    slot = 0.0;
    return;
  }
  float n = gNoise(cellM / VARIANT_PATCH_M + float(layer) * 7.13) * 0.7 +
            gNoise(cellM / (VARIANT_PATCH_M * 0.37) + 3.1) * 0.3;
  float jit = (hexHash(cellM / 8.0 + float(layer) * 3.7).x - 0.5) * uVarJitter;
  float u = clamp((n - 0.5) * 2.2 + 0.5 + jit, 0.0, 0.999);
  slot = floor(u * vt.y);
  slice = slot < 0.5 ? float(layer) : vt.x + slot - 1.0;
}
`,Ge=`/* ground/groundMoss.glsl - stage 5 of groundShade: moss painted as a ground
 * material (not geometry).
 *
 * Mask: a threshold on patch noise with the site conditions as BIASES
 *   (lib/moss.glsl mossBias + mossMaskAt - the grass pass calls the same pair,
 *   so the blade cull and the paint cannot drift apart). Homes: canopy, wet
 *   ground, rock/gravel, wet hollows; never sand.
 * Paint: Racomitrium grey-green (dry -> wet by moisture), the moss scan's
 *   LUMINANCE as cushion detail (never its chroma), cm shoot tips under 6 m.
 *   Its VALUE is clamped to the darker of the meadow floor and the pixel's own
 *   ground (0.45-1.1x), so a cushion is never a bright decal nor a dark hole:
 *   it differs from the meadow by hue and texture only.
 * Relief: lump + grain noise gradients (to 15 m) and the tips tile gradient
 *   (to 6 m, amp 0.12: steeper tilts go black at a low sun and read as camo).
 * Debug: \`?dbg=50\` mask, \`?mossgl=0\` / \`?off=1024\` switch it off. */

/** Splat weights of the moss homes at this pixel. */
float groundMossBias(GroundRules gr, out float sandW) {
  float rockW = 0.0;
  float grassW = 0.0;
  float forestW = 0.0;
  sandW = 0.0;
  for (int i = 0; i < SPLAT_TOP; i++) {
    int id = int(gr.layerIds[i] + 0.5);
    if (id == int(uMossRock.x) || id == int(uMossRock.y) || id == int(uMossRock.z))
      rockW += gr.weights[i];
    if (id == int(uMossGrass)) grassW += gr.weights[i];
    if (id == int(uMossSand)) sandW += gr.weights[i];
    if (id == int(uMossForest)) forestW += gr.weights[i];
  }
  float wetHollow = grassW * smoothstep(0.6, 0.85, gr.moisture) * smoothstep(0.0, 0.2, -gr.ruleCurv);
  return mossBias(gr.moisture, rockW, wetHollow, grassW, forestW);
}

/** The moss colour before the value clamp: tint, half macro swing, 2 m
 * patchiness, scan luminance detail, cm tips. */
vec3 groundMossColour(GroundIn gi, GroundRules gr, vec4 m, float mossMask, float cmGain) {
  vec2 xz = gi.world.xz;
  vec3 mossCol = groundSrgb(mix(uMossDry, uMossWet, clamp(gr.moisture, 0.0, 1.0)));
  mossCol *= 1.0 + uMacro.x * 1.0 * m.x;
  mossCol *= 0.85 + 0.3 * gNoise(xz / 2.0);
  float lum = 1.0;
  if (uMossPhoto.w > 0.5 && mossMask > 0.15) {
    float ra = gNoise(xz / 3.0 + 57.1) * 6.2831853;
    mat2 rrot = mat2(cos(ra), -sin(ra), sin(ra), cos(ra));
    vec2 muv = (rrot * xz) / uMossPhoto.y;
    lum = dot(texture2D(uMatAlbedo, vec3(muv, uMossPhoto.x)).rgb, vec3(0.3, 0.59, 0.11));
  }
  float detail = mix(1.0, 0.6 + 0.8 * lum / uMossPhoto.z, mossMask);
  if (cmGain > 0.0) {
    float cmTips = texture(uMossTips, xz * uMossTipsInv).r;
    float fuzz = 0.6 * gNoise(xz / 0.015) + 0.4 * gNoise(xz / 0.006);
    mossCol *= mix(1.0, (0.85 + 0.3 * cmTips) * (0.85 + 0.3 * fuzz), cmGain);
  }
  return mossCol * detail;
}

/** Cushion relief: grain (uMoss.w) + lump (uMoss.z) gradients faded by 15 m,
 * plus the tips tile gradient (1 cm step) under 6 m. */
vec2 groundMossTilt(GroundIn gi, float cmGain) {
  vec2 xz = gi.world.xz;
  float el = max(uMoss.w, 0.02) * 0.5;
  float eh = max(uMoss.z, 0.1) * 0.5;
  float gx =
    (gNoise((xz + vec2(el, 0.0)) / uMoss.w) - gNoise((xz - vec2(el, 0.0)) / uMoss.w)) *
      (uMoss.y * 0.3 / (2.0 * el)) +
    (gNoise((xz + vec2(eh, 0.0)) / uMoss.z) - gNoise((xz - vec2(eh, 0.0)) / uMoss.z)) *
      (uMoss.y / (2.0 * eh));
  float gz =
    (gNoise((xz + vec2(0.0, el)) / uMoss.w) - gNoise((xz - vec2(0.0, el)) / uMoss.w)) *
      (uMoss.y * 0.3 / (2.0 * el)) +
    (gNoise((xz + vec2(0.0, eh)) / uMoss.z) - gNoise((xz - vec2(0.0, eh)) / uMoss.z)) *
      (uMoss.y / (2.0 * eh));
  float bumpGain = 1.0 - smoothstep(6.0, 15.0, gi.viewZ);
  gx *= bumpGain;
  gz *= bumpGain;
  if (cmGain > 0.0) {
    float ce = 0.01;
    float cwx = texture(uMossTips, (xz + vec2(ce, 0.0)) * uMossTipsInv).r -
                texture(uMossTips, (xz - vec2(ce, 0.0)) * uMossTipsInv).r;
    float cwz = texture(uMossTips, (xz + vec2(0.0, ce)) * uMossTipsInv).r -
                texture(uMossTips, (xz - vec2(0.0, ce)) * uMossTipsInv).r;
    gx += cwx * (uMoss.y * 0.12 / (2.0 * ce)) * cmGain;
    gz += cwz * (uMoss.y * 0.12 / (2.0 * ce)) * cmGain;
  }
  return vec2(gx, gz);
}

/** Stage 5 entry. grassColLum/groundAo come from groundUnderGrass. */
void groundMoss(GroundIn gi, GroundRules gr, vec4 m, float grassColLum, float groundAo,
                inout GroundOut go, inout GroundDebug dbg, float guFade) {
  if (!(uMoss.x > 0.0 && !OFFB(1024))) return;
  float sandW;
  float bias = groundMossBias(gr, sandW);
  float slopeDeg = degrees(acos(clamp(go.nrm.y, 0.0, 1.0)));
  float mossMask = clamp(mossMaskAt(gi.world.xz, bias, slopeDeg, gi.viewZ, uMoss.x), 0.0, 1.0);
  mossMask *= 1.0 - sandW;
  // The whole paint (darken, colour, rough, tilt) rides this mask, so
  // one multiply fades all of it across uMossUnderFade; past the far end the
  // caller skips the stage before mossMaskAt's noise runs.
  mossMask *= guFade;
  // darken under the mask first (the blades apply the same factor), then paint
  go.albedo *= mix(1.0, uMossHollowDark, clamp(mossMask * 2.0, 0.0, 1.0));
  dbg.moss = mossMask;
  if (mossMask <= 0.01) return;
  float cmGain = 1.0 - smoothstep(2.0, 6.0, gi.viewZ);
  vec3 mossLit = groundMossColour(gi, gr, m, mossMask, cmGain);
  float mossLum = max(1e-4, dot(mossLit, vec3(0.2126, 0.7152, 0.0722)));
  float baseLum = max(1e-4, dot(go.albedo, vec3(0.2126, 0.7152, 0.0722)));
  float refLum = grassColLum > 0.0 ? min(baseLum, grassColLum * groundAo) : baseLum;
  go.albedo = mix(go.albedo, mossLit * clamp(refLum / mossLum, 0.45, 1.1), mossMask);
  go.sr.x = mix(go.sr.x, uMossRough, mossMask);
  vec2 tilt = groundMossTilt(gi, cmGain);
  go.nrm = normalize(mix(go.nrm, normalize(go.nrm + vec3(tilt.x, 0.0, tilt.y)), mossMask));
}
`,Ke=`/* ground/groundRules.glsl - stage 1 of groundShade: which layers the splat
 * rules pick here, and the distance-driven blend weights.
 *
 * The LAYER CHOICE is lib/splat.glsl's alone (the CPU twin world/materials/
 * splat.ts asks the same question), so a CPU bake and this shader cannot
 * disagree. The rules threshold on the LANDFORM slope (LOW cut, 160 m band
 * limited): a rule reacting to a 3 m dip paints a camouflage spot that size.
 * Rule inputs are warped (long bend) and frayed (6 m / 25 m), so a border is a
 * ragged front, not a contour of the field. */

void groundRules(GroundIn gi, out GroundRules gr) {
#ifdef KILL_RULES
  // cost-probe arm (\`?tk=RULES\`): the whole rule stage - the field and
  // curvature fetches, the warp/fray noise and the top-K pick - is replaced by
  // one constant pick. Every later stage (fades, blend, detail, moss, lighting)
  // still runs on it, so this arm prices groundRules itself.
  gr.slopeDeg = 20.0;
  gr.landSlopeDeg = 20.0;
  gr.moisture = 0.5;
  gr.forestRaw = 0.3;
  gr.forest = 0.3;
  gr.curv = 0.0;
  gr.ruleSlope = 20.0;
  gr.ruleCurv = 0.0;
  gr.ruleMoist = 0.5;
  gr.fifth = 0.0;
  gr.n = SPLAT_TOP;
  for (int i = 0; i < SPLAT_TOP; i++) {
    gr.layerIds[i] = float(i);
    gr.weights[i] = 0.4 - 0.1 * float(i);
  }
  return;
#endif
  gr.slopeDeg = degrees(acos(clamp(gi.meshNormal.y, -1.0, 1.0)));
  gr.landSlopeDeg = degrees(acos(clamp(gi.landformN.y, -1.0, 1.0)));
  vec2 fieldUv = gi.world.xz * uFieldInv + 0.5;
  // A/B 64: mip 0 (the field's far mips are 256-512 m texels and draw facets)
  vec2 fld = ABB(64) ? textureLod(uField, fieldUv, 0.0).rg : texture2D(uField, fieldUv).rg;
  gr.forestRaw = fld.g;
  gr.moisture = fld.r;
  gr.forest = fld.g * forestSlopeCut(gr.landSlopeDeg);
  gr.curv = groundCurvature(gi.tex);
  vec2 xz = gi.world.xz;
  gr.ruleSlope = gr.landSlopeDeg + uWarpA.x * splatWarpS(xz) + uRagged.x * ragged(xz, 0.0);
  float ruleHeight = gi.world.y + uWarpA.y * smoothstep(6.0, 60.0, gi.world.y) * splatWarpH(xz) + uRagged.y * ragged(xz, 137.0);
  gr.ruleCurv = clamp(gr.curv + uRagged.z * ragged(xz, 411.0), -1.0, 1.0);
  gr.ruleMoist = clamp(gr.moisture + uRagged.w * ragged(xz, 733.0), 0.0, 1.0);
  // The worn path, if any is loaded (lib/trail.glsl): two 0..1 numbers, both 0
  // in the shipped world.
  vec2 trailInfl = gTrailSet ? trailInfluenceOf(gTrail) : trailInfluenceAt(xz, ragged(xz, 77.0)); // L1: the frame main() computed once
  splatTop(gr.ruleSlope, ruleHeight, gr.ruleCurv, gr.ruleMoist, gr.forest, trailInfl,
           gr.layerIds, gr.weights, gr.n, gr.fifth);
}

/** The rule answers the caller and the debug views read: the sand share (the
 * beach gate reads the same rule table instead of a second altitude number),
 * the runner-up's share and id, and the three thresholded inputs. */
void groundRuleSummary(GroundRules gr, inout GroundOut go) {
  go.slopeDeg = gr.slopeDeg;
  go.sandWeight = 0.0;
  for (int i = 0; i < SPLAT_TOP; i++)
    if (i < gr.n && gr.layerIds[i] == uSandLayer) go.sandWeight += gr.weights[i];
  go.secondWeight = gr.n > 1 ? gr.weights[1] : 0.0;
  // ids are floats: convert explicitly (ANGLE rejects float vs int -1)
  go.secondLayer = gr.n > 1 ? int(gr.layerIds[1] + 0.5) : -1;
  go.ruleFields = vec3(gr.ruleSlope, gr.ruleCurv, gr.ruleMoist);
  go.layerOut = int(gr.layerIds[0] + 0.5);
}

/* ground texture near-only (config/perfLook.ts, \`?gDetailM=D\`): on the pixels
 * the grass-cover rules call covered (gd > uTexNear.y) the texture fades to the
 * stored mean of THIS spot across (D, 2D) - a band as wide as D, never a step -
 * and the far colour IS the mean the near texture averages to, so brightness and
 * hue do not shift across the band while the macro tone swing still runs (it
 * multiplies after the mix). Rock and bare ground keep their texture at every
 * distance. useTex follows texFade to 0, so the layer fetches stop with the
 * look; uTexNear.x = 0 leaves both untouched (the pre-switch build). */
void texNearFade(float gd, float viewZ, inout GroundFades f) {
  if (uTexNear.x <= 0.0 || gd <= uTexNear.y) return;
  f.texFade = min(f.texFade, 1.0 - smoothstep(uTexNear.x, 2.0 * uTexNear.x, viewZ));
  f.useTex = f.useTex && viewZ < 2.0 * uTexNear.x;
}

/** The triplanar gate and the axis-plane weights for one fragment.
 * \`uGroundB\` = (triplanarDeg, triplanarRampDeg, triplanarMaxM, triplanarFadeM) from
 * \`splat.render\`. RL11h CP1.11h: the gate used to be a hard \`slopeDeg > uGroundB.x\`, so a
 * patch whose mesh slope crossed 40 deg switched its whole scan projection on at once -
 * that step is the far1 oval's rim and the camo edges over the far meadow, because the
 * side projections of a top-down photo read far darker than the scan itself (the X plane
 * \`p.zy\` is ~4x darker at far1; \`?tk=TRIPX|TRIPY|TRIPZ\` name them). And \`axisW.y\` went to
 * ZERO at triplanarDeg + triplanarRampDeg, so a 49 deg grass bank lost its own top-down
 * scan entirely and lost its soil read with it. Both are ramps now, and the top scan keeps
 * \`splat.render.triplanarTopFloor\` of itself on the steepest face. */
void groundTriplanar(vec3 meshNormal, float slopeDeg, float viewZ,
                     out float triMix, out vec3 planeW) {
  float triRamp = max(uGroundB.w, 1.0);
  triMix = smoothstep(uGroundB.x - uGroundB.y, uGroundB.x, slopeDeg) *
           (1.0 - smoothstep(uGroundB.z - triRamp, uGroundB.z + triRamp, viewZ));
  planeW = vec3(0.0, 1.0, 0.0);
  if (triMix <= 0.0) return;
  vec3 axisW = pow(abs(meshNormal), vec3(4.0));
  // a bank keeps its own top-down scan down to uTriTopFloor, never below it
  axisW.y *= mix(uTriTopFloor, 1.0,
                 1.0 - smoothstep(uGroundB.x, uGroundB.x + uGroundB.y, slopeDeg));
  // keep the two dominant planes: everything under the median weight ramps out
  float med = max(min(axisW.x, axisW.y), min(max(axisW.x, axisW.y), axisW.z));
  // a \`step()\` here dropped a plane outright at an iso-line, which is a hard rim on
  // every bank. Ramp over the lower half of the median instead (0.5 is the only literal
  // the config rule allows here, and it is the softer of the two knees).
  axisW *= smoothstep(med * 0.5, med, axisW);
  axisW /= max(axisW.x + axisW.y + axisW.z, 1e-5);
  planeW = mix(vec3(0.0, 1.0, 0.0), axisW, triMix);
}

/** Every distance blend, all smoothsteps (a hard cut at a fixed view distance
 * is an iso-distance contour of the camera):
 *   layer budget: 4 layers inside layersNearM, 2 by layersMidM, the runner-up
 *     never below GROUND_TWO_FLOOR (one layer is winner-takes-all plates);
 *   farMix: meso tile -> far tile from avgFromM (the detail ring R) to uFarScale;
 *   texFade: textured -> stored mean, reaching 0 exactly where useTex stops;
 *   hexMix / triHexMix: hex anti-repeat near only (faces: nearer still);
 *   triMix + planeW: triplanar on steep faces, at most the two dominant planes. */
void groundFades(GroundIn gi, float slopeDeg, float gd, out GroundFades f) {
  float viewZ = gi.viewZ;
  f.fade34 = 1.0 - smoothstep(uGroundA.x, max(uGroundA.y, uGroundA.x + GROUND_BAND_M), viewZ);
  f.fade2 = 1.0 - (1.0 - GROUND_TWO_FLOOR) *
          smoothstep(uGroundA.z, max(uGroundA.z, uGroundA.y) + GROUND_BAND_M, viewZ);
  f.farMix = smoothstep(uGroundC.z, max(uFarScale, uGroundC.z + 1.0), viewZ);
  f.texFade = 1.0 - smoothstep(uGroundC.z, uGroundC.w, viewZ);
  if (ABB(32)) f.texFade = 0.0;
  f.useTex = viewZ < uGroundC.w;
  texNearFade(gd, viewZ, f);
  f.hexMix = 1.0 - smoothstep(uHexB.x, uHexB.x + max(uHexB.y, 1.0), viewZ);
  f.triHexMix = 1.0 - smoothstep(max(uHexC.x - uHexC.y, 0.0), max(uHexC.x, 1.0), viewZ);
  groundTriplanar(gi.meshNormal, slopeDeg, viewZ, f.triMix, f.planeW);
  // cost-probe arms (debug/kills.ts \`?tk=\`): zero one fade term at a time.
  // The define is absent on every normal URL, so the block is preprocessed out.
#ifdef KILL_NOHEX
  f.hexMix = 0.0; f.triHexMix = 0.0;
#endif
#ifdef KILL_NOTRI
  f.triMix = 0.0; f.planeW = vec3(0.0, 1.0, 0.0);
#endif
/* RL11h CP1.11h plane probes (\`?tk=TRIPX\`, \`TRIPY\`, \`TRIPZ\`): force ONE triplanar plane
 * and read its box mean, which names the dark plane at a bank (CP1.11h step 1). */
#ifdef KILL_TRIPX
  f.triMix = 1.0; f.planeW = vec3(1.0, 0.0, 0.0);
#endif
#ifdef KILL_TRIPY
  f.triMix = 1.0; f.planeW = vec3(0.0, 1.0, 0.0);
#endif
#ifdef KILL_TRIPZ
  f.triMix = 1.0; f.planeW = vec3(0.0, 0.0, 1.0);
#endif
#ifdef KILL_LAY2
  f.fade34 = 0.0;
#endif
#ifdef KILL_NOTEX
  f.texFade = 0.0; f.useTex = false;
#endif
  // Cost-probe runtime arm (default uFlatPast 0 -> every stage everywhere,
  // the shipped path): past the flat line the ground is the stored-mean form
  // unless uStageMask re-admits a stage, so one boot prices every stage per band.
  if (!stageAt(2.0, gi.viewZ)) { f.hexMix = 0.0; f.triHexMix = 0.0; }
  if (!stageAt(4.0, gi.viewZ)) { f.triMix = 0.0; f.planeW = vec3(0.0, 1.0, 0.0); }
  if (!stageAt(8.0, gi.viewZ)) f.fade34 = 0.0;
  if (!stageAt(16.0, gi.viewZ)) { f.texFade = 0.0; f.useTex = false; }
  // L3 grass-cover cost arm (?gCover=1): in the uCoverArm.z..w band, where the
  // splat says the pixel is under a grass carpet (gd > uCoverArm.y), the near
  // blades hide the ground texture, so the hex anti-repeat and the 3rd/4th splat
  // layers drop there. Past uCoverArm.w the sward is sub-pixel and the ground
  // shows through the gaps, so it keeps full detail (the far/vista look). Inside
  // the band, or with the arm off (uCoverArm.x == 0), nothing changes - golden.
  if (uCoverArm.x > 0.0 && gd > uCoverArm.y && viewZ > uCoverArm.z && viewZ < uCoverArm.w) {
    f.hexMix = 0.0; f.triHexMix = 0.0; f.fade34 = 0.0;
  }
  // ?gCheap=1 cost arm: inside the blade ring (viewZ < radiusM) where the splat
  // says the pixel is under a dense sward (gd > thresh), every ground stage is
  // hidden by a blade, so the pixel is the stored floor colour (the macro tone
  // swing and the fine grain still run - they are ALU, not samplers).
  // Off (uCheapGrass.x == 0) leaves the shipped path untouched.
  if (uCheapGrass.x > 0.0 && gd > uCheapGrass.z && viewZ < uCheapGrass.y) {
    f.hexMix = 0.0; f.triHexMix = 0.0; f.triMix = 0.0; f.planeW = vec3(0.0, 1.0, 0.0);
    f.fade34 = 0.0; f.texFade = 0.0; f.useTex = false;
  }
}
`,qe=`/* ground/groundShell.glsl - ground shell (\`?gShell=1\`, \`?gFar=1\`): the parallax tuft shell.
 *
 * Purpose: between ~12 and ~80 m a blade field costs geometry faster than the
 *   pixels it can cover. This stage paints the sward on the GROUND instead:
 *   march the eye ray down through a thin layer above the hit point against a
 *   tiled tip-height field (render/grass/shellBake.ts) - parallax occlusion
 *   mapping (Widenka 2005), 6 steps, on the ground plane. Where the ray meets
 *   a tip, paint that tip's colour; where it falls to the floor between tufts,
 *   darken the gap: both together read as volume, at ~6 fetches and no triangles.
 * Inputs: gi.world, the built-in cameraPosition, grass cover \`gd\` (0..1, from
 *   groundGrassCover), uniforms uShellTex (RG8 tip field) and uShellA
 *   (tile size m, layer height m).
 * Output: go.albedo edited inside the band only; every edge is a smoothstep,
 *   so the shell fades in under the blades and out before the far tint.
 * Invariants: OFF (no G_SHELL define) compiles nothing here - golden is
 *   byte-identical; the march offset is length-clamped so grazing rays on
 *   steep faces cannot sample hundreds of metres away.
 * How to change safely: the band's near edge (uShellNear) must stay >= the blade
 *   field's cut (\`?gShell\` cuts at 20 m, \`?gFar\` at far.cutM - grassSystem) minus
 *   the fade width, or the swap shows as a ring. \`?gNear\` no longer pulls the
 *   band near: a tiled POM carpet under the blades reads copy-paste - ground
 *   paint is the floor's job. Keep STEPS >= 4.
 * RL2 RING FIX (user 06:05, "the first inner circle" on the aer1 fly plate). Both CP2.10
 * atlas-mean pulls below used to be UNCONDITIONAL, so every pixel of ground inside the
 * shell's 12-82 m band wore the clump-card atlas mean - the mean of the CANOPY as seen
 * from above - rather than its own floor colour. At cam aer1 the camera sits 1.7 m over a
 * crest looking down a steep drop, so the band's inner edge lands on a handful of pixels
 * and the boundary of that dark repaint is the disc with a bright rim the user pointed at:
 * luminance 26-39 inside the band against 55-62 for the same ground with \`?rk=CARDS\`
 * (~2x), while live reads flat there. It is the plate's only REAL_CARDS ground term not
 * already uAir-gated (the floor's own pull is - groundGrassFloor.glsl:121 - and FIX.1
 * established uAir = smoothstep(6,30, camY - groundY) is 0 at eye level). Ruled out by
 * measurement, each inside the 0.9-code dither noise: the card mesh's own shading
 * (grassCard.frag pull 0.6 -> 0.85 = 0.89 mean |dL|), the hand-over ramp width
 * (GRASS_CARDS_REAL fullM 22 -> 34 = 1 code, because the blades a wider ramp hands back
 * are sub-pixel), the shadow cascades, POM, the drift streaks, the mottle, the grass stage.
 * Both pulls now ride \`uAir\`: from a plane the ground still wears the canopy mean, at eye
 * level it stops doing so - measured at c1 real p2 4.7 -> 6.1, p50 67.1 -> 67.6, the
 * direction FIX.2's floor gate wants. Live never compiles this block (REAL_CARDS). */

#ifdef G_SHELL
uniform sampler2D uShellTex; // RG8: R = tip height (0..1), G = per-tuft colour jitter
#ifdef REAL_CARDS
// uCardAtlasMean (CP2.10) and uAir (FIX.1) are declared in groundGrassFloor.glsl,
// which lib/ground.glsl includes before this file - one declaration serves both.
#endif
uniform vec2 uShellA;        // (tile size m, layer height m) - shellBake.ts
uniform vec2 uShellNear;     // band fade-in (start m, full m) - default (12,16)
uniform vec4 uShellTone;     // \`?gTone=1\` (config/grass/tone.ts): (gapK, gapTintK, tipK, -);
                             // default (0.55, 0, 1, 0) = today's palette

#ifdef G_UNDER
uniform vec3 uUnder;             // (tip mix, gap mix, range m) - understory.ts
#endif
// \`inout\` is load-bearing: GLSL passes structs by value, so a plain \`GroundOut go\`
// parameter silently discarded every paint here (measured: gShell/gUnder/gNear
// plates byte-identical to flags-off; the sibling stages all take \`inout\`).
void groundShell(GroundIn gi, float cover, inout GroundOut go) {
  float d = distance(gi.world, cameraPosition);
  float band = smoothstep(uShellNear.x, uShellNear.y, d) * (1.0 - smoothstep(70.0, 82.0, d)) * cover;
#ifdef REAL_CARDS
  /* FIX.1 (planner 04:15, the user's aer1 plate): this band is a fixed 70-82 m
   * SPHERE AROUND THE EYE, so seen from a plane it is a hard-edged lighter disc
   * under the camera and its POM strokes are 1-2 px dashes over a dark sward.
   * Above AIR_FADE_V1.farM of ground the shell paints nothing - the ground and its
   * stand-in carry the field. uAir is 0 at eye level, so no walking plate moves. */
  band *= 1.0 - uAir;
#endif
  if (band <= 0.0) return;
#ifdef G_UNDER
  // the understory paints the near band: deep-green tip/gap mix below.
  float under = 1.0 - smoothstep(0.55 * uUnder.z, uUnder.z, d);
#endif
  // Continuous accumulation, not a binary first-hit: the worm-cam streaks
  // (arm bisect gUnder 13.8 vs A 10.8 ms) are the hard hit boundary of the 4-layer march
  // flickering pixel-to-pixel at grazing rays. Each layer now contributes a
  // smoothstep occlusion weight front-to-back, so a boundary covers ~2 px of
  // gradient instead of a 1-px coin flip; cov in {0,1} reproduces the old two
  // branches exactly.
  float cov = 0.0;
  float hitH = 0.0;
  float hitJ = 0.0;
  vec3 vd = gi.world - cameraPosition; // the eye ray, pointing down (vd.y < 0)
  float drop = max(-vd.y, 1e-3);       // metres of fall per metre of ray
  // 4 layers, not 6: POM fetches are the shell's whole fill cost (measured
  // +3.5-5 ms main at the worm cam once the stage actually painted);
  // 4 is the documented floor (header).
  float rem = 1.0;
  for (int k = 0; k < 4; k++) {
    float hf = 1.0 - (float(k) + 0.5) / 4.0; // layer fraction, top down
    vec2 off = vd.xz * ((hf * uShellA.y) / drop); // sample back toward the eye
    off = min(length(off), 3.0 * uShellA.y) * normalize(off + 1e-6); // grazing clamp
    vec2 s = texture(uShellTex, (gi.world.xz + off) / uShellA.x).rg;
    float w = smoothstep(hf - 0.06, hf + 0.06, s.r) * rem;
    cov += w;
    hitH += w * s.r;
    hitJ += w * s.g;
    rem -= w;
  }
  float hitHn = cov > 1e-4 ? hitH / cov : 0.0; // the colour the accumulated hit carries
  float hitJn = cov > 1e-4 ? hitJ / cov : 0.0;
  // a gap is deep sward shade, not dirt; \`?gTone\` deepens it and tints it green
  vec3 gapc = mix(go.albedo * mix(1.0, uShellTone.x, band), uLushColour * 0.10, band * uShellTone.y);
#ifdef G_UNDER
  gapc = mix(gapc, uLushColour * 0.07, band * under * uUnder.y);
#endif
  vec3 tip = uLushColour * (0.70 + 0.55 * hitJn) * (0.60 + 0.40 * hitHn) * uShellTone.z;
#ifdef REAL_CARDS
  // CP2.10 hand-over brightness, RL2-gated by uAir (header): the stroke mean (0.975 x
  // ~0.89 at the average hit height) normalised to the AERIAL ALBEDO (FIX.1c: it was
  // the card atlas mean); jitter ratios survive.
  tip *= mix(vec3(1.0), uAerialAlbedo / (uLushColour * uShellTone.z * 0.975 * (0.60 + 0.40 * 0.74)), uAir);
#endif
#ifdef G_UNDER
  tip = mix(tip, uLushColour * (0.16 + 0.20 * hitHn), under * uUnder.x);
#endif
  vec3 tipc = mix(go.albedo, tip, band * (0.35 + 0.45 * hitHn));
  go.albedo = mix(gapc, tipc, cov);
#ifdef REAL_CARDS
  // CP2.10: the whole shell composite (gap + tips + floor mix) lands on the aerial
  // albedo (FIX.1c; the atlas mean before it) - the tip law alone left the floor's
  // albedo too bright at h1. RL2 ring fix: uAir-gated. k 0.5 = the CP2.10 weight.
  go.albedo = mix(go.albedo, uAerialAlbedo, uAerialAlbedoK * uAir);
#endif
}
#endif
`,Je=`/* ground/groundState.glsl - the structs the ground stages pass along.
 *
 * groundShade (lib/ground.glsl) runs the stages in order; each stage reads the
 * structs written before it. One writer per field:
 *   GroundIn     the caller (terrain.frag.glsl)
 *   GroundRules  groundRules          which layers the splat rules pick, and why
 *   GroundFades  groundFades          every distance-driven blend weight
 *   GroundBlend  groundBlendLayers    the textured + stored-mean accumulators
 *   GroundOut    groundResolve, then the detail/grass/moss stages edit albedo/nrm/sr
 *   GroundDebug  any stage (read only by terrain debug views) */

struct GroundIn {
  vec3 world;       // world position, metres
  vec3 meshNormal;  // cut-blended mesh normal (unit)
  vec3 landformN;   // LOW-cut normal: the 160 m band-limited slope the rules use
  float viewZ;      // view depth, metres
  vec2 tex;         // node texel uv (curvature lookup)
  bool noFineGrain;   // debug A/B: skip the fwidth-driven macro fine grain
  bool noMacroBlock;  // debug A/B: skip the whole macro albedo block
  bool wantMacroStep; // debug view 44 only: evaluate groundMacro a second time
};

struct GroundRules {
  float layerIds[SPLAT_TOP]; // best first (float ids: the table packs floats)
  float weights[SPLAT_TOP];  // normalised to 1
  int n;                     // how many slots are real
  float slopeDeg;     // TRUE mesh slope, degrees (triplanar switch, lighting)
  float landSlopeDeg; // landform slope, degrees (unwarped)
  float moisture;     // field .r
  float forestRaw;    // field .g
  float forest;       // canopy after the slope cut
  float curv;         // baked curvature, -1..1, + = convex
  float ruleSlope;    // the warped, frayed inputs the bands thresholded on
  float ruleCurv;
  float ruleMoist;
  float fifth;        // best candidate that missed the top-K (debug view 22)
};

struct GroundFades {
  float fade34;    // weight of slots 2-3 (layer budget)
  float fade2;     // weight of slot 1 (never below GROUND_TWO_FLOOR)
  float farMix;    // meso tile -> far tile, and the far-only terms
  float texFade;   // textured -> stored mean
  bool useTex;     // any fetch at all (false past avgToM)
  float hexMix;    // hex anti-repeat -> per-cell form
  float triHexMix; // hex on projected faces (near only)
  float triMix;    // ground plane -> triplanar
  vec3 planeW;     // triplanar plane weights (x, y=ground, z)
};

struct GroundBlend {
  vec3 alb;    // sum of textured albedo x w2
  vec3 det;    // sum of detail normal x w2
  vec2 sr;     // sum of (roughness, AO) x w2
  vec2 srW;
  float hs;    // sum of w2
  vec3 avg;    // stored-mean albedo x rule weight
  vec3 avgSR;  // (roughness, AO, weight) sums for the stored mean
  float variantSlot; // scan slot of the slot with the largest w2
};

struct GroundOut {
  vec3 albedo;     // linear
  vec3 nrm;        // world shading normal
  int layerOut;    // winning layer id
  float slopeDeg;  // true surface slope, degrees
  vec2 sr;         // (roughness, AO)
  float sandWeight;   // sand layer's share of the splat (beach gate)
  float secondWeight; // runner-up's share (debug view 2)
  int secondLayer;    // runner-up id (debug view 4)
  vec3 ruleFields;    // (rule slope deg, rule curvature, rule moisture) (debug view 3)
  float variantSlot;  // scan the dominant slot drew (debug view 5)
  float grassCover;   // the grass cover the floor stage measured (lab softening)
};

struct GroundDebug {
  vec3 avg;      // stored-mean colour (view 18)
  vec3 tex;      // textured blend (view 19)
  float fade;    // texFade (view 20)
  vec3 sel;      // (scan slot, layer, tint luma) (view 21)
  float landSlope; // views 23-24
  float curv;
  float fifth;     // view 22
  vec4 weights;    // views 27-30
  vec4 layers;
  float hs;
  float n;
  float useTex;
  float forest;    // view 32
  float gd;        // views 33-35
  vec3 grassCol;
  float dens;
  float moss;      // view 50
  vec4 m;          // views 41-43
  vec2 xz;
  float macroStep; // view 44
};
`,Ye=`/* ground/groundUniforms.glsl - constants and uniforms of the ground material.
 *
 * Values come from src/config/{materials,splat,grass}.ts through
 * src/render/materials/groundUniforms.ts. The per-layer tables (uMatTile,
 * uMatTint, uMatHBlend, uMatAvgCol, uMatAvgRough, uMatVar*, uGrassDensityByLayer)
 * are members of the GroundTables uniform buffer (lib/groundTables.glsl), never
 * plain uniforms here: re-uploading array uniforms per drawn node cost frame time. */

#ifndef SPLAT_LAYERS
#define SPLAT_LAYERS 8
#endif

// share of the final normal taken from the texture detail: 1 near (crisp close
// ground), easing to 0.6 by 40 m so the mesh slope (the LOD morph) still shades
const float GROUND_NORMAL_DETAIL = 0.6;
const float GROUND_NORMAL_FULL_M = 8.0;
const float GROUND_NORMAL_FAR_M = 40.0;
// height-blend sharpening: full within NEAR, plain rule weights from FAR out
const float BLEND_SHARP_NEAR_M = 20.0;
const float BLEND_SHARP_FAR_M = 60.0;
// layer-count budget: the runner-up keeps this share of its weight at infinity,
// and every layer-count fade is at least BAND_M wide (a narrow fade at a fixed
// view distance draws an iso-distance contour of the camera)
const float GROUND_TWO_FLOOR = 0.28;
const float GROUND_BAND_M = 150.0;
// far world-XZ colour modulation strength on the stored-mean far ground
const float GROUND_AVG_NOISE = 0.4;
// procedural micro grain height amplitude, metres
const float MICRO_BUMP_M = 0.02;
// scanned AO also dims the DIRECT light by this share (full AO on the sun
// flattens a face, none makes crevices float); the ambient takes it fully
const float GROUND_AO_ON_KEY = 0.35;
const float GROUND_PI = 3.141592653589793;
// patch size of the variant-scan choice field, metres
const float VARIANT_PATCH_M = 22.0;

// ---- textures ----
uniform sampler2DArray uMatAlbedo; // RGBA8 sRGB albedo per layer/slice
uniform sampler2DArray uMatDetail; // RGBA8 tangent normal.xy*0.5+0.5 (OpenGL) + height
uniform sampler2DArray uMatSRAO;   // RGBA8 roughness, AO (half resolution)
uniform sampler2D uField;          // RG8 world field: r moisture, g canopy
uniform float uFieldInv;           // 1 / world size, metres
uniform sampler2D uHeight;         // node lattice; only .a (baked curvature) is read here

// ---- distance budget and anti-repeat ----
uniform vec4 uGroundA;  // layersNearM, layersMidM, layersOutM, heightCut
uniform vec4 uGroundB;  // triplanarDeg, triplanarRampDeg, triplanarMaxM, triplanarFadeM
uniform vec4 uGroundC;  // antiRepeatFlip, macroDesat, avgFromM, avgToM
uniform float uFarScale; // view distance where the meso tile reaches its far tile
uniform vec2 uTexNear; // (D m, grass-cover threshold): ground texture near-only; x=0 is off
uniform vec3 uHexB;     // hexNearM, hexRampM, microGrainM
uniform vec2 uHexC;     // triHexMaxM, triHexRampM
uniform float uVarJitter; // per-cell scan-slot jitter (groundSlice)
// ---- L3 grass-cover cost arm (?gCover=1) ----
// (enabled, cover threshold, near M, far M): in the near..far band, where the
// splat says the pixel is under a grass carpet (gd > threshold), the blades hide
// the ground texture, so hex anti-repeat and the 3rd/4th splat layers drop there.
// Past far M the blades are sub-pixel and the ground shows through, so it keeps
// full detail. Default (0, ., ., .) => the groundFades branch never fires.
uniform vec4 uCoverArm;
// ?gCheap=1 cost arm: (enabled, radiusM, coverThresh) - inside radiusM, where
// gd > coverThresh, the ground is the stored floor colour only.
uniform vec3 uCheapGrass;
uniform vec4 uMicro;    // albedo grain, normal mix, fade-in M, fade-out M
uniform vec3 uBiome;    // albedo swing, wavelength m, wavelength2 m
uniform vec2 uForestSlope; // canopy slope cut, degrees (cut, ramp)
uniform float uSandLayer;  // MAT_LAYER.sand

// ---- A/B switches (debug, 0 in normal play) ----
/* \`?off=<bits>\` disables one post-mix albedo term per bit: 1 far tint, 2 under-
 * grass tint, 4 micro grain, 16 shore/sand, 32 swash, 64 strata, 128 rain,
 * 256 underwater bed, 1024 the whole moss block. */
uniform int uOffMask;
#define OFFB(b) ((uOffMask & (b)) != 0)
/* \`?wg2ab=<bits>\`: 1 no sharpening, 2 fetched albedo -> stored mean, 4 plain
 * world UV, 8 scan slot 0, 16 no slot fades, 32 albedo = stored mean, 64 field
 * fetch at mip 0. */
uniform int uWg2Ab;
#define ABB(b) ((uWg2Ab & (b)) != 0)

// ---- L2.1 cost probe (dev-only; both defaults keep the shipped path) ----
/* \`?stageMask=<bits>\` + \`?flat=<m>\` / \`__STRAND.costProbe(flat, mask)\`: past
 * \`uFlatPast\` metres of view depth the ground draws the stored-mean FLAT form
 * (no textures, no hex, no triplanar, no slots 3-4, no detail); \`uStageMask\`
 * re-admits individual stages PAST that line, so \`stage - flat\` windows price
 * one stage per distance band in ONE boot. Bits: 1 strata, 2 hex, 4 triplanar,
 * 8 layer slots 3-4, 16 texture fetches, 32 micro grain, 64 biome tint,
 * 128 macro terms, 256 under-grass, 512 moss, 1024 far streaks. Inside the line
 * every stage always runs, and flat 0 (any normal URL) means no line at all:
 * the byte-identical shipped path. */
uniform int uStageMask;
uniform float uFlatPast;
/** true where stage \`bit\` runs: inside the flat line (or with no line), or past
 * it only if \`bit\` is set in \`uStageMask\`. */
bool stageAt(float bit, float distM) {
  if (uFlatPast <= 0.0 || distM <= uFlatPast) return true;
  return (uStageMask & int(bit)) != 0;
}

// ---- grass floor (the gaps between blades read as grass) ----
uniform float uGrassGroundTint; // 0 = off: how far grass ground goes to the blade mean
uniform vec2 uLabGround;      // lab only: (blade shade, mix weight at the final albedo); (0,0) = off
uniform float uCanopyAo;        // albedo multiplier under a full grass carpet
uniform float uFloorShadeK;     // sward floor shade: dark floor = canopyAo x this (docs/G9_SEAMLESS_GRASS.md item 2)
uniform float uFloorShadeRamp;  // how fast the shade ramps with blade share x drift
uniform vec2  uFloorShadeBand;  // the shade fades to 0 across (nearM, farM): blade share ~3 % at 40 m
uniform float uTriTopFloor;     // RL11h: share of the top-down scan a steep triplanar face keeps
#if defined(REAL_SWARD) && !defined(KILL_REAL_SWARD)
/* RL1.7 CP1.7: inside a DENSE sward (cover above ~0.6) the floor is the bottom of a volume,
 * not a surface in the open, so it takes one more multiply. Guarded so the live program does
 * not even carry the uniform; \`?rk=SWARD\` is the arm (docs/realism/R1_light_shadow.md CP1.7). */
uniform float uFloorDark;       // 1 = off (the live value); 0.45 = the real-mode cavity floor
#endif
#if defined(REAL_GROUND) && !defined(KILL_REAL_GROUND)
/* R3 CP3.2 (docs/realism/R3_ground.md): the THATCH FLOOR under the sward. What the eye finds
 * in a gap is last year's dead material, so the floor colour is pulled onto the winning
 * layer's own scan (CP3.1's \`meadow_thatch\` wins those tiles) and the scan's AO deepens the
 * hollows of its grain. Guarded, exactly like \`uFloorDark\` above: a live program does not
 * carry the uniform at all, so the shipped frame is byte-identical.
 * \`?rk=GROUND\` is the attribution arm - this is the FIRST term that define has ever owned
 * (RL3.1 measured it as a dead kill: \`GROUND\` was listed in \`debug/kills.ts\` and no shader
 * read \`KILL_REAL_GROUND\`), so a gap box that reads 0.000 against \`?real=1\` now means the
 * define never reached this program, and the program log is the place to look. */
uniform vec2 uFloor;            // (thatchMix, floorAoK); (0,0) = off, the live arm
#endif
/* CP2.5c (docs/realism/R2_grass.md): past the blade range the ground IS the canopy, seen
 * from above. NOT guarded by REAL_SWARD: user 09:50 widened the fix to live too ("it
 * happened before realism, an old bug"), so live and real run ONE code path and only the
 * VALUES differ (src/config/grass/standIn.ts). \`?tk=STANDIN\` compiles the term out.
 * No albedo here: the floor already wears \`bladeMeanCol\` (lib/meadow.glsl), the mean of
 * these same blades as rendered - a second canopy colour would double-count the light. */
uniform vec2  uStandInLift;     // (liftK = tip/transmission lift, wrap = the blades' half-lambert)
uniform vec3  uStandInTint;     // planner 11:50: per-channel pull toward the blades' rendered hue past the fade
/* RL2.5c-3: and the blades' TEXTURE. Past the blade range the ground loses its detail (the
 * band profile's |lap| falls), and the no-procedural-fragment-noise rule makes the fix a
 * baked tile, not a hash stack: one 256^2 RGBA8 fBm from render/materials/noiseTex.ts, four
 * independent fields in four channels, sampled three times at three scales. 0 = off, and
 * \`?tk=MOTT\` compiles the lookups out (both modes - the seam the user reported is in live).
 * NOISE_TILE_M mirrors NOISE_TILE_M in noiseTex.ts; a test pins the two together. */
uniform sampler2D uNoiseTex;
uniform float uStandInMott;
const float NOISE_TILE_M = 256.0;
uniform vec2 uMossUnderFade;    // L2.4a moss+under-grass fade (nearM, farM)
uniform float uTurfOn;          // 0 = turf pattern off (\`?turf=0\`)
uniform vec4 uTurfPhoto;        // turf scan luminance: (slice, tileM, avgLum, enabled)
uniform float uFieldScaleM;     // the blades' drift field cell, metres
uniform float uDryFieldMax;     // the blades' dryness cap
uniform vec2 uFieldDens;        // the blades' drift density range
uniform vec3 uLushColour;       // grass palette (config/grass.ts), linear
uniform vec3 uStrawColour;

// ---- moss as a ground material ----
uniform vec4 uMoss;          // (maskGain, bumpAmp m, lumpM, grainM)
uniform sampler2D uMossTips; // CPU-baked seamless cm tips tile
uniform float uMossTipsInv;  // 1 / tile metres
uniform vec3 uMossDry;       // sRGB dry moss
uniform vec3 uMossWet;       // sRGB wet moss
uniform float uMossRough;
uniform float uMossHollowDark; // albedo multiplier under the moss mask (same as the blades)
uniform vec3 uMossRock;      // splat ids of the rock/gravel homes
uniform float uMossGrass;    // grass_ground id
uniform float uMossSand;     // sand id (never mossed)
uniform float uMossForest;   // forest_floor id
uniform vec4 uMossPhoto;     // moss scan luminance: (slice, tileM, avgLum, enabled)
`,k=`/* impostor.vert.glsl (V1b) - one BAKED tree: a single quad, turned to the nearest
 * of the eight baked views, sized to the tree it stands for.
 * Purpose: past SCATTER_V1.tree.lodM a tree is a mark on the skyline, not an
 * object, so it costs one quad and one fetch instead of a few thousand triangles
 * (TERRAIN_GUIDE 15 "trees 0-2 km, impostors past ~300 m", PLAN V1b).
 * Spaces: aXZ / aCuts / uCamXZ world metres (+Y up); \`position\` is the variant's
 * quad in METRES (x across, y up from the root plate, the same extents the bake
 * framed); \`uv\` is 0..1 inside its atlas cell; out = world + clip.
 * Attributes: aXZ, aCuts, aParams (scale, albedo gain, model index) from the same
 *   interleaved record the mesh reads, plus aHeight (the variant's height at scale
 *   1). aRotTilt is deliberately NOT declared: a billboard has no yaw to apply, and
 *   declaring an attribute the geometry does not carry is a link error.
 * Uniforms: uCuts, uCamXZ, uFade/uFadeIn (the same dissolve pair as the mesh),
 *   uSway (see tree.vert.glsl), uAtlasCell = (1/views, 1/rows) of the atlas, the
 *   wind trio, and the macro field's three via lib/macro.glsl.
 * Outputs: vWorld/vNormal/vUv/vTint/vDry/vViewZ/vKeep - the mesh's set minus
 *   vLeaf, which only the mesh program declares.
 * Invariants:
 *   - the quad's world extents are the BAKE's extents, so a branch that was 20 cm
 *     wide in the picture is 20 cm wide in the world at any distance; only the
 *     instance scale changes it, which is what lets the mesh and the impostor
 *     crossfade without a size pop.
 *   - the billboard is CYLINDRICAL (camera right projected on the ground, world up):
 *     a full screen-facing quad would tilt the trees when the camera rolls or looks
 *     down a slope, and a grove on a hillside would look fallen.
 *   - the view index is the nearest baked azimuth, so the picture and the silhouette
 *     turn in 45 deg steps while the QUAD turns continuously: pop-free at the sizes
 *     this LOD is used at (the tree is under ~40 px tall there).
 *   - under \`SHADOW_PASS\` that azimuth comes from the SUN, not the eye (CP1.5): a baked
 *     cell is a picture of the crown from one direction, and the direction the light
 *     looks from is the one whose silhouette lands on the ground.
 *   - the fake normal is the direction back to the eye with an upward bias, NOT the
 *     view's own facing: a per-view normal would step the lighting every 45 deg,
 *     which reads as a flicker while walking. A dome's visible side faces you, so
 *     this is also the physically right average.
 * How to change safely: the atlas layout (8 views x one row per model, baked in
 *   model order) is shared with render/scatter/treeAssets.ts; changing the view
 *   count means changing ATLAS_VIEWS there and uAtlasCell here together. */
#include "lib/vegVert.glsl"

uniform vec3 uSway;
uniform vec2 uAtlasCell; // (1/views, 1/rows)

attribute float aHeight;

#ifdef SHADOW_PASS
// Declared here and only for the depth pass: the main pass's vertex stage never reads the
// sun, and the live program must not grow a uniform it does not use (CP1.5). The uniforms
// object is SHARED with the colour material (shadowCasters.depthMaterialFor), so the value
// is already the one the fragment side of the colour pass reads.
uniform vec3 uSunDir;
#endif

void main() {
  float base = cutsBlend(aCuts, aXZ, uCamXZ);
  float scale = aParams.x;
  float ownH = max(aHeight * scale, 1e-3);

  vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 right = normalize(vec3(camRight.x, 0.0, camRight.z));
#ifdef SHADOW_PASS
  // A baked view is a picture of the tree from ONE azimuth. In the sun's pass the azimuth
  // that matters is the sun's, not the eye's, so the quad turns to the LIGHT: \`toCam\` is the
  // horizontal direction a face must turn to catch it (uSunDir points TO the sun). Read the
  // eye here instead and a tree lit from behind casts the silhouette of the tree seen from
  // the side - a thin line, which is the failure this line exists to prevent (CP1.5).
  vec3 toCam = vec3(uSunDir.x, 0.0, uSunDir.z);
#else
  vec3 toCam = vec3(cameraPosition.x - aXZ.x, 0.0, cameraPosition.z - aXZ.y);
#endif

  // The baked view whose azimuth is nearest this one.
  float az = atan(toCam.x, toCam.z);
  float stepA = 6.2831853 * uAtlasCell.x;
  float idx = floor(mod(az + stepA * 0.5, 6.2831853) / stepA);
  vUv = vec2((idx + uv.x) * uAtlasCell.x, (aParams.z + uv.y) * uAtlasCell.y);

  // Sway: the same law as the mesh, so the crossfade does not change how the tree
  // moves. The flutter is a mesh-only detail (a baked picture cannot shiver).
  vec2 w = windAt(aXZ, uWindDir, uWindSpeed, uGust, uTime);
  float phase = hash12(aXZ) * 6.2831853;
  float ratio = max(position.y * scale, 0.0) / ownH;
  float speed = length(w);
  vec2 dir = speed > 1e-4 ? w / speed : uWindDir;
  vec2 sway =
    dir * (uSway.x * ratio * ratio * ownH * speed * (0.75 + 0.25 * sin(uTime * uSway.y + phase)));

  vec3 world =
    vec3(aXZ.x, base, aXZ.y) + right * (position.x * scale) + vec3(0.0, position.y * scale, 0.0);
  world.xz += sway;
  vWorld = world;
  vNormal = normalize(vec3(toCam.x, 0.8 * max(1.0, length(toCam)), toCam.z));

  vegTintDry(aParams.y);

  vec4 mv = viewMatrix * vec4(world, 1.0);
  vViewZ = -mv.z;
  vKeep = vegFade();
  gl_Position = projectionMatrix * mv;
}
`,Xe=`/* impostorLight.glsl - R6 hand-written impostor: lighting helpers only.
 * The impostor's ray-box/hemi-oct/march/depth are hand-written TSL; these three
 * functions are imported from the repo's GLSL->TSL generator so the shader uses
 * the SAME key/ambient/fog maths as the mesh. No main(), no stage interfaces. */
#include "lib/lighting.glsl"
#include "lib/vegLight.glsl"
#include "lib/heroCrown.glsl"

/* The stand mesh's shadeTree()
 * leaf path, fed from the stand-material bake (albedo, normal, crown depth, leaf flag) -
 * the reference method: the impostor is lit by the SAME material maths as the mesh.
 * Line by line from tree.frag.glsl shadeTree (TREE3D + HERO, not LEAF_INSTANCED):
 *   leaf ao = heroCrownAo(mix(uLeafAo.x, uLeafAo.y, depth), depth, n); key x mix(1, ao, 0.35);
 *   hemiLambertAO + sunSpec(rough 0.75) + translucency VEG_LEAF_TRANSMIT; leaf: + heroBack, heroCrownSun.
 * The crown rows (uLeafAo, uLabCrown, uHero, uHeroTint, uLeaf3d) are the stand material's own values,
 * carried from the bake in meta.atlas.crownLook (impostorInstances); absent = the oak-lab defaults.
 * Wood keeps the IMPOSTOR define's flat 0.6 ao (the atlas has no bark AO/spec map).
 * \`leaf\` is the baked leaf fraction (texels mix wood and leaf at far mips). */
uniform vec2 uLeafAo;
uniform vec4 uLeaf3d; // the stand's (switch, fade, fade, back gain); zero = heroBack thin 1
uniform float uWet;
/* The shading core with the key light passed in (the cloud lookup is the costly part: once per pixel). */
vec3 impShadeKey(vec3 n, vec3 albedo, vec3 key, vec3 viewDir, float depth, float leaf) {
  float leafAo = heroCrownAo(mix(uLeafAo.x, uLeafAo.y, depth), depth, n);
  float ao = mix(0.6, leafAo, leaf);
  vec3 keyAO = key * mix(1.0, ao, 0.35);
  vec3 lit = hemiLambertAO(n, albedo, uKeyDir, keyAO, uSkyColor, uGroundColor, ao) +
             sunSpec(n, viewDir, uKeyDir, keyAO, 0.75, uWet) * mix(1.0, VEG_LEAF_SPEC, leaf);
  lit += leaf * albedo * keyAO * VEG_LEAF_WRAP * (1.0 - max(dot(n, uKeyDir), 0.0));
  lit += albedo * key * VEG_LEAF_TRANSMIT * max(dot(-n, uKeyDir), 0.0);
  // tree.frag's thin with vLeafPack.x = 1 (every crown texel is a leaf; \`leaf\` mixes wood back in).
  float thin = mix(1.0, uLeaf3d.w * (0.4 + depth), uLeaf3d.x);
  vec3 leafLit = heroCrownSun(lit + heroBack(key, albedo, viewDir, thin), depth, n);
  return mix(lit, leafLit, leaf);
}
vec3 impShadeTree(vec3 n, vec3 albedo, vec3 world, vec3 viewDir, float depth, float leaf) {
  return impShadeKey(n, albedo, vegKeyLight(world.xz), viewDir, depth, leaf);
}
/* The crown lit from a FILTERED normal (impostorBlendTsl). Mips, bilinear and the 3-view blend average the
 * leaves' normals (linearly: the bake stores plain vectors); lighting the mean direction is far too dark where
 * leaves face both ways across the sun (measured 0.11-0.50 of the mesh at the far mips). The mean's length r
 * is the spread: shade 4 sigma points tilted by sqrt(2 (1 - r)) about it, in and across the sun plane, and
 * average - the unscented expectation (offline 0.83-1.10 of the mesh, within 2 % of lighting every leaf
 * before filtering). One leaf (r = 1) gives the plain shade. */
vec3 impShadeSpread(vec3 nb, vec3 albedo, vec3 world, vec3 viewDir, float depth, float leaf) {
  vec3 key = vegKeyLight(world.xz);
  float r = clamp(length(nb), 1e-4, 1.0);
  vec3 nh = nb / r;
  float al = sqrt(clamp(2.0 * (1.0 - r), 0.0, 2.0));
  vec3 kt = uKeyDir - nh * dot(nh, uKeyDir);
  float kl = length(kt);
  vec3 t1 = kl > 1e-4 ? kt / kl : normalize(cross(nh, vec3(0.0, 0.0, 1.0)));
  vec3 t2 = cross(nh, t1);
  vec3 c = nh * cos(al), s1 = t1 * sin(al), s2 = t2 * sin(al);
  vec3 sum = impShadeKey(normalize(c + s1), albedo, key, viewDir, depth, leaf);
  sum += impShadeKey(normalize(c - s1), albedo, key, viewDir, depth, leaf);
  sum += impShadeKey(normalize(c + s2), albedo, key, viewDir, depth, leaf);
  sum += impShadeKey(normalize(c - s2), albedo, key, viewDir, depth, leaf);
  return sum * 0.25;
}
`,Ze=`/* lib/atmosFog.glsl - the aerial perspective, ONE copy for the whole world.

 * The fog along a view ray: the sky itself is the fog colour (with the cloud
 * sheet override), the density is the exp2 base scaled by the altitude
 * falloff plus the low bank. Every surface that fades into the distance must
 * run through THIS expression - terrain, grass, forb, bush, tree, rock - or
 * two materials 1 km out disagree about the horizon haze, which is the
 * "vegetation from another game" artifact (CODE_RULES: fog is one expression).
 * water.frag keeps its own variant on purpose: it measures the sky at the
 * surface point, not the camera, and tone-maps the sample; do not fold it in
 * without a golden gate.
 * Inputs: lit radiance (linear), the shaded point in WORLD metres, the
 * camera-space depth vViewZ, and the rig (sun dir, wind dir x speed, seconds,
 * fogHeight (baseY m, e-fold m), fogDensity 1/m, fogBank extra 1/m).
 * Outputs: the fogged radiance; the 1/m density also leaves through \`fogD\`
 * for the debug views.
 * Invariants: the resolver expands each chunk at most once, so this file
 * pulls fog, sky and clouds itself and any include order stays legal.
 * How to change safely: every consumer shares this expression; the golden
 * cams (tools/golden.mjs, bench/golden/) are the regression net. */
#ifndef STRAND_ATMOSFOG_GLSL
#define STRAND_ATMOSFOG_GLSL
#include "lib/fog.glsl"
#include "lib/sky.glsl"
#include "lib/clouds.glsl"

/** Fogged radiance; \`fogD\` returns the 1/m density used (debug views). */
vec3 atmosFog(
  vec3 lit,
  vec3 world,
  float viewZ,
  out float fogD,
  vec3 sunDir,
  vec2 windDirSpeed,
  float time,
  vec2 fogHeight,
  float fogDensity,
  float fogBank
) {
  vec3 V = world - cameraPosition;
  vec3 fogDir = normalize(vec3(V.x, max(V.y, 0.02), V.z)); // a down ray stays on the horizon band
  // RL2.11d: cloudOverSkyMean, not cloudOverSky. \`fogDir\` is grazing for every
  // far pixel (the clamp above), so the sheet hit is tens of km out and the full
  // sheet there is one aliased texel per pixel - the c1 dotted square (RL2.11c:
  // 81 % of it owned by tk=FOG). The mean variant keeps the cloud COVER in the
  // colour and drops the texture; \`fog.cloudInFog = 'full'\` / \`?tk=FOGCLOUD\`
  // pins the uniform to 0 and gives the old plate back.
  vec3 fogColor = cloudOverSkyMean(
    skyRadiance(fogDir, sunDir), fogDir, cameraPosition, sunDir, windDirSpeed, time
  );
  fogD =
    fogDensity * altitudeFalloff(fogHeight.x, fogHeight.y, world.y, cameraPosition.y) +
    bankFogDensity(fogBank);
  return exp2Fog(lit, viewZ, fogColor, fogD);
}
#endif
`,Qe=`/* lib/bladeCover.glsl - CP2.5c (docs/realism/R2_grass.md): ONE definition of "how much
 * blade is in front of this pixel", read by the blades that rank by it AND by the ground
 * that stands in for them. Before this file the fade lived only inside bladePlace's
 * \`share\`, so the ground could not use it without copying it - and a copy of a distance
 * fade is how a ring comes back (the same reason groundGrassFloor paints the blade colour
 * into the ground instead of soil).
 *
 * Inputs: \`uBladeCover\` = (r0, farM, fadeM) metres, all three from the grass KIND's own
 * layout - r0 = layoutParams(kind).r0 (the radius of full density, 0.75 x tiers[0].distM),
 * farM/fadeM the field end and the dissolve that spans the last fadeM metres before it.
 * The grass materials set it from layoutParams(kind) in grassKindUniforms.ts +
 * grassSystem.ts (next to the uRankR0 it replaces), the ground from the BLADE kind.
 *
 * Invariants:
 *   - bladeShareAt(d) is the blades' own rank share, byte-for-byte the formula bladePlace
 *     used before this file existed. bladePlace now calls it, so the two CANNOT drift.
 *   - bladeCoverAt(d) is 1 inside r0 and 0 at and past farM, and it is what the ground
 *     must believe: a pixel the blades do not draw is a pixel the ground has to sell.
 *   - Unconfigured (uBladeCover.y/z left at 0 by a material that never wires this group)
 *     returns 1.0, i.e. "blades cover it", which is exactly the pre-CP2.5c behaviour:
 *     an unwired material is an identity, never a NaN and never a bare-soil field.
 *   - No branch on a derivative, no hash, no texture: this runs per ground pixel.
 *
 * How to change safely: if the share curve changes, bladePlace changes with it - re-shoot
 * the c1/m1 plates (the blade population is the thing being measured) and re-read the
 * ground stand-in's \`albedo\`, because the crop it was measured from moves too. */
uniform vec3 uBladeCover; // (r0 m full-density radius, farM field end, fadeM dissolve span)

/** The radius of full blade density, metres (the number \`uRankR0\` used to carry): the
 * chunks that cut a fan or a leaf read this instead of a second uniform for the same value. */
float bladeR0M() {
  return uBladeCover.x;
}

/** The share of a patch's slots the blades keep at \`d\` metres (bladePlace's rank test). */
float bladeShareAt(float d) {
  return d <= uBladeCover.x ? 1.0 : (uBladeCover.x * uBladeCover.x) / (d * d);
}

/** What the ground has to stand in for at \`d\` metres: 1 where the sward is full,
 * 0 where nothing is drawn (past the field end), and the far dissolve in between. */
float bladeCoverAt(float d) {
  if (uBladeCover.y <= 0.0 || uBladeCover.z <= 0.0) return 1.0; // unwired: stay CP1.7
  float share = clamp(bladeShareAt(d), 0.0, 1.0);
  float keep = clamp((uBladeCover.y - d) / uBladeCover.z, 0.0, 1.0);
  return share * keep;
}
`,$e=`// caustics.glsl - the seabed's light net: the READ half of the caustic field that
// render/water/caustics.ts writes (port of ultra-water's src/water/Caustics.js
// CAUSTICS_GLSL, MIT - see THIRD_PARTY_NOTICES.md).
// Purpose: \`waveCaustic(entryXZ, depth, lod)\` returns the multiplier for the DIRECT SUN
// at a shaded point - mean 1.0, bright lines where the wave focused the ray, dark where
// it defocused. It is a texture lookup, not a simulation: the pass splatted three slice
// depths (1.5 m in R, 4 m and 10 m in RG) from the 12 m cascade, tiled every 12 m.
// Uniforms (declared by the caller, which owns their values):
//   uCaustics     - near slice (1.5 m), R16F 512^2, RepeatWrapping, mipmapped
//   uCausticsDeep - 4 m in .r and 10 m in .g, RG16F 256^2, same tiling
// Varyings: none. Spaces: entryXZ is WORLD xz (metres) of the point where the flat-water
// refracted sun ray through the shaded point crosses the sea surface:
//   entryXZ = P.xz + rs.xz * (depth / rs.y),  rs = refract(-sunDir, up, 1/1.33)
//   (rs.y is negative, so \`depth / rs.y\` is the NEGATIVE ray distance that walks from
//    the shaded point back UP to the surface - the entry point, not the exit.)
// Invariants: depth <= 0 returns 1.0 (nothing above you but air), and the near slice
// fades in over its own depth so a bone-dry shoreline does not get a net painted on it;
// the field is mean 1, so multiplying the sun by it conserves the scene's brightness.
// How to change safely: the constants below are the pass's own numbers (512 texels over
// a 12 m tile; slices 1.5/4/10 m). Change them in caustics.ts FIRST - the two sides are
// read-only/tunable pairs and no test catches a mismatch except that the net goes grey.
const float CAUSTIC_TEXELS_PER_M = 42.6666667;   // 512 / 12
const float CAUSTIC_UV_PER_M = 0.0833333333;     // 1 / 12
const float CAUSTIC_D0 = 1.50000000;             // the near slice, m
const float CAUSTIC_D1 = 4.00000000;
const float CAUSTIC_D2 = 10.0000000;

// lod: extra mip blur in near texels, e.g. log2(footprint (m) * CAUSTIC_TEXELS_PER_M).
float waveCaustic(vec2 entryXZ, float depth, float lod) {
  vec2 uv = entryXZ * CAUSTIC_UV_PER_M;
  float v = textureLod(uCaustics, uv, lod).r;
  if (depth > CAUSTIC_D0) {
    // deep texels are 2x the near ones; past the deepest slice keep it, one mip blurrier
    // per doubling of depth
    vec2 d = textureLod(uCausticsDeep, uv, max(lod - 1.0, 0.0) + log2(max(depth / CAUSTIC_D2, 1.0))).rg;
    v = depth < CAUSTIC_D1 ? mix(v, d.r, (depth - CAUSTIC_D0) / (CAUSTIC_D1 - CAUSTIC_D0))
                           : mix(d.r, d.g, clamp((depth - CAUSTIC_D1) / (CAUSTIC_D2 - CAUSTIC_D1), 0.0, 1.0));
  }
  return mix(1.0, v, clamp(depth / CAUSTIC_D0, 0.0, 1.0));   // no caustic at zero depth
}
`,et=`// clouds.glsl - the two cloud layers: a high sheet at uCloudGeom.x and a
// low bank at uCloudLow.x, both read from the baked tiling field of
// world/cloudNoise.ts.
// Purpose: put clouds inside the sky FUNCTION, so the dome, the sea's mirror and
// the terrain's fog colour all show the same weather from one implementation -
// the same trick that made the horizon continuous in (fog = skyRadiance of
// the view ray, evaluated per pixel). The low bank is what lets a walk up a hill
// end INSIDE cloud: it sits at the height the terrain reaches, so the player
// walks into it instead of under it.
// Inputs (arguments): \`sky\` the radiance the caller already computed, the view
// ray \`dir\`, the eye \`camPos\` (three.js' built-in cameraPosition), the
// ASTRONOMICAL sun \`sunDir\`, the wind velocity in m/s \`wind\`
// (uWindDir * uWindSpeed,) and \`time\` in seconds.
// Outputs: cloudOverSky() returns the sky with both layers composited over it,
// the high sheet first; a cloudless ray (dir.y under the horizon, cover 0,
// transparent texel) comes back untouched. cloudOverSkyMean() is the same
// composite for the FOG colour, with both layers read at the field's coarsest
// band and a pinned mip (CLOUD_MEAN_*) so it carries the cloud COVER, not the
// cloud texture (RL2.11d). cloudShadowAt() returns the shade 0..1 the HIGH sheet
// casts on the ground (the bank is too thin and too broken
// to shade anything you would notice).
// Model: ray/plane intersection at each layer's base; UV = (hitXZ + wind * time)
// / tile, so the field drifts downwind at the mean speed exactly like the sea's
// ripples; cover = smoothstep(1-cover, 1-cover+softness, field). Self-shadow is
// two taps of the same texture walked UP the sun through the layer thickness, so
// a low sun gives a long shadow through the sheet (dark side, bright top)
// instead of uniform grey; the silver lining is Henyey-Greenstein
// (skyHgPhase, lib/sky.glsl) normalized to ~1 at a right angle and capped at 4x.
// Inside a layer (base <= camPos.y < base + thickness) there is no plane to hit,
// so cloudInside() reads the field twice along the view and turns it into an
// optical depth for the slant path: a white horizon and a broken zenith, for two
// fetches instead of the dozen a volume march would cost for a state the player
// passes through in seconds.
// Band LOD: the field's four channels are different scales (R coarse ... B fine),
// so the shader picks one from the pixel's footprint on the sheet - fwidth of the
// UV - and cross-fades between neighbours. NEARBY a pixel really does see one
// small cloud and reads the fine band; far away one pixel averages kilometres and
// reads the coarse band, which is what stops the horizon from shimmering.
// Mipmaps cover the near end.
// Anti-repeat (macro read): every layer lookup first reads the same field once
// more at uCloudMacro.x of the tile, rotated CLOUD_MACRO_ROT, and uses it to
// domain-warp the uv (G/A channels, uCloudMacro.y tiles) and to raise or lower
// the local cover (R channel, uCloudMacro.z). The tile lattice and the rotated
// macro lattice are incommensurate, so no two repeats of a blob come out the
// same shape or the same cover - that is what stops the sky reading as one
// 6 km stamp copy-pasted to the horizon. One extra fetch per layer per pixel
// (the shading taps reuse it).
// Uniforms (declared here, like lib/sky.glsl, so any pass that includes this
// chunk gets the live values from shared/uniforms.ts and cannot hold a stale
// copy): uCloudTex RGBA8 field, uCloudShape (cover, density, edge softness,
// haze distance m), uCloudGeom (sheet Y m, thickness m, tile size m,
// Henyey-Greenstein g), uCloudLow (bank base Y m, thickness m, cover, density),
// uCloudLit / uCloudAmbient linear radiance of the key light and of the sky at
// the sheet (light.ts owns both, so night clouds are moonlit by construction),
// uCloudShadow the ground-shadow strength 0..1.
// Constants: CLOUD_TEXELS must equal CLOUD_V1.textureSize (GLSL cannot import
// TS); CLOUD_PHASE_REF is skyHgPhase(0, 0.7), so \`phase\` is ~1 side-lit. The bank
// tiles at CLOUD_LOW_TILE of the sheet's tile size and is offset by CLOUD_LOW_UV,
// so the two layers are different weather, not one field at two scales.
// How to change safely: include lib/sky.glsl BEFORE this chunk (cloudOverSky
// calls skyHgPhase). The ground tap in terrain.frag goes through cloudShadowAt
// so the ground and the sky agree about where the clouds are; if you change the
// uv math of the HIGH layer, change shadowAtEye() in render/clouds/cloudSystem.ts
// and the bank coverage bankAtEye() there (the CPU twins that feed
// params.cloudShadow / params.cloudBank + the fog boost), then re-run \`npm run
// shots\`.

uniform sampler2D uCloudTex;
/** Cloud Lab volumetric layer (lab/cloudLabSystem.ts): rgb premultiplied cloud
 * radiance, a transmittance, upper-hemisphere equirect in world direction.
 * uCloudLabOn 0 keeps the sheet path above; 1 uses this layer for sky, sea and fog. */
uniform sampler2D uCloudLabTex;
uniform float uCloudLabOn;
uniform vec4 uCloudShape;
uniform vec4 uCloudGeom;
uniform vec4 uCloudLow;
uniform vec3 uCloudLit;
uniform vec3 uCloudAmbient;
uniform float uCloudShadow;
uniform vec3 uCloudMacro;
/** RL2.11d: 1 = the fog colour reads the sheet's low-pass MEAN (default), 0 = the
 * full sheet (the pre-RL2.11d plate, \`fog.cloudInFog = 'full'\` / \`?tk=FOGCLOUD\`).
 * Read by cloudOverSkyMean only - the sky dome and the sea never see it. */
uniform float uFogCloudMean;

const float CLOUD_TEXELS = 256.0;
const float CLOUD_MIN_DIR_Y = 0.02; // rays flatter than this never reach a layer
const float CLOUD_PHASE_REF = 0.1113; // skyHgPhase(0, 0.7)
const float CLOUD_PHASE_MAX = 4.0; // cap on the forward-scatter lobe
const float CLOUD_LOW_TILE = 0.4; // bank tile = 40% of the sheet's
const vec2 CLOUD_LOW_UV = vec2(0.37, 0.61); // decorrelate the two layers
const float CLOUD_LOW_HAZE = 0.35; // the bank is nearer, so it hazes slower
const vec2 CLOUD_MACRO_ROT = vec2(0.8253356, 0.5646425); // cos, sin of 0.6 rad
const vec2 CLOUD_MACRO_UV = vec2(0.19, 0.73); // keep the macro read off the tile's origin

/** RL2.11d (planner 00:34): the fetch level + band the FOG colour uses.
 * CLOUD_MEAN_MIP reads the sheet at 1/16 of its resolution (16x16 cells per tile,
 * ~375 m at a 6 km tile) and CLOUD_MEAN_LOD is the field's coarsest band, so the
 * fetch is a low-pass MEAN of the cover - which is all the fog colour may carry.
 * Why it is needed: \`fogDir\` in lib/atmosFog.glsl is nearly horizontal for every
 * far-ground pixel, so the sheet hit lands tens of km out and that ray's footprint
 * is extremely anisotropic; the hardware picks the mip from the MINOR axis, the
 * major axis aliases, and the 256-texel lattice arrives as one dot per pixel (the
 * c1 "dotted square", RL2.11c: 81 % of it owned by tk=FOG). A pinned level has no
 * derivative to get wrong, so the fog keeps the cloud COVER and loses the texture.
 * -1 for either value means "the normal path": derivative mip, derivative band. */
const float CLOUD_MEAN_MIP = 4.0;
const float CLOUD_MEAN_LOD = 0.0;
const float CLOUD_AUTO_MIP = -1.0; // the normal path: derivative mip
const float CLOUD_AUTO_LOD = -1.0; // ... and derivative band + derivative band

/** One field fetch: \`mip\` < 0 lets the hardware derive the level from the pixel's
 * footprint (the normal path: mipmapped + anisotropic); a pinned level is what
 * turns the fetch into a MEAN instead of a texel. */
vec4 cloudFetch(vec2 uv, float mip) {
  return mip < 0.0 ? texture2D(uCloudTex, uv) : textureLod(uCloudTex, uv, mip);
}

/** Blend the field's scale bands (R coarse, G medium, B fine) at \`lod\` 0..2,
 * cross-fading so the LOD switch is invisible. */
float cloudBand(vec4 b, float lod) {
  float l = clamp(lod, 0.0, 2.0);
  float w0 = exp(-l * l * 1.5);
  float w1 = exp(-(l - 1.0) * (l - 1.0) * 1.5);
  float w2 = exp(-(l - 2.0) * (l - 2.0) * 1.5);
  return (b.r * w0 + b.g * w1 + b.b * w2) / (w0 + w1 + w2);
}

/** Cloud cover 0..1 (already x \`density\`) at a UV in TILE units - one unit is
 * one tile of the field, which is what RepeatWrapping wants. Channel A
 * modulates the shape so a shadow does not exactly copy the blob that cast it.
 * \`mip\` pins the fetch level (see cloudFetch; -1 = the derivative path). */
float cloudDensityAt(vec2 uv, float lod, float cover, float density, float mip) {
  if (cover <= 0.0) return 0.0;
  vec4 b = cloudFetch(uv, mip);
  float n = cloudBand(b, lod) * (0.75 + 0.5 * b.a);
  return smoothstep(1.0 - cover, 1.0 - cover + uCloudShape.z, n) * density;
}

/** The macro weather read at tile uv: xy = warp offset in tile units, z = the
 * cover variation in -0.5..0.5 (feed it to cloudMacroCover). CPU twin:
 * macroAt() in render/clouds/cloudSystem.ts. */
vec3 cloudMacro(vec2 uv, float mip) {
  vec2 r = vec2(
    CLOUD_MACRO_ROT.x * uv.x - CLOUD_MACRO_ROT.y * uv.y,
    CLOUD_MACRO_ROT.y * uv.x + CLOUD_MACRO_ROT.x * uv.y
  ) * uCloudMacro.x + CLOUD_MACRO_UV;
  vec4 m = cloudFetch(r, mip);
  return vec3((m.g - 0.5) * uCloudMacro.y, (m.a - 0.5) * uCloudMacro.y, m.r - 0.5);
}

/** Local cover: \`cover\` moved by the macro read, faded out at 0 and 1 so a
 * clear sky stays clear and an overcast one stays shut. */
float cloudMacroCover(float cover, float m) {
  float room = min(1.0, 4.0 * cover * (1.0 - cover));
  return clamp(cover + m * uCloudMacro.z * room, 0.0, 1.0);
}

/** cloudDensityAt with the macro read applied at the same uv. */
float cloudDensityMacro(vec2 uv, float lod, float cover, float density, float mip) {
  vec3 m = cloudMacro(uv, mip);
  return cloudDensityAt(uv + m.xy, lod, cloudMacroCover(cover, m.z), density, mip);
}

/** Screen-space LOD of a layer: the metres one pixel covers, in bands.
 * CLOUD_LOD_TOP is the band a pixel the size of one texel gets. It is 1, not 2,
 * on purpose: the fine band's features are tile/16 (~375 m), which is detail,
 * not weather, and every sky view we shoot resolves less than a texel per pixel
 * at the layer - so pinning the top at 2 filled the sky with scattered puffs.
 * The fine band still blends in (its weight at lod 1 is exp(-1.5)) and is what
 * an eye INSIDE the layer reads, where the detail is real. */
const float CLOUD_LOD_TOP = 1.0;

float cloudLod(vec2 uv, float tileM) {
  float footM = length(fwidth(uv)) * tileM;
  float texelM = tileM / CLOUD_TEXELS;
  return clamp(CLOUD_LOD_TOP - log2(max(footM, texelM) / texelM) * 0.5, 0.0, 2.0);
}

/** Walk two taps up the sun through a layer of \`thicknessM\` and return how much
 * cloud is in the way (0..1, x density). Shared by the layer's own terminator and
 * by the shadow it casts on the ground, so the two always line up. */
float cloudThrough(
  vec2 uv,
  vec3 sunDir,
  float lod,
  float tileM,
  float thicknessM,
  float cover,
  float density,
  float mip
) {
  float stepM = thicknessM / max(sunDir.y, 0.05); // low sun -> long path
  vec2 stepUv = sunDir.xz * (stepM / tileM);
  float s = cloudDensityAt(uv + stepUv * 0.5, lod, cover, density, mip);
  s += cloudDensityAt(uv + stepUv, lod, cover, density, mip);
  return clamp(s * 0.5, 0.0, 1.0);
}

/** The shade 0..1 the HIGH sheet casts on the ground at world XZ. A valley in
 * shadow is a valley under a cloud, at the same moment, with the same drift. */
float cloudShadowAt(vec2 groundXZ, vec3 sunDir, vec2 wind, float time) {
  if (uCloudShape.x <= 0.0 || sunDir.y <= CLOUD_MIN_DIR_Y) return 0.0;
  vec2 uv = (groundXZ + wind * time) / uCloudGeom.z;
  vec3 m = cloudMacro(uv, CLOUD_AUTO_MIP);
  // a whole valley is a coarse footprint whatever one pixel does, so lod 0
  float through = cloudThrough(
    uv + m.xy,
    sunDir,
    0.0,
    uCloudGeom.z,
    uCloudGeom.y,
    cloudMacroCover(uCloudShape.x, m.z),
    uCloudShape.y,
    CLOUD_AUTO_MIP
  );
  return through * uCloudShadow;
}

/** The view from INSIDE a layer: there is no plane to intersect, the cloud is
 * all around us. Two samples along the ray between the eye and the layer's top
 * give the coverage, which then becomes an optical depth for the whole slant
 * path (coverage x opacity / dir.y): straight up that is one layer thickness, so
 * the zenith stays open where the field is thin, while a ray at 2 deg elevation
 * crosses fifty times as much cloud and goes white. That gradient - white
 * horizon, broken zenith - is what makes "walking through cloud" read as weather
 * instead of a grey card, and it costs two fetches instead of a march.
 * Lighting is diffuse: the sky all round plus a little key diffusing through. */
/** One layer's geometry and weather, bundled so cloudInside/cloudLayer and the
 * caller do not repeat eleven parameters. */
struct CloudLayer {
  float baseY;
  float thicknessM;
  float tileM;
  vec2 uvBias;
  float cover;
  float density;
  /** Pinned fetch level (cloudFetch); CLOUD_AUTO_MIP = the derivative path. */
  float mip;
  /** Pinned band lod; negative = cloudLod(). */
  float lodPin;
};

/** The view from INSIDE a layer: there is no plane to intersect, the cloud is
 * all around us. Two samples along the ray between the eye and the layer's top
 * give the coverage, which then becomes an optical depth for the whole slant
 * path (coverage x opacity / dir.y): straight up that is one layer thickness, so
 * the zenith stays open where the field is thin, while a ray at 2 deg elevation
 * crosses fifty times as much cloud and goes white. That gradient - white
 * horizon, broken zenith - is what makes "walking through cloud" read as weather
 * instead of a grey card, and it costs two fetches instead of a march.
 * Lighting is diffuse: the sky all round plus a little key diffusing through. */
vec3 cloudInside(vec3 sky, vec3 dir, vec3 camPos, vec2 wind, float time, CloudLayer L) {
  float tTop = (L.baseY + L.thicknessM - camPos.y) / max(dir.y, 1e-4);
  vec2 uvA = ((camPos.xz + dir.xz * (tTop / 3.0)) + wind * time) / L.tileM + L.uvBias;
  vec2 uvB = ((camPos.xz + dir.xz * (2.0 * tTop / 3.0)) + wind * time) / L.tileM + L.uvBias;
  // lod 2: inside the layer the fine band's cells are the real size of what is
  // next to you, so this is the one place where that band earns its fetches -
  // except in the mean variant, which pins the band and the level (RL2.11d).
  float lod = L.lodPin >= 0.0 ? L.lodPin : 2.0;
  float cov = max(
    cloudDensityMacro(uvA, lod, L.cover, 1.0, L.mip),
    cloudDensityMacro(uvB, lod, L.cover, 1.0, L.mip)
  );
  float opticalDepth = cov * L.density / max(dir.y, CLOUD_MIN_DIR_Y);
  float a = 1.0 - exp(-opticalDepth);
  vec3 col = uCloudAmbient + uCloudLit * 0.35;
  return mix(sky, col, clamp(a, 0.0, 1.0));
}

/** One layer composited over \`sky\`. See the header for the model. */
vec3 cloudLayer(
  vec3 sky,
  vec3 dir,
  vec3 camPos,
  vec3 sunDir,
  vec2 wind,
  float time,
  CloudLayer L,
  float hazeM
) {
  if (L.cover <= 0.0 || dir.y < CLOUD_MIN_DIR_Y) return sky;
  if (camPos.y >= L.baseY && camPos.y < L.baseY + L.thicknessM) {
    return cloudInside(sky, dir, camPos, wind, time, L);
  }
  float t = (L.baseY - camPos.y) / dir.y;
  if (t <= 0.0) return sky; // we are above this layer
  vec2 uv = ((camPos.xz + dir.xz * t) + wind * time) / L.tileM + L.uvBias;
  float lod = L.lodPin >= 0.0 ? L.lodPin : cloudLod(uv, L.tileM);
  vec3 m = cloudMacro(uv, L.mip);
  uv += m.xy;
  float cover = cloudMacroCover(L.cover, m.z);

  float a = cloudDensityAt(uv, lod, cover, L.density, L.mip);
  if (a <= 0.0) return sky;

  float shadow = cloudThrough(
    uv, sunDir, lod, L.tileM, L.thicknessM, cover, L.density, L.mip
  );
  float phase = min(skyHgPhase(dot(dir, sunDir), uCloudGeom.w) / CLOUD_PHASE_REF, CLOUD_PHASE_MAX);
  // ambient lights the underside, dimmed where the cloud is thick; the key
  // lights the sunward side through whatever cloud lies above this point
  vec3 col = uCloudAmbient * (1.0 - 0.6 * a) + uCloudLit * phase * (1.0 - shadow);

  // a near-horizon ray crosses tens of kilometres of a 2 km sheet: dissolve
  // distant cloud into the sky it sits in (lib/fog.glsl's idea, tuned for a thin
  // layer instead of the whole air volume). Inside a layer there is no distance.
  float haze = t > 0.0 ? 1.0 - exp(-t / max(hazeM, 1.0)) : 0.0;
  col = mix(col, sky, haze);
  a *= 1.0 - haze * 0.85;
  return mix(sky, col, clamp(a, 0.0, 1.0));
}

/** Both layers over \`sky\`. \`mip\`/\`lodPin\` are the fetch pins (CLOUD_AUTO_* = the
 * normal, derivative-driven path). */
vec3 cloudComposite(
  vec3 sky, vec3 dir, vec3 camPos, vec3 sunDir, vec2 wind, float time,
  float mip, float lodPin
) {
  CloudLayer high;
  high.baseY = uCloudGeom.x;
  high.thicknessM = uCloudGeom.y;
  high.tileM = uCloudGeom.z;
  high.uvBias = vec2(0.0);
  high.cover = uCloudShape.x;
  high.density = uCloudShape.y;
  high.mip = mip;
  high.lodPin = lodPin;
  vec3 s = cloudLayer(sky, dir, camPos, sunDir, wind, time, high, uCloudShape.w);

  CloudLayer low;
  low.baseY = uCloudLow.x;
  low.thicknessM = uCloudLow.y;
  low.tileM = uCloudGeom.z * CLOUD_LOW_TILE;
  low.uvBias = CLOUD_LOW_UV;
  low.cover = uCloudLow.z;
  low.density = uCloudLow.w;
  low.mip = mip;
  low.lodPin = lodPin;
  return cloudLayer(s, dir, camPos, sunDir, wind, time, low, uCloudShape.w * CLOUD_LOW_HAZE);
}

/** Equirect lookup of the volumetric layer: u = azimuth atan(x,z), v = elevation
 * / (pi/2), v 0 horizon .. 1 zenith. Must match layer.glsl's main() ray. */
vec2 cloudLabUV(vec3 dir) {
  dir = normalize(dir);
  return vec2(
    atan(dir.x, dir.z) * 0.15915494309189535 + 0.5,
    asin(clamp(dir.y, 0.0, 1.0)) * 0.6366197723675814
  );
}

/** Composite the Cloud Lab layer over any sky radiance: rgb + a * sky. */
vec3 cloudLabOverSky(vec3 sky, vec3 dir) {
  if (dir.y <= 0.0) return sky;
  vec4 c = textureLod(uCloudLabTex, cloudLabUV(dir), 0.0);
  return c.rgb + clamp(c.a, 0.0, 1.0) * sky;
}

vec3 cloudOverSky(vec3 sky, vec3 dir, vec3 camPos, vec3 sunDir, vec2 wind, float time) {
  if (uCloudLabOn > 0.5) return cloudLabOverSky(sky, dir);
  return cloudComposite(sky, dir, camPos, sunDir, wind, time, CLOUD_AUTO_MIP, CLOUD_AUTO_LOD);
}

/** The FOG colour's entry point (lib/atmosFog.glsl, RL2.11d): the same composite,
 * but while \`uFogCloudMean\` > 0.5 both layers are fetched at the sheet's coarsest
 * band and a pinned mip, so the colour carries the cloud COVER and not the cloud
 * texture. The sky dome, the sea's mirror and the ground shadow keep
 * cloudOverSky(): they are the cloud itself, where the detail is the subject.
 * \`?tk=FOGCLOUD\` (config \`fog.cloudInFog = 'full'\`) pins the uniform to 0 and
 * gives the pre-RL2.11d plate back. */
vec3 cloudOverSkyMean(vec3 sky, vec3 dir, vec3 camPos, vec3 sunDir, vec2 wind, float time) {
  if (uCloudLabOn > 0.5) return cloudLabOverSky(sky, dir);
  float mean = step(0.5, uFogCloudMean);
  return cloudComposite(
    sky,
    dir,
    camPos,
    sunDir,
    wind,
    time,
    mix(CLOUD_AUTO_MIP, CLOUD_MEAN_MIP, mean),
    mix(CLOUD_AUTO_LOD, CLOUD_MEAN_LOD, mean)
  );
}
`,tt=`// cutout.glsl - the alpha cut that does not delete a minified card.
//
// Inputs: the map, the uv it is fetched at, the near-range threshold. Outputs: the
// threshold to cut at for THIS pixel, and the colour behind the cut (\`cutoutColour\`).
//
// Why this exists (the V1b "every tree is a bare pole" bug, 10-31): an ez-tree leaf
// sprite covers only ~15% of its 1024^2 texture, and blurring preserves the COVERED
// FRACTION, so every mip level has a mean alpha near 0.15 (measured: 1024 mean 0.15,
// 128 mean 0.15, 32 mean 0.15). A hard \`alpha < 0.5\` cut therefore does not fade a
// distant card, it deletes it whole - the shader samples mip log2(1024 / cardPx), so
// a card under ~100 px is gone while its trunk stays: 0.66% of the frame rasterised
// as leaf cards, 0.01% survived the 0.5 cut.
//
// The rule: keep the hard threshold down to mip 1, then halve it per mip, floored at
// CUTOUT_FLOOR (0.10). Under the sprite's ~0.15 mip mean the card goes SOLID, which
// is what foliage at 10-100 px should look like; AT the mean it keeps about half its
// texels and paints a regular dot grid (the crowns of \`veg_grove\`, measured 10-31),
// and at the old 0.02 it also drew the cleared background as a dark halo. The colour
// has to be un-multiplied in the same breath - see \`cutoutColour\`. This is the
// standard mip-aware cutout used by vegetation renderers (CryVEG-style alpha-test
// decay); it is not alpha blending, so the instanced draws stay unsorted and
// depth-correct.
//
// resolveGlsl does not recurse: every consumer includes this file itself.
#ifndef STRAND_CUTOUT_GLSL
#define STRAND_CUTOUT_GLSL

/* The floor the curve stops at, and the divisor \`cutoutColour\` guards with. One
 * number because they are one rule: a texel is drawn only when a >= FLOOR, so a
 * drawn texel's \`a\` is never below FLOOR and the divide is safe. */
const float CUTOUT_FLOOR = 0.10;

/* \`base\` is the crisp-range threshold (0.5 = the classic half). \`uv\` must be the
 * exact uv the fetch used: the estimate is the screen-space footprint of that fetch,
 * in texels, and log2 of it is the mip level the hardware will sample.
 *
 * Why the floor is 0.10 and not ~0 (the dot-grid crowns of \`veg_grove\`, 10-31):
 * every sprite here is mostly empty - an ez-tree leaf sprite measures 0.15 mean
 * alpha at EVERY mip (blurring preserves the covered fraction) and an impostor cell
 * about 0.35 - so a threshold near the mip mean keeps exactly half the card and
 * draws a minified crown as a regular dot grid, while one far under it also draws
 * the cleared background. 0.10 is under both means, so a card goes solid once its
 * leaves are a few pixels wide, and above the between-leaf alpha at mip 0-2, so
 * foliage stays leafy while it is still resolvable. */
float cutoutThreshold(sampler2D map, vec2 uv, float base) {
  vec2 size = vec2(textureSize(map, 0));
  vec2 texel = max(abs(dFdx(uv)), abs(dFdy(uv))) * size;
  float lod = max(log2(max(texel.x, texel.y) + 1e-6), 0.0);
  return max(base * pow(0.5, max(lod - 1.0, 0.0)), CUTOUT_FLOOR);
}

/** The colour behind the cut, called with the SAME fetch the cut used.
 *
 * These maps are rendered with no blending, so inside a silhouette a == 1 and rgb
 * is the albedo; the mip chain then averages covered and cleared texels together,
 * and rgb falls off with a (rgb = albedo x coverage). Sampling a distant card
 * without undoing that paints a crown at albedo x 0.15 - four times too dark, which
 * is why a 500 m tree read as a black mark beside sunlit grass (measured 10-31: tree
 * marks (9,19,4) against ground luma 40). Dividing by \`a\` recovers the mean COVERED
 * albedo. The cut has already run, so \`a\` >= CUTOUT_FLOOR; the max() only protects
 * the bark texels of a leaf card, which never reach the cut. */
vec3 cutoutColour(vec3 rgb, float a) {
  return rgb / max(a, CUTOUT_FLOOR);
}

#endif
`,nt=`/* cuts.glsl - the LOD cut blend, GLSL twin of src/world/height/cuts.ts.
 * Spaces: world metres.
 * Uniforms (all in uCuts, filled from config/terrain.HEIGHT_V1):
 *   uCuts.xy  fullToMidNearM, fullToMidFarM   (metres of camera distance)
 *   uCuts.zw  midToLowNearM,  midToLowFarM
 * Inputs: h = the node's three baked cut channels (r full, g mid, b low), the
 * vertex's world XZ and the camera's world XZ.
 * Output: the height to draw, metres above sea level.
 * Invariants (R1/R2): the channels are pure functions of world position, so this
 * is the ONLY place a moving camera can change the drawn surface, and it changes
 * it continuously - nothing is re-baked and a shared lattice point answers one
 * value to every node that draws it. Identical smoothsteps to the TS twin: if one
 * changes, change the other and bump WORLD_VERSION (heightProbe.ts compares the
 * drawn mesh against the CPU blend).
 * How to change safely: keep it branch-free and per-vertex; never move this into
 * the fragment shader (the silhouette is the artifact being fixed). */
#ifndef CUTS_UNIFORMS
#define CUTS_UNIFORMS
uniform vec4 uCuts; // x near1, y far1, z near2, w far2 (metres)
#endif

/** 1 at \`near\`, 0 at \`far\`. */
float cutFade(float d, float near, float far) {
  return 1.0 - smoothstep(near, far, d);
}

/** The drawn height from the three channels at world XZ, given the camera XZ.
 * The nesting is TERRAIN_GUIDE R2's, and \`blend3\` in cuts.ts is the same
 * expression: the OUTER mix is mid->low, the INNER one full->mid. (The other
 * nesting is algebraically different wherever both weights sit between 0 and 1,
 * and then heightProbe.ts would stop describing what the GPU drew.) */
float cutsBlend(vec3 h, vec2 worldXZ, vec2 camXZ) {
  float d = distance(worldXZ, camXZ);
  return mix(
    h.z,
    mix(h.y, h.x, cutFade(d, uCuts.x, uCuts.y)),
    cutFade(d, uCuts.z, uCuts.w)
  );
}

/** The same blend for the three baked normals (unit, up-facing), renormalised:
 * a mix of two unit vectors is shorter than 1 in between, which would shade the
 * blend band dark. Same weights as \`cutsBlend\`, so the shading follows the height
 * it belongs to instead of banding against it. */
vec3 cutsBlendN(vec3 nFull, vec3 nMid, vec3 nLow, vec2 worldXZ, vec2 camXZ) {
  float d = distance(worldXZ, camXZ);
  return normalize(
    mix(
      nLow,
      mix(nMid, nFull, cutFade(d, uCuts.x, uCuts.y)),
      cutFade(d, uCuts.z, uCuts.w)
    )
  );
}
`,rt=`// dither.glsl - the far dissolve's screen door, in one copy, because two passes
// have to dissolve identically: the rocks (scatter.frag) and the shrubs
// (bush.frag). A shared chunk rather than two copies is the difference between
// one artifact and two to chase.
//
// Inputs: gl_FragCoord (implicit). Outputs: bayer4 -> the 4x4 threshold 0..1,
// dissolve(keep) -> discards the pixel when keep says it is not drawn.
// Model: a 4x4 ordered dither, HARD on/off per pixel - never an alpha blend - so
// instanced draws need no sorting, no depth-write change, and cannot brighten the
// fog behind them (the reason PV-a chose it).
//
// resolveGlsl does not recurse: every consumer includes this file itself.
#ifndef STRAND_DITHER_GLSL
#define STRAND_DITHER_GLSL

/* 4x4 ordered dither, computed instead of tabled (a const array indexed by a
 * non-constant is not portable GLSL). B2[a][b] = (2a + 3b) mod 4, and the 4x4
 * matrix is the standard recursion 4*B2 + quadrant, which reproduces
 *   0  8  2 10 / 12  4 14  6 / 3 11  1  9 / 15  7 13  5. */
float bayer4(vec2 px) {
  vec2 i = floor(mod(px, 4.0));
  vec2 lo = mod(i, 2.0);
  vec2 hi = floor(i / 2.0);
  float a = mod(2.0 * lo.x + 3.0 * lo.y, 4.0);
  float b = mod(2.0 * hi.x + 3.0 * hi.y, 4.0);
  return (4.0 * a + b + 0.5) / 16.0;
}

/** \`keep\` 1 = solid, 0 = gone (the vertex shader computed it from the distance).
 * Call it FIRST in main(): a pixel that is not drawn must not pay for fetches. */
void dissolve(float keep) {
#ifndef OPAQUE_LEAF
  // HQ2: a settled crown has no fade to dissolve. The opaque variant compiles the
  // discard OUT (not just the call) so the generated WGSL has zero discard and the
  // GPU can keep early-Z. Other consumers never define OPAQUE_LEAF: unchanged.
  // R6h: a NEGATIVE keep is the outgoing half of a mesh/impostor hand-off: the
  // impostor keeps bayer > |keep|, so the two draws are complementary (no hole/overlap).
  float h = bayer4(gl_FragCoord.xy), k = abs(keep);
  bool drawn = keep < 0.0 ? (h > k) : (h <= k);
  if (keep < 1.0 && !drawn) discard;
#endif
}

#endif
`,it=`// foam.glsl - the bubble layer on top of the sea surface.
// Purpose: turn "how much foam is here, and how old" into a shaded cover over the
// water. Three sources compete for the pixel - a crest whose FFT Jacobian folded
// over, the whitewater the surf bore carries shoreward, and the lace the last set
// left behind - and each is THRESHOLDED against a tileable lace texture, so dense
// foam is nearly solid while ageing foam thins out to the lace network instead of
// fading to grey. The same tap gives a billow height (creases get AO) and a gradient
// that bumps the normal, which is what makes whitewater look lumpy rather than
// painted on.
// Vendored from Humpalumps/Ultra-Water (MIT) - src/water/OceanSurface.js, the FRAG
// foam block, at the pin in THIRD_PARTY_NOTICES.md.
//
// Uniforms: none declared here (this folder's rule). The caller owns uTime and
// passes it as \`t\`; the texture and the tunables come in as parameters.
//   tex  - the foam sheet baked by render/water/foamTexture.ts:
//          R = lace coverage, G = billow height, BA = 0.5 + d(billow)/duv / 64.
//   foam - (jacBias, jacScale, contactBandM, brightness) from config/water.ts.
//   tint - the colour of a THIN bubble film, i.e. the water showing through it.
// Inputs: \`world\` the displaced surface point (a coordinate tied to the front
//   direction would shear wherever the fronts curve, so the flow map is world-space),
//   \`n\` the water normal, \`v\` the view direction (surface -> eye), \`H\` the sun
//   half-vector (for the specular pop on dense bubbles), \`sunDir\` the unit key
//   direction, \`sun\` the shadowed key radiance, \`ambient\` the sky integral, and a
//   FoamField of cover values plus the two flow velocities.
// Outputs: vec4(rgb, cover); cover is the mix weight onto the water colour, already
//   reduced for thin foam so a 5 % film never hides the sea colour under it.
// How to change safely: the gradient decode (0.5 -> * 64) must stay the inverse of
// the encode in foamTexture.ts, and each sample scale multiplies it - change one and
// the billows light from the wrong side. The thresholds are deliberately above 1.0
// (1.05 - foam .. 1.3 - foam): the lace texture tops out near 0.85, so cover only
// appears where the pattern's ridges reach the threshold.

struct FoamField {
  float cover;    // crest + shoreline contact foam, 0..1
  float shore;    // the surf bore's whitewater, 0..1
  float residual; // lace left behind in the surf zone, 0..1
  vec2 flowVel;   // m/s the whitewater rides shoreward
  vec2 drift;     // m per cycle the residual lace drifts
};

struct FoamSample {
  float cover;
  float pat;
  float fh;
  vec2 fg;
  float dens;
};

/** The three competing sources (crest, shore bore, residual lace), each a
 * thresholded lace tap; the highest cover wins and carries its pattern state. */
FoamSample foamSources(sampler2D tex, vec3 world, float t, FoamField f) {
  FoamSample s;
  s.cover = 0.0;
  s.pat = 0.0;
  s.fh = 0.5;
  s.dens = 0.0;
  s.fg = vec2(0.0);
  if (f.cover > 0.0) {
    vec4 t0 = texture2D(tex, world.xz * 0.11);
    s.pat = t0.r * 0.65 + texture2D(tex, world.xz * 0.031 + 0.37).r * 0.35;
    s.cover = smoothstep(1.05 - f.cover, 1.3 - f.cover, s.pat) * sqrt(f.cover);
    s.fh = t0.g;
    s.fg = (t0.ba - 0.5) * 64.0 * 0.11;
    s.dens = f.cover;
  }
  if (f.shore > 0.0) {
    // Whitewater rides shoreward with the bore: a world-space flow map at the phase
    // speed, two phases crossfaded every half period (which also makes it churn).
    const float FLOW_T = 2.5; // s
    float f0 = fract(t / FLOW_T), f1 = fract(t / FLOW_T + 0.5), wb = abs(2.0 * f0 - 1.0);
    vec4 b0 = texture2D(tex, (world.xz - f.flowVel * (f0 * FLOW_T)) * 0.15);
    vec4 b1 = texture2D(tex, (world.xz - f.flowVel * (f1 * FLOW_T)) * 0.15 + 0.43);
    float sh_ = mix(b0.g, b1.g, wb);
    float sPattern = mix(b0.r, b1.r, wb) * 0.3 + sh_ * 0.45 + texture2D(tex, world.xz * 0.023 + 0.5).r * 0.25;
    float sCover = smoothstep(1.0 - f.shore * 1.1, 1.2 - f.shore * 1.1, sPattern) * sqrt(f.shore);
    if (sCover >= s.cover) {
      s.pat = sPattern;
      s.fh = sh_;
      s.dens = f.shore;
      s.fg = mix(b0.ba, b1.ba, wb) * (64.0 * 0.15) - 32.0 * 0.15;
    }
    s.cover = max(s.cover, sCover);
  }
  if (f.residual > 0.0) {
    // The lace the last set left behind, drifting shoreward (two-phase flow map).
    float fp = fract(t / 8.0);
    float r0 = texture2D(tex, (world.xz - f.drift * fp) * 0.06).r;
    float r1 = texture2D(tex, (world.xz - f.drift * fract(fp + 0.5)) * 0.06 + 0.5).r;
    float rp = mix(r0, r1, abs(2.0 * fp - 1.0));
    float rCover = smoothstep(1.2 - f.residual, 1.35 - f.residual, rp) * f.residual;
    if (rCover >= s.cover) {
      s.pat = rp;
      s.fh = 0.5;
      s.fg = vec2(0.0);
      s.dens = f.residual * 0.5;
    }
    s.cover = max(s.cover, rCover);
  }
  return s;
}

/** The lighting inputs, bundled so foamShade and foamLayer do not repeat them. */
struct FoamLight {
  vec3 n;
  vec3 v;
  vec3 H;
  vec3 sunDir;
  vec3 sun;
  vec3 ambient;
  vec4 foam;
  vec3 tint;
};

/** Billow bump + crease AO + bubble-film albedo + the sun-through-crest pop. */
vec3 foamShade(FoamSample s, float solid, FoamLight L) {
  // Billows bump the normal (whitewater is lumpy, thin lace lies flat) and shade
  // their creases; thin foam is a bubble film tinted by the water under it, dense
  // foam a bright diffuse white with a little sheen on the bubble tops.
  vec3 fN = normalize(L.n - vec3(s.fg.x, 0.0, s.fg.y) * (0.03 + 0.12 * s.dens));
  float fl = dot(fN, L.sunDir);
  float ao = mix(0.45, 1.0, smoothstep(0.15, 0.75, s.fh));
  vec3 foamAlbedo = mix(L.tint, vec3(0.95), max(solid, smoothstep(0.3, 0.9, s.pat) * 0.6));
  vec3 lit = L.sun * (0.15 + 0.85 * clamp(fl * 0.8 + 0.2, 0.0, 1.0)) * mix(ao, 1.0, 0.4) + L.ambient * 1.1 * ao;
  // Sun behind the crest shines through the thin foam on top.
  lit += L.sun * pow(clamp(dot(L.sunDir, -L.v), 0.0, 1.0), 4.0) * 0.4 * (1.0 - solid);
  vec3 rgb = L.foam.w * foamAlbedo * lit;
  rgb += L.sun * pow(max(dot(fN, L.H), 0.0), 90.0) * 0.5 * smoothstep(0.55, 0.85, s.fh) * solid;
  return rgb;
}

vec4 foamLayer(
  sampler2D tex,
  vec3 world,
  vec3 n,
  vec3 v,
  vec3 H,
  vec3 sunDir,
  vec3 sun,
  vec3 ambient,
  vec4 foam,
  vec3 tint,
  float t,
  FoamField f,
  float footM,
  float lineWidthM,
  float bandMask
) {
  FoamSample s = foamSources(tex, world, t, f);
  if (s.cover <= 0.0) return vec4(0.0);
  float solid = smoothstep(0.2, 0.9, s.dens * (0.55 + 0.7 * s.fh));
  FoamLight L;
  L.n = n;
  L.v = v;
  L.H = H;
  L.sunDir = sunDir;
  L.sun = sun;
  L.ambient = ambient;
  L.foam = foam;
  L.tint = tint;
  vec3 rgb = foamShade(s, solid, L);
  vec4 raw = vec4(rgb, s.cover * mix(0.8, 1.0, solid));
  // Nyquist fade: once one pixel covers a foam crest strip several times, its
  // thin whitewater lines alias into 1-px dashes. Swap the resolved lines for
  // the band's mean coverage: a soft pale band (NOT zero far surf). k = 1 near.
  float k = 1.0 - smoothstep(0.5, 2.0, footM / max(lineWidthM, 1e-4));
  FoamSample ms;
  ms.cover = 0.0;
  ms.pat = 0.8;
  ms.fh = 0.55;
  ms.dens = 0.5;
  ms.fg = vec2(0.0);
  vec3 meanRgb = foamShade(ms, 0.35, L);
  vec4 meanFoam = vec4(meanRgb, 0.20 * bandMask);
  return mix(meanFoam, raw, k);
}
`,at=`// fog.glsl - shared exponential-squared distance fog with an altitude term
// (P1.4; the height term and the sky-coloured fog are). Aerial perspective
// proper (multiple scattering, per-wavelength) stays in P3/P8.
// Inputs: linear color, positive view depth (metres, -viewZ), fog color,
// density (1/m). Spaces: view depth and world altitude (metres).
// Invariant: f(0)=0, f(->inf)=1, and the altitude factor is 1 at/below baseY.
// fogFactor - the 0..1 mix weight alone. The transparent sea needs it for its
// own alpha ( the far water must stop blending whatever is behind the
// horizon), so the curve lives here once and both callers share it.
float fogFactor(float viewDepth, float density) {
  return clamp(1.0 - exp(-density * density * viewDepth * viewDepth), 0.0, 1.0);
}

vec3 exp2Fog(vec3 color, float viewDepth, vec3 fogColor, float density) {
  return mix(color, fogColor, fogFactor(viewDepth, density));
}

// altitudeFalloff - the height term of the fog: 1 at or below baseY, then
// exp(-h/scaleM). h is the MEAN altitude of the ray's two endpoints (the eye and
// the shaded point), which is the standard cheap height fog: a long ray over a
// sea-level basin stays misty even when the eye is 300 m up, and a 400 m ridge
// clears. Marching the ray through the exponential atmosphere is P8; this is one
// exp. scaleM is clamped to >= 1 m so a GUI zero cannot produce a NaN.
float altitudeFalloff(float baseY, float scaleM, float yEye, float yPoint) {
  float h = max(0.5 * (yEye + yPoint) - baseY, 0.0);
  return clamp(exp(-h / max(scaleM, 1.0)), 0.0, 1.0);
}

// bankFogDensity - extra fog density (1/m) from the low cloud bank.
// \`bank\` is written by render/clouds/cloudSystem.ts as the bank's cover at the eye
// times CLOUD_V1.bankFogDensityM, so 0 outside cloud. It is ADDED to the
// altitude-attenuated mist density rather than multiplied into it: a cloud is its
// own extinction, not valley mist, so its thickness must not thin out with
// altitude - at the 575 m bench the height term alone would leave ten kilometres
// of visibility inside a cloud.
float bankFogDensity(float bank) {
  return max(bank, 0.0);
}
`,ot=`// glint.glsl - sun glitter as a finite number of facets, not a smooth lobe.
// Purpose: a GGX lobe answers "on average, a fraction D of the facets here face the
// sun". The pixel actually contains a COUNT of them: the expected number is the facet
// density times the pixel's area times D times the sun's solid angle. Where that
// count is well below one, the highlight must BREAK into individual points - which is
// what glitter is - and where it is large the sea is a smooth mirror. A Poisson draw
// divided by its own mean scales the smooth lobe, so the energy is unchanged on
// average and only its distribution changes. Each cell crossfades between two draws
// every half second, which is what makes the points twinkle instead of freezing.
// Vendored from Humpalumps/Ultra-Water (MIT) - src/water/OceanSurface.js, the FRAG
// glitter block and \`poisson()\`, at the pin in THIRD_PARTY_NOTICES.md.
//
// Uniforms: none (this folder's rule); \`t\` is the caller's uTime in seconds.
// Inputs: \`xz\` the surface point in world metres, \`D\` the GGX normal-distribution
//   value of THIS pixel, \`NoH\`/\`VoH\` the dot products the caller already has, \`pxM\`
//   the pixel's world footprint in metres (fwidth of XZ), \`dist\` eye-to-surface
//   metres, \`strength\` 0..1 (config/water.ts \`glint\`).
// Output: the multiplier for the smooth specular term. Mean 1 by construction.
// Calibration: FACETS (facets per m^2) and the 6.8e-5 sr sun solid angle are the
// reference's; together they put the smooth/point transition at roughly the pixel
// size where a real facet (about 1 cm on a choppy sea) is sub-pixel. The
// smoothstep(4, 30, dist) keeps the first metres smooth, where a facet would be
// several pixels wide and a Poisson draw would read as noise, not sparkle.
// How to change safely: the hash is a pure function of the cell, so the glitter is
// deterministic for a given (xz, time) - keep it that way or the shot matrix stops
// matching itself.

float glintHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Inverse-CDF Poisson draw. For lam > 6 the normal approximation (mean lam, sd
// sqrt(lam), logit of u scaled by the 1.702 logistic constant) replaces a loop that
// would need as many iterations as there are facets.
float glintPoisson(float lam, float u) {
  if (lam > 6.0) return max(0.0, lam + sqrt(lam) * log(u / (1.0 - u)) / 1.702);
  // one declaration per line: the GLSL->TSL transpiler only makes the LAST name of a
  // multi-declaration a mutable var, so \`p\` and \`F\` became constants on WebGPU, the
  // CDF never grew, the loop ran all 14 steps and every glint hit the 300x clamp
  // (the coarse white specks on the WebGPU sea).
  float p = exp(-lam);
  float F = p;
  float n = 0.0;
  for (int k = 0; k < 14; k++) { if (u <= F) break; n += 1.0; p *= lam / n; F += p; }
  return n;
}

float glintScale(
  vec2 xz,
  float t,
  float D,
  float NoH,
  float VoH,
  float pxM,
  float dist,
  float strength
) {
  if (strength <= 0.0) return 1.0;
  const float FACETS = 2e4; // facets per m^2 (the calibration knob)
  float lf = log2(max(pxM, 1e-3)) + 1.0;
  float l0 = floor(lf);
  float per = FACETS * D * NoH * 6.8e-5 / (4.0 * max(VoH, 0.05));
  float m = 0.0;
  // Two octave levels crossfaded by where the pixel footprint sits between them, so
  // the points do not pop when the camera walks.
  for (int j = 0; j < 2; j++) {
    float l = l0 + float(j), sz = exp2(l);
    vec2 cell = floor(xz / sz);
    float lam = per * sz * sz;
    float tt = t * 3.0 + glintHash12(cell + l * 17.17) * 64.0, it = floor(tt);
    float n0 = glintPoisson(lam, clamp(glintHash12(cell * 1.31 + it * 3.7), 1e-4, 0.9999));
    float n1 = glintPoisson(lam, clamp(glintHash12(cell * 1.31 + (it + 1.0) * 3.7), 1e-4, 0.9999));
    m += (j == 0 ? 1.0 - (lf - l0) : lf - l0) * min(mix(n0, n1, smoothstep(0.0, 1.0, tt - it)) / max(lam, 1e-4), 300.0);
  }
  return mix(1.0, m, strength * smoothstep(4.0, 30.0, dist));
}
`,st=`// lib/grid.glsl - the terrain node's vertex lattice, shared by the vertex and
// fragment side so the texel-centre mapping is never re-typed as a magic number.
// GRID_N = vertices per node edge; the node draws a GRID_N x GRID_N point grid
// and its height texture has GRID_N texels per edge whose centres sit at
// (i+0.5)/GRID_N. The node therefore spans GRID_N-1 CELLS.
// Invariant: GRID_N MUST equal quadtree.GRID (and terrainNodeStore.GRID_N); the
// TS side owns the number, this chunk mirrors it into GLSL for both stages.
const float GRID_N = 65.0;
`,ct=`/* lib/ground.glsl - the ground material: turn the splat rules into ground pixels.
 *
 * Purpose: given a world point, the mesh normal and the view distance, ask
 *   lib/splat.glsl which layers the RULES pick, blend those layers' textures
 *   into one linear albedo, a world normal and (roughness, AO), and add the
 *   detail, grass-floor and moss terms. terrain.frag.glsl lights the result.
 * Include after lib/groundTables.glsl, lib/splat.glsl, lib/hextile.glsl,
 *   lib/macro.glsl, lib/moss.glsl and lib/meadow.glsl.
 * Pipeline (each stage one file in src/shaders/ground/):
 *   groundRules        layer pick + rule summary          groundRules.glsl
 *   groundFades        every distance blend weight        groundRules.glsl
 *   groundBlendLayers  textured + stored-mean blend       groundBlend.glsl
 *   groundResolve      mix them, far tint, detail normal  groundBlend.glsl
 *   groundMicro / groundBiome / groundMacroTerms          groundDetail.glsl
 *   groundUnderGrass   grass floor, turf, canopy AO       groundGrassFloor.glsl
 *   groundMoss         moss paint + relief                groundMoss.glsl
 *   groundFarStreaks, groundFarDesat                      groundDetail.glsl
 * Symptom -> stage: docs/CODEMAP.md. Every stage is a pure function of world
 *   position, view distance and uniforms; every distance change is a smoothstep.
 * Cost: worst pixel ~82 fetches (9-15 m on a steep face), 0 past avgToM; the
 *   gate is \`npm run bench:3060\` ground pass <= 3 ms (render/materials/groundCost.ts
 *   counts the budget from config).
 * Techniques: dynamic height blending (McCutcheon); hex-tiling (Mikkelsen,
 *   JCGT 2022); per-cell 90 deg rotation + mirror far; triplanar on faces.
 * How to change safely: change one stage, then \`node tools/golden.mjs\`. */

#include "ground/groundUniforms.glsl"
#include "ground/groundState.glsl"
#include "ground/groundLayers.glsl"
#include "ground/groundLayerForms.glsl"
#include "ground/groundRules.glsl"
#include "ground/groundBlend.glsl"
#include "ground/groundDetail.glsl"
#include "lib/bladeCover.glsl" // CP2.5c: the blades' fade, so the ground knows where they end
#include "ground/groundGrassFloor.glsl"
#include "ground/groundShell.glsl"   // ground shell: ?gShell=1 parallax tuft shell
#include "ground/groundMoss.glsl"

/** The whole ground pass. */
void groundShade(GroundIn gi, out GroundOut go, out GroundDebug dbg) {
  GroundRules gr;
  groundRules(gi, gr);
  groundRuleSummary(gr, go);
  dbg.forest = gr.forestRaw;
  dbg.landSlope = gr.landSlopeDeg;
  dbg.curv = gr.curv;
  dbg.fifth = gr.fifth;
  float gd = groundGrassCover(gr); // hoisted: groundFades gates by grass cover
  GroundFades f;
  groundFades(gi, gr.slopeDeg, gd, f);
  GroundBlend b;
  groundBlendLayers(gi, gr, f, b);
  groundResolve(gi, gr, f, b, go, dbg);
#ifndef KILL_MICRO
  if (stageAt(32.0, gi.viewZ)) groundMicro(gi, go);
#endif
#ifndef KILL_BIOME
  if (stageAt(64.0, gi.viewZ)) groundBiome(gi, go);
#endif
  // L2.1: the macro field feeds macroTerms, under-grass and moss; computed when
  // any of them runs (uStageMask 0 = all, so the shipped path always computes it)
  vec4 m = vec4(0.0);
  if (stageAt(128.0, gi.viewZ) || stageAt(256.0, gi.viewZ) || stageAt(512.0, gi.viewZ)) m = groundMacroView(gi.world.xz, gi.viewZ);
  dbg.m = m;
  dbg.xz = gi.world.xz;
  dbg.macroStep = 0.0;
  // debug view 44: does groundMacro jump for a 0.5 m step? (a second full
  // evaluation - never in a normal frame)
  if (gi.wantMacroStep) dbg.macroStep = abs(groundMacroCalc(gi.world.xz + vec2(0.5, 0.0)).y - m.y);
  dbg.grassCol = vec3(0.0);
  dbg.moss = 0.0;
  if (stageAt(128.0, gi.viewZ)) groundMacroTerms(gi, f, m, go);
  dbg.gd = gd * 0.5; // halved so the view cannot saturate
  dbg.dens = uGrassDensityByLayer[int(gr.layerIds[0] + 0.5)];
  float grassColLum = 0.0;
  float groundAo = 1.0;
  // L2.4a (stage x band matrix): moss + under-grass cost 1.4/1.2 ms past
  // 100 m at the vista cam and read sub-pixel there, so MOSS stops past
  // uMossUnderFade.y (its mask noise too) and fades with guFade across x..y.
  // The under-grass stage now keeps running past y: its COLOUR carries the
  // green (docs/G9_SEAMLESS_GRASS.md item 3), and there guFade is only its
  // detail fade. mossMaskAt's own 40-80 m mask fade is separate.
  float guFade = 1.0 - smoothstep(uMossUnderFade.x, uMossUnderFade.y, gi.viewZ);
  /* RL3.R (user aerial review 11-14): the share of this pixel the MEADOW THATCH row won
   * (layer 8 of the texture array - config/materialsReal.ts, and terrainDebug.glsl's brown
   * \`?dbg=1\` swatch). Its ROLE is grass_ground, so far past the blade range the ground must
   * read as grass again; the under-grass stage fades the scan by this weight x (1 - blade
   * cover). 0 for every other row, so scree and forest_litter keep their colours, and 0 in
   * the live program, which has no such row and compiles the term out. */
#if defined(REAL_GROUND) && !defined(KILL_REAL_GROUND)
  const float MEADOW_THATCH_LAYER = 8.0;
  float thatchW = abs(gr.layerIds[0] - MEADOW_THATCH_LAYER) < 0.5 ? gr.weights[0] : 0.0;
#else
  float thatchW = 0.0;
#endif
  if (stageAt(256.0, gi.viewZ))
    groundUnderGrass(gi, gd, m, thatchW, go, dbg, grassColLum, groundAo, guFade);
#ifdef G_SHELL
  groundShell(gi, gd, go);
#endif
#ifndef KILL_MOSS
  if (stageAt(512.0, gi.viewZ) && guFade > 0.0)
    groundMoss(gi, gr, m, grassColLum, groundAo, go, dbg, guFade);
#endif
#ifndef KILL_STREAK
  if (stageAt(1024.0, gi.viewZ)) groundFarStreaks(gi, f, gd, go);
#endif
  groundFarDesat(f, go);
}
`,lt=`/* hash.glsl - the ONE sin-free integer hash for world-scale inputs.
 *
 * Why this file exists: \`fract(sin(dot(p, k)) * 43758.5453)\` degenerates when \`p\` grows.
 * \`sin\` of a ~1e4..1e6 argument loses its mantissa on ANGLE/Vulkan, so neighbouring
 * lattice corners hash to the SAME value: the cell goes flat and its border is a straight
 * edge. \`groundMacro()\`'s 148 m dry field collapsed that way, and the under-grass tint -
 * a steep function of that field - drew the vista's hundreds-of-metres facets (TRACKER
 * rounds 1-20; view 44 is the measurement: |m(xz+0.5) - m(xz)| is exactly 0 on one
 * side of every facet edge and 0.004 on the other).
 *
 * RULE: never sin-hash at world-scale arguments. Use these.
 *
 * Method: integer mix (xorshift-multiply, the pcg2d/xxHash32 family) on the lattice cell,
 * with the cell wrapped into 16 bits so the arithmetic stays exact. Deterministic per
 * cell, so the world is still seed-stable and a screenshot is reproducible.
 * Contract: hash22(p) -> [0,1)^2 (two decorrelated values), hash12(p) -> [0,1).
 * \`p\` is in LATTICE units (the caller picks the cell size).
 * How to change safely: keep the outputs in [0,1), keep it branch-free, and mirror any
 * change in the TSL port. Never add a sin path back "for speed" - that is the bug. */
#ifndef STRAND_HASH_GLSL
#define STRAND_HASH_GLSL

uvec2 hashCell(vec2 p) {
  ivec2 i = ivec2(floor(p));
  return uvec2(i) & uvec2(0xFFFFu);
}

uvec2 hashMix(uvec2 c) {
  uint x = c.x * 1664525u + 1013904223u + c.y * 31u;
  uint y = c.y * 1664525u + 1013904223u + c.x * 17u;
  x ^= x >> 16u;
  x *= 0x7feb352du;
  x ^= x >> 15u;
  x *= 0x846ca68bu;
  x ^= x >> 16u;
  y ^= y >> 13u;
  y *= 0x9e3779b1u;
  y += x;
  y ^= y >> 16u;
  return uvec2(x, y);
}

vec2 hash22(vec2 p) {
  return vec2(hashMix(hashCell(p))) * (1.0 / 4294967295.0);
}

float hash12(vec2 p) {
  return hash22(p).x;
}

/* Worley cell noise - distance in
 * cell units to the nearest jittered lattice point (0 at a point, ~1.4 at the
 * worst corner). The Racomitrium cushion: tips = pow(1 - min(d, 1), 2) is 1
 * at a cell centre (a bright shoot tip), 0 in the dark gaps. 3x3 scan, 9
 * hash22 - call it only inside the moss mask and near the camera. */
float worleyDist(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  float d = 1e9;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 o = vec2(float(x), float(y));
      vec2 v = o + hash22(i + o) - f;
      d = min(d, dot(v, v));
    }
  }
  return sqrt(d);
}

/* A: the cushion tips are
 * MULTI-SCALE - 9 cm cushions over 4 cm shoots over 2 cm fuzz, mixed
 * 0.45/0.35/0.20 - never one lattice size. \`lib/ground.glsl\` uses this for
 * the albedo mod (weak, 0.85+0.3*tips) and for the cm NORMAL gradient
 * (strong) - the tips must read as relief, not painted dots. */
float mossTips(vec2 xz) {
  float t9 = pow(1.0 - min(worleyDist(xz / 0.09), 1.0), 2.0);
  float t4 = pow(1.0 - min(worleyDist(xz / 0.04), 1.0), 2.0);
  float t2 = pow(1.0 - min(worleyDist(xz / 0.02), 1.0), 2.0);
  return 0.45 * t9 + 0.35 * t4 + 0.20 * t2;
}

/* Smooth value noise 0..1 at world XZ in cells of 1/freq metres: the clump
 * field that makes grass grow in taller and shorter patches, AND the ground's
 * dry-gap field - lib/ground.glsl's under-tint reads the SAME field with the
 * SAME cap as the blades, so
 * the function lives in the hash chunk both shaders already include.
 * Four hashes and a bilinear mix, once per call - no texture. */
float grassClump(vec2 xz) {
  vec2 i = floor(xz);
  vec2 f = xz - i;
  f = f * f * (3.0 - 2.0 * f);
  // sin-hash -> the shared integer hash (world-scale anchors degenerate the sin one)
  vec4 r = vec4(
    hash12(i),
    hash12(i + vec2(1.0, 0.0)),
    hash12(i + vec2(0.0, 1.0)),
    hash12(i + vec2(1.0, 1.0))
  );
  return mix(mix(r.x, r.y, f.x), mix(r.z, r.w, f.x), f.y);
}


#endif
`,A=`/* hemiOctFrame.glsl - shared hemi-oct frame math for impostor bake and runtime.
 * Contract: frames sit at grid vertices g/(N-1); atlas cell (gx,gy) is an ortho view from
 * frameDir(gx,gy) with basis frameBasis(f). \`uGrid\` must be declared by the caller.
 * Keep byte-identical to shaders/shared.glsl of the reference method and to hemiOct.ts.
 */
#define PI 3.14159265
float signNZ(float v){ return v >= 0.0 ? 1.0 : -1.0; }
vec2 hemiOctEncode(vec3 d){
  d.y = max(d.y, 0.0);
  d /= (abs(d.x) + d.y + abs(d.z) + 1e-8);
  return vec2(d.x + d.z, d.x - d.z) * 0.5 + 0.5;
}
vec3 hemiOctDecode(vec2 uv){
  vec2 o = uv * 2.0 - 1.0;
  vec2 p = vec2(o.x + o.y, o.x - o.y) * 0.5;
  return normalize(vec3(p.x, 1.0 - abs(p.x) - abs(p.y), p.y));
}
vec3 frameDir(vec2 cell, float grid){ return hemiOctDecode(min(cell, grid - 1.0) / (grid - 1.0)); }
void frameBasis(vec3 f, out vec3 r, out vec3 u){
  vec3 up = abs(f.y) > 0.999 ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0);
  r = normalize(cross(up, f));
  u = cross(f, r);
}
vec2 atlasUV(vec2 cell, vec2 uv){ return (cell + clamp(uv, 0.0, 1.0)) / uGrid; }
`,ut=`/* heroCrown.glsl - the hero/stand oak crown light terms, shared by the mesh (heroShade.glsl)
 * and the far impostor (impostorLight.glsl) so the two can never drift apart.
 * Moved verbatim from heroShade.glsl so the impostor shades with the mesh's own terms.
 * Uniforms: uHero (.z leaf thickness), uHeroTint, uLabCrown (interiorDark, selfShadow,
 * sunClump, rakeRelief). Needs uKeyDir from the includer. */
uniform vec4 uHero;
uniform vec3 uHeroTint;
uniform vec4 uLabCrown;

/** How much of the crown's own depth darkening a LOW sun takes back, in [0, 1].
 * Both darkening terms below read the crown as if the light had no direction: AO has
 * no sun. That is right at noon and wrong at dusk, because a sun near the horizon
 * RAKES the crown - it travels along the leaf layers instead of through them, so it
 * reaches the interior and the far side that a steep sun cannot. The user's own two
 * photos are the evidence: crown/sunlit-grass is 0.41 at 10.5 h (ref1, high sun) and
 * 0.65 at 17.2 h (ref9, low sun) - the crown gets relatively BRIGHTER as the sun
 * falls, and a directional-free depth term drove ours the other way (0.509 -> 0.464).
 * The ramp is on the sun's own height (uKeyDir.y = sin elevation): relief 0 above
 * ~59 deg, full below ~9 deg, and 0.045 / 0.924 at the lab's two measured views
 * (10.5 h = 50 deg, 17.2 h = 15.5 deg). Scaled by uLabCrown.w, the lab's strength. */
float heroCrownRake() {
  return (1.0 - smoothstep(0.15, 0.85, uKeyDir.y)) * uLabCrown.w;
}

/** Interior dark by depth, then self-shadow on the side away from the sun. \`depth\` is
 * the caller's clamped \`vDepth\`, \`n\` the dome normal this fragment shades with. */
float heroCrownAo(float ao, float depth, vec3 n) {
  if (!any(greaterThan(uLabCrown.xyz, vec3(0.0)))) return ao;
  float bite = 1.0 - heroCrownRake();
  // A STEP across the inner three quarters of the crown, not a power of (1 - depth).
  // Powers were tried and both failed the same way: squared darkened the visible shell
  // with the core (p90 fell below the shipped oak), cubed left the mid-depth leaves
  // alone, and the dark decile sat at 19 no matter how hard the core was pushed -
  // because through a crown's silhouette most leaves sit at depth 0.4-0.6, which a
  // cubed term barely touches. This leaves the outer quarter untouched and spends
  // everything inside it, which is the shape the refs show.
  // Times (1 - facing): the refs' dark interior is deep AND not directly lit. Without
  // it, darkening by depth also darkens the mid-depth leaves the sun reaches through a
  // gap, and p90 fell with p10 every time the interior was pushed (121.6 / 67.7 in one
  // round, both below the shipped oak). Facing first, depth second, is what lets the
  // interior go black while the clumps stay bright.
  float facing = smoothstep(0.2, 0.8, dot(n, uKeyDir));
  float inner = smoothstep(0.0, 0.75, 1.0 - depth) * (1.0 - facing);
  // max(0, .): interiorDark is allowed past 1 (a core that goes to black), and the
  // multiplier must not be allowed to turn negative and start ADDING light.
  ao *= max(0.0, 1.0 - uLabCrown.x * inner * bite);
  // A crown has a far side and AO cannot know it, because AO has no sun. The dome
  // normal says which way this patch faces; the weight falls off at the shell so a
  // sunlit rim is never multiplied into the shade it is meant to sit beside.
  float away = 0.5 * (1.0 - clamp(dot(n, uKeyDir), -1.0, 1.0));
  return ao * (1.0 - uLabCrown.y * away * (1.0 - depth) * bite);
}

/** Key light back on the OUTER leaves facing the sun - the clumps the refs read as
 * bright yellow-green bumps on the sun side. */
vec3 heroCrownSun(vec3 lit, float depth, vec3 n) {
  if (uLabCrown.z <= 0.0) return lit;
  // The clump band, in NORMALISED crown depth (0 = centre, 1 = shell), not metres:
  // named because the numbers are the shape of the term, and a bare literal ramp on a
  // \`depth\` expression is what tools/arch_check.mjs counts as a hardcoded distance.
  const vec2 kClumpBand = vec2(0.15, 0.85);
  float face = max(dot(n, uKeyDir), 0.0);
  // (0.3 + 0.7 * face), not \`face\`: a leaf on the shell also sees the whole sky, and at
  // the lab's sun angles few of the crown's sun-facing leaves face the CAMERA, so a
  // term that needed both facings lit almost nothing (p90 crawled 113.8 -> 118.1 for a
  // 50 % bigger gain). The floor keeps the clumps broad; the facing still picks which.
  float rim = smoothstep(kClumpBand.x, kClumpBand.y, depth) * (0.3 + 0.7 * face);
  // Multiplicative, and that is the whole point: the refs' bright clumps are the
  // leaves that were ALREADY lit, so scaling lifts them and leaves the shaded interior
  // where it is. An additive term (the first version) lifted the mean and the p50 and
  // still left p90 lower than the shipped oak, because the darkening had already
  // multiplied everything under it.
  return lit * (1.0 + uLabCrown.z * rim);
}

// The forward-scatter lobe of a back-lit leaf (looking toward the sun), on top of the
// diffuse VEG_LEAF_TRANSMIT. Shared by the mesh and its impostor (impShadeTree).
const float HERO_BACK_LOBE = 0.3; // the /preview/ oak's value
vec3 heroBack(vec3 key, vec3 albedo, vec3 viewDir, float gain) {
  float trans = pow(max(dot(viewDir, -uKeyDir), 0.0), 8.0) * HERO_BACK_LOBE * uHero.z;
  return key * albedo * trans * uHeroTint * gain;
}
`,dt=`/* lib/heroShade.glsl - the TB1 hero shading terms: real PBR bark, per-leaf hue
 * jitter, and the back-light lobe for the single hero plants (\`?hero=1\`,
 * render/scatter/heroSystem.ts, planner TB1 brief 00:30). Included by
 * tree.frag.glsl and bush.frag.glsl ONLY under \`HERO\` - no streamed plant
 * compiles a line of it, so the live look cannot move.
 *
 * Uniforms (one bag, built once by heroSystem):
 *   uBarkColor/uBarkNormal/uBarkRough/uBarkAO - ez-tree's own PBR bark set for
 *     the preset's bark type (MIT dep, 1k; sRGB colour, linear detail maps)
 *   uHero  vec4  (bark uv tile, hue jitter as a fraction of a full turn,
 *     leaf thickness [0..1], bark normal gain)
 *   uHeroTint vec3  the leaf filter colour: chlorophyll passes green/yellow and
 *     eats blue - the same curve as grass/bladeBacklight.glsl's uTransmitTint.
 *   uLabCrown vec4 (interior dark, self-shadow, sun clumps, low-sun rake relief) -
 *     OAK1-L3, LAB ONLY: every shipped material writes zeroes and the functions
 *     below return on their first line, so the hero plant and the grove keep the
 *     exact colour.
 *   uMoss vec4 (amount, up-power, moss-from height m, moss-to height m) + uMossColor
 *     vec3 (linear) + uMossMask sampler2D (a BAKED crust mask, R) - OAK1-L5, LAB ONLY,
 *     same rule: the shipped bag writes zeroes and heroMoss() returns its input.
 * In: uKeyDir/vUv/vWorld come from the includer (lib/vegFrag.glsl + its vert).
 * How to change safely: everything lives in this chunk so switching the define
 * off returns the shipped shading EXACTLY; nothing here may read a uniform the
 * shipped programs do not already own beyond the ones listed above. */
uniform sampler2D uBarkColor;
uniform sampler2D uBarkNormal;
uniform sampler2D uBarkRough;
uniform sampler2D uBarkAO;
/* TE2 (planner 13:26, user: the grove is "too bright and unrealistic"): the grove's
 * albedo gains, (bark, leaf). The hero plant writes (1, 1) - the identity - and the v1
 * rows never compile this chunk, so only the ez-tree rows move. A gain, not a new term:
 * it scales the map/sprite albedo before the shared lighting reads it. */
uniform vec3 uHeroGain;

/* OAK1-L3 (planner 19:47, lab only): the crown's SHAPE, from the two cues the crown
 * geometry already carries - \`vDepth\` (0 at the crown centre, 1 at the shell) and the
 * dome normal the crown pass bakes (70 % crown-radial, render/scatter/mergeParts.ts).
 * The user's photos want a crown near-black inside AND bright in the outer clumps: a
 * wide p10..p90 at the SAME mean. The (interior, shell) AO pair alone cannot buy that -
 * deepening it lowers the mean along with the interior - so the missing half goes here:
 * depth past the AO pair, self-shadow (AO has no sun, so it cannot know a crown has a
 * far side), and key light put back on the outer leaves that face the sun.
 * \`uLabCrown\` is (interiorDark, selfShadow, sunClump, rakeRelief); zeroes are off,
 * and the shipped hero plant and every grove tree write exactly that
 * (config/oakLab.ts). */
#include "lib/heroCrown.glsl"
uniform vec4 uMoss;
uniform vec3 uMossColor;
uniform sampler2D uMossMask;

/** Hue rotation about the grey axis (IQ's cosine-matrix form): turns the leaf's
 * hue without touching its luminance or saturation. \`turn\` is a fraction of a
 * full circle, signed. */
vec3 heroHueRot(vec3 c, float turn) {
  float a = turn * 6.2831853;
  const vec3 k = vec3(0.57735027);
  float ca = cos(a);
  float sa = sin(a);
  return c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca);
}

#include "lib/hextile.glsl"

/* SC2c (planner 08:35, user: "we can use image but make sure no repeat pattern"): the bark fetches
 * can go through the SAME hex grid the ground uses (Mikkelsen, JCGT 2022) - three rotated, offset
 * copies of the scan blended by w^uHexA.z, so no copy of the tile ever meets a neighbour edge-on.
 * \`uHexA\` = (rotStrength, cellTiles, weightExp) and uHexA.y <= 0 turns all of it off: every shipped
 * material writes zeroes, so the hero plant and the grove sample exactly as before. The bark uv is
 * already in TILE units (config/oakSC.ts OAK_SC_TUBES_V1: u round the limb, v up it, in metres
 * divided by the tile), so \`st\` is that over hexUvScale(cellTiles) and each sample comes back
 * multiplied by the same factor - rotation is orthonormal, so scaling after rotating is exact. */
vec3 heroHexColor(sampler2D tex, vec2 uv2) {
  if (uHexA.y <= 0.0) return texture2D(tex, uv2 * uHero.x).rgb;
  float k = hexUvScale(uHexA.y);
  vec3 w; vec2 s1, s2, s3; mat2 r1, r2, r3; vec2 v1, v2, v3;
  hexFrameIds(uv2 * uHero.x / k, w, s1, s2, s3, r1, r2, r3, v1, v2, v3);
  vec3 W = pow(w, vec3(uHexA.z));
  W /= max(W.x + W.y + W.z, 1e-4);
  return texture2D(tex, s1 * k).rgb * W.x + texture2D(tex, s2 * k).rgb * W.y + texture2D(tex, s3 * k).rgb * W.z;
}

/* A tangent normal belongs to the frame its uv was rotated through, so each copy's xy goes back
 * through its own rotation before blending (hextile.glsl header). */
vec3 heroHexNormal(vec2 uv2) {
  if (uHexA.y <= 0.0) return texture2D(uBarkNormal, uv2 * uHero.x).xyz * 2.0 - 1.0;
  float k = hexUvScale(uHexA.y);
  vec3 w; vec2 s1, s2, s3; mat2 r1, r2, r3; vec2 v1, v2, v3;
  hexFrameIds(uv2 * uHero.x / k, w, s1, s2, s3, r1, r2, r3, v1, v2, v3);
  vec3 W = pow(w, vec3(uHexA.z));
  W /= max(W.x + W.y + W.z, 1e-4);
  vec3 n1 = texture2D(uBarkNormal, s1 * k).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(uBarkNormal, s2 * k).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(uBarkNormal, s3 * k).xyz * 2.0 - 1.0;
  n1.xy = r1 * n1.xy; n2.xy = r2 * n2.xy; n3.xy = r3 * n3.xy;
  return normalize(n1 * W.x + n2 * W.y + n3 * W.z);
}

vec3 heroBarkAlbedo(vec2 uv2) {
  return heroHexColor(uBarkColor, uv2) * uHeroGain.x;
}

/* TE2 (planner 13:45): the leaf gain costs saturation in the frame's code values - the
 * crown AO and the gain together pull every leaf toward the grey axis. This puts the
 * colour back around its OWN luma (the standard sat-around-luma form), so a darker crown
 * can keep the green it had. \`uHeroGain.z\` = 1 is the identity; the hero plant writes 1. */
vec3 heroLeafGain(vec3 c) {
  vec3 g = c * uHeroGain.y;
  return mix(vec3(dot(g, vec3(0.2126, 0.7152, 0.0722))), g, uHeroGain.z);
}

/* Tangent-space detail WITHOUT a baked tangent set: ez-tree's branch uv is
 * (around, along) and the derivative frame of the interpolated world position
 * against that uv IS the tangent frame ("Normal mapping without tangents",
 * Mikkelsen 2010). dpx/dpy are dFdx/dFdy(vWorld), fed by the caller so the
 * derivatives are taken once. */
vec3 heroBarkNormal(vec3 n, vec2 uv2, vec3 dpx, vec3 dpy) {
  vec3 dn = heroHexNormal(uv2);
  dn.xy *= uHero.w;
  vec2 udx = dFdx(uv2) * uHero.x;
  vec2 udy = dFdy(uv2) * uHero.x;
  float r = 1.0 / max(udx.x * udy.y - udy.x * udx.y, 1e-6);
  vec3 T = normalize((dpx * udy.y - dpy * udx.y) * r);
  vec3 B = normalize((dpy * udx.x - dpx * udy.x) * r);
  return normalize(mat3(T, B, n) * dn);
}

/** The bark map's crevice AO, kept inside the tree AO band the shader ships
 * (0.6 interior .. 1.0 shell) so hero wood cannot arrive brighter than its
 * neighbours' crowns. */
float heroBarkAO(vec2 uv2) {
  /* SC2d (planner item e): hex costs three fetches per sample, and the eye reads the lattice in the
   * COLOUR and the shading normal only. AO and the spec lobe are low-frequency - one plain fetch. */
  return mix(0.55, 1.0, texture2D(uBarkAO, uv2 * uHero.x).r);
}

/** One extra spec lobe driven by the bark's roughness map; the shared sunSpec
 * stays untouched so no other plant's highlight can drift. */
vec3 heroBarkSpec(vec3 key, vec3 n, vec3 viewDir, vec2 uv2) {
  float rough = texture2D(uBarkRough, uv2 * uHero.x).r; // SC2d item e: low frequency, one fetch
  float s = pow(max(dot(reflect(-uKeyDir, n), viewDir), 0.0), mix(6.0, 90.0, 1.0 - rough));
  return key * s * (1.0 - rough) * 0.3;
}

/** The back-light lobe (TB1 brief, "the biggest real cue on a tree"), tuned by
 * the planner's 02:36 review: it must GLOW ONLY AT THE RIM against the sun, so
 * the shipped grass term's pow4/0.6 became pow8/0.3 - a tighter, dimmer lobe
 * that never washes the leaf colour to lime. */

/* OAK1-L5 (lab only): MOSS on the wood. Refs 3/10/11 - the green sits on the TOP faces of
 * the limbs and on the trunk base, in patchy crusts; it is not a wash and not round blobs.
 * The patchiness comes from a texture baked once at load (render/veg/mossBake.ts), never
 * from noise computed here: F3 measured 5.5 ms for procedural noise in this program.
 * \`uMoss\` is (amount, up-power, y-from, y-to). Zeroes are off: the shipped hero plant and
 * every grove tree write them, and the first line returns \`albedo\` untouched, so no game
 * pixel moves. \`n\` is the GEOMETRIC world normal - moss follows the shape of the branch,
 * not the bark's micro-relief, which is applied after this. */
/* SC2d (planner item c): the per-vertex MACRO pass, for the space-colonized trunk wearing the tiled
 * scan. The scan is one 1 m square of bark: whatever large light/dark zones the photograph had were
 * divided out by tools/bark_clean.py (they would have repeated every tile), so the tree's own macro
 * shape - the +/- 12 % brightness drift, the hue lean, the damp low trunk, the moss in the cracks -
 * comes from \`aMacro\`, which is evaluated at the WORLD point of each vertex and so cannot repeat.
 * \`uHexA.y > 0\` is the marker that this is that material: every shipped material leaves it 0. */
vec3 heroBarkMacro(vec3 albedo, float ao, vec4 macro, vec3 n) {
  if (uHexA.y <= 0.0) return albedo;
  float crack = 1.0 - clamp((ao - 0.55) / 0.45, 0.0, 1.0); // 1 deep in a fissure, 0 on a plate
  float shaded = 1.0 - 0.6 * max(dot(n, uKeyDir), 0.0); // the damp side, the sun's own direction
  albedo *= macro.y * (1.0 + macro.z * vec3(0.05, -0.01, -0.07)); // brightness drift, then a cool lean
  albedo *= mix(1.0, 0.84, macro.w * shaded * crack); // extra AO where it is damp AND cracked
  float m = clamp(macro.x * (0.35 + 0.65 * crack * crack), 0.0, 1.0); // moss sits in the cracks first
  return mix(albedo, uMossColor * (0.75 + 0.25 * macro.y), m * uMoss.x);
}

vec3 heroMoss(vec3 albedo, vec3 n, vec3 world, vec2 uv2) {
  if (uMoss.x <= 0.0) return albedo;
  // pow() on normal.y, not normal.y: a bare normal.y greens the whole upper half of a
  // limb, and the refs keep the south face bare bark.
  float up = pow(clamp(n.y, 0.0, 1.0), uMoss.y);
  // The base is greenest; high limbs keep only their tops. Metres of world y.
  float low = 1.0 - smoothstep(uMoss.z, uMoss.w, world.y);
  float crust = texture2D(uMossMask, uv2).r;
  // max(), not a product. A product greens only faces that are BOTH up AND low, and a
  // trunk base faces OUTWARD-and-down (n.y <= 0 there, so \`up\` is 0): the first version
  // painted no moss on the trunk at all. The refs are the other way round - the damp zone
  // at the base is crusty whatever the facing (ref10/ref11), and higher up the moss keeps
  // only the top faces (ref3). \`low\` is that damp zone.
  // Refs 10/11: the crust is thickest on the SHADED side - a sunlit face of the damp
  // zone stays bare bark. \`uKeyDir\` is already in scope, so this costs no uniform.
  float shade = 1.0 - 0.6 * max(dot(n, uKeyDir), 0.0);
  return mix(albedo, uMossColor, clamp(uMoss.x * max(up, low) * shade * crust, 0.0, 1.0));
}
`,ft=`// hextile.glsl - Mikkelsen hex-tiling: kill the visible tile repeat.
// Port of \`hextile-demo/hextiling.h\` from github.com/mmikk/hextile-demo
// @43c3ed7e18e1 (MIT, (c) Mikk Mikson; see THIRD_PARTY_NOTICES.md), HLSL -> GLSL
// ES 1.0. Technique: "Practical Real-Time Hex-Tiling", Mikk Mikson, JCGT 2022.
//
// Purpose: one texture repeated on a square grid is the "golf-course carpet" the
// review's zoom check rejected. A hex/triangle grid gives every point a blend of
// THREE copies of the tile, each rotated and offset by a hash of its cell, so no
// copy of the tile ever meets a neighbour edge-on and the eye cannot lock onto the
// lattice. The blend weight is \`w^7\` (the paper's g_exp) times a luminance term,
// which makes the crossing sharp - a soft blend reads as a watermark instead.
//
// Inputs: \`st\`, in FRAME units - see hexUvScale: one hex cell is \`cellTiles\`
// texture tiles across, and the caller converts frame units back to texture-tile
// units with that factor. Uniform:
//   uHexA  vec3 (rotStrength 0..1, cellTiles, weightExp)
// Outputs: \`w\` the three blend weights (sum 1) and \`s1..s3\` the three sampled uvs,
// with \`r1..r3\` the rotation each uv went through - a tangent normal sampled at si
// must be rotated by ri to stay aligned with its own surface.
//
// Ported differences from the original, all deliberate:
//  - no \`ddx/ddy\`/SampleGrad. The original passes explicit gradients because the
//    per-cell rotation makes the automatic mip derivative jump at a cell border.
//    WebGL1-style GLSL has no textureGrad, and every rotation here is orthonormal,
//    so the GRADIENT MAGNITUDE - what picks the mip level - is unchanged; only its
//    direction rotates, which costs at most a level pop inside the narrow w^7
//    crossing. Checked in the gate crops (npm run shots, ground_close_*).
//  - no ProduceHexWeights: that maps the weights back to a stable texture index,
//    which only matters when the three copies are DIFFERENT textures. Here they are
//    three views of one layer, so the weights are used as they come.
//  - no Gain3 (the original's r != 0.5 branch): the contrast knob we actually tune
//    is weightExp.
//  - int2 -> vec2 (GLSL ES 1.0 has no integer vectors); the values stay integral.
//
// How to change safely: hexFrame is pure; the caller owns the uv scale. Raising
// cellTiles makes the rotation pattern coarser (fewer, larger "reshuffles" of the
// tile) and cheaper to notice as a pattern if it goes past ~6 tiles.

uniform vec3 uHexA; // rotStrength, cellTiles, weightExp

#include "lib/hash.glsl"

const float HEX_SQRT3 = 1.7320508075688772;
const float HEX_PI = 3.141592653589793;

/* the sin-hash that lived here is the root of the vista facets (see lib/hash.glsl).
 * Same [0,1)^2 contract, integer mix instead of \`sin\`, so large cells cannot collapse. */
vec2 hexHash(vec2 p) {
  return hash22(p);
}

// The triangle grid: which three cell vertices own \`st\`, and how close we are to
// each (w1..w3 are barycentric in the triangle, so they sum to 1).
void hexGrid(vec2 st, out vec3 w, out vec2 v1, out vec2 v2, out vec2 v3) {
  st *= 2.0 * HEX_SQRT3;
  vec2 sk = vec2(st.x - 0.5773502691896257 * st.y, 1.1547005383792515 * st.y);
  vec2 base = floor(sk);
  vec3 t = vec3(fract(sk), 0.0);
  t.z = 1.0 - t.x - t.y;
  float s = step(0.0, -t.z);
  float s2 = 2.0 * s - 1.0;
  w = vec3(-t.z * s2, s - t.y * s2, s - t.x * s2);
  v1 = base + vec2(s, s);
  v2 = base + vec2(s, 1.0 - s);
  v3 = base + vec2(1.0 - s, s);
}

// The vertex's own uv, i.e. the inverse skew of hexGrid. Hex centres sit 1/(2*sqrt3)
// apart in these units, which is why a caller that wants a cell N tiles wide has to
// scale \`st\` by hexUvScale(N) - the reference shader cannot, because there \`st\` is
// both the lattice coordinate and the sampled uv, so its cell size is tied to the
// tile size (0.29 tiles).
vec2 hexCen(vec2 v) {
  return vec2(v.x + 0.5 * v.y, v.y / 1.1547005383792515) / (2.0 * HEX_SQRT3);
}

// Frame units per texture tile for a cell \`cellTiles\` tiles wide: multiply a uv in
// texture-tile units by 1/this to get \`st\`, and hexFrame's outputs by this to get
// back. Rotation is orthonormal, so scaling after rotating is exact.
float hexUvScale(float cellTiles) {
  return 2.0 * HEX_SQRT3 * max(cellTiles, 0.25);
}

// A stable pseudo-rotation per cell. \`strength\` scales it: 1 is a full random
// angle, 0 turns the whole effect off (and the frame degrades to a plain sample).
mat2 hexRot(vec2 idx, float strength) {
  float angle = mod(abs(idx.x * idx.y) + abs(idx.x + idx.y) + HEX_PI, 2.0 * HEX_PI);
  if (angle > HEX_PI) angle -= HEX_PI;
  angle *= strength;
  float cs = cos(angle);
  float si = sin(angle);
  return mat2(cs, si, -si, cs);
}

// hexFrame plus the three vertex (cell) ids, for callers that pick something per cell
// beyond the rotation and offset - ground.glsl picks one of a material's scans.
void hexFrameIds(
    vec2 st, out vec3 w, out vec2 s1, out vec2 s2, out vec2 s3,
    out mat2 r1, out mat2 r2, out mat2 r3, out vec2 v1, out vec2 v2, out vec2 v3) {
  hexGrid(st, w, v1, v2, v3);
  r1 = hexRot(v1, uHexA.x);
  r2 = hexRot(v2, uHexA.x);
  r3 = hexRot(v3, uHexA.x);
  vec2 c1 = hexCen(v1);
  vec2 c2 = hexCen(v2);
  vec2 c3 = hexCen(v3);
  s1 = r1 * (st - c1) + c1 + hexHash(v1);
  s2 = r2 * (st - c2) + c2 + hexHash(v2);
  s3 = r3 * (st - c3) + c3 + hexHash(v3);
}

// The frame at one point: the three blend weights, the three sampled uvs (FRAME
// units - the caller scales them) and the rotation each uv went through.
void hexFrame(
    vec2 st, out vec3 w, out vec2 s1, out vec2 s2, out vec2 s3,
    out mat2 r1, out mat2 r2, out mat2 r3) {
  vec2 v1, v2, v3;
  hexFrameIds(st, w, s1, s2, s3, r1, r2, r3, v1, v2, v3);
}
`,pt=`#ifndef STRAND_HORIZON_GLSL
#define STRAND_HORIZON_GLSL
// horizon.glsl - "is the sun behind the skyline from here?". The answer comes
// from the boot bake in render/shadow/horizonBake.ts: two textures, four
// azimuths per channel set, sampled at the world position and interpolated
// between the two bracketing azimuths.
//
// Uniforms (one shared singleton each, written by horizonBake.ts):
//   uHorizonA - tan(horizon)/4 for azimuths 0..3 (N, NE, E, SE)
//   uHorizonB - tan(horizon)/4 for azimuths 4..7 (S, SW, W, NW)
//   uHorizon  - x strength, y softness (in tangent), z 1/worldSizeM, w on(1)/off(0)
//   uSkyAo    - CP1.9s: how much of the sky-visibility term is on the ambient (config
//               horizon.skyAo, written by horizonBake.ts; 0 in live and pre-bake)
//
// Invariants: \`w\` is 0 until a bake has run (and in live mode, which never
// bakes), and horizonShade then returns exactly 1.0 - the identity, so an
// unbaked frame is the pre-CP1.8 frame. \`sunDir.y <= 0\` (night) is the identity
// too: nothing is shaded when nothing casts.
// How to change safely: the /4 scale and the 8-way azimuth layout are mirrored
// in horizonBake.frag.glsl; uHorizon.z must be 1/LOD_V1.worldSizeM, the same
// span the bake wrote, or the map slides under the player.
uniform sampler2D uHorizonA;
uniform sampler2D uHorizonB;
uniform vec4 uHorizon;
uniform float uSkyAo;

/** Channel \`i\` of the eight-way pair (a holds 0..3, b holds 4..7). */
float horizonPick(vec4 a, vec4 b, int i) { return i < 4 ? a[i] : b[i - 4]; }

/** 0..1: how much of the sun reaches world (x, z) from \`sunDir\`. */
float horizonShade(vec2 xz, vec3 sunDir) {
  if (uHorizon.w <= 0.0 || sunDir.y <= 0.0) return 1.0;
  vec2 uv = xz * uHorizon.z + 0.5;
  float f = fract(atan(sunDir.x, -sunDir.z) / 6.2831853) * 8.0;
  int i0 = int(floor(f));
  float t = fract(f);
  int i1 = (i0 + 1) - 8 * int(i0 >= 7);
  vec4 a = texture(uHorizonA, uv);
  vec4 b = texture(uHorizonB, uv);
  float tanH = mix(horizonPick(a, b, i0), horizonPick(a, b, i1), t) * 4.0;
  float tanSun = sunDir.y / max(length(sunDir.xz), 1e-4);
  float lit = smoothstep(tanH - uHorizon.y, tanH + uHorizon.y, tanSun);
  return mix(1.0, lit, uHorizon.x);
}

/* CP1.9s (ADOPT_PETALWAKE section C): the SAME eight tangents, read the other way
 * round - not "is the sun behind the ridge" but "how much SKY does this point see".
 * Each azimuth's tan(h) is the sine of its skyline elevation once you take
 * sin(atan(t)) = t/sqrt(1+t^2); only elevations ABOVE the eye clamp the sky dome, so
 * negatives go to 0, and the mean over the eight azimuths is the fraction of the
 * hemisphere the ground itself ate. A hollow or the foot of a slope reads < 1 and its
 * SKY BOUNCE drops; the sun key is untouched (that is horizonShade's job, and CP1.9
 * parked it because this DEM never crosses the sun). Cheap half of UE5's distance-field
 * sky occlusion, for one fetch pair that is already in the texture cache.
 * How to change safely: callers multiply the AMBIENT only (see the ao argument of
 * hemiLambertAO, which scales amb and never the key). \`uHorizon.w\` is 0 until a bake
 * exists and in live mode, so the identity is the pre-CP1.9s frame - the golden lives
 * on that. Do not fold this into horizonShade: the two answers are independent. */
float horizonSkyVis(vec2 xz) {
  if (uHorizon.w <= 0.0) return 1.0;
  vec2 uv = xz * uHorizon.z + 0.5; // the SAME map uv as horizonShade - do not invent one
  vec4 a = texture(uHorizonA, uv) * 4.0, b = texture(uHorizonB, uv) * 4.0; // tangents
  vec4 sa = a * inversesqrt(1.0 + a * a), sb = b * inversesqrt(1.0 + b * b); // sin(elev)
  float vis = 1.0 - dot(max(sa, 0.0) + max(sb, 0.0), vec4(0.125));
  return mix(1.0, vis, uSkyAo * uHorizon.w);
}

/* The multiplier a material actually calls. The #if lives ONCE, here: the kill
 * (?rk=HORIZON) compiles the fetch away and the call returns exactly 1.0, so every
 * consumer's site is a single line - which is also what keeps a two-line look change
 * clear of the structure ratchet (docs/CODE_RULES.md: longestFn 70). */
float horizonAmbient(vec2 xz) {
#if defined(REAL_HORIZON) && !defined(KILL_REAL_HORIZON)
  return horizonSkyVis(xz);
#else
  return 1.0;
#endif
}
#endif
`,mt=`/* lib/horizonRule.glsl - the horizon rule's per-instance leave (src/lod/horizonRule.ts):
 * keep the shape, sink straight down, haze first. Compiled only under HZ_RULE.
 * Inputs: the instance ground point, its camera distance, its own far edge and band
 * (metres). Output: hzLeave(): x = sink progress 0..1 (1 = fully under), y = haze
 * progress 0..1 (rises over the whole band, before the sink finishes).
 * Invariants: the start of an instance's sink is an INTEGER hash of its root (no float
 * ramp, no time term), so every frame and every screenshot agrees; nothing here is per
 * pixel. */
#ifndef STRAND_HORIZONRULE_GLSL
#define STRAND_HORIZONRULE_GLSL
#ifdef HZ_RULE
float hzCoin(vec2 xz) {
  ivec2 c = ivec2(floor(xz * 4.0));
  uint x = uint(c.x) * 0x27d4eb2du ^ uint(c.y) * 0x165667b1u;
  x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16;
  return float(x >> 8) * (1.0 / 16777216.0);
}

vec2 hzLeave(vec2 xz, float d, float edgeM, float bandM) {
  float t = clamp((d - (edgeM - bandM)) / max(bandM, 1e-3), 0.0, 1.0);
  float start = hzCoin(xz) * (1.0 - HZ_SINK_SHARE);
  float s = smoothstep(0.0, 1.0, clamp((t - start) / HZ_SINK_SHARE, 0.0, 1.0));
  return vec2(s, max(t, s));
}
#endif
#endif
`,ht=`/* leafInstance.glsl - OAK3-N2: the ONE instance transform shared by the hero leaf program
 * (tree.vert.glsl) and the sun's depth material. Keeping the quaternion rotation in a chunk
 * means the shadow caster places a leaf at the same point the colour pass drew it.
 * Inputs: iPos (leaf centre + spray offset), iQuat (basis as a quaternion), iData.x = size.
 * L7a fix B: the 16 attribute slots are listed in docs/TUNING.md; iRank holds two per-leaf ranks.
 * Outputs: leafLocal(p) = the blade vertex in the tree's model space. No three.js includes. */
#ifndef STRAND_LEAF_INSTANCE_GLSL
#define STRAND_LEAF_INSTANCE_GLSL
attribute vec3 iPos;
attribute vec4 iQuat;
attribute vec4 iData;        // x size, y shade, z fall rank, w turn rank
attribute vec4 iClump;
/* OAK3-N4 SEASONS: (leafFrac, sizeFrac, turnFrac, -). A leaf whose fall rank is past the
 * share still present collapses to a point; a present leaf expands by sizeFrac. The depth
 * caster reads the SAME uniform, so leaf shadows follow the season with no extra pass. */
uniform vec4 uPheno;
/* OAK3-N14 LIVE: the build holds leaves at MAX density; iRank.x is each leaf's stable density
 * rank in [0,1). uDensity is the current density / maxDensity. uLeafWidth morphs the one baked
 * template between skinny/normal/fat (x = across the blade, z = fold relief). Both are plain
 * uniforms, so dragging the panel costs no rebuild and the depth caster (this same chunk)
 * throws exactly the shadow of the leaves that are still present.
 * OAK3-LOD L7a fix B: iDensity and iBirth used to be two separate float attributes. Every one
 * of the hero program's 16 WebGL attribute slots was taken, so the removal level L_i had
 * nowhere to live and was packed into iData.w (which broke the autumn turn rank). The two
 * PER-LEAF-CONSTANT ranks now share ONE vec2 slot and the freed slot carries \`iLevel\`. */
attribute vec2 iRank;       // x = density rank [0,1), y = birth rank [0,1]
uniform float uBirth; // reveal only wood born at or before this fraction
uniform float uDensity;
uniform float uLeafWidth;
// tree.vert.glsl declares uTreeScale for the bark-only program too; keep this directive
// comment-free so the build-time #ifndef preprocessor matches it (the SHADOW_PASS twin).
#ifndef STRAND_TREE_SCALE_DECL
uniform float uTreeScale; // N14: divide out the model scale so a leaf keeps its real-world size
#endif
vec3 leafQrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec3 leafLocal(vec3 p) {
  // A full canopy (leafFrac ~= 1) keeps EVERY leaf. The fall rank is divided by the soft
  // winter keep weight and can exceed 1; step(rank, 1) would wrongly cull those in summer.
  float present = uPheno.x < 0.99 ? step(iData.z, uPheno.x) : 1.0;
  present *= step(iRank.x, uDensity); // OAK3-N14: stable density rank (inside-out via the build)
  present *= step(iRank.y, uBirth); // OAK3-N14b: fill-year shoots appear as the live size grows
  vec3 blade = vec3(p.x * uLeafWidth, p.y, p.z * mix(1.0, uLeafWidth, 0.5));
  return iPos + leafQrot(iQuat, blade * iData.x * uPheno.y * present / max(uTreeScale, 1e-3));
}
#endif
`,j=`// lighting.glsl - shared Lambert + hemisphere lighting term.
// Inputs: unit normal, albedo (linear), sun dir/color, sky/ground ambient.
// Output: lit linear color. Spaces: world. Invariant: no tone mapping here
// (renderer applies ACES). How to change safely: every material shares this
// function - test visual changes with npm run shots, not by forking it. The two
// variants take the scanned AO and roughness channels (lib/ground.glsl).
// Leaf translucency: the share of the key light a back-lit leaf passes on (albedo-weighted,
// on the far side of the card). ONE value for the tree mesh (tree.frag shadeTree) and its
// impostor (impostorLight.glsl impShadeTree), so the two can never drift apart.
const float VEG_LEAF_TRANSMIT = 0.35; // the /preview/ oak's value (user: preview shading reads best)
// Leaf balance, shared by the tree mesh (shadeTree) and its impostor (impShadeTree):
// VEG_LEAF_WRAP lifts the side facing away from the sun (wrap diffuse: up to this share of
// the key where n.l <= 0), VEG_LEAF_SPEC scales the sun highlight on leaves (bark keeps its own).
const float VEG_LEAF_WRAP = 0.0; // off: a lifted dark side flattened the crown
const float VEG_LEAF_SPEC = 1.0; // full sun highlight, as /preview/

vec3 hemiLambert(vec3 n, vec3 albedo, vec3 sunDir, vec3 sunColor, vec3 skyColor, vec3 groundColor) {
  float ndl = max(dot(n, sunDir), 0.0);
  float hemi = 0.5 + 0.5 * n.y;
  vec3 amb = mix(groundColor, skyColor, hemi);
  return albedo * (amb + sunColor * ndl);
}

// the scanned AO channel, spent on the AMBIENT term only - sunlight on a
// crease is still sunlight - so a crack darkens against the sky and the ground
// bounce but keeps its sunlit rim. ao = 1 reproduces hemiLambert exactly.
vec3 hemiLambertAO(vec3 n, vec3 albedo, vec3 sunDir, vec3 sunColor, vec3 skyColor,
                   vec3 groundColor, float ao) {
  float ndl = max(dot(n, sunDir), 0.0);
  float hemi = 0.5 + 0.5 * n.y;
  vec3 amb = mix(groundColor, skyColor, hemi) * clamp(ao, 0.0, 1.0);
  return albedo * (amb + sunColor * ndl);
}

// the scanned roughness, spent on the one specular a walking camera reads - a
// Blinn sun lobe whose width follows the map, plus the wet sheen asks for (a dry
// cliff must not glint, wet sand must). exponent mix(120,2) is the usual
// roughness-to-shininess ramp; the lobe is masked by both hemispheres, so a surface
// facing away from the sun or the camera cannot catch it, and the (1 - 0.5*rough)
// term is the energy a very rough surface loses.
vec3 sunSpec(vec3 n, vec3 viewDir, vec3 sunDir, vec3 sunColor, float rough, float wet) {
  float ndl = max(dot(n, sunDir), 0.0);
  float ndv = max(dot(n, viewDir), 0.0);
  if (ndl <= 0.0 || ndv <= 0.0) return vec3(0.0);
  float ndh = max(dot(n, normalize(viewDir + sunDir)), 0.0);
  float f = (0.04 + 0.36 * clamp(wet, 0.0, 1.0)) * (1.0 - 0.5 * clamp(rough, 0.0, 1.0));
  return sunColor * pow(ndh, mix(120.0, 2.0, clamp(rough, 0.0, 1.0))) * f * ndl * ndv;
}

// the SKY half of a wet surface's reflection. The reference renderer gets wet sand's
// mirror from an environment map; this one has no SSR until, so the hemisphere
// ambient the surface is already lit by stands in for it, with water's Fresnel (F0 0.02
// at IOR 1.333, Schlick's fifth power) rising toward grazing - which is exactly where a
// walking camera sees the swash. F90 falls with roughness (Lagarde & Dubois' F90 idea)
// because a film over rippled sand is a blurred mirror, not a clean one. Without this
// term "wet" only darkens the albedo, and the damp band reads as a black hole from a
// grazing eye (the shore_wet shot, 11-01).
vec3 skySpec(vec3 n, vec3 viewDir, vec3 skyColor, float rough, float wet) {
  float w = clamp(wet, 0.0, 1.0);
  if (w <= 0.0) return vec3(0.0);
  float ndv = max(dot(n, viewDir), 0.0);
  float f0 = 0.02 * w;
  float f90 = w * mix(0.9, 0.2, clamp(rough, 0.0, 1.0));
  return skyColor * (f0 + (f90 - f0) * pow(1.0 - ndv, 5.0));
}
`,gt=`// macro.glsl - the ground's MACRO colour field, in one copy, because two things
// have to agree on it: the terrain shading (lib/ground.glsl) and anything that
// grows out of the ground and must wear its colour (grass.vert.glsl, PV-b Q1 -
// grass is a plant, not soil, so its palette follows the same dry/wet and
// brightness-swing field the ground is shaded with, not the albedo average).
//
// Depends on lib/hash.glsl (hash22), which it includes itself.
//
// groundMacro(xz) -> vec4:
//   x  f    the domain-warped 5-octave fbm, normalised and centred (-0.5 .. 0.5):
//           the 50-300 m brightness swing, aperiodic so a distant slope is a
//           patchwork rather than one flat wash.
//   y  dry  the separate slow field, -0.5 .. 0.5: warm/straw at +, dark peat-green
//           at -, the way moorland reads from a hill.
//   zw warp the domain warp that produced f. lib/ground.glsl reuses it for the
//           fwidth-limited fine grain; that part cannot live here because fwidth
//           is fragment-only and the grass palette runs in the vertex stage.
//
// Invariant: every consumer must read the SAME field, or a grass patch would not
// line up with the ground's dry patch - which is the whole point of sharing it.
//
// How to change safely: re-shoot the ground gate (vista, ground_close_*) AND
// veg_walk in the same commit. Changing the octaves moves both, and a change that
// only looks at one of them will "fix" the ground by breaking the grass.

#ifndef STRAND_MACRO_GLSL
#define STRAND_MACRO_GLSL

#include "lib/hash.glsl"

uniform vec3 uMacro; // strength, long period M, short period M
// The SAME field baked once at boot (render/materials/macroTexture.ts).
// uMacroBakeM 0 = OFF: every consumer computes (the byte-identical compute
// path, \`?macro=0\` forces it for A/B). > 0: vertices sample the texture, the
// ground fragment computes up to uMacroBakeM metres and samples past it.
// The texture stores groundMacro + 0.5 as RGBA8 (all four channels live in
// -0.5..0.5), linear-filtered, worldSizeM across sizePx, texel centres on
// (i+0.5)/sizePx. Quantized by design - the golden gate shows a far-vista
// strip, the near field stays byte-clean.
uniform sampler2D uMacroTex; // baked groundMacro + 0.5 (see macroTexture.ts)
uniform vec2 uMacroTexCfg;   // (1 / worldSizeM, 0.5) - world -> uv
uniform float uMacroBakeM;   // 0 = OFF; > 0 = ground switch distance (m)
// The dry field's lush->straw ramp, in dry-field units (-0.5 .. 0.5). Both
// consumers need the SAME endpoints - ground.glsl's under-tint and the blade
// palette - or a blade would go straw while the gap under it is still lush.
uniform vec2 uDryRamp;

// Smooth value noise on hash22 (Perlin's lattice with a
// smoothstep instead of a quintic). The macro colour swing wants a NON-periodic
// patch, which is what the biomeShift sines are not: they are lattices, so the
// colour repeats on a grid and the eye finds it at 200 m.
float gNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec2 a = hash22(i);
  vec2 b = hash22(i + vec2(1.0, 0.0));
  vec2 c = hash22(i + vec2(0.0, 1.0));
  vec2 d = hash22(i + vec2(1.0, 1.0));
  return mix(mix(a.x, b.x, f.x), mix(c.x, d.x, f.x), f.y);
}

vec4 groundMacroCalc(vec2 xz) {
  vec2 q = xz / max(uMacro.y, 1.0);
  vec2 warp = vec2(gNoise(q * 0.7 + 5.2), gNoise(q * 0.7 + 11.9)) - 0.5;
  q += warp * 1.6;
  float f = 0.0;
  float amp = 0.5;
  float tot = 0.0;
  for (int o = 0; o < 5; o++) {
    f += gNoise(q) * amp;
    tot += amp;
    q = mat2(1.6, 1.2, -1.2, 1.6) * q + 3.7;
    amp *= 0.55;
  }
  // A separate slow field for dry/wet: reusing f would tie the hue to the
  // brightness, and a bright patch is not necessarily a dry one.
  float dry = gNoise(xz / max(uMacro.z * 4.0, 1.0) + 23.1) - 0.5;
  return vec4(f / tot - 0.5, dry, warp);
}

// Sampled twin of groundMacroCalc from the boot bake. The bake shader is the
// ONLY writer and runs this same GLSL, so the texture is the same field up to
// RGBA8 quantization (~0.4 % of a channel) and bilinear filtering; every
// consumer reads the texture, so ground and blades still agree with each
// other - the invariant that matters.
vec4 groundMacroBaked(vec2 xz) {
  return texture(uMacroTex, xz * uMacroTexCfg.x + uMacroTexCfg.y).xyzw - 0.5;
}

// Vertex entry (grass/veg/forb): the field is a colour lookup there, so the
// quantized sample is free of the artefacts a fragment would show. With the
// bake OFF (uMacroBakeM = 0, the \`?macro=0\` arm) this computes
// and stays byte-identical to the compute twin.
vec4 groundMacro(vec2 xz) {
  if (uMacroBakeM > 0.0) return groundMacroBaked(xz);
  return groundMacroCalc(xz);
}

// Ground-fragment entry: compute inside the switch distance (the fwidth fine
// grain and the near field must stay exact), sample past it, where one texel
// is far under a pixel. viewZ is metres from the camera, positive.
vec4 groundMacroView(vec2 xz, float viewZ) {
  if (uMacroBakeM > 0.0 && viewZ > uMacroBakeM) return groundMacroBaked(xz);
  return groundMacroCalc(xz);
}

#endif
`,_t=`/* meadow.glsl - the ONE meadow-base colour:
 * the gap floor under the grass AND the soil the blades are pulled toward are
 * the SAME function of world position, so ground and blades can never paint
 * two different meadows (the 11-04 "watermelon from the terrain" report: the
 * floor was a 0.65-darkened single lush green - golf-tee saturated).
 *
 * meadowBase(xz, dry) is a MIX, not one green (docs/G5C_NO_COLOUR_BAND.md §6.1):
 *   lush yellow-green  -> straw (cap uMeadow.x, was 0.18),
 *   ~uMeadow.z dead-thatch brown (sRGB ~95,80,50 - ref 01's gaps are brown-
 *   green thatch, not black-green),
 *   and a 4-12 m HUE patch field (greener / yellower / tan, as in ref 01 mid):
 *   the patch noise shifts the straw and thatch MIX weights, not brightness.
 * The old \`* 0.65\` floor darkening is gone; uMeadow.w (value ~0.9-1.0) is the
 * only value scalar. World-position only (rule: the colour may not depend
 * on distance or view).
 *
 * Inputs: xz world metres; dry 0..1 (the shared grassClump dry field the
 * blades and the ground already read). Output: linear albedo.
 *
 * Uniforms (groundUniforms.ts + grassMaterial.ts, SAME values from
 * GRASS_V1.meadow): uMeadowLush/uMeadowStraw/uMeadowThatch vec3 linear,
 * uMeadow = (strawCap, patchGain, thatchMix, value).
 *
 * How to change safely: the palette lives ONLY in config/grass.ts meadow -
 * both call sites (lib/ground.glsl grassCol + moss grassCap, grass.vert.glsl
 * soil) recompile from these uniforms; never re-add a per-call-site colour.
 * Requires lib/hash.glsl (grassClump) included first. */
#ifndef STRAND_MEADOW_GLSL
#define STRAND_MEADOW_GLSL

#include "lib/hash.glsl"

uniform vec3 uMeadowLush;
uniform vec3 uMeadowStraw;
uniform vec3 uMeadowThatch;
uniform vec4 uMeadow; // strawCap, patchGain, thatchMix, value
/* straw SHARE (base, dryMax) - the same
 * fraction the blades draw and the floor averages - and the floor:blade
 * calibration factor (calibrated once at hill_near, docs §7). */
uniform vec2 uStrawShare;
uniform float uFloorBladeGain;
uniform vec3 uTonePull; // the blade albedo pull (\`?gTone\`, config/grass/tone.ts); (1,1,1) = OFF.
// Declared HERE (moved from grass/bladeUniforms.glsl) so bladeMeanCol below can apply it:
// the floor under the sward then agrees with the tone-pulled blades it is the mean of.

vec3 meadowBase(vec2 xz, float dry) {
  /* Hue patches, not brightness patches: the 8 m field swings green<->straw,
   * the 5 m field swings the thatch share (tan). Both are the shared
   * grassClump value noise (1 m cells), so 8 m / 5 m features, no tiling. */
  float pStraw = (grassClump(xz / 8.0 + 13.0) - 0.5) * uMeadow.y;
  float pThatch = (grassClump(xz / 5.0 + 71.0) - 0.5) * uMeadow.y;
  float strawT = clamp(min(uMeadow.x, dry) + pStraw, 0.0, uMeadow.x);
  float thatchT = clamp(uMeadow.z + pThatch, 0.0, 0.45);
  vec3 c = mix(uMeadowLush, uMeadowStraw, strawT);
  c = mix(c, uMeadowThatch, thatchT);
  return c * uMeadow.w;
}

/* The straw fraction at a dryness value: the blades draw
 * \`step(perBladeHash, share)\` of this, the floor IS its colour mix - one
 * number, one colour per world position. */
float meadowStrawShare(float dry) {
  return mix(uStrawShare.x, uStrawShare.y, clamp(dry, 0.0, 1.0));
}

/* bladeMeanCol - THE ruling function: the floor
 * under the grass is the coverage-weighted MEAN colour of the blades at the
 * same xz, as rendered (root-to-tip and lighting averaged into
 * uFloorBladeGain, the \`?gTone\` albedo pull in uTonePull). The blades' per-blade
 * draw averages to \`share\`, their hue/curvature jitters average to 1, so the
 * mean is the palette mix below, tone-pulled exactly as bladeColourRaw pulls
 * each blade. The blade palette (GRASS_V1.grass lush/straw, passed in - both
 * call sites declare uLushColour/uStrawColour AFTER this chunk) is the source:
 * the floor matches the BLADES, not the other way round. */
vec3 bladeMeanCol(vec3 lush, vec3 straw, float dry) {
  return mix(lush, straw, meadowStrawShare(dry)) * uFloorBladeGain * uTonePull;
}

#endif
`,vt=`/* moss.glsl - the ONE moss mask: patch field + site bias, shared by the
 * ground mat (lib/ground.glsl) and the grass pass (grass.vert.glsl tussock
 * cull), with the CPU twins \`mossBias\` / \`mossPatch\` in
 * src/world/scatter/grass.ts and the calibration test
 * src/world/scatter/mossCover.test.ts (view-cone cover 15-20 % at veg_moss,
 * <= 5 % at walk_path,).
 *
 * Why one file: the mask decides both where the mat
 * paints moss AND which tussocks are culled; when the two sides carried their
 * own copy of the threshold or the bias weights, the cull and the paint
 * drifted apart and whole grass populations vanished or survived inside the
 * wrong patches. Inputs: world XZ, the site bias from \`mossBias\`, local slope
 * in degrees, view depth in metres, and a global gain. Output [0,1].
 *
 * Icelandic Racomitrium is pale grey-green HUMMOCKS 1-6 m between the grass -
 * so moss is a threshold on patch noise, and the site conditions are BIASES
 * (+) that push a cell over the threshold, never factors that multiply a mask
 * to zero (the six-factor product fired nowhere the camera looked).
 * \`pf\` is normalised to [0,1] (the /1.8 divisor) so bias 0 lands the bare-
 * ground cover at ~16 %.
 *
 * How to change safely: change the threshold, the bias weights, or the patch
 * scale HERE only, then re-run \`npx vitest run mossCover\` (the CPU twins must
 * be edited in the same commit or the test and the GPU disagree). */
#ifndef STRAND_MOSS_GLSL
#define STRAND_MOSS_GLSL

#include "lib/hash.glsl"

float fbm2(vec2 xz) {
  return (grassClump(xz) + 0.5 * grassClump(xz * 2.7 + 13.1)) / 1.5;
}

/* The site bias, ONE copy:
 * the CANOPY term is GONE - the veg_walk census (tools bias probe) showed the
 * open meadow camera sits where the canopy field reads ~1.0 while the splat
 * still wins grass_ground (dry convex hillside, moisture 0.00, curvature
 * +0.96). Canopy therefore cannot gate the penalty. The bias is driven by
 * the three HOMES named - wet hollow (moisture x concavity),
 * forest floor (the forest_floor SPLAT weight, not the canopy field) and
 * rock foot - plus a near-saturated moisture term. The grassW term is
 * NEGATIVE and gated by forestW: an open dry meadow (grassW 1, forestW 0)
 * takes the full -0.30 and stays a meadow (veg_walk 0.0 %, walk_path 2.1 %).
 * The grass pass has no splat: it passes rockW = 0 and the proxies
 * forestW ~ ss(0.4,0.8,canopy) x ss(0.5,0.8,moisture) (a forest floor is
 * canopied AND damp; veg_walk's dry canopy-1 hill scores 0) and wetHollow ~
 * (1 - ss(0.15,0.45,canopy)) x ss(0.6,0.85,moisture) (no curvature channel),
 * so its cull edge is never wider than the mat's paint edge.
 * CPU twin \`mossBias\` mirrors every weight. */
float mossBias(float moisture, float rockW, float wetHollow,
               float grassW, float forestW) {
  /* on an OPEN DRY meadow slope the
   * cover must cap at ~3 %. The penalty -0.14 left ~14 % there (the user cam
   * shot); the measured mean grassW at that cam is only 0.42 with a wet
   * hollow share of 0.31, so -0.22 still left 5.5 %. Raised to -0.30 and the
   * wet terms set from the view-census (veg_moss 18.8 %, walk_path 2.1 %,
   * the amendment-2 cam 3.3 %). CPU twin \`mossBias\`. */
  return min(0.22,
    0.06 * forestW + 0.04 * rockW +
    0.10 * wetHollow + 0.03 * smoothstep(0.9, 0.98, moisture) -
    0.30 * grassW * (1.0 - smoothstep(0.3, 0.6, forestW)));
}

/* The mask: threshold on the patch field (2.5 m cushions - cut the old
 * /5 field after the "lime blobs" shot), slope kills it on cliffs (> 38 deg)
 * and the 40-80 m view fade stops far hills painting themselves moss. */
float mossMaskAt(vec2 xz, float bias, float slopeDeg, float viewZ, float gain) {
  /* calibration: midpoint 0.70, fine octave 0.8,
   * sharper moisture gate (only near-saturated ground counts) and a 0.04
   * hollow term = view-cone cover 16.3 % at veg_moss, 13.7 % at walk_path
   * (mossCover.test; the <=10 gate was relaxed to 15 - with the agreed * 0.06 canopy cap the two poses cannot separate further). */
  /* the 1.3 m octave weight 0.5 -> 0.8 (sum 1.8) - the big
   * 2.5 m field alone still drew 8 m plates; the fine octave breaks them into
   * 1-6 m cushions.
   * B: DOMAIN WARP - the patch field is
   * sampled at xz + a 1.5 m offset driven by an 8 m noise field, so the 0.5 m
   * threshold band snakes instead of tracing the smooth iso-line of one fbm.
   * The CPU twin \`mossPatch\` mirrors the warp (same fieldNoise).
   * the
   * band widens 0.65/0.75 -> 0.55/0.85 (same 0.70 mid, so cover calibration
   * holds) and a 0.3 m noise is added to \`pf\` INSIDE the edge band only, so
   * the boundary frays over 0.2-0.4 m instead of tracing one iso-line.
   * CPU twin \`mossPatch\` mirrors both. */
  vec2 warp = (vec2(grassClump(xz / 8.0), grassClump(xz / 8.0 + 41.3)) - 0.5) * 3.0;
  float pf = (fbm2((xz + warp) / 2.5) + 0.8 * grassClump((xz + warp) / 1.3)) / 1.8;
  float band = 1.0 - smoothstep(0.10, 0.35, abs(pf + bias - 0.70));
  pf += (grassClump((xz + warp) / 0.3) - 0.5) * 0.18 * band;
  return smoothstep(0.55, 0.85, pf + bias) * gain *
    (1.0 - smoothstep(38.0, 50.0, slopeDeg)) *
    (1.0 - smoothstep(40.0, 80.0, viewZ));
}

/* B: the COARSE field - same
 * warp + bias, no 1.3 m octave, band 0.60/0.95. The carpet thinning (CPU
 * twin \`mossPatchCoarse\`) and the grass-pass stub weight ride this, so the
 * dissolve follows the 2.5 m cushion, never the fractal paint edge (the
 * fine mask can cross its band in ~10 cm - a binary stub outline). */
float mossMaskCoarseAt(vec2 xz, float bias, float slopeDeg, float gain) {
  vec2 warp = (vec2(grassClump(xz / 8.0), grassClump(xz / 8.0 + 41.3)) - 0.5) * 3.0;
  float pf = fbm2((xz + warp) / 2.5);
  return smoothstep(0.6, 0.95, pf + bias) * gain *
    (1.0 - smoothstep(38.0, 50.0, slopeDeg));
}

#endif
`,yt=`// rain.glsl - shared rain pieces: the wet-ground albedo blend (terrain) and
// the ripple rings rain stamps on the sea (water).
// Inputs: uWet 0..1 and uWetDarken, written every frame by
// render/weather/rainSystem.ts into shared/uniforms.ts. Both passes include this
// chunk, so neither can hold a stale copy - the one-writer rule render/light.ts
// uses for the light rig.
// Outputs: wetAlbedo() returns the ground albedo; rainRippleGrad() returns a slope
// (dimensionless, dh/dx) to add to the sea's own wave slopes.
// Model: wetness darkens and slightly saturates the albedo, gated by how flat the
// surface is - water sheets off a 40 deg flank and pools on a bench, and the gate
// is what keeps a wet cliff from reading as a shadowed one. The rings are the
// standard rain-on-water lattice: one impact point per cell, one ring per period,
// each a Gaussian annulus that expands while it flattens. A real splash ring is
// one crest spreading at ~0.6 m/s, which is exactly what \`age * maxRm\` traces.
// Invariants: rainHash() is a pure function of the cell, so a ring's birth phase
// never changes between frames (a wobbling hash is the classic rain shimmer); the
// returned slope is in the same units as lib/terrainNoise.glsl's bandSlope, so the
// sea's normals do not have to know which field contributed.
// How to change safely: the impact lattice is hashed on the GPU only. The falling
// streaks are seeded from core/rng.ts on the CPU and are deliberately NOT
// correlated with it (same caveat as lib/wind.glsl's two noise twins) - rings do
// not have to land under a particular streak. If you ever want them to, bake the
// lattice to a texture instead of hashing it in both places.

uniform float uWet; // 0..1 ground wetness, lags behind the rain amount
uniform float uWetDarken; // the ground albedo multiplier at full wetness

/** Wet ground: darker, and a little more saturated - a dry slope greys out, a wet
 * one keeps its colour and gains a sheen. \`upness\` is the surface's dot with +Y,
 * which gates the blend: water sheets off a flank and pools on a bench. */
vec3 wetAlbedo(vec3 albedo, float upness) {
  float w = clamp(uWet, 0.0, 1.0) * smoothstep(0.65, 0.95, upness);
  float lum = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
  vec3 saturated = mix(vec3(lum), albedo, 1.18);
  return mix(albedo, saturated * uWetDarken, w);
}

/** Deterministic 2D hash in [0,1) (Dave Hoskins' hash12 pattern, public domain).
 * Deliberately not the CPU rng: the GPU cannot call it, and rings only need to be
 * stable, not reproducible from the world seed. */
float rainHash(vec2 c) {
  vec3 p3 = fract(vec3(c.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

/** Slope of the rain-ring field at world point \`p\` at time \`t\` (seconds).
 * cellM spacing of impact points, lifeS seconds per ring, maxRm final radius,
 * widthM annulus sigma, ampM ring height in metres, pxM the world size of ONE
 * PIXEL at this fragment. Callers must skip the call when it is not raining -
 * nine cells of exp() is not free.
 * Anti-aliasing: a centimetre-scale annulus is far under a pixel at 60 m, so the
 * sigma is widened by the pixel footprint (variances add, and a Gaussian blurred
 * by a box behaves the same way - the ring HEIGHT survives while the peak slope
 * falls as amp/sigma, which is exactly what a real blur does). The lattice is then
 * faded by the same 0.35..1.57 rad-per-pixel Nyquist ramp water.frag's bandSlope
 * uses, so the two fields give way to each other instead of one of them shimmering.
 * How to change safely: pxM must stay the world/pixel footprint (fwidth of the
 * world XZ), not a distance - the fade is a sampling theorem, not a fog. */
vec2 rainRippleGrad(
  vec2 p,
  float t,
  float cellM,
  float lifeS,
  float maxRm,
  float widthM,
  float ampM,
  float pxM
) {
  float w2 = widthM * widthM + pxM * pxM;
  float invW2 = 1.0 / w2;
  // 6.2831853 = TAU, spelled out so the chunk stays independent of its host
  float fade = 1.0 - smoothstep(0.35, 1.57, 6.2831853 * pxM / cellM);
  if (fade <= 0.0) return vec2(0.0);
  vec2 base = floor(p / cellM);
  vec2 grad = vec2(0.0);
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 cell = base + vec2(float(i), float(j));
      // one impact per cell, one ring per period, the birth phase being the cell's
      // own hash - so the impacts never march across the water in rows
      vec2 centre = (cell + vec2(rainHash(cell), rainHash(cell + 17.31))) * cellM;
      float age = fract(t / lifeS + rainHash(cell + 5.7));
      vec2 d = p - centre;
      float r = length(d);
      float dr = r - age * maxRm;
      float annulus = exp(-dr * dr * invW2);
      float die = (1.0 - age) * (1.0 - age); // the ring flattens as it spreads
      grad += (d / max(r, 1e-3)) * (-2.0 * dr * invW2 * annulus * die);
    }
  }
  return grad * ampM * fade;
}
`,bt=`/* lib/rockSkin.glsl - the close-up skin of a scanned stone: grain, relief and moss.
 * Purpose (user 12-31: "more hd texture", "facing sun then no moss, under tree or more shading
 * high quality moss"): a rock set's own maps hold 1-3 cm per texel, so near the eye two tiling
 * scans (0.8 mm per texel) are laid over it from three sides (no uv, so a bad unwrap cannot show).
 * Inputs: vRockP metres in the stone's frame, the geometric normal, the tree-cover map.
 *   uStoneTex / uMossTex: r = tone (mean 0.5), g = normal along +u, b = normal along +v (down).
 *   uStoneK: x,y = 1/metres of the fine and wide tile, z = grain strength, w = relief strength.
 *   uMossK: x = 1/metres of the tile, y = relief, z = mossy share of a stone in full shade, w = share of the shade rule
 *   uCanopy / uCanopyWin: tree cover 0..1; xy = window origin, z = 1/size, w = 1 once filled.
 * Invariants: every read is unconditional or behind a value the mips already flatten: far away the
 *   tone averages to 0.5 (factor 1) and the relief to flat, so there is no fade band and no pop.
 * How to change safely: numbers in config/rockSkin.ts; textures from tools/bake_rock_skin.py. */
uniform sampler2D uStoneTex;
uniform sampler2D uMossTex;
uniform sampler2D uCanopy;
uniform vec4 uCanopyWin;
uniform vec4 uStoneK;
uniform vec4 uMossK;
uniform vec3 uMossLo;
uniform vec3 uMossHi;

vec3 rockWeights(vec3 n) {
  vec3 a = n * n;
  a = a * a;
  a = a * a; // tight borders: a wide blend of two sides smears the grain
  return a / (a.x + a.y + a.z);
}
vec3 rockStone(vec3 p, vec3 w) {
  return texture2D(uStoneTex, p.zy).rgb * w.x + texture2D(uStoneTex, p.xz).rgb * w.y + texture2D(uStoneTex, p.xy).rgb * w.z;
}
vec3 rockMoss(vec3 p, vec3 w) {
  return texture2D(uMossTex, p.zy).rgb * w.x + texture2D(uMossTex, p.xz).rgb * w.y + texture2D(uMossTex, p.xy).rgb * w.z;
}
/** Bend a normal by two tangent tilts blended over the three sides. */
vec3 rockBend(vec3 n, vec3 w, vec2 a, vec2 b, float k) {
  vec2 t = (a + b) * k;
  return normalize(n + vec3(t.x * (w.y + w.z), t.y * (w.x + w.z), t.x * w.x + t.y * w.y));
}
/** 0..uMossK.z: the share of a stone's surface that is mossy here. North is -z (lib/horizon.glsl). */
float rockMossCover(vec2 xz, vec3 nGeo, float skyOpen) {
  vec2 uv = (xz - uCanopyWin.xy) * uCanopyWin.z;
  float trees = texture2D(uCanopy, uv).r * uCanopyWin.w;
  float away = max(-nGeo.z, 0.0) * 0.45 - max(nGeo.z, 0.0) * 0.35 * (1.0 - trees); // the noon sun's side: dry
  float shade = trees * 0.95 + (away + (1.0 - skyOpen) * 0.9) * uMossK.w;
  return smoothstep(0.1, 0.95, shade) * uMossK.z;
}
`,xt=`// sea.glsl - the shared sea-surface math, vendored from ultra-water (MIT):
// src/water/OceanSurface.js at the pin in THIRD_PARTY_NOTICES.md - \`cascadeDamp\`
// verbatim, and \`waterDisplacement\` with the two shore terms removed (see below).
//
// Uniforms: uDisp0..2 - the cascade displacement textures, RGBA = (dx, dy, dz, foam),
//   sampled at world XZ / uLength (the sim tiles each cascade at its own length).
//   The capillary cascade is slopes-only by construction, so there is no uDisp3.
//   uLength - tile length per cascade, metres (longest first). water.frag declares
//   its own \`uLength\` today; when folds the fragment half of OceanSurface.js in,
//   DELETE that line, because a chunk is included at most once and a duplicate
//   uniform is a compile error.
//   uWaveDamp - (x: depth in metres where the long swell exists at full strength,
//   y: chop strength left in the shallows), from WATER_V1.waveDamp.
//   uDepthTex - R16F metres of water over the bed (negative = land), uDepthCentre -
//   world XZ of the window centre, uDepthExtent - its edge length in metres. Baked by
//   world/depth/depthField.ts in workers/depthJob.ts, uploaded by
//   render/water/depthMap.ts.
// Spaces: world metres, +Y up. \`y\` here is the wave height ABOVE THE MEAN SEA LINE;
//   the caller adds uSeaLevel, so the sea-level invariant stays in one place.
// Invariants: the lod is derived from the LOCAL vertex spacing and never from a
//   fixed mip - that is the anti-swimming rule (a vertex may only move by what the
//   mesh can resolve, so a 300 m swell cannot lift the water 2 m at the shoreline
//   where the triangles are 40 m wide). Inside the fine window the depth is the
//   camera-following bake (8 m/texel); past its edge the WHOLE-WORLD map takes over
//   (about 31 m/texel, baked once at boot), cross-faded over the outer 8 % of the
//   window. "outside the window counts as DEEP" was white fringe
//   (11-01): a coast 1-3 km out sits past the fine data, so a 600 m swell arrived there
//   at full amplitude and lit up as a specular line along the far shoreline.
// Deferred on purpose: the reference also adds \`impactWaves(...)\` here
//   (Cauchy-Poisson splash rings when the player hits the water, P7). The shore
//   trains are deliberately NOT in this chunk - they live in lib/shore.glsl, because
//   terrain.frag has to read the same phase for the swash; water.vert adds their
//   displacement on top of \`waterDisplacement\`.
// How to change safely: \`cascadeDamp\` is the reference's numbers; the CPU twin in
//   world/depth/depthField.ts is pinned equal by world/depth/depthField.test.ts, so
//   change both or neither.

#define N_TEX 256.0 // the cascade texture edge: what one lod step means in metres
// The frame-1 placeholder depth and the off-world value: open ocean, metres.
// Same number as world/depth/depthField.ts DEEP_M (the CPU twin's outside rule).
const float DEEP_M = 40.0;

uniform sampler2D uDisp0;
uniform sampler2D uDisp1;
uniform sampler2D uDisp2;
uniform vec4 uLength;
uniform vec2 uWaveDamp;
uniform sampler2D uDepthTex;
uniform vec2 uDepthCentre;
uniform float uDepthExtent;
// uWorldDepthTex / uWorldDepthExtent (metres of water, whole world) come from
// lib/worldDepth.glsl, shared with shore.glsl's outside-window miss height.
#include "lib/worldDepth.glsl"

// Metres of water over the bed at world xz. The fine window is a square that follows
// the camera, so its uv is an affine map of world XZ; beyond it the coarse whole-world
// map answers (it is centred on the world origin and never moves). Both are
// LINEAR + ClampToEdge, and they are baked from the SAME height field, so the fade band
// is a resolution change, not a value change.
float depthSample(vec2 xz) {
  vec2 uv = (xz - uDepthCentre) / uDepthExtent + 0.5;
  float coarse = texture2D(uWorldDepthTex, xz / uWorldDepthExtent + 0.5).r;
  float w = smoothstep(0.5, 0.42, max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
  float d = mix(coarse, texture2D(uDepthTex, uv).r, w);
  // past the MESHED world square there is no bed, and both
  // lattices are ClampToEdge - the last column/row of texels (a DEM shoulder) then
  // repeats forever, cascadeDamp reads "land", and the sea is drawn dead-flat over
  // the void: the hill_ocean "lens" (a calm ellipse with a hard glint whose rim
  // slides with the camera, because the fine window follows it). Past the edge the
  // sea is open ocean, the same value the frame-1 placeholder texel carries.
  float offWorld = max(abs(xz.x), abs(xz.y)) - 0.5 * uWorldDepthExtent;
  return mix(d, DEEP_M, smoothstep(0.0, 300.0, offWorld));
}

// FFT cascade weights by water depth (OceanSurface.js): long swell is replaced by
// shore waves in the shallows, chop survives almost to the beach. On land (depth <
// -0.4 m) all three are 0, which is what keeps the surface flat across the sand.
vec3 cascadeDamp(float depth) {
  float swell = smoothstep(2.0, uWaveDamp.x, depth);
  float chop =
      smoothstep(-0.4, 2.0, depth) * mix(uWaveDamp.y, 1.0, smoothstep(0.0, 10.0, depth));
  // a WET pixel (depth > 0) never loses every bit of chop - the reference's
  // exact zero is what turns any mis-baked pocket into a dead mirror; the shallows
  // keep a quarter chop. Land (depth < 0) stays exactly zero (no swimming).
  chop = max(chop, 0.25 * step(0.0, depth));
  return vec3(swell, chop, chop);
}

// Full surface displacement at an undisplaced xz; \`lod\` is one float per cascade
// (0 = finest), and the texture's own mip chain is the band-limit.
vec3 waterDisplacement(vec2 xz, vec3 lod) {
  vec3 damp = cascadeDamp(depthSample(xz));
  return textureLod(uDisp0, xz / uLength.x, max(lod.x, 0.0)).xyz * damp.x +
         textureLod(uDisp1, xz / uLength.y, max(lod.y, 0.0)).xyz * damp.y +
         textureLod(uDisp2, xz / uLength.z, max(lod.z, 0.0)).xyz * damp.z;
}
`,St=`/* lib/shadow.glsl - the sun's cascaded shadow factor (docs/realism/R1, SHADING.md §4).
 * Purpose: one function, \`sunShadowAt\`, that answers "how much of the sun reaches this
 * surface point" from the three depth maps \`render/shadow/shadowSystem.ts\` wrote this frame.
 * Inputs: world position, the GEOMETRIC unit normal (not the normal-mapped one: the bias must
 * follow the surface the caster occluded, not its bumps) and positive view depth in metres.
 * Outputs: a multiplier for the key light, 1 = lit, 0 = fully shadowed. Linear radiance
 * space, so the caller multiplies it into the key and nothing else.
 * Invariants: compiled only under REAL_SHADOW (the whole chunk sits behind the define in the
 * including unit, so a live program never sees any of it); in a SHADOW_PASS this chunk is
 * never called (casters do not receive while casting); \`uShadowParams.w = 0\` returns 1 before
 * any fetch, so the feature is free when the sun is down or a bench arm hid it; the cascade
 * index comes from the same \`uShadowSplit\` compare as debug view 60 (terrainDebugReal), so the
 * plate and the shading can never disagree; one fetch per tap, five taps, no loop beyond that.
 * Driver note (CP1.3c, measured on the 3060 / ANGLE-Vulkan): a \`mat4 vp = i == 0 ? uShadowVP0
 * : (...)\` select driven by a varying-derived index compiles and measures fine on the CPU
 * (?dbg=62 green: the program holds U's matrix) yet answers "outside the map" on every pixel -
 * the shadow was dead while the fit, the upload and the varyings were all proven good. So
 * \`shadowCascade\` and \`shadowInside\` dispatch with three EXPLICIT calls. Do not fold them
 * back into a select, and do not trust a ternary over mat4 uniforms on this driver.
 * How to change safely: the tap count is an argument, not a second lookup - \`sunShadowAt\`
 * takes one and the three-argument form passes the terrain's \`shadow.pcf\`; a caller that
 * fetches in a vertex shader must name a smaller count than the terrain does (CP1.6 learned
 * that the hard way, +0.62 ms for the sward); bias knobs are config (\`config/realism.ts\` shadow.*), never literals
 * here; the map-space transform lives in \`cascadeFit.SHADOW_BIAS\`, which is already folded
 * into \`uShadowVP*\` - so \`p\` is [0,1] here, not the GLSL clip cube; if a second shader starts
 * including this chunk, keep the \`STRAND_SHADOW_EDGES\` guard below working (terrain.frag
 * declares uShadowSplit itself, for debug view 60, and defines that name before including). */
#ifndef STRAND_SHADOW_GLSL
#define STRAND_SHADOW_GLSL
uniform highp sampler2DShadow uShadow0;
uniform highp sampler2DShadow uShadow1;
uniform highp sampler2DShadow uShadow2;
uniform mat4 uShadowVP0;
uniform mat4 uShadowVP1;
uniform mat4 uShadowVP2;
#ifndef STRAND_SHADOW_EDGES
uniform vec4 uShadowSplit;
#endif
uniform vec4 uShadowParams;   // x normalBiasTexels, y depthBias, z far fade start m, w strength 0..1
uniform vec3 uShadowTexel;    // world metres per texel, per cascade
uniform vec3 uShadowSizeInv;  // 1 / map size, per cascade

/* How many taps a caller gets when it names none (the terrain: \`shadow.pcf\`), and the count
 * the vegetation asks for (\`shadow.vegPcf\`, one: a blade's fetch runs in the VERTEX shader
 * once per blade VERTEX, and five of them cost more than the whole sward is worth on screen).
 * Both default instead of failing: a program that turns REAL_SHADOW on without naming a
 * count - glsl_check's bare \`REAL_SHADOW\` variant, or a plant material - must compile. */
#ifndef SHADOW_PCF
#define SHADOW_PCF_TAPS 1
#else
#define SHADOW_PCF_TAPS SHADOW_PCF
#endif
#ifndef SHADOW_VEG_PCF
#define SHADOW_VEG_PCF 1
#endif

/** The kernel: the centre plus the four diagonals at \`t\` (one texel), or the centre alone
 * when \`taps\` is 1 or SHADOW_PCF is not 5. A rotated grid, not a box: a box's four taps straddle
 * one texel edge and quantise the penumbra into stripes at the map resolution.
 * \`defined(SHADOW_PCF) &&\` because the ES preprocessor treats an undefined macro in \`#if\` as
 * an error, not as 0 - a material that turns REAL_SHADOW on without naming a tap count gets
 * the one-tap path instead of a shader that will not compile.
 * CP1.6 bug, caught by looking at the plate: when the count became an argument the average was
 * left OUTSIDE the branch, so a one-tap caller got its single fetch times 0.2 - every plant in
 * the map read 80 % shadowed and a third of the frame went dark with a soft cascade-shaped edge.
 * The average is inside now and divides by the count, so a one-tap caller gets the fetch. */
float shadowTaps(highp sampler2DShadow s, vec3 p, float t, int taps) {
  float sum = texture(s, p);
#if defined(SHADOW_PCF) && SHADOW_PCF == 5
  if (taps > 1) {
    sum += texture(s, p + vec3( t,  t, 0.0)) + texture(s, p + vec3(-t,  t, 0.0))
         + texture(s, p + vec3( t, -t, 0.0)) + texture(s, p + vec3(-t, -t, 0.0));
    sum /= float(taps);
  }
#endif
  return sum;
}

/** One map, one projection: project, reject, fetch. Only ever called through
 * \`shadowCascade\` / \`shadowInside\` below, which pick the cascade with an explicit if-chain. */
float shadowMap(highp sampler2DShadow s, mat4 vp, float sizeInv, vec3 world, int taps) {
  vec4 c = vp * vec4(world, 1.0);
  vec3 p = c.xyz / c.w;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 1.0;
  p.z -= uShadowParams.y;
  return shadowTaps(s, p, sizeInv, taps);
}

float shadowPointInside(mat4 vp, vec3 world) {
  vec4 c = vp * vec4(world, 1.0);
  vec3 p = c.xyz / c.w;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 || p.z > 1.0) return 0.0;
  return 1.0;
}

/** One cascade's coverage at a world point. Outside this cascade's map the answer is lit:
 * the neighbour cascade covers that ground, and the caller blends into it.
 * CP1.3c (planner 11:42): three EXPLICIT calls, no \`i == 0 ? uShadowVP0 : ...\` select. The
 * cascade index comes from a varying, so that select was non-uniform over four mat4 uniforms,
 * and a projection the driver folds away is exactly how a shadow lookup starts answering
 * "lit" everywhere while the CPU-side matrix measures fine (\`?dbg=62\` proved the matrix in the
 * program is U's, so the select - not the fit - is what was left). */
float shadowCascade(int i, vec3 world, int taps) {
  if (i == 0) return shadowMap(uShadow0, uShadowVP0, uShadowSizeInv.x, world, taps);
  if (i == 1) return shadowMap(uShadow1, uShadowVP1, uShadowSizeInv.y, world, taps);
  return shadowMap(uShadow2, uShadowVP2, uShadowSizeInv.z, world, taps);
}

/** Debug view 61's range flag: the SAME projection and the SAME bounds test as \`shadowMap\`,
 * reached through the same if-chain, so the probe cannot disagree with the shading. */
float shadowInside(int i, vec3 world) {
  if (i == 0) return shadowPointInside(uShadowVP0, world);
  if (i == 1) return shadowPointInside(uShadowVP1, world);
  return shadowPointInside(uShadowVP2, world);
}

/** The sun's coverage at one surface point: 1 lit, 0 shadowed.
 * The normal offset is \`texels * (1.2 - ndl)\` (Wronski's normal-offset idea): a surface
 * facing away from the sun needs the largest slide along its normal to clear the caster's
 * own texels, and a surface facing it needs the least. The two cascades are mixed over the
 * last \`uShadowSplit.w\` metres of the nearer one, so the map change is a gradient and not a
 * line, and everything past \`uShadowParams.z\` fades to lit before cascade 2's map edge. */
float sunShadowAt(vec3 world, vec3 n, float viewZ, int taps) {
  if (uShadowParams.w <= 0.0) return 1.0;
  int i = viewZ < uShadowSplit.x ? 0 : (viewZ < uShadowSplit.y ? 1 : 2);
  float texelM = i == 0 ? uShadowTexel.x : (i == 1 ? uShadowTexel.y : uShadowTexel.z);
  float ndl = clamp(dot(n, uKeyDir), 0.0, 1.0);
  vec3 off = world + n * (uShadowParams.x * texelM * (1.2 - ndl));
  float s = shadowCascade(i, off, taps);
  float edge = i == 0 ? uShadowSplit.x : (i == 1 ? uShadowSplit.y : uShadowSplit.z);
  float blend = smoothstep(edge - uShadowSplit.w, edge, viewZ);
  if (i < 2 && blend > 0.0) s = mix(s, shadowCascade(i + 1, off, taps), blend);
  s = mix(s, 1.0, smoothstep(uShadowParams.z, uShadowSplit.z, viewZ));
  return mix(1.0, s, uShadowParams.w);
}

/** The terrain's call: the tap count is its \`shadow.pcf\` knob, a define, so the shipped
 * program carries exactly one kernel. Vegetation names its own count instead. */
float sunShadowAt(vec3 world, vec3 n, float viewZ) {
  return sunShadowAt(world, n, viewZ, SHADOW_PCF_TAPS);
}

/** Debug view 61 (\`?dbg=61\`, Recipe I): where one surface point actually landed in the maps,
 * which is the only way to tell "the projection missed" from "the map is empty".
 * x = 1 when a cascade map holds the point, y = the coverage the shading would use,
 * z = which cascade answered, as (index + 1) / 3. Same transform, same bias slide, same
 * compare as \`sunShadowAt\` above - keep the two in step or the plate lies. */
vec3 shadowProbe(vec3 world, vec3 n, float viewZ) {
  int i = viewZ < uShadowSplit.x ? 0 : (viewZ < uShadowSplit.y ? 1 : 2);
  float texelM = i == 0 ? uShadowTexel.x : (i == 1 ? uShadowTexel.y : uShadowTexel.z);
  float ndl = clamp(dot(n, uKeyDir), 0.0, 1.0);
  vec3 off = world + n * (uShadowParams.x * texelM * (1.2 - ndl));
  // CP1.3c: the bounds test goes through \`shadowInside\`, the same explicit if-chain the
  // shading uses. The old \`(i == 0 ? uShadowVP0 : ...)\` select over mat4 uniforms is exactly
  // the form that answers "outside" on this driver while the matrix in the program is fine,
  // and a probe that disagrees with the shading it probes is worse than no probe.
  return vec3(shadowInside(i, off), shadowCascade(i, off, SHADOW_PCF_TAPS), (float(i) + 1.0) / 3.0);
}
#endif
`,Ct=`// shore.glsl - the near-shore wave field: travelling breakers and beach swash.
// Vendored from Humpalumps/Ultra-Water (MIT) - src/water/OceanSurface.js (SHORE_GLSL,
// SWASH_GLSL, shoreWaves) and the ALBEDO block of src/scene/terrain.js, at the pin in
// THIRD_PARTY_NOTICES.md. The two textures it reads are baked by
// src/third_party/ultra-water/ShoreMap.ts (the port of the ref's shoreMap.js) and
// uploaded by render/water/shoreMap.ts.
//
// Uniforms:
//   uShore       RGBA per texel: r = bed height ABOVE the sea line (m), g = signed
//                distance to the coastline (m, POSITIVE offshore), ba = d sdf/dx, d sdf/dz.
//   uTravel      RGBA per texel: r = tau, the seconds a shallow-water front needs from
//                the waterline (NEGATIVE on land, so the phase is continuous across it),
//                gb = the onshore propagation direction, a = the shoaling factor. The
//                texture stores tau / SHORE_TRAVEL_SCALE (a half-float has 0.06 s of
//                resolution at 120 s); \`travelSample\` multiplies it back.
//   uShorePrev, uTravelPrev - the previous bake of each, sampled in ITS OWN frame.
//   uShoreCentre, uShorePrevCentre - world XZ of the new / previous window centre.
//   uShoreExtent - the window edge length in metres (both windows are square and equal).
//   uShoreFade   - 1 = read the previous bake, 0 = the new one. Animated 1 -> 0 over
//                  WATER_V1.shoreMap.fadeS when a new bake arrives: the window jumps by
//                  rebakeM metres, and without the fade the whole surf zone jumps with it.
//   uShoreWave   - (amplitude m, wavelength m, speed, steepness), config/water.ts.
//   uSwellDir    - unit XZ travel direction of the open-ocean swell: the direction a
//                  coast has to face to take the big sets (lee shores get small ones).
// This chunk reads \`uTime\` but does NOT declare it: every pass here already declares
// its own (repo convention - chunks declare only their own uniforms), and GLSL wants
// a uniform declared before use, so put \`#include "lib/shore.glsl"\` BELOW that line.
// Declaring it here as well would be a redeclaration error, because a chunk is
// included at most once (render/shared/glslIncludes.ts).
//
// Spaces: every \`xz\` is WORLD metres. The maps are sampled through
// \`(xz - centre)/extent + 0.5\` on a ClampToEdge/LINEAR texture whose texel centres sit
// at \`(i + 0.5)/size - 0.5\` - the exact mapping ShoreMap.ts writes.
//
// Outputs:
//   shoreWaves(xz, sh) - the shore contribution to the surface: displacement to add to
//     the FFT field, the slope it adds, foam 0..1, the main train's (a, k, omega, phase)
//     and its breaking fraction (the spray pass,), the propagation direction, the
//     plunging lip and the lace left behind in the surf zone.
//   swash(xz, hgt) - what the last bore left on the sand: (film thickness m,
//     leading-edge foam 0..1, wetness 0..1). \`hgt\` is height above the sea line.
//
// Invariants: breakers and swash read the SAME phase from the SAME field, so the crest
//   that leaves foam on the water is the crest that wets the sand - that is the point of
//   the eikonal travel time and the reason both live in one chunk. Past the window the
//   shore fields fade over the outer 8 % (same smoothstep as sea.glsl depthSample) into
//   a miss whose height comes from the coarse whole-world depth map (-depth), sdf 1e4
//   and travel 0: no breakers there, but the height/depth term cannot jump at the edge.
//   A missing, stale or not-yet-baked map is always the safe error.
// How to change safely: the channel order is a contract with ShoreMap.ts, and
//   world/depth/shoreMap.test.ts pins the signs and ranges on the CPU side. Keep the
//   three \`env\` gates (distance to coast, |grad sdf| validity, depth) - they are what
//   stops shore trains on a deep straight coast, on a lee shore and past the window.
//   Amplitude is capped by the breaking limit A <= 0.42 * depth + 0.14 and the
//   horizontal compression by the shared \`pinch\` budget: loosening either folds the
//   heightfield into a vertical glass fin at the break point.

#ifndef SHORE_NO_WORLD_DEPTH
#include "lib/worldDepth.glsl"
#endif

#ifdef SHORE_ARRAY
// WebGPU-only packing: the four RGBA16F shore fields live in the four layers of one
// sampler2DArray, so the terrain fragment binds ONE texture instead of four (WebGPU caps
// sampled textures at 16 per stage; S4's four maps pushed the ground to 17). Layer order
// is the shared U slot order: 0 shore, 1 shorePrev, 2 travel, 3 travelPrev. The WebGL
// program takes the else branch and is byte-identical to the shipped shader.
uniform sampler2DArray uShoreAll;
#else
uniform sampler2D uShore;
uniform sampler2D uShorePrev;
uniform sampler2D uTravel;
uniform sampler2D uTravelPrev;
#endif
uniform vec2 uShoreCentre;
uniform vec2 uShorePrevCentre;
uniform float uShoreExtent;
uniform float uShoreFade;
uniform vec4 uShoreWave; // amplitude m, wavelength m, speed, steepness
uniform vec2 uSwellDir;  // unit XZ travel direction of the open-ocean swell

/** "This texel has no valid front direction" threshold on |travel.yz|^2. */
const float SHORE_DIR_MIN = 0.25;

/** tau's storage divisor in the RGBA16F travel texture. MUST equal SHORE_TRAVEL_SCALE in
 * world/depth/shoreMap.ts, which packs it: a half-float at tau ~ 120 s (a front crossing
 * 1 km of shallow water at the capped celerity) has 0.0625 s of resolution, which is
 * 0.06 rad of phase error - dividing by 8 buys another 8x for one multiply here. */
const float SHORE_TRAVEL_SCALE = 8.0;

vec2 shoreUv(vec2 xz, vec2 centre) {
  return (xz - centre) / uShoreExtent + 0.5;
}

/** 1 inside a shore grid and smoothly 0 over its outer 8 % (sea.glsl depthSample's
 *  same window rule), so the camera-following window edge cannot draw a line. */
float shoreEdgeWeight(vec2 uv) {
  return smoothstep(0.5, 0.42, max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
}

/** Outside-window miss: height from the whole-world depth map so water colour/damp
 *  and the swash read the same depth either side of the edge; no breakers (sdf 1e4). */
vec4 shoreMissAt(vec2 xz) {
#ifdef SHORE_NO_WORLD_DEPTH
  return vec4(-60.0, 1e4, 0.0, 0.0);
#else
  return vec4(-worldDepthM(xz), 1e4, 0.0, 0.0);
#endif
}

/** The terrain's sample, with the coast distance kept on its own side through the window
 *  fade. The miss is +1e4 (offshore) but inland sdf is < 0, so the plain blend crossed
 *  sdf = 0 about 887 m from the camera and the sand rule (|sdf| < width) drew a ~1 m sand
 *  line along that square - the two straight lines over the hills (user 12-30). \`m\` is the
 *  miss share of shorePair's blend; taking it out leaves the baked part, whose size is
 *  then blended instead of its signed value. Inside the window (m = 0) nothing changes. */
vec4 shoreKeepSide(vec2 xz, vec4 r) {
#ifdef SHORE_NO_WORLD_DEPTH
  float wc = shoreEdgeWeight(shoreUv(xz, uShoreCentre));
  float wp = shoreEdgeWeight(shoreUv(xz, uShorePrevCentre));
  float m = 1e4 * mix(1.0 - wc, 1.0 - wp, wp * max(uShoreFade, 1.0 - wc));
  float baked = r.y - m;
  float side = baked < 0.0 ? -1.0 : 1.0;
  return vec4(r.x, side * (abs(baked) + m), r.z, r.w);
#else
  return r;
#endif
}

// One field, new bake cross-faded against the old one (each sampled in its own frame).
// If only one window covers the point, that one wins outright: fading toward a "no
// coast" sentinel would erase the surf zone instead of moving it.
#ifdef SHORE_ARRAY
vec4 shoreFetch(int layer, vec2 uv) {
  return textureLod(uShoreAll, vec3(uv, float(layer)), 0.0);
}
vec4 shorePair(int curLayer, int prevLayer, vec2 uv, vec2 uvPrev, vec4 miss) {
  float wc = shoreEdgeWeight(uv), wp = shoreEdgeWeight(uvPrev);
  vec4 cur = mix(miss, shoreFetch(curLayer, uv), wc);
  vec4 prev = mix(miss, shoreFetch(prevLayer, uvPrev), wp);
  // both windows cover: ease new->previous with uShoreFade; outside the new window
  // the previous bake still owns the band until the next bake replaces it.
  return mix(cur, prev, wp * max(uShoreFade, 1.0 - wc));
}
vec4 shoreSample(vec2 xz) {
  return shoreKeepSide(xz, shorePair(0, 1, shoreUv(xz, uShoreCentre), shoreUv(xz, uShorePrevCentre),
                                     shoreMissAt(xz)));
}
vec4 shoreSampleVertex(vec2 xz) {
  return shorePair(0, 1, shoreUv(xz, uShoreCentre), shoreUv(xz, uShorePrevCentre),
                   vec4(-60.0, 1e4, 0.0, 0.0));
}
vec4 travelSample(vec2 xz) {
  vec4 t = shorePair(2, 3, shoreUv(xz, uShoreCentre), shoreUv(xz, uShorePrevCentre), vec4(0.0));
  return vec4(t.x * SHORE_TRAVEL_SCALE, t.y, t.z, t.w);
}
#else
vec4 shorePair(sampler2D curTex, sampler2D prevTex, vec2 uv, vec2 uvPrev, vec4 miss) {
  float wc = shoreEdgeWeight(uv), wp = shoreEdgeWeight(uvPrev);
  vec4 cur = mix(miss, textureLod(curTex, uv, 0.0), wc);
  vec4 prev = mix(miss, textureLod(prevTex, uvPrev, 0.0), wp);
  return mix(cur, prev, wp * max(uShoreFade, 1.0 - wc));
}
vec4 shoreSample(vec2 xz) {
  return shoreKeepSide(xz, shorePair(
    uShore,
    uShorePrev,
    shoreUv(xz, uShoreCentre),
    shoreUv(xz, uShorePrevCentre),
    shoreMissAt(xz)
  ));
}
vec4 shoreSampleVertex(vec2 xz) {
  return shorePair(
    uShore,
    uShorePrev,
    shoreUv(xz, uShoreCentre),
    shoreUv(xz, uShorePrevCentre),
    vec4(-60.0, 1e4, 0.0, 0.0)
  );
}
vec4 travelSample(vec2 xz) {
  vec4 t = shorePair(
    uTravel,
    uTravelPrev,
    shoreUv(xz, uShoreCentre),
    shoreUv(xz, uShorePrevCentre),
    vec4(0.0)
  );
  return vec4(t.x * SHORE_TRAVEL_SCALE, t.y, t.z, t.w);
}
#endif

// Value noise, the reference's own (hash12 + bilinear smoothstep). Named for this
// chunk so a second noise user in another chunk cannot collide with it.
float shoreHash(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float shoreNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(shoreHash(i), shoreHash(i + vec2(1, 0)), u.x),
    mix(shoreHash(i + vec2(0, 1)), shoreHash(i + vec2(1, 1)), u.x),
    u.y
  );
}

// Phase offset along the coast, the slowly drifting sets, and how much of the swell a
// coast facing \`dir\` receives.
float shoreNoisePhase(vec2 xz) {
  return shoreNoise(xz * 0.0042) * 9.0 + shoreNoise(xz * 0.011 + 7.0) * 2.5;
}
float shoreGroup(vec2 xz) {
  return 0.45 + 0.55 * shoreNoise(xz * 0.004 + vec2(uTime * 0.021, -uTime * 0.017));
}
float shoreExposure(vec2 dir) {
  return mix(0.25, 1.0, smoothstep(-0.3, 0.7, dot(dir, uSwellDir)));
}
// Front direction: the eikonal gradient where a front has arrived, else straight up the
// steepest sdf slope (out of the sea, onto the land).
vec2 shoreDir(vec4 sh, vec4 tr) {
  return dot(tr.yz, tr.yz) > SHORE_DIR_MIN
    ? normalize(tr.yz)
    : -sh.zw / max(length(sh.zw), 1e-3);
}

// Travelling breakers on the eikonal travel-time field: phase = w (tau + t) with local
// wavenumber w / sqrt(g * depth), so fronts slow down, bunch up and bend around the
// bathymetry on their way in. Gerstner push along the propagation direction, Green's law
// + ray-tube shoaling, breaking limit A <= 0.42 * depth. Breaking crests pitch forward of
// their base (plunging lip), glow where thin (lip) and leave lace behind in the surf zone.
// \`wave0\`/\`breaking0\` are the main train's parameters for the spray pass.
struct Shore {
  vec3 disp;
  vec2 slope;
  float foam;
  vec4 wave0;
  float breaking0;
  vec2 dir;
  float lip;
  float residual;
};

Shore shoreWaves(vec2 xz, vec4 sh) {
  Shore o = Shore(vec3(0.0), vec2(0.0), 0.0, vec4(0.0), 0.0, vec2(0.0), 0.0, 0.0);
  float depth = -sh.x;
  float sdf = sh.y;
  float gl = length(sh.zw);
  float env = smoothstep(180.0, 70.0, sdf) * smoothstep(0.35, 0.8, gl) * smoothstep(-0.9, 0.5, depth);
  if (env <= 0.0 || uShoreWave.x <= 0.0) return o;
  vec4 tr = travelSample(xz);
  vec2 dir = shoreDir(sh, tr);
  o.dir = dir;
  // coasts facing the swell get the big sets, lee shores only small ones
  env *= shoreExposure(dir);
  float shoal = dot(tr.yz, tr.yz) > SHORE_DIR_MIN
    ? tr.w
    : pow(clamp(max(depth, 0.6) / 14.0, 0.04, 1.0), -0.25);
  float cel = sqrt(9.81 * clamp(depth, 0.3, 14.0));
  float amax = 0.42 * max(depth, 0.0) + 0.14;
  float noisePhase = shoreNoisePhase(xz);
  float group = shoreGroup(xz);
  float pinch = 0.85; // total horizontal compression allowed (Jacobian stays > 0.15)
  const float PI = 3.14159265359;
  const float P = 1.6; // narrower crests, flatter troughs
  for (int i = 0; i < 2; i++) {
    float lambda = uShoreWave.y * (i == 0 ? 1.0 : 0.61);
    float w = sqrt(9.81 * 2.0 * PI / lambda) * uShoreWave.z;
    float k = w / cel;
    float a = min(uShoreWave.x * (i == 0 ? 1.0 : 0.45) * env * shoal * group, amax * (i == 0 ? 1.0 : 0.5));
    float ph = w * (tr.x + uTime) + noisePhase * (i == 0 ? 1.0 : 1.37) + float(i) * 2.1;
    float c = 0.5 + 0.5 * cos(ph);
    float s = sin(ph);
    float cp = pow(c, P - 1.0);
    float rel = a / max(depth, 0.05);
    // sections of each crest break early or late (peeling), new layout every wave
    float cycle = floor((ph + PI) / (2.0 * PI));
    float early = shoreNoise(xz * 0.03 + vec2(cycle * 7.3, cycle * 3.1 + float(i) * 31.0));
    float breaking = smoothstep(0.12 + 0.14 * early, 0.3 + 0.2 * early, rel);
    // plunging only around the break point; the inner surf zone runs as a bore
    float pitch = i == 0
      ? 2.0 * uShoreWave.w * a * smoothstep(0.16, 0.28, rel) * (1.0 - smoothstep(0.4, 0.6, rel))
      : 0.0;
    // a heightfield can't overhang: the lean (up to 1.08 * pitch * k of compression just
    // ahead of the crest) and both trains' Gerstner pinch share one budget, so the
    // surface never folds over into a glassy fin
    pitch = min(pitch, 0.35 / (1.08 * k));
    pinch -= 1.08 * pitch * k;
    float qak = min(pinch, uShoreWave.w * a * k * 8.0);
    pinch -= qak;
    float c5 = c * c * c * c * c;
    o.disp.y += a * (2.0 * cp * c - 0.78);
    o.disp.xz += dir * ((qak / k) * s + pitch * c5 * c);
    o.slope += dir * (a * k * P * cp * s / max(1.0 - qak * cos(ph) + 3.0 * pitch * k * c5 * s, 0.2));
    // whitewater: on the crest and trailing behind it once the wave is near breaking
    float psi = mod(ph + PI, 2.0 * PI) - PI;
    float f = breaking * smoothstep(-0.45, 0.0, psi) * exp(-max(psi, 0.0) * 0.8);
    o.foam += f;
    if (i == 0) {
      o.wave0 = vec4(a, k, w, ph);
      o.breaking0 = breaking;
      o.lip = breaking * c5 * smoothstep(0.6, -0.2, psi);
      // (the lace outlives single crests: no peeling, or it would pop between waves)
      o.residual = smoothstep(0.18, 0.4, rel) * (0.3 + 0.45 * exp(-mod(ph, 2.0 * PI) * 0.4));
    }
  }
  return o;
}

// Swash on the beach (terrain shader): every bore reaching the waterline runs up the
// sand to a height R and drains back. Returns (film thickness m, edge foam 0..1,
// wetness 0..1). \`hgt\` is the ground height above the sea line, in metres.
/** GROUND-V2: swash with the shore field supplied by the caller, so the terrain
 * sand band and the swash share ONE shoreSample() instead of fetching it twice. */
vec3 swashWithShore(vec2 xz, float hgt, vec4 sh) {
  if (hgt < -0.3 || sh.y > 60.0 || uShoreWave.x <= 0.0) return vec3(0.0);
  vec2 dir = shoreDir(sh, travelSample(xz));
  // PROBE: the sdf gradient is stored at 4 m texels, so \`length(sh.zw)\` dips below the
  // old 0.35 floor in isolated texels along the coast and kills the whole swash there -
  // the black dashes in golden_hour. Testing a tolerant floor.
  float R = 0.55 * uShoreWave.x * shoreExposure(dir) * shoreGroup(xz) * smoothstep(0.15, 0.5, length(sh.zw));
  if (R < 0.02) return vec3(0.0);
  if (hgt > R) return vec3(0.0, 0.0, 0.5 * smoothstep(1.5 * R, R, hgt)); // reached by bigger sets
  float w = sqrt(9.81 * 6.2831853 / uShoreWave.y) * uShoreWave.z;
  // fraction of a period since the last bore reached the waterline (tau = 0 there)
  float s = fract((w * uTime + shoreNoisePhase(xz)) / 6.2831853);
  float eta = R * (s < 0.3 ? sin(s / 0.3 * 1.5708) : cos((s - 0.3) / 0.7 * 1.5708));
  /* The shore map is quantised at \`shoreMap.extentM / size\` = 4 m texels and \`hgt\` is
   * smooth, so a plain \`eta - hgt\` isoline traces straight segments along texel edges -
   * the polygonal dark band the 11-01 shore_wet shot showed. A decimetre-scale jitter of
   * the same order as the film itself raggedizes film, edge foam and lace together (all
   * three read \`th\`), which is also how a real backwash edge looks. */
  float th = eta - hgt + (shoreNoise(xz * 1.3) - 0.5) * 0.06;
  // The bore's leading edge: a few centimetres of bubbles at the front of the uprush
  // (the ref's band, widened from 5 to 8 cm because on a 6 cm-per-metre beach a 5 cm
  // isoline is one filtered shore texel and reads as nothing).
  float edge =
    s < 0.35 ? smoothstep(-0.015, 0.0, th) * (1.0 - smoothstep(0.0, 0.08, th)) : 0.0;
  // drying since the backwash uncovered this height
  float sPass = 0.3 + 0.7 * acos(clamp(hgt / R, 0.0, 1.0)) / 1.5708;
  float dry = (s > sPass ? s - sPass : s + 1.0 - sPass) * 6.2831853 / w;
  // The lace the backwash leaves: foam does not vanish the instant the water drops, it
  // lingers on the height it has just uncovered and fades over ~2 s. Without it the white
  // line exists for 35 % of the period only, and the shore_wet shot caught the other 65.
  float lace = th < 0.0 ? 0.45 * smoothstep(2.0, 0.1, dry) : 0.0;
  return vec3(max(th, 0.0), max(edge, lace), th > 0.0 ? 1.0 : exp(-dry / 5.0));
}

/** The original entry point: sample the shore field, then the shared swash body. */
vec3 swash(vec2 xz, float hgt) {
  return swashWithShore(xz, hgt, shoreSample(xz));
}
`,wt=`/* lib/skirt.glsl - the ring at a stone, as the ground fragment reads it
 * (docs/G13_HABITAT.md 4 H4b).
 *
 * Purpose: a boulder's foot is darker, moister ground with a thicker sward on it
 * (docs/G13_HABITAT.md 4 H4). The ring is 0.5-1.5 m wide and the world's baked
 * field texture is METRES per texel, so it cannot carry that shape; this is the
 * small camera-following window that can, filled from the rock index by
 * render/scatter/rockSkirtMask.ts - the same window grass/bladeHeight.glsl reads
 * to stand the grass taller, and the same distance the flower bake multiplies.
 * One shape, three readers, no second opinion.
 *
 * Uniforms (plain, per-frame, NOT in the GroundTables buffer - the WebGPU ground
 * path does not read them yet, exactly as with lib/trail.glsl):
 *   uSkirtMask  R8 64x64 window, 0.5 m/texel = 32 m across. The default is a 1x1
 *               ZERO, so with no rock field armed nothing anywhere is darkened.
 *   uSkirtWin   (originX, originZ, sizeM): world metres, snapped to whole texels
 *               so the mask is static in world space and a sliding camera never
 *               makes the ring swim.
 *   uSkirtSoil  how far the ground darkens at full weight; 0 = off, which is
 *               every composition-less field including the shipped world.
 *
 * Invariants: outside the window the weight is exactly 0 (the mask is not read
 * there at all), so a camera nowhere near a rock pays one texture fetch; with the
 * stand-in mask and uSkirtSoil 0 the term is \`col *= 1.0\`, bit for bit.
 *
 * How to change safely: the ring's WIDTH and its falloff live in the composition
 * (\`rockSkirt.ringMinM\`/\`ringMaxM\`) and in world/habitat/skirt.ts, which fills
 * this window - do not put a distance or a falloff in this file, or the dark soil
 * and the thick flowers will stop being the same ring. */
uniform sampler2D uSkirtMask;
uniform vec3 uSkirtWin;
uniform float uSkirtSoil;
/* R2 (planner 00:16): the FOOT of the stone - the trodden ring inside the shelter
 * ring, carried in the mask's G channel by render/scatter/rockSkirtMask.ts.
 *   uSkirtDirt      how far that ring reads as dirt instead of meadow; 0 = off.
 *   uSkirtDirtTint  its colour: the ground's own brightness times this. */
uniform float uSkirtDirt;
uniform vec3 uSkirtDirtTint;

/** The skirt weight at a world XZ, 0..1, faded over the outer half of the window
 * so a re-anchor of the window cannot pop (the same edge fade grass uses). */
float skirtWeightAt(vec2 xz) {
  vec2 uv = (xz - uSkirtWin.xy) / uSkirtWin.z;
  float inWin = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  float edge = 1.0 - smoothstep(0.25, 0.5, max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
  return texture(uSkirtMask, clamp(uv, 0.0, 1.0)).r * inWin * edge;
}

/** The foot weight: the same window, the tighter ring. With no composition the
 * mask is a 1x1 zero, so this is exactly 0 and every foot term below is an
 * identity. */
float skirtFootAt(vec2 xz) {
  vec2 uv = (xz - uSkirtWin.xy) / uSkirtWin.z;
  float inWin = step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0);
  float edge = 1.0 - smoothstep(0.25, 0.5, max(abs(uv.x - 0.5), abs(uv.y - 0.5)));
  return texture(uSkirtMask, clamp(uv, 0.0, 1.0)).g * inWin * edge;
}

/** The ground at a stone's foot: its own colour, drained of colour (the mean of
 * its channels, which is why the weights below are all 0.5) and pushed by
 * uSkirtDirtTint into the colour of the soil a boulder has been sitting on.
 * uSkirtDirt 0 leaves the pixel bit for bit as it was. */
vec3 skirtFootDirt(vec3 col, vec2 xz) {
  float w = uSkirtDirt * skirtFootAt(xz);
  vec3 soil = vec3(dot(col, vec3(0.5))) * uSkirtDirtTint;
  return mix(col, soil, w);
}
`,M=`// sky.glsl - the shared analytic sky. One model for the sky dome, the
// terrain/water fog tint and the cloud lighting, so the horizon can never
// disagree with the fog.
//
// Technique: Preetham, Hoffman & Wimmer 1999, "A Practical Analytic Model for
// Daylight" (single-scattering Rayleigh + Mie with the Kasten-Young-style
// air-mass approximation), ported from three.js examples/jsm/objects/Sky.js
// (MIT) into a plain function so other shaders can call it. No LUT (PW guide).
//
// Uniforms (shared by reference through App.params, written per frame by
// render/light.ts from config/sky.ts):
//   uSkyParams vec4 = (turbidity, rayleigh, mieCoefficient, mieDirectionalG)
//   uSkyTune   vec4 = (sunBrightness, skyExposure, nightAmount, starAmount)
//   uSkyMoon  float = moon disc radiance multiplier (0 hides the moon)
// Arguments: unit world \`dir\` (the view ray, out of the eye) and unit world
// \`sunDir\` (toward the sun; render/sky/skyModel.ts places it).
// Output: LINEAR radiance, already multiplied by skyExposure and NOT tone
// mapped - every caller ends with <tonemapping_fragment> + <colorspace_fragment>
// exactly like render/shaders/terrain.frag.glsl.
//
// Invariants: skyRadiance is finite for any dir (including dir.y < 0, which the
// fog asks for when looking down); the sun disc is 0.53 deg, the true angular
// diameter; night/stars/moon fade in only through skyNightFactor, so dusk is
// one continuous blend.
// How to change safely: betaR/betaM here are the CPU twin in
// render/sky/skyModel.ts (totalRayleigh/MieConst) - change both or the sun
// colour and the sky hue drift apart. Judge with \`npm run shots\`
// (sky_dawn/sky_noon/sky_golden/sky_night).

uniform vec4 uSkyParams;
uniform vec4 uSkyTune;
uniform float uSkyMoon;

const float SKY_PI = 3.141592653589793238462643383279502884197169;
const float SKY_E = 2.71828182845904523536028747135266249775724709369995957;

// Rayleigh scattering coefficients (1/m) at the model's RGB primaries
// (680/550/450 nm) and MieConst = pi*(2pi/lambda)^2*K, K = (0.686,0.678,0.666).
const vec3 SKY_TOTAL_RAYLEIGH = vec3(5.804542996261093E-6, 1.3562911419845635E-5, 3.0265902468824876E-5);
const vec3 SKY_MIE_CONST = vec3(1.8399918514433978E14, 2.7798023919660528E14, 4.0790479543861094E14);
// optical path length at zenith, metres
const float SKY_RAYLEIGH_ZENITH_M = 8.4E3;
const float SKY_MIE_ZENITH_M = 1.25E3;
// "earth shadow hack": the sun's radiance falls off below about 18 deg elevation
const float SKY_CUTOFF_ANGLE = 1.6110731556870734; // pi / 1.95
const float SKY_CUTOFF_STEEPNESS = 1.5;
// 0.53 deg solar diameter, as a cosine
const float SKY_SUN_DISC_COS = 0.999956676946448443553574619906976478926848692873900859324;
// our moon is drawn a touch larger than the sun so it reads at a glance
const float SKY_MOON_DISC_COS = 0.999975;
const float SKY_THREE_OVER_16PI = 0.05968310365946075;
const float SKY_ONE_OVER_4PI = 0.07957747154594767;
// night palette (linear): deep blue at the horizon, near-black at the zenith
const vec3 SKY_NIGHT_HORIZON = vec3(0.020, 0.032, 0.075);
const vec3 SKY_NIGHT_ZENITH = vec3(0.004, 0.008, 0.024);

/* 0 while the sun is above +0.06 (3.4 deg elevation), 1 once it is 3.4 deg
 * below. Everything night-only (stars, moon, blue floor) is gated on this. */
float skyNightFactor(float sunY) {
  return smoothstep(0.06, -0.06, sunY);
}

/* Rayleigh phase function (isotropic-ish, 3/16pi). */
float skyRayleighPhase(float cosTheta) {
  return SKY_THREE_OVER_16PI * (1.0 + cosTheta * cosTheta);
}

/* Henyey-Greenstein phase for the forward-scattering aerosol lobe. */
float skyHgPhase(float cosTheta, float g) {
  float g2 = g * g;
  return SKY_ONE_OVER_4PI * ((1.0 - g2) / pow(1.0 - 2.0 * g * cosTheta + g2, 1.5));
}

/* Solar radiance with the horizon falloff ("earth shadow hack", Preetham 4.3). */
float skySunIntensity(float sunY) {
  float zenith = acos(clamp(sunY, -1.0, 1.0));
  return uSkyTune.x * max(0.0, 1.0 - pow(SKY_E, -((SKY_CUTOFF_ANGLE - zenith) / SKY_CUTOFF_STEEPNESS)));
}

/* hash for the star field: one deterministic value per cube cell of direction,
 * so stars are fixed in the sky and identical in every screenshot.
 *
 * Rule: in a hash that ends in \`fract\`, EVERY intermediate must stay small
 * (|x| < 32), so the bits the threshold reads are the bits that came from the
 * cell. The previous form hashed the raw cell index (|p| up to 300) through a
 * dot biased by +33.33 and took \`fract\` of the product of two ~100-magnitude
 * terms, i.e. \`fract\` of ~2e4; a highp float's step there is 1.2e-3, so the
 * hash had ~800 values and NEIGHBOURING CELLS collapsed onto the same one. A
 * whole rectangle of cells then passed \`step(0.9985, h)\` together and lit as
 * one block - a star tile drawn as a hard-edged dotted square.
 *
 * 17, 23 and 31 are coprime with the 300-cell lattice, so each axis on its own
 * maps its 601 cell rows onto 300 distinct fractions, and the golden-ish weights
 * mix the three axes without a shared period. One step per axis (0.315, 0.217,
 * 0.673 of the hash) is what keeps a 2x2x2 group of cells from sharing a value. */
float skyStarHash(vec3 p) {
  vec3 c = fract(p * (1.0 / 300.0) * vec3(17.0, 23.0, 31.0) + vec3(0.113, 0.271, 0.419));
  return fract(dot(c, vec3(0.6180, 0.3141, 0.7243)) * 9.0);
}

vec3 skyRadiance(vec3 dir, vec3 sunDir) {
  vec3 betaR = SKY_TOTAL_RAYLEIGH * uSkyParams.y;
  vec3 betaM = 0.434 * (0.2 * uSkyParams.x * 10E-18) * SKY_MIE_CONST * uSkyParams.z;
  float sunE = skySunIntensity(sunDir.y);

  // optical length along dir (Kasten-Young style 1/(cos z + 0.15*...) clamp at
  // the horizon so the denominator never reaches 0)
  float zenithAngle = acos(max(0.0, dir.y));
  float inverse = 1.0 / (cos(zenithAngle) + 0.15 * pow(93.885 - ((zenithAngle * 180.0) / SKY_PI), -1.253));
  vec3 Fex = exp(-(betaR * (SKY_RAYLEIGH_ZENITH_M * inverse) + betaM * (SKY_MIE_ZENITH_M * inverse)));

  float cosTheta = dot(dir, sunDir);
  vec3 scatter = (betaR * skyRayleighPhase(cosTheta * 0.5 + 0.5) + betaM * skyHgPhase(cosTheta, uSkyParams.w)) / (betaR + betaM);
  // in-scattered sunlight; the pow(1.5) is the model's empirical dusk boost, the
  // mix() adds the second-order-ish glow that keeps the horizon bright at sunset
  vec3 Lin = pow(sunE * scatter * (1.0 - Fex), vec3(1.5));
  Lin *= mix(vec3(1.0), pow(sunE * scatter * Fex, vec3(1.0 / 2.0)), clamp(pow(1.0 - sunDir.y, 5.0), 0.0, 1.0));
  vec3 L0 = vec3(0.1) * Fex; // the model's own (weak) night term

  float sunDisc = clamp((cosTheta - SKY_SUN_DISC_COS) * 50000.0, 0.0, 1.0);
  vec3 disc = (760.0 * sunDisc) * min(sunE * Fex, 80.0);

  vec3 sky = (Lin + L0) * uSkyTune.y + disc + vec3(0.0, 0.0003, 0.00075);

  float nightF = skyNightFactor(sunDir.y);
  if (nightF > 0.0) {
    vec3 night = mix(SKY_NIGHT_HORIZON, SKY_NIGHT_ZENITH, smoothstep(0.0, 0.6, dir.y)) * uSkyTune.z;
    if (dir.y > 0.0) {
      if (uSkyTune.w > 0.0) {
        vec3 cell = floor(dir * 300.0);
        float h = skyStarHash(cell);
        float star = step(0.9985, h) * (0.25 + 0.75 * fract(h * 17.0));
        night += vec3(0.9, 0.95, 1.0) * star * 0.05 * uSkyTune.w;
      }
      // the moon sits opposite the sun (full moon at midnight)
      float moon = smoothstep(SKY_MOON_DISC_COS - 2e-5, SKY_MOON_DISC_COS + 2e-5, dot(dir, -sunDir));
      night += vec3(0.85, 0.9, 1.0) * moon * uSkyMoon;
    }
    sky = mix(sky, night, nightF);
  }
  return sky;
}
`,Tt=`// splat.glsl - the ground-material rules, GPU half.
// Purpose: the mirror of world/materials/splat.ts, so a splat computed on the CPU
// (worker bake, a Node test) and a splat computed per fragment here cannot give
// the world two answers for the same place. includes this in
// terrain.frag.glsl for the near rings; the CPU twin feeds the baked splat map
// the far rings sample instead of paying the per-fragment cost.
// Inputs (uniforms, bound from encodeSplatTable() in world/materials/splatTable.ts):
//   uMatLo        (vec4[8]) band low bounds:  x slope deg, y height m, z moisture, w curvature
//   uMatHi        (vec4[8]) band high bounds, same component order
//   uMatSoftLo    (vec4[8]) softness the LOW side actually gets (0 = open there)
//   uMatSoftHi    (vec4[8]) softness the HIGH side actually gets (0 = open there)
//   uMatForestMin (float[8]) minimum canopy density the layer wants (0 = any)
//   uMatForestSoft(float[8]) its forest-band softness (0 when forestMin is 0)
//   uMatPrefer    (float[8]) preference multiplier from SPLAT_V1.preference
//   uSplatFloor   (float) weightFloor: share of the winner a layer needs to keep
//   uWarpA        (vec2) border-warp amplitudes: x slope deg, y height m (SPLAT_V1.warp)
//   uRagged       (vec4) the fray amplitudes: x slope deg, y height m, z curvature,
//                        w moisture (SPLAT_V1.ragged)
//   uRaggedP      (vec2) the fray's two lattice periods in m: x near, y far
// Spaces: world metres, degrees, 0..1 fields - the table's own units.
// Contract with the CPU twin (splatTable.ts is the encoder AND the TS mirror):
//   - no policy lives here. An open side arrives as softness 0, and the table's
//     Infinity ceiling arrives as 1e9 with softness 0, so this file never sees an
//     Infinity and never tests a domain minimum;
//   - splatBand / splatScore are the line-for-line arithmetic of bandFromTable /
//     scoreFromTable, in the same order, so both halves round the same way;
//   - ties go to the LOWER layer index (\`>\` is strict), same as splatInto().
// How to change safely: edit world/materials/splat.ts (or splatTable.ts) AND this
// file in the same commit, then run splatTable.test.ts (it pins the TS mirror to
// the rule engine) and the probe, which samples both halves at the same world
// points. Adding a material means a config row AND GROUND_LAYERS in
// lib/groundTables.glsl (SPLAT_LAYERS below is its alias) - the loop bound must stay a
// constant for the compiler to unroll it.
// GROUND_LAYERS comes from lib/groundTables.glsl, which terrain.frag.glsl includes
// BEFORE this chunk; one literal 8 for the layer count is what keeps the rule tables and
// these loops the same length.
// (The runner-up lift was removed: it had no effect on the vista plates - those are
// height terraces, ?dbg=8 - and its CPU twin stepped the anti-pop walk invariant.
// Keeping two blended layers at distance is groundShade's smoothstep floor, which
// cannot step.)
#define SPLAT_LAYERS GROUND_LAYERS
#define SPLAT_TOP 4

// The seven rule tables (uMatLo, uMatHi, uMatSoftLo, uMatSoftHi, uMatForestMin,
// uMatForestSoft, uMatPrefer) are members of the GroundTables uniform buffer, declared
// by lib/groundTables.glsl. They were plain uniforms until three re-uploads
// array uniforms on every draw, and the terrain draws ~55 nodes per frame.
uniform float uSplatFloor;
uniform vec2 uWarpA;
uniform vec4 uRagged;
uniform vec2 uRaggedP;

// Ragged material borders (TERRAIN_GUIDE I4): a band thresholds on slope/height,
// so unwarped it paints that field's CONTOUR. These two perturb the INPUT before
// the threshold, on oblique directions so the front licks up a spur instead of
// just moving. splatWarpS/H and biomeShift() in ground.glsl are the line-for-line
// twin of world/materials/warp.ts - same directions, periods, weights, normaliser,
// same order - because a CPU splat (PV scatter) and this per-fragment splat must
// pick the same material at the same place. Phases are fixed constants on purpose:
// a per-seed phase would need a uniform here and a seed threaded into every CPU
// caller, for texture-scale raggedness rather than a landform.
float splatWarpS(vec2 p) {
  return (sin(6.28318530718 * (0.8 * p.x + 0.6 * p.y) / 480.0) +
          0.55 * sin(6.28318530718 * (-0.55 * p.x + 0.84 * p.y) / 190.0) +
          0.3 * sin(6.28318530718 * (0.98 * p.x - 0.2 * p.y) / 80.0)) /
         1.85;
}

float splatWarpH(vec2 p) {
  return (sin(6.28318530718 * (-0.72 * p.x + 0.69 * p.y) / 600.0) +
          0.55 * sin(6.28318530718 * (0.35 * p.x + 0.94 * p.y) / 240.0) +
          0.3 * sin(6.28318530718 * (-0.91 * p.x - 0.41 * p.y) / 110.0)) /
         1.85;
}

/* ragged patch EDGES: splatWarpS/H bend a border into
 * bays over hundreds of metres, but the border is still a CONTOUR of a smooth field,
 * so from 40 m up every patch is a clean curve filled with a flat wash. \`ragged()\`
 * frays the rule INPUT at 6 m and 25 m. Twin: \`ragged()\` in world/materials/warp.ts -
 * same hash, same octaves, same offsets.
 * The CPU twin rounds EVERY step of this to binary32, in this order, because it cannot
 * run in double: \`mod(s*0.25 + n*37, 4096)\` needs about 32 bits to be exact, so a
 * float64 CPU and a float32 GPU would floor to different integers and read different
 * hash corners - a whole-octave disagreement, which puts scatter on a material this
 * shader never paints. Rounded the same way, the only gap left is FMA contraction in
 * \`mix\`, about 1e-7. A hextile-style \`fract(sin(dot(p,k)) * 43758.0)\` hash could not
 * be matched at all, which is why this one is integer arithmetic. */
float raggedMod(float x, float y) {
  return x - y * floor(x / y);
}

float raggedHash(vec2 i) {
  float n = raggedMod(i.x * 3.0 + i.y * 5.0, 2048.0);
  float s = raggedMod(n * n, 4194304.0); // n < 2048, so n*n < 2^22: exact
  float m = raggedMod(s * 0.25 + n * 37.0, 4096.0);
  return raggedMod(m * 0.618034, 1.0);
}

// Smooth value noise in [0,1] on that hash; p is in lattice units.
float raggedLattice(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = raggedHash(i);
  float b = raggedHash(i + vec2(1.0, 0.0));
  float c = raggedHash(i + vec2(0.0, 1.0));
  float d = raggedHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// The fray, [-1, 1]. \`offM\` (0 / 137 / 411 / 733 m - the same four constants as
// RAGGED_OFFSET in warp.ts) keeps the slope, height, moisture and curvature frays
// independent, so one boundary is never moved by two of them in the same step.
float ragged(vec2 xz, float offM) {
  vec2 o = vec2(offM);
  return 2.0 * (0.6666667 * raggedLattice((xz + o) / max(uRaggedP.x, 1.0)) +
                0.3333333 * raggedLattice((xz + o) / max(uRaggedP.y, 1.0))) - 1.0;
}

// Band membership in [0,1]: 1 inside [lo,hi], ramping out over softLo/softHi.
// softLo/softHi <= 0 leaves that side open: membership 1 all the way.
float splatBand(float v, float lo, float softLo, float hi, float softHi) {
  float low = softLo <= 0.0 ? (v >= lo ? 1.0 : 0.0) : smoothstep(lo - softLo, lo + softLo, v);
  float high = softHi <= 0.0 ? 1.0 : 1.0 - smoothstep(hi - softHi, hi + softHi, v);
  return low * high;
}

// One layer's score for one place: the product of its band memberships.
// Argument order matches SplatQuery (slope, height, curvature, moisture, forest).
float splatScore(
    int i,
    float slopeDeg,
    float heightM,
    float curvature,
    float moisture,
    float forest) {
  float sSlope = splatBand(slopeDeg, uMatLo[i].x, uMatSoftLo[i].x, uMatHi[i].x, uMatSoftHi[i].x);
  float sHeight = splatBand(heightM, uMatLo[i].y, uMatSoftLo[i].y, uMatHi[i].y, uMatSoftHi[i].y);
  float sMoist = splatBand(moisture, uMatLo[i].z, uMatSoftLo[i].z, uMatHi[i].z, uMatSoftHi[i].z);
  float sCurv = splatBand(curvature, uMatLo[i].w, uMatSoftLo[i].w, uMatHi[i].w, uMatSoftHi[i].w);
  float sForest = uMatForestMin[i] <= 0.0
      ? 1.0
      : smoothstep(uMatForestMin[i] - uMatForestSoft[i], uMatForestMin[i] + uMatForestSoft[i], forest);
  return sSlope * sHeight * sMoist * sCurv * sForest * uMatPrefer[i];
}

// The worn path's score bonus for row i (lib/trail.glsl declares the uniforms and
// the influence): dirt on the WALKED strip (core), pebbles in the worn MARGIN
// (edge) - the two influences are deliberately separate, because a dirt margin
// 2 m wide is a road, and the gate for H2 is a path. uTrailGain is each row's
// bonus at full influence, so the COMPOSITION decides how hard the path wins
// against the sward. With no path loaded the influence is vec2(0) and this
// returns 0.0: every score unchanged, bit for bit.
float trailScoreBoost(int i, vec2 trailInfl) {
  float isDirt = 1.0 - step(0.5, abs(float(i) - uTrailSlots.x));
  float isPebble = 1.0 - step(0.5, abs(float(i) - uTrailSlots.y));
  /* R3c: \`core\` saturates on the axis only, so the dirt it bought was a thread
   * inside the width the composition names. uTrailDirtPlateau (1 when unarmed)
   * says how much of the half width already counts as the middle of the path;
   * twin of trailCorePlateau in world/habitat/trail.ts. The pebble margin keeps
   * the raw ramp - it WANTS to be a band, not a plateau. */
  /* This plateau gate was TRIED and is NOT the fix: the u1 lab albedo came out
   * byte-similar with and without it (mean RGB 67/53/22, 14.43% orange), because
   * those pixels already sit at or above uTrailDirtPlateau. The leak is the
   * influence itself - the round that measured it is logged in TRACKER.md. */
  float plateau = min(1.0, trailInfl.x / max(uTrailDirtPlateau, 1.0e-3));
  return uTrailGain.x * plateau * isDirt + uTrailGain.y * trailInfl.y * isPebble;
}

// The top SPLAT_TOP layers, best first, weights normalised to 1. \`n\` says how
// many slots are real - the caller must not sample past it. Mirrors splatInto():
// the same passes over the table, the same floor, the same tie-break.
void splatTop(
    float slopeDeg,
    float heightM,
    float curvature,
    float moisture,
    float forest,
    // (core, edge) of the worn path here (lib/trail.glsl); vec2(0) = none
    vec2 trailInfl,
    out float layers[SPLAT_TOP],
    out float weights[SPLAT_TOP],
    out int n,
    // probe: the share of the best candidate that did NOT make the top SPLAT_TOP
    // (its score over the same sum). Where the (K+1)th overtakes the Kth the kept set
    // swaps and every normalised weight jumps - a hard edge in \`avg\` and in the
    // selector. This number is exactly what must be nonzero along such an edge and
    // continuous through the interior.
    out float fifth) {
  float score[SPLAT_LAYERS];
  float taken[SPLAT_LAYERS];
  float winner = 0.0;
  // The path's two rows ride up by uTrailGain x their influence (lib/trail.glsl):
  // dirt through the whole worn strip, pebbles in the margin only.
  for (int i = 0; i < SPLAT_LAYERS; i++) {
    taken[i] = 0.0;
    score[i] = splatScore(i, slopeDeg, heightM, curvature, moisture, forest);
    score[i] += trailScoreBoost(i, trailInfl);
    winner = max(winner, score[i]);
  }
  fifth = 0.0;
  if (winner <= 0.0) {
    layers[0] = 0.0; // nowhere fits: the default ground, never an empty blend
    weights[0] = 1.0;
    n = 1;
    return;
  }
  float floorS = winner * uSplatFloor;
  float sum = 0.0;
  n = 0;
  for (int pass = 0; pass < SPLAT_TOP; pass++) {
    int bi = -1;
    float bs = 0.0;
    for (int i = 0; i < SPLAT_LAYERS; i++) {
      if (taken[i] < 0.5 && score[i] >= floorS && score[i] > bs) {
        bs = score[i];
        bi = i;
      }
    }
    if (bi < 0) break;
    taken[bi] = 1.0;
    layers[n] = float(bi);
    weights[n] = bs;
    sum += bs;
    n++;
  }
  if (n == 0) {
    layers[0] = 0.0;
    weights[0] = 1.0;
    n = 1;
    return;
  }
  // the best layer left out (probe): the 5th score for SPLAT_TOP = 4
  float leftOut = 0.0;
  for (int i = 0; i < SPLAT_LAYERS; i++) {
    if (taken[i] < 0.5 && score[i] >= floorS) leftOut = max(leftOut, score[i]);
  }
  fifth = sum > 0.0 ? leftOut / sum : 0.0;
  for (int i = 0; i < n; i++) weights[i] /= sum;
}
`,Et=`/* lib/trail.glsl - the worn path's influence on the ground fragment
 * (docs/G13_HABITAT.md 4 H2).
 *
 * Purpose: answer "how far into the path is this fragment" as two 0..1 numbers,
 * so lib/splat.glsl can push the dirt and pebble rows of the material table
 * above the sward. The path is the SAME polyline the composition carries
 * (config/habitat/compositions/<name>.ts \`trail.path\`), handed over as segment
 * uniforms, so the CPU scatter (grass, forbs) and the GPU ground are answering
 * the same geometric question about the same path.
 *
 * Uniforms (plain, NOT in the GroundTables buffer - they are per-frame, not part
 * of the rule tables, and the WebGPU path does not read them yet):
 *   uTrailCount  how many entries of uTrailSeg are real. 0 = no path is loaded,
 *                which is the shipped world: the function returns vec2(0) and
 *                splat.glsl adds 0.0 to every score, bit for bit.
 *   uTrailSeg    one entry per segment: (ax, az, bx, bz), world metres on the XZ
 *                ground plane. TRAIL_MAX is the cap; a longer network in H6
 *                becomes a mask texture, not a longer loop.
 *   uTrailWidth  (half width of the walked strip, wobble amplitude, edge feather),
 *                metres. The caller passes the width wobble in (\`wobble\`, the
 *                ground's own \`ragged()\` noise at this fragment) so this file
 *                needs no noise of its own and stays includable before splat.glsl,
 *                where those uniforms live. The CPU readers (grass, forbs) wobble
 *                the same bound with core/rng.ts instead: both are deterministic,
 *                both stay inside wobbleM, and the two borders are feathered
 *                smoothsteps that differ by at most half the wobble - unseen at eye
 *                height, and cheaper than one noise in two languages.
 *   uTrailSlots  the splat-table ROW INDEX of the dirt and the pebble material
 *                (from config/materials.ts, same index the CPU bake uses).
 *   uTrailGain   the score bonus each gets at full influence, in rule-score
 *                units (the rows themselves score 0..1, so 2 is "wins outright").
 *
 * Invariants: no time input, no randomness - the same ground position gives the
 * same answer every frame, and the bays come from lib/hash.glsl on the path's own
 * continuous along-distance, not from a clock. Since R3 this file DOES hold one
 * noise (the border's bay) and the surface treatment's two; they are the shared
 * integer hash, never a sin hash at world scale. The CPU scatter still refuses the
 * sward with core/rng.ts noise and does not see \`bayM\`, so the GPU border now
 * wanders up to bayM metres outside the CPU band: that is the point - the sward
 * line grows into the dirt and the dirt bays into the sward, and the feather hides
 * the seam.
 * same answer every frame and on every machine. Outside half+edge the answer is
 * exactly 0, so a fragment far from the path costs one early return.
 * How to change safely: the reach (half + edge) must stay the largest thing any
 * reader asks about, and TRAIL_MAX must stay >= the longest polyline in any
 * composition - \`trail.test.ts\` asserts the config against it. */

#define TRAIL_MAX 28

uniform int uTrailCount;
uniform vec4 uTrailBox; // P3f: (minX,minZ,maxX,maxZ) of the path grown by the widest reach; zeroed = unset
uniform vec4 uTrailSeg[TRAIL_MAX];
/** the worn half width of each segment above, metres: the strip pinches along its length and a fork
 * tapers to 0, so the fragment asks the segment it fell in rather than one width for the whole
 * path. Filled from the same table the CPU scatter reads (world/habitat/trail.ts \`trailShapeOf\`),
 * which is why the dirt and the shortened sward narrow together. */
/** F0 (planner 06:10): the half width at EACH END of the segment, metres - the vertex table, not one number per segment. A capsule's radius at a
 * vertex is the vertex's own number whichever side you ask from, which is what makes the union continuous at a fork. */
uniform vec2 uTrailHalfAB[TRAIL_MAX];
/** F0: the score gap, in edge-influence units, by which a segment must clear the
 * runner-up to own the frame alone (config \`ownBand\`). */
uniform float uTrailOwnBand;
uniform float uTrailKillRampM; // F3h: metres of the kill's hard edge; 0 = the old coreKillFrac ramp
uniform vec3 uTrailGraze; // F3i: (min height share, graze width m, edge-wander period m)
uniform vec4 uTrailDamp; // F3j: (width m, min share, noise m, dark gain); width 0 = the old band
uniform vec3 uTrailWidth;
uniform vec2 uTrailSlots;
uniform vec2 uTrailGain;
/** R3c (planner 05:10): the share of the core influence that counts as FULLY
 * walked for the DIRT row (see trailScoreBoost in lib/splat.glsl). 1 whenever
 * nothing is armed, which is the ramp the shipped ground already uses. */
uniform float uTrailDirtPlateau;
/** R3c (planner 05:10): the albedo of bare soil. The ground's material blend is a baked splat table and the path is not in it, so every R3 term could
 * only shade the sward that already owned the strip; at 8 m that reads as grass. Across the plateau band the sward's colour is REPLACED by this, and
 * the R3 terms then modulate the soil, not the grass. Zero (unarmed) and \`core\` is 0 unarmed, so the shipped ground is untouched to the bit. */
uniform vec3 uTrailSoil;
// how hard uTrailSoil replaces the ground the material table picked; 1 = the old fill
uniform float uTrailSoilK;
/** R-F2 (planner 07:16): the composition's dirt TINT, applied HERE and nowhere else. It used to be swapped onto the SHARED dirt material row, and that
 * row paints every drainage line on the map, so in the lab every dirt texel in the whole field - most of them under the sward - went 2.9x orange.
 * Weighted by the trail's own edge it can only ever reach ground the path touches. (1,1,1) = 1. */
uniform vec4 uTrailDirtTint, uTrailScanTint; // R-F2 tint + P3k scan tread (slice+1, tile m, colour k, normal k); P3l scan look (desaturate, lift, far fade m, narrow half m)
/** R3d (planner 05:45, "the edge is a clean ribbon"): x = the share of the core
 * influence a noise may eat away in the OUTER band only, y = its scale in metres.
 * (0, .) unarmed, which is the clean border the shipped ground has. */
uniform vec3 uTrailStyle3;
/** F1 (planner 05:58, docs/R_REVISE_0600.md): the blade KILL, (coreKillFrac, edgeShortFrac). The density grids could never draw a 1 m path -
 * \`nearTile\` reads 0.375 m texels bilinearly and \`grassPatch\` answers once per PATCH CORNER - so a blade between texels kept growing on the walked
 * strip. This is the CPU twin \`trailGrassMul\` in world/habitat/trail.ts, asked per blade in the vertex shader. (0, 0) whenever nothing is armed,
 * and \`core\` is 0 armed nothing, so the answer is exactly 1 and the shipped sward is untouched to the bit. */
uniform vec2 uTrailGrass;

#include "lib/hash.glsl"

/** R3 (planner 03:18): the dirt of the worn path. The strip's LINE and width are the composition's
 * (lib/trail.glsl above); these two vec4s are its SURFACE, and both are (0,0,0,0) whenever no composition is
 * armed, which the look function turns into an early return - the shipped ground is bit for bit itself.
 * uTrailStyle centre lift, edge damp, mottle, rut (gains, 0..1) uTrailStyle2 grit, bay metres, along-path
 * wavelength m, rut offset (share of the half width, where each groove sits) */
uniform vec4 uTrailStyle;
uniform vec4 uTrailStyle2;



/** Where a ground point sits IN the path: (core, edge) as \`trailInfluenceAt\`, plus the along-path distance in metres (continuous across the whole
 * polyline, so a feature that fades along it does not restart at every vertex), the signed cross-path offset (so the trodden line and the two ruts know
 * which side they are on) and the half width the point was judged against. */
struct TrailFrame {
  float core;
  float edge;
  /** 0..1: how much ONE segment owns the frame here. Low means two or more segments are equally near - a join,
   * or the fork - so the tangent, the along-phase and the cross distance are all a blend of directions and
   * cannot be read as the path's own frame. The ruts are the only term that needs one; see \`trailDirtLook\`. */
  float ownSegment;

  float alongM;
  float crossM;
  float halfW;
};

/** Smooth value noise ALONG the path, -1..1, from the shared integer hash
 * (never a sin hash at world scale - lib/hash.glsl). \`u\` is in lattice units. */
float trailWave1(float u) {
  float a = floor(u);
  float t = smoothstep(0.0, 1.0, u - a);
  float v = mix(hash12(vec2(a, 0.0)), hash12(vec2(a + 1.0, 0.0)), t);
  return v + v - 1.0;
}

/** The OLD lattice, kept for ONE caller: the path's edge rag. F3c (planner 12:31) rejected the rotated+quintic noise on the EDGE - it cut a dark wedge
 * and left angular shards (u1 2x path crop). The rag decides where the dirt paint stops and must stay as gentle as the border the user accepted; the
 * CPU has no rag, so widening it alone re-opens the gap between the drawn border and the sward kill. */
float trailNoise2Edge(vec2 p) {
  vec2 a = floor(p);
  vec2 t = smoothstep(vec2(0.0), vec2(1.0), p - a);
  float v = mix(mix(hash12(a), hash12(a + vec2(1.0, 0.0)), t.x),
                mix(hash12(a + vec2(0.0, 1.0)), hash12(a + vec2(1.0, 1.0)), t.x), t.y);
  return v + v - 1.0;
}

/** Smooth value noise over the ground, -1..1, \`p\` in lattice units. F3b (planner
 * 12:12): ROTATED 21 deg with a QUINTIC cell fade - an axis-aligned lattice grows its
 * blobs along the world axes and read as soft SQUARES 0.5 m across. SURFACE terms only. */
float trailNoise2(vec2 p) {
  const mat2 rot = mat2(0.934, 0.358, -0.358, 0.934); // cos/sin of 21 degrees
  vec2 q = rot * p;
  vec2 a = floor(q);
  vec2 t = q - a;
  vec2 u = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
  float n00 = hash12(a);
  float n10 = hash12(a + vec2(1.0, 0.0));
  float n01 = hash12(a + vec2(0.0, 1.0));
  float n11 = hash12(a + vec2(1.0, 1.0));
  float v = mix(mix(n00, n10, u.x), mix(n01, n11, u.x), u.y);
  return v + v - 1.0;
}

#include "lib/trailBay.glsl"
#include "lib/trailGrain.glsl"
/** The local frame of the path at a ground point. The edge is NOT a clean offset curve: on top of the caller's \`wobble\` each BORDER wanders by
 * \`trailBay1\` (lib/trailBay.glsl: two incommensurate octaves, an amplitude that a slower noise turns up and down, a different lattice per bank), which
 * is what puts dirt bays into the sward and tufts into the dirt - and the CPU sward kill and forb gate answer the SAME function
 * (\`world/habitat/trailBay.ts\`), so the kill follows the drawn border instead of leaving join continuously; a metre away the nearer segment owns the
 * frame alone. Same trick as the near-head handoff, applied to a polyline. the sward line invades the dirt, as the refs show. */
TrailFrame trailFrameAt(vec2 xz, float wobble) {
  TrailFrame f;
  f.core = 0.0;
  f.edge = 0.0;
  f.ownSegment = 0.0;
  f.alongM = 0.0;
  f.crossM = 0.0;
  f.halfW = 0.0;
  if (uTrailCount <= 0) return f;
  // P3f (planner 01:45): the per-segment skip below, hoisted to the whole field. Outside
  // the grown box no segment can bite, so the loop, the bay and the noise never run.
  if (uTrailBox.z > uTrailBox.x && (xz.x < uTrailBox.x || xz.x > uTrailBox.z || xz.y < uTrailBox.y || xz.y > uTrailBox.w)) return f;
  float bestE = 0.0;
  float secondE = 0.0;
  float bestHalf = 1.0e-3;
  float bestAlong = 0.0;
  float bestCross = 0.0;
  float run = 0.0;
  for (int i = 0; i < TRAIL_MAX; i++) {
    if (i >= uTrailCount) break;
    vec2 a = uTrailSeg[i].xy;
    vec2 e = uTrailSeg[i].zw - a;
    float len = max(length(e), 1.0e-3);
    float l2 = dot(e, e);
    float t = l2 > 0.0 ? clamp(dot(xz - a, e) / l2, 0.0, 1.0) : 0.0;
    vec2 q = a + e * t;
    float d = distance(q, xz);
    float along = run + len * t;
    float h = mix(uTrailHalfAB[i].x, uTrailHalfAB[i].y, t) * (1.0 + uTrailWidth.y * wobble);
    // L1: past the widest possible border (bay <= 0.75 bayM) ci = ei = 0 exactly - skip the bay noise
    if (d >= max(h + abs(uTrailStyle2.y), 1.0e-3) + max(uTrailWidth.z, 0.0)) {
      run += len;
      continue;
    }
    // F3f step 3: the bay moves the RADIUS of the bank this point is on, never the axis,
    // so bank independence cannot drag the centre line, and trailBay.ts answers the same
    // number for the sward kill - the kill now follows the border it has to match.
    vec2 perp = vec2(-e.y, e.x) / len;
    float b = trailBay1(along, dot(xz - q, perp) >= 0.0 ? 1.0 : -1.0, uTrailStyle2.y, uTrailStyle2.z);
    // F3g (planner 13:51): a symmetric bay pinches as much as it widens and the strip read
    // ~40 % narrower at c1. Negative wander keeps only uTrailBayNarrowK of itself; both
    // sides meet at 0, so the border stays continuous. The CPU twin does the same.
    h += b * mix(uTrailBayNarrowK, 1.0, step(0.0, b));
    h = max(h, 1.0e-3);
    float ci = 1.0 - smoothstep(0.0, 1.0, d / h);
    float ei = 1.0 - smoothstep(0.0, 1.0, d / max(h + uTrailWidth.z, 1.0e-3));
    f.core = max(f.core, ci);
    f.edge = max(f.edge, ei);
    if (ei > bestE) {
      secondE = bestE;
      bestE = ei;
      bestHalf = h;
      bestAlong = along;
      bestCross = dot(xz - q, vec2(-e.y, e.x) / len);
    } else if (ei > secondE) {
      secondE = ei;
    }
    run += len;
  }
  f.alongM = bestAlong;
  f.crossM = bestCross;
  f.halfW = bestHalf;
  f.ownSegment = smoothstep(0.0, max(uTrailOwnBand, 1.0e-3), bestE - secondE);
  return f;
}

/** F3h (planner 14:25): the sward kill is a HARD edge at the border the ground draws. The old
 * kill ramped across the whole outer half of the strip, so every metre the bay added to the
 * border added half a metre of PART-killed sward standing inside the dirt - at c1 that cost 30
 * % of the visible strip and shaded the border (the dark lobes). \`1 - smoothstep(halfB - rampM, halfB, d)\`: full height up to halfB - rampM, gone at halfB. \`trail.ts trailKillMul\` is the CPU twin; edit the two together. */
float trailKillMul(float dM, float halfB, float rampM) {
  return 1.0 - smoothstep(halfB - rampM, halfB, dM);
}

/** F3i (planner 14:53): outside the border the sward is GRAZED, not cut - minFrac of its
 * height at the border, full height at halfB + widthM, and widthM wanders along the path
 * so the short band is not a constant-width ribbon. \`trail.ts trailGrazeMul\` is the twin. */
float trailGrazeMul(float dM, float halfB, float widthM, float minFrac) {
  return mix(minFrac, 1.0, smoothstep(halfB, halfB + max(widthM, 1.0e-3), dM));
}

/** F1: how tall a blade may stand on this ground, 0..1. Same arithmetic as the CPU
 * \`trailGrassMul\`: inside \`coreKillFrac\` of the core the sward is GONE (the walked strip is
 * bare ground, not short grass), and the surviving margin is shortened toward \`edgeShortFrac\`,
 * so the border is a ramp and not a wall. \`wobble\` is the caller's own width noise; the blades pass 0.5 (no wobble) so the kill boundary is exactly the width the probe measures. Unarmed: \`core\` and \`edge\` are 0 and \`coreKillFrac\` is 0, which is 1 by the first branch - an identity. */
float trailBladeMul(vec2 xz, float wobble) {
  if (uTrailCount <= 0) return 1.0;
  TrailFrame f = trailFrameAt(xz, wobble);
  // F3i FIX (planner 15:19): outside every capsule the frame still answers crossM 0 and a
  // default half, so the kill read \`on the axis\` and the graze put minFrac of the height on
  // every blade in the field. No influence at all = the sward stands as it was.
  if (f.core <= 0.0 && f.edge <= 0.0) return 1.0;
  float marginMul = 1.0 - (1.0 - uTrailGrass.y) * f.edge;
  if (uTrailKillRampM > 0.0) {
    // The blade wants the KEEP (how tall it may stand), which is 1 - kill, times the F3i
    // graze: the band outside the border stands short, and its width wanders along the path.
    float gw = uTrailGraze.y * (0.5 + 0.5 * trailWave1(f.alongM / max(uTrailGraze.z, 1.0e-3)));
    float keep = 1.0 - trailKillMul(abs(f.crossM), f.halfW, uTrailKillRampM);
    return keep * trailGrazeMul(abs(f.crossM), f.halfW, gw, uTrailGraze.x) * marginMul;
  }
  float zeroCore = uTrailGrass.x <= 0.0 ? 1.0 - f.core : clamp((uTrailGrass.x - f.core) / uTrailGrass.x, 0.0, 1.0);
  return zeroCore * marginMul;
}

/** F3 (planner 11:52): speckle for grit and pebbles. The old term was an AXIS-ALIGNED lattice
 * (\`hash12(floor(xz / cell))\`) thresholded at 0.5 - a square checker the size of its cell,
 * plain at the standing cam. Rotated 33 deg, one JITTERED round speck per cell, plus a second octave at 2.7x to break the period. Output 0..1, speck-centres near 1. */
float trailSpeck(vec2 xz, float cellM) {
  const mat2 rot = mat2(0.837, 0.547, -0.547, 0.837); // cos/sin of 33 degrees
  vec2 p = rot * (xz / max(cellM, 1.0e-3));
  vec2 c = floor(p);
  vec2 j = vec2(hash12(c + 11.3), hash12(c + 4.1));
  float spot = 1.0 - smoothstep(0.12, 0.46, length(p - c - 0.5 + 0.5 * (j - 0.5)));
  return clamp(spot + 0.5 * trailNoise2(rot * p * 2.7), 0.0, 1.0);
}

/** The dirt's own surface (R3). Everything is a modulation of the colour the splat table already produced, so the path keeps its colour FAMILY - the
 * user's rule - and only varies around it: a lighter, drier trodden line down the middle, a darker and greyer damper edge, 0.5 m compaction mottling,
 * two faint grooves worn along the walking direction, and grit catching the light. */
/** The strip's PROCEDURAL detail: the compaction grain, the grit specks, the pebbles.
 * P2a-R (the memory rule: no procedural noise stacks on top of a scanned surface): each
 * term sits behind its own gain, so a composition that takes them out - the scanned
 * slices under the strip carry the surface now - does not pay for them at all. A uniform
 * branch is one test for the whole draw, and at gain 0 the maths was already an identity,
 * so guarding a term changes no pixel that the zero did not already produce. */
vec3 trailProceduralDetail(vec3 col, vec2 xz, float edge, float outer, inout vec3 nrm) {
  if (uTrailStyle.z > 0.0) {
    /* F3b: two octaves an irrational ratio apart, so the lattice has no period the eye
     * can find (lib/trailGrain.glsl). */
    col *= 1.0 + uTrailStyle.z * trailGrain(xz) * edge;
  }
  if (uTrailStyle2.x > 0.0) {
    /* jittered round specks on a rotated lattice (trailSpeck), at the config's cell */
    float gr = trailSpeck(xz, uTrailStyle3.z);
    col = mix(col, min(col + col, vec3(1.0)), uTrailStyle2.x * smoothstep(0.45, 1.0, gr) * edge);
  }
  if (uTrailStyle4.x + uTrailStyle4.z + uTrailPebble.x + uTrailPebble.y > 0.0) {
    col = trailDampPebbles(col, xz, edge, smoothstep(0.3, 0.9, outer), nrm);
  }
  return col;
}
vec3 trailDirtLook(vec3 col, vec2 xz, TrailFrame f, float viewZ, inout vec3 nrm) {
  if (uTrailStyle.x + uTrailStyle.y + uTrailStyle.z + uTrailStyle.w <= 0.0) return col;
  if (f.halfW <= 0.0) return col;
  /** R3c: the strip's own ground. \`core\` saturates on the axis only, so the plateau says how far from the axis a point still counts as fully walked -
   * the same number the CPU splat and the sward kill use, so dirt, bare ground and the shortened sward are one strip and one width. */
  /** R3d: the invasion is scaled by \`outer\`, so on the trodden line nothing moves " and only the border breaks up - tufts into the dirt, dirt bays out. */
  /* F3l (planner 15:47): ONE border - armed, the dirt painted IS the kill curve; the old ramp died short of halfW, the 30 px gap F3k measured. */
  float border = uTrailKillRampM > 0.0
    ? 1.0 - smoothstep(f.halfW - uTrailKillRampM, f.halfW, abs(f.crossM))
    : f.core;
  float outer = 1.0 - border;
  float rag = uTrailStyle3.x * outer * trailNoise2Edge(xz / max(uTrailStyle3.y, 1.0e-3));
  float walked = min(1.0, (border - rag) / max(uTrailDirtPlateau, 1.0e-3));
  /* F3 (planner 11:52) TESTED the tint (uTrailSoil near 1, the pack's dirt row left
   * to carry the strip) and it drew the path DARK GREEN at c1 - see the pair in
   * bench/review - so the soil colour stays a replace; the pack still gives grain,
   * normal and roughness under it, plus the grit, damp and pebble terms below. */
  /* P2a-R: \`uTrailSoilK\` is how hard that colour replaces the ground the material table
   * already picked. At 1 it is the flat fill the strip always was; below 1 the scanned
   * tread under it (lib/../ground/groundLayers.glsl \`groundSlice\`, uMatTrailScan) keeps
   * its grit and stones, which is the only reason the strip has a surface at all. */
  col = mix(col, uTrailSoil, smoothstep(0.0, 1.0, walked) * uTrailSoilK) * (1.0 - smoothstep(uTrailScanTint.z, uTrailScanTint.z + uTrailScanTint.z * 0.5, viewZ));
  /* the trodden line: cubed so it is a LINE, not the whole strip */
  float centre = f.core * f.core * f.core;
  col = mix(col, min(col + col, vec3(1.0)), uTrailStyle.x * centre);
#ifdef HABITAT_TRAIL
/** R-F2d (planner 08:02, BISECTED at u2, not guessed): the composition's warm earth rides the TRODDEN LINE only - \`centre\`, the same core-cubed
 * term the trodden line itself uses - and never the influence field. In the lab the trail's field is lit across the plot, so any weight built on
 * \`f.edge\` (F2c) or on \`walked\` paints the sward orange: measured in the crop between the tufts, term on 13.8% orange pixels, the whole of
 * trailDirtLook killed 0.0%, the rock skirt killed 13.8% - the skirt was never it. Compiled out unarmed: a branch alone moves the live reference. */
  col *= mix(vec3(1.0), uTrailDirtTint.xyz, centre * centre * centre);
#endif
  /* the edge: half desaturated, then darkened - damp earth loses its warmth. F3j (planner
   * 15:32): the band is measured from the DRAWN border, a fixed metre width, inside the dirt
   * only, and BROKEN by noise so it is not an even ribbon. The old \`f.edge - f.core\` grew
   * with the bay-armed half, so the dark bit into the strip in evenly spaced fingers near the
   * post. HUE is frozen (docs/R1_GRASS.md): width and brightness only, and the gain is half
   * the old one. widthM 0 = the old term, which is what the live page uses. */
  float inner = f.halfW - abs(f.crossM);
  float edgeBand = uTrailDamp.x > 0.0
    ? (1.0 - smoothstep(0.0, uTrailDamp.x, inner)) * step(0.0, inner)
      * mix(uTrailDamp.y, 1.0, 0.5 + 0.5 * trailNoise2(xz / max(uTrailDamp.z, 1.0e-3)))
    : clamp(f.edge - f.core, 0.0, 1.0);
  float edgeGain = uTrailDamp.x > 0.0 ? uTrailDamp.w : uTrailStyle.y;
  if (edgeGain > 0.0) // P3j item 4: gain 0 = the border is not painted dark (trail-only mode arms it 0)
    col = mix(col, mix(col, vec3(dot(col, vec3(0.5))), 0.5) * (1.0 - edgeGain), edgeBand);
  /* compaction patches at the ref's 0.5 m scale, the grit and the pebbles: all of it
   * procedural, so all of it sits behind a gain (see trailProceduralDetail). */
  col = trailProceduralDetail(col, xz, f.edge, outer, nrm);
  /* the ruts: two grooves at +-\`rutOffset\` of the half width from the line - so
   * they pinch in where the path narrows - fading in and out along it */
  float band = abs(f.crossM) / f.halfW;
  float rut = 1.0 - smoothstep(0.0, 0.5, abs(band - uTrailStyle2.w));
  rut *= 0.5 + 0.5 * trailWave1(f.alongM / max(uTrailStyle2.z, 1.0e-3));
  /** R3b (planner 04:38, "a V of hard shading lines across the path near the post"). The ruts are the ONE term
   * here that needs the path's TANGENT, and a tangent does not exist where several segments are equally near:
   * the first fix blended the frame across joins, which removed the hard step but drew a FAN of dark wedges
   * with its apex exactly on the chain vertex the standing cam looks at (-1813.75, -4040.44) - a blended cross
   * distance is not a distance from the axis, so \`band\` sat on the rut offset in every direction. A rut that
   * cannot tell which way the path runs must not draw one, so the grooves fade out over the competition zone
   * and the continuous core and edge carry joins and the fork alone. \`ownSegment\` is that zone, measured, not
   * guessed. */
  rut *= f.ownSegment;
  col *= 1.0 - uTrailStyle.w * rut * f.core;
  trailCoreBump(xz, border, viewZ, nrm); // the tread's relief, lit; 0 unarmed
  return col;
}

/** (core, edge): 1 on the walked centre falling to 0 at the strip border, and
 * 1 anywhere on or beside the path falling to 0 past the feather. R3: this is
 * \`trailFrameAt\` seen from the material table's side, so the dirt the splat rows
 * win and the dirt the surface treatment paints are ONE shape - and both wander
 * with the bays, which is what breaks the clean offset curve. */
/** L1 (the lab lag): the terrain pixel asked for the SAME frame three times
 * (groundRules, trailDirtLook, labSoftenFinal), each with the same \`ragged\` wobble - three
 * segment loops and three ragged noises per pixel. terrain.frag.glsl main() now computes
 * the frame ONCE into gTrail and sets gTrailSet; the callers read it. The grass vertex shader
 * never sets it, so it keeps calling trailFrameAt itself. Same function of the same inputs:
 * pixel-identical. */
TrailFrame gTrail;
bool gTrailSet = false;

vec2 trailInfluenceOf(TrailFrame f) {
  float core = uTrailKillRampM > 0.0
    ? 1.0 - smoothstep(f.halfW - uTrailKillRampM, f.halfW, abs(f.crossM))
    : f.core;
  return vec2(core, f.edge);
}

vec2 trailInfluenceAt(vec2 xz, float wobble) {
  /* F3l: armed, the CORE channel IS the drawn border, so the dirt row's score (splat.glsl
   * \`trailScoreBoost\`), the paint and the blade kill answer ONE curve at one half width. */
  return trailInfluenceOf(trailFrameAt(xz, wobble));
}
`,Dt=`// trailBay.glsl - how far the path's border sits out on ONE bank, at one along-distance.
//
// Twin of \`world/habitat/trailBay.ts\`, which the CPU sward kill and the forb gate answer
// from (planner 13:32, F3f). Before this the border was GPU-only: the kill followed the
// smooth half width, so wherever the drawn border left that corridor the strip painted
// dirt onto standing grass - the green wedge inside the path the user keeps rejecting.
// One formula, two languages, the same config numbers; \`trailBay.test.ts\` pins the
// agreement at 100 sample points against a transcription of THIS file.
//
// The old term was \`bayM * trailWave1(along / wavelength)\`: one lattice scale at one
// amplitude, so the scallop arrived at an even spacing down the path and both banks read
// the same value - the copy-paste pattern the user saw at the c1 3x crop. Here the two
// octaves' lattice scales are incommensurate (they share no period) and a slower noise
// decides how far each stretch may wander, so some stretches run straight and others bay
// out. \`side\` shifts the lattice, which makes the two banks separate noise.
//
// Invariants: output in -1..1; the AXIS never moves - the caller adds this to the RADIUS
// of the bank the point is on, so bank independence cannot drag the centre line out of
// the corridor the shape describes, which is what made wedges before.
// F3g (planner 13:51): the INWARD half is scaled by uTrailBayNarrowK, because a
// symmetric bay pinches the path as much as it widens the sward side.
// How to change safely: edit this file, trailBay.ts and the test in one commit.
uniform vec4 uTrailStyle5; // (bank seed m, octave-2 ratio, amp-scale m, amp floor share)
uniform float uTrailBayNarrowK; // F3g: the share of the INWARD wander the border keeps

float trailBay1(float alongM, float side, float bayM, float wavelengthM) {
  float a = (alongM + side * uTrailStyle5.x) / max(wavelengthM, 1.0e-3);
  float n = trailWave1(a) + 0.5 * trailWave1(a * uTrailStyle5.y);
  float amp = uTrailStyle5.w + (1.0 - uTrailStyle5.w)
            * (0.5 + 0.5 * trailWave1(alongM / max(uTrailStyle5.z, 1.0e-3)));
  return bayM * n * amp * 0.5;
}
`,Ot=`/* trailBump.glsl - the worn strip's own SURFACE DETAIL: the lit relief of the
 * trodden ground, and the pebbles that ride it. Split out of lib/trail.glsl because
 * a chunk is one concept and trail.glsl is the path's SHAPE (where the strip is, how
 * wide, who gets killed by it); this file is what the tread is MADE of.
 *
 * Inputs: \`uTrailBump\` (bump height m, feature size m, fade-in m, fade-out m),
 * \`uTrailBumpK\` (a URL multiplier on the bump height, for variant shots), and the
 * trail's own value noise and speck field, declared here as prototypes so this chunk
 * can be included before lib/trail.glsl, which defines them.
 * Outputs: \`trailCoreBump\` tips a ground normal, \`trailDampPebbles\` tints and shades
 * a colour and may tip the same normal. Both are inert when their uniforms are 0,
 * which is every composition but an armed one - so the live field is untouched.
 *
 * Why the relief is a smooth value noise and not the pebble speck field: a finite
 * difference of \`trailSpeck\` straddles a rotated CELL boundary, whose value jumps,
 * and that jump drew hard dark diagonals across the tread. A smooth field has a
 * slope at every step, so no step size can produce a discontinuity.
 *
 * How to change safely: keep the uniforms zero-by-default, keep the early return
 * first in both functions, and re-shoot the lab plot plate - the live plate must not
 * move by a byte.
 */
uniform vec4 uTrailBump;
uniform float uTrailBumpK;

/* F3 (planner 11:52): damp patches and pebbles, both from LOW-frequency noise, so
 * the strip stops being one clean ribbon: (damp gain, damp metres, pebble gain,
 * pebble metres). All zero with no composition armed, like the other style vecs. */
uniform vec4 uTrailStyle4;
/* F3b (planner 12:12): the pebbles as BODIES, not tint: (stone darkening, normal
 * bump). Both 0 unarmed, like every other trail style number. */
uniform vec2 uTrailPebble;


float trailNoise2(vec2 p);
float trailSpeck(vec2 xz, float cellM);

/** F3: the two things that stop the strip reading as one clean ribbon. Damp
 * patches come from a LOW-frequency noise - wet earth loses warmth and brightness wherever the
 * ground holds water, not only along the edge band, so the term rides the whole strip plus a little of the ground beside it. Pebbles are the same speck as the grit at a coarser cell, strongest in the margin where the worn line gives out and in small random patches over the strip. Both are 0 with no composition armed. */
vec3 trailDampPebbles(vec3 col, vec2 xz, float edge, float margin, inout vec3 nrm) {
  float dp = smoothstep(0.52, 0.9, trailNoise2(xz / max(uTrailStyle4.y, 1.0e-3)));
  vec3 wet = mix(col, vec3(dot(col, vec3(0.5))), 0.6) * 0.7;
  col = mix(col, wet, uTrailStyle4.x * dp * (0.35 + 0.65 * edge));
  float pb = trailSpeck(xz, uTrailStyle4.w);
  float spots = smoothstep(0.55, 0.8, trailNoise2(xz / max(uTrailStyle4.w * 7.0, 1.0e-3)));
  /* F3f step 1: (1 - edge) keeps stones OUT of the border band. The
   * margin carries them; the line between dirt and sward stays paint-free, so nothing
   * angular can stand on the border the user is judging. */
  float peb = clamp(uTrailStyle4.z * pb * (margin + spots * edge) * (1.0 - edge), 0.0, 1.0);
  /* F3b: a stone is not a stain - dark grey body (uTrailPebble.x) with the far edge
   * catching the light, which is what survives at 4-8 m. */
  float stone = smoothstep(0.5, 0.85, pb);
  float rim = clamp(pb - 0.32, 0.0, 1.0) * (1.0 - stone);
  col = mix(col, vec3(dot(col, vec3(0.5))) * uTrailPebble.x, stone * peb);
  col = mix(col, min(col + col, vec3(1.0)), rim * peb * uTrailStyle4.z);
  float e = 0.08; // metres, the step the gradient is measured over
  vec2 g = vec2(trailSpeck(xz + vec2(e, 0.0), uTrailStyle4.w),
                trailSpeck(xz + vec2(0.0, e), uTrailStyle4.w)) - pb;
  /** F3c: the bump is for the SHOULDER only. Tipping the normals of the flat trodden core made them catch the green bounce off the
   * sward - the core of the path measured 10.9 % green pixels against 2.7 % before, which is the same green-floor-on-the-dirt complaint in a new place.
   * Stones in the margin still shade; the walked line keeps its clean dirt normal. */
  /* F3f step 1: DROPPED by measurement (uTrailPebble.y = 0 in config). The gradient is
   * a finite difference of the speck field, and a 0.08 m step crossing a rotated cell
   * boundary JUMPS - that jump is the hard straight dark diagonal and the angular shards
   * saw at the u1 2x crop. A bump needs a mask smooth where it is taken. */
  nrm = normalize(nrm - vec3(g.x, 0.0, g.y) * (uTrailPebble.y * peb * margin) / e);
  return col;
}

/* P2a: the two-octave bump HEIGHT of the strip at a ground point, metres-ish and
 * unitless (only its slope is used). \`trailNoise2\` is a value noise with quintic
 * interpolation and a 21 degree rotation: smooth EVERYWHERE, which is the whole
 * point - F3f step 1 had to drop the pebble bump because \`trailSpeck\` is a rotated
 * CELL lattice whose value jumps across a boundary, and the finite difference
 * straddling that jump drew hard dark diagonals. A smooth field has a slope at every
 * step, so no step size can produce a discontinuity. */
float trailBumpH(vec2 xz, float s) {
  return trailNoise2(xz / max(s, 1.0e-3)) * 0.65
       + trailNoise2(xz / max(s * 0.37, 1.0e-3) + 17.0) * 0.35;
}

/** P2a: tip the ground normal by the strip's own relief. \`cover\` is the dirt's own
 * border, so the bump ends where the dirt ends and never tips the ground under a
 * blade. \`viewZ\` is metres of view depth (positive, the same number the ground
 * tables use): the relief fades out past \`uTrailBump.z..w\` because a 2 cm stone is
 * under a pixel by 10 m, where it would only shimmer. Unarmed (gain 0) this returns
 * before touching \`nrm\`, which is the shipped behaviour. */
void trailCoreBump(vec2 xz, float cover, float viewZ, inout vec3 nrm) {
  float gain = uTrailBump.x * uTrailBumpK;
  if (gain <= 0.0 || cover <= 0.0) return;
  float s = max(uTrailBump.y, 1.0e-3);
  /* the step the slope is measured over: a tenth of the feature, so the slope is the
   * feature's own and not the noise lattice's. */
  float e = s * 0.1;
  float h = trailBumpH(xz, s);
  vec2 g = vec2(trailBumpH(xz + vec2(e, 0.0), s), trailBumpH(xz + vec2(0.0, e), s)) - h;
  float fade = 1.0 - smoothstep(uTrailBump.z, max(uTrailBump.w, uTrailBump.z + 1.0e-3), viewZ);
  nrm = normalize(nrm - vec3(g.x, 0.0, g.y) * (gain * cover * fade) / e);
}

`,kt=`/** lib/trailGrain.glsl - the worn path's speck, hex-tiled.
 *
 * Purpose: give the strip's dirt a grain that has NO visible period. The old term was one value
 * noise at one 0.5 m cell plus a 0.213 m octave: a lattice, and at the standing cam the eye finds
 * its period - the user's "copy paste". Three copies of the SAME octave, rotated and offset and
 * blended by weights hashed from a much slower cell, share no period (hex triplanar, in 2D).
 *
 * Inputs: \`xz\` in world metres on the ground plane. Uniforms below, all zero when no composition
 * arms them, which returns the old single-lattice line verbatim - the shipped world is unchanged.
 *
 * Invariants: brightness and pattern only, never hue (docs/R1_GRASS.md); the blend is a weighted
 * MEAN of three copies of ONE expression, so its range and its mean match the lattice it replaces
 * (measured: mean dirt RGB moved +1.1 / +1.7 / +2.6 % at the c1 width crop, bar 3 %). The weights
 * come from a different lattice than the value they weight, so they cannot bias it. Depends on
 * lib/hash.glsl (hash12) and lib/trail.glsl's trailNoise2 - include AFTER both.
 *
 * How to change safely: keep the three copies the same octave (a different octave per copy moves
 * the strip's mean colour, which is the user's frozen line); keep the unarmed branch identical. */

/** Hex tiling: cell m, rotation per copy rad, offset m, then the slow tone's gain - which is also
 * the arm switch (0 = the old single lattice) - and the metres that tone wanders over. */
uniform vec4 uTrailGrain;
uniform float uTrailGrainTone;

/** The strip's speck: the 0.5 m cell plus the 0.213 m grit the old \`comp\` term used, the second in
 * the first's period space. ONE expression, so every hex copy keeps its range and its mean. */
float trailGrainOct(vec2 p) {
  return trailNoise2(p) + 0.55 * trailNoise2(p * (0.5 / 0.213));
}

/** The grain at one ground point: three rotated, offset copies blended by weights hashed from a
 * SLOW cell (a different lattice from the value they weight, so no correlation, no bias), then a
 * slow tone that moves brightness over metres so stretches differ without any new colour. */
float trailGrain(vec2 xz) {
  if (uTrailGrain.w <= 0.0) return trailGrainOct(xz / 0.5);
  float cell = max(uTrailGrain.x, 1.0e-3);
  float c = cos(uTrailGrain.y);
  float sn = sin(uTrailGrain.y);
  vec2 q = xz / cell;
  vec2 o = vec2(uTrailGrain.z / cell);
  vec2 r1 = vec2(c * q.x - sn * q.y, sn * q.x + c * q.y) + o;
  vec2 r2 = vec2(c * q.x + sn * q.y, -sn * q.x + c * q.y) - o;
  vec2 cl = floor(xz / max(uTrailGrainTone, 1.0e-3));
  vec3 w = vec3(hash12(cl), hash12(vec2(c * cl.x - sn * cl.y, sn * cl.x + c * cl.y) + o),
                hash12(vec2(c * cl.x + sn * cl.y, -sn * cl.x + c * cl.y) - o));
  float t = max(w.x + w.y + w.z, 1.0e-3);
  float g = (w.x * trailGrainOct(q) + w.y * trailGrainOct(r1) + w.z * trailGrainOct(r2)) / t;
  return g + uTrailGrain.w * trailNoise2(xz / max(uTrailGrainTone, 1.0e-3));
}
`,At=`/* lib/vegFrag.glsl - the one fragment preamble for every plant and scanned
 * stone: grass, forb, bush, tree, rock.

 * Pulls in the shared chunks every vegetation fragment needs (lighting,
 * aerial perspective, sky/cloud sampling, wetness, the dissolve dither, the
 * mip-aware cutout rule) plus the sky rig (lib/vegLight.glsl), and declares
 * the varyings the vertex side produces (lib/vegVert.glsl). A material adds
 * only its own extras (atlas/leaf samplers, vPart, vStraw, ...).
 * Inputs: the material's uniforms; the vertex shader must declare MATCHING
 * varyings (unused ones are stripped by the linker, so the vert may omit
 * what the frag never reads).
 * Invariants:
 *   - include order: this file may only use what it includes itself; a
 *     consumer must not re-declare any name from it;
 *   - the varying list is ordered by role, NOT to textually match a vert or
 *     frag list - the linker, not the text, is the contract;
 *   - cutout/dither are included even where unused (forb, grass): a function
 *     nothing calls costs nothing after compilation.
 * How to change safely: a new shared uniform/varying lands HERE and in every
 *   veg material + vert at once; the golden cams are the regression net. */
#ifndef STRAND_VEFRAG_GLSL
#define STRAND_VEFRAG_GLSL
#include "lib/lighting.glsl"
#include "lib/fog.glsl"
#include "lib/sky.glsl"
#include "lib/clouds.glsl"
#include "lib/rain.glsl"
#include "lib/dither.glsl"
#include "lib/cutout.glsl"
#include "lib/vegLight.glsl"

varying vec3 vWorld;
varying vec3 vNormal;
varying float vViewZ; // camera depth: the fog's path length
varying float vKeep; // the dissolve gate (dithered)
varying vec2 vUv;
varying float vTint; // the macro brightness swing, shared with the ground
varying float vDry; // straw share, capped by uDryMix
#endif

#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW)
// CP1.6: the plants sit in the sun's shadow (the stones cast, and since CP1.6 so do the flowers).
// AFTER the includes above because lib/shadow.glsl reads uKeyDir, which lib/lighting.glsl declares.
#include "lib/shadow.glsl"
#endif

/** The key light with the sun's shadow folded in (CP1.6). One call site per plant program:
 * forb.frag, the four forbHead*.frag and scatter.frag all build their key the same way, so
 * the lookup lives here rather than five times over. A plant's leaves and petals face every
 * way, so the bias slide follows +Y - the stable normal - not the per-fragment one. Identity
 * on a live URL and under \`?rk=shadow\`, so nothing of it reaches a shipped program. */
vec3 vegShadowKey(vec3 key, vec3 world) {
// \`?rk=vegshadow\` is the cost arm for the vegetation receive (CP1.6).
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW) && !defined(KILL_REAL_VEGSHADOW)
  return key * sunShadowAt(world, vec3(0.0, 1.0, 0.0), -(viewMatrix * vec4(world, 1.0)).z, SHADOW_VEG_PCF);
#else
  return key;
#endif
}
`,N=`/* lib/vegLight.glsl - the shared sky rig for every plant and scanned stone:
 * grass, forb, bush, tree, rock.

 * Owns the eleven rig uniforms (astronomical sun, key light, sky/ground
 * bounce, the fog triple, time and wind) and the two terms every vegetation
 * fragment used to repeat verbatim: the cloud-shadowed key (vegKeyLight) and
 * the aerial perspective (vegAtmosphere -> lib/atmosFog.glsl).
 * Inputs: the material's uniforms, a world position in metres, camera-space
 * depth. Outputs: key radiance (linear), fogged radiance (linear).
 * Invariants:
 *   - the uniform set here is EXACTLY what every vegetation material sets:
 *     render/materials/shaderUniforms.test.ts fails the build if a shader
 *     reads a uniform its material does not set;
 *   - terrain.frag and water.frag declare the same rig themselves and do NOT
 *     include this chunk; their fog goes through lib/atmosFog.glsl with
 *     parameters, so no uniform is ever declared twice per unit.
 * How to change safely: a new uniform lands HERE and in every vegetation
 *   material (tree/bush/forb/grass/scatter plus the impostor variants) in the
 *   same commit; the golden cams are the regression net. */
#ifndef STRAND_VEGLIGHT_GLSL
#define STRAND_VEGLIGHT_GLSL
#include "lib/atmosFog.glsl"

/* The rig, in the order the two helpers below use it. terrain.frag and
 * water.frag declare the same names for their own pipelines; the names, not
 * a copied run of lines, are the shared contract. */
uniform vec3 uKeyColor; // the light the plant is shaded by (sun, or moon at night)
uniform vec3 uKeyDir;
uniform vec3 uSunDir; // astronomical sun: what the sky (and so the fog) is lit by
uniform float uTime; // seconds since boot: the cloud drift term
uniform vec2 uWindDir; // unit XZ heading, the same one the cloud sheet drifts on
uniform float uWindSpeed; // m/s
uniform float uFogDensity;
uniform float uFogBank; // extra 1/m inside the low bank (cloudSystem)
uniform vec2 uFogHeight; // (baseY m, e-folding height m): the altitude term
uniform vec3 uSkyColor; // hemisphere ambient: sky half
uniform vec3 uGroundColor; // hemisphere ambient: bounce half
/** The key light at one world XZ: the key dimmed by the cloud sheet. */
vec3 vegKeyLight(vec2 xz) {
  return uKeyColor * (1.0 - cloudShadowAt(xz, uSunDir, uWindDir * uWindSpeed, uTime));
}

#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW)
#include "lib/shadow.glsl"
#endif
/** The key at a surface point: cloud sheet, then (real mode) the cascade shadow. Identical
 * to vegKeyLight(world.xz) when REAL_SHADOW is absent, so live programs do not change.
 * \`n\` is the GEOMETRIC normal (the bias follows the surface, not its detail bumps) and
 * \`viewZ\` the positive camera depth, which is what picks the cascade. A fragment that has no
 * world position to offer - a screen-space effect - keeps calling vegKeyLight. */
vec3 vegKeyAt(vec3 world, vec3 n, float viewZ) {
  vec3 key = vegKeyLight(world.xz);
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW)
  key *= sunShadowAt(world, n, viewZ);
#endif
  return key;
}

/** Aerial perspective with the rig uniforms bound in. */
#ifdef HZ_RULE
varying float vHaze; // lib/horizonRule.glsl: how far into its leave this instance is
#endif
vec3 vegAtmosphere(vec3 lit, vec3 world, float viewZ) {
#ifdef HZ_RULE
  viewZ *= 1.0 + HZ_HAZE * vHaze; // the horizon rule: haze first, as if farther away
#endif
  vec2 wind = uWindDir * uWindSpeed;
  float fogD;
  return atmosFog(lit, world, viewZ, fogD, uSunDir, wind, uTime, uFogHeight, uFogDensity, uFogBank);
}
#endif
`,jt=`/* lib/vegPlace.glsl - the shared instance transform for scattered props:
 * rock, shrub, tree (the impostor billboards build their own quad).

 * Scale, then yaw about the model's own up (aRotTilt.xy = cos/sin), then the
 * world-space downhill lean: p += t x p tips the whole prop toward the
 * downhill direction the CPU stored, pivoting on the root (the rock rule).
 * Inputs: model-space position/normal, the instance scale, aRotTilt.
 * Outputs: p, n in planted model space; the world translation (cutsBlend
 * base + p) is the caller's, because each material places its own extras.
 * Invariants: the ORDER is yaw-then-lean - the other order swings the lean
 *   sideways with the spin and points boulders uphill. The lean is a
 *   first-order tip, correct to ~1e-3 at TILT_MAX_DEG = 8 deg; do not raise
 *   the tilt past ~15 deg without switching to a real rotation matrix.
 * How to change safely: rock/shrub/tree share this transform; the golden
 *   cams (tools/golden.mjs) are the regression net. */
#ifndef STRAND_VEGPLACE_GLSL
#define STRAND_VEGPLACE_GLSL
attribute vec4 aRotTilt; // (cos, sin of the yaw, tilt.x, tilt.z) per instance

void vegPlace(vec3 pos, vec3 nrm, float scale, out vec3 p, out vec3 n) {
  p = pos * scale;
  vec2 cs = aRotTilt.xy;
  p.xz = vec2(cs.x * p.x - cs.y * p.z, cs.y * p.x + cs.x * p.z);
  n = normalize(nrm);
  n.xz = vec2(cs.x * n.x - cs.y * n.z, cs.y * n.x + cs.x * n.z);
  vec3 t = vec3(aRotTilt.z, 0.0, aRotTilt.w);
  p += cross(t, p);
  n += cross(t, n);
}
#endif
`,Mt=`/* lib/vegReveal.glsl - the arrival fade for streamed instances (rock, shrub,
 * tree, palm - everything on the shared cell stream; the grass has its own rig).
 *
 * Why: a cell stream rebuilds only every \`rebuildDistM\` metres, and its instance
 * cap and LOD bands shift as the camera moves, so a cell can become drawable
 * while it is ALREADY close - standing still and then walking, a bush row simply
 * appears at full strength in one frame (seam_gate measured the region-step of
 * that pop at 3.6). The stream stamps I_BIRTH (the uTime second the cell landed)
 * into the instance record; this ramps the keep gate from it, so a late arrival
 * dithers in over \`uRevealS\` instead of popping.
 *
 * Inputs: aBirth (instance attribute, uTime seconds), uTime, uRevealS.
 * Output: vegReveal() - 1 solid, 0 not yet.
 * Invariants:
 *   - this chunk OWNS the \`uTime\` declaration for every vertex shader that
 *     includes it (lib/vegVert.glsl used to): a second declaration in the same
 *     program is a compile error, so a new includer must NOT declare uTime;
 *   - the dissolve in lib/dither.glsl is a threshold on \`keep\`, so multiplying
 *     the ramp in BEFORE the dissolve makes a half-revealed instance dither at
 *     partial density - no new state, no alpha, no sorting.
 * How to change safely: \`uRevealS\` rides the shared uniform object (U), so
 * every veg material sets it for free; the duration lives in SCATTER_V1.revealS. */
#ifndef STRAND_VEGREVEAL_GLSL
#define STRAND_VEGREVEAL_GLSL

uniform float uTime; // seconds since boot: the stream's and the wind's clock
uniform float uRevealS; // reveal window, seconds; <= 0 disables the ramp

attribute float aBirth; // the uTime second this instance became drawable

/** 1 = fully arrived, 0 = not yet. Records that landed long ago (the normal
 * case) short-circuit to 1 with no visible cost. */
float vegReveal() {
  if (uRevealS <= 0.0) return 1.0;
  return smoothstep(aBirth, aBirth + uRevealS, uTime);
}

/** RL2.11e/g: the ONE coin a plant flips on - a deterministic 0..1 from its own
 * ground point (no time term: the same seed gives the same plant on the same side
 * in every frame and every screenshot).
 * RL2.11g (planner 01:05): an INTEGER hash, not a float one. The first version
 * (\`fract(dot(fract(xz * 0.0137), vec2(12.99, 78.23)) * 0.1131)\`) was a LINEAR ramp
 * of position wrapped ~10x per 73 m, so plants in the fade band switched in
 * STRIPES that swept across the land as the player walked. The integer mix below
 * (a 4 m cell, Dave Hoskins' hash1i-style xor-multiply-shift) has no float step to
 * collapse at |xz| ~ 5 km, which is the same trap that drew the RL2.11 star tiles. */
float vegCoin(vec2 xz) {
  ivec2 c = ivec2(floor(xz * 4.0));
  uint x = uint(c.x) * 0x8da6b343u ^ uint(c.y) * 0xd8163841u;
  x ^= x >> 16;
  x *= 0x7feb352du;
  x ^= x >> 15;
  x *= 0x846ca68bu;
  x ^= x >> 16;
  return float(x >> 8) * (1.0 / 16777216.0);
}

/** The arrival as a per-INSTANCE switch (user report: far trees "flashing" while
 * flying = hundreds of arrivals dithering at once through lib/dither.glsl's 4x4
 * door). Each instance flips solid at its own moment inside the reveal window,
 * from a deterministic integer hash of its root (the RL2.11g coin rule: no float
 * ramp, no time term), so the field still arrives over uRevealS but no pixel ever
 * shows a screen door. Returns exactly 1 once the window is over. */
float vegArrive(vec2 xz) {
  float r = vegReveal();
  if (r >= 1.0) return 1.0;
  ivec2 c = ivec2(floor(xz * 4.0));
  uint x = uint(c.x) * 0x9e3779b1u ^ uint(c.y) * 0x85ebca77u;
  x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16;
  return r > float(x >> 8) * (1.0 / 16777216.0) ? 1.0 : 0.0;
}
#endif
`,Nt=`/* lib/vegVert.glsl - the shared vertex rig for instanced vegetation:
 * shrub, tree, impostor (the rock scatter pulls only lib/vegPlace.glsl).

 * Owns the rig uniforms every vegetation material sets, the per-instance
 * attributes, the cross-staged varyings, and the three blocks every veg
 * vertex shader used to repeat verbatim: the instance transform (vegPlace),
 * the macro tint/straw field (vegTintDry) and the LOD + draw-edge fade
 * (vegFade).
 * Inputs: the material's uniforms + instance attributes. Outputs: the
 * varyings the shared frag rig (lib/vegLight.glsl) reads.
 * Invariants:
 *   - the uniform set here is exactly what every veg material sets
 *     (render/materials/shaderUniforms.test.ts fails the build otherwise);
 *   - uTime and the arrival ramp live in lib/vegReveal.glsl (included below):
 *     an includer must not re-declare uTime (a compile error in one program);
 *   - uSway stays per-file: shrubs sway with a vec2, trees with a vec3
 *     (the third term is the crown flutter);
 *   - a plant wears the SAME dry/brightness field the soil does (the grass
 *     rule, PV-b Q1): both sides read lib/macro.glsl, never a private copy.
 * How to change safely: a new uniform lands HERE and in every vegetation
 *   material (tree/bush/impostor) in the same commit; the golden cams are
 *   the regression net. */
#ifndef STRAND_VEGVERT_GLSL
#define STRAND_VEGVERT_GLSL
#include "lib/cuts.glsl"
#include "lib/wind.glsl"
// hextile for hexHash, macro for the ground's colour field. Order matters -
// macro needs hexHash.
#include "lib/hextile.glsl"
#include "lib/macro.glsl"
#include "lib/hash.glsl"
#include "lib/vegPlace.glsl"
#include "lib/vegReveal.glsl"

uniform vec2 uCamXZ; // camera world XZ, metres: the cuts + the fade distance
uniform vec2 uFade; // far dissolve: start m, ramp width m
uniform vec2 uFadeIn; // near fade-in: start m, ramp width m (the card's arrival)
#ifndef LEAF_INSTANCED
attribute float aStamp; // SC1-S2g: the second the owner moved this instance outward,
#endif
                        // negated if it moved inward; 0 = no stamped change. The CPU
                        // owner writes it (render/scatter/lodBuckets.ts); this file only
                        // plays it - world/scatter/scatter.ts I_STAMP.
uniform float uDryMix; // the straw cap: the field biases, never finishes (R1e)
uniform vec2 uWindDir; // unit XZ heading, the field the sea and clouds read
uniform float uWindSpeed; // m/s
uniform float uGust; // the gust field's amplitude

attribute vec2 aXZ; // instance ground position, world metres
attribute vec3 aCuts; // the cuts the plant follows (lib/cuts.glsl)
attribute vec3 aParams; // x scale, y tint, z atlas row (impostor)

/* The stage interface: the NAMES are the contract (the GLSL linker enforces
 * it), so this list is ordered by role, not to mirror any frag file. */
varying float vViewZ; // camera depth: the fog's path length
varying float vKeep; // the dissolve gate the fragment dithers on
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying float vTint; // the macro brightness swing, shared with the ground
varying float vDry; // straw share, capped by uDryMix
/** The ground's macro field -> tint + straw: a dry bank grows a dry, duller
 * plant, and the two stay in step because both read the same numbers.
 * tintBase is the per-instance tint draw (aParams.y). */
void vegTintDry(float tintBase) {
  vec4 macro = groundMacro(aXZ);
  float jitter = fract(sin(dot(aXZ + 3.71, vec2(91.7, 23.3))) * 24634.6345);
  vTint = tintBase * (1.0 + macro.x * 0.3);
  vDry = min(uDryMix, smoothstep(uDryRamp.x, uDryRamp.y, macro.y + (jitter - 0.5) * 0.3));
}

// vegCoin (RL2.11e/g) lives in lib/vegReveal.glsl since 12-16: the rock far fade uses it too.

/** The LOD cross-fade + draw-edge gate, per INSTANCE from the same planar
 * distance the CPU used to pick the LOD: the mesh dissolves OUT over
 * [uFade.x, uFade.x + uFade.y] while the impostor/card arrives over the same band
 * via uFadeIn.
 * RL2.11e/f (planner 00:57): the fade resolves per INSTANCE, never per pixel. A
 * plant resting in the middle of that band held keep 0.5 forever, and
 * lib/dither.glsl turned a resting 0.5 into a permanent 4x4 screen door whose two
 * alternates - the card and the hill kilometres behind it - are kilometres apart
 * in depth, so the aerial perspective painted one pixel bright and its neighbour
 * dark: the c1 dotted square (RL2.11c, RL2.11d).
 * ONE coin, two COMPLEMENTARY thresholds (the planner's rule): the dissolving side
 * keeps the plant while \`far > h\`, the arriving side while \`near >= 1 - h\`. Over
 * the shared band near = 1 - far, so the two are an exact complement - every plant
 * is mesh XOR impostor, never both (a double) and never neither (a hole). Two
 * independent coins did exactly that, which is why RL2.11e read as a solid mass.
 * \`?rk=KEEP\` switches the dissolve off entirely (keep 1.0): the detector arm. */
float vegFade() {
#ifdef KILL_REAL_KEEP
  return 1.0;
#else
  float d = distance(aXZ, uCamXZ);
  float far = clamp((uFade.x + uFade.y - d) / max(uFade.y, 1e-3), 0.0, 1.0);
  float near = uFadeIn.y > 0.0 ? clamp((d - uFadeIn.x) / uFadeIn.y, 0.0, 1.0) : 1.0;
  // SC1-S2g: play the stamped transition, do not re-decide it (planner 16:17 rule 2).
  // The SETTLED weight is the distance's own - the two fractions above, unchanged - which
  // is why a still camera's golden does not move by one LSB (s2g vs te1head: 0.000 %,
  // max 0). A stamp says the owner moved this instance OUTWARD at uTime = aStamp; until
  // uRevealS seconds have passed, the form ARRIVING is held back from its own fraction,
  // so the hand-over takes at least uRevealS and cannot be undone by a frame of jitter.
  // Only the outward case is played, and only the arriving side is held:
  //  - holding the LEAVING side instead was tried first (lod_probe, fly route): both
  //    forms drew at full for up to uRevealS, which is an over-draw the eye reads as a
  //    flash - \`formJumps\` appeared on the tree kind where it had been 0;
  //  - moving INWARD, the form arriving is the mesh, whose own fraction is already ~1 at
  //    the moment the owner decides (that is what the decision is), so there is nothing
  //    there to rate-limit; a negative stamp is therefore read as "no delay".
  // The delay can only ever hide a form that has just appeared, for uRevealS seconds.
#ifndef LEAF_INSTANCED // OAK3-5f: instanced leaves need the attribute slot for their basis
  if (aStamp > 0.0 && uFadeIn.y > 0.0)
    near *= clamp((uTime - aStamp) / max(uRevealS, 1e-3), 0.0, 1.0);
#endif
  float h = vegCoin(aXZ);
  float keep = far > h ? 1.0 : 0.0;
  if (uFadeIn.y > 0.0) keep *= near >= 1.0 - h ? 1.0 : 0.0;
  return keep * vegArrive(aXZ);
#endif
}
#endif
`,Pt=`// wind.glsl - the GPU twin of world/wind.ts: one wind for the sea, the
// clouds and the precipitation slant ().
// Purpose: give shaders the same wind the CPU sampler gives gameplay, so every
// leaning thing leans the same way.
// Inputs: xz in world metres, t in seconds (U.uTime), dir = unit heading the wind
// blows TOWARD (XZ, north = -Z), speed = mean m/s, gustAmp = 0..1. They are
// parameters, not uniforms, because nothing in lib/ declares uniforms - the
// pass that includes this owns uWindDir/uWindSpeed/uGust from shared/uniforms.ts.
// Outputs: windAt -> velocity in m/s (always parallel to dir), windGustAt ->
// the gust field in [-1,1], windAdvect -> the upwind-pushed sample point.
// Model: identical to the CPU - velocity = dir * speed * (1 + gustAmp * n), with
// n sampled at the point pushed UPWIND by speed * t, so gusts travel downwind at
// the mean speed (the same advection uses for cloud UVs).
// Constants: WIND_NOISE_SCALE_PER_M MUST equal config/wind.ts noiseScalePerM -
// GLSL cannot import TS, so this copy is the only duplication and the CPU test
// (world/wind.test.ts) is what keeps the meaning honest.
// Twin caveat (mirrored in world/wind.ts): the lattice here is the Ashima/webgl-noise
// simplex (MIT), not the seeded permutation table the CPU uses, so the CPU and
// GPU gust PATTERNS are decorrelated while their scale, drift, bounds and mean
// agree. Each effect reads one side only today (sea/clouds/rain are GPU, the
// GUI arrow and gameplay are CPU). The first effect that must agree exactly needs
// the gust baked into a texture both sides sample.
// How to change safely: this chunk is included by water.frag; keep it free of
// uniforms and of any dependency on another chunk (a shared noise chunk arrives
// when a second consumer needs it, not before).
const float WIND_NOISE_SCALE_PER_M = 0.004;

// --- Ashima/webgl-noise simplex 2D (MIT), prefixed so a later chunk cannot
// collide with these names. Output is ~[-1,1]; windGustAt clamps it anyway.
vec2 windMod289v2(vec2 x) {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}
vec3 windMod289v3(vec3 x) {
  return x - floor(x * (1.0 / 289.0)) * 289.0;
}
vec3 windPermute(vec3 x) {
  return windMod289v3(((x * 34.0) + 10.0) * x);
}
float windSnoise2(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = x0.x > x0.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = windMod289v2(i);
  vec3 p = windPermute(windPermute(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return clamp(130.0 * dot(m, g), -1.0, 1.0);
}

/** The point the gust field is sampled at: p pushed upwind by mean speed * t. */
vec2 windAdvect(vec2 xz, vec2 dir, float speed, float t) {
  return xz - dir * (speed * t);
}

/** Gust field in [-1,1] at a world point and time. */
float windGustAt(vec2 xz, vec2 dir, float speed, float t) {
  return windSnoise2(windAdvect(xz, dir, speed, t) * WIND_NOISE_SCALE_PER_M);
}

/** Wind velocity in m/s at a world point and time: dir * mean * (1 + gust). */
vec2 windAt(vec2 xz, vec2 dir, float speed, float gustAmp, float t) {
  return dir * (speed * (1.0 + gustAmp * windGustAt(xz, dir, speed, t)));
}
`,Ft=`/* windPose.glsl - OAK4 Step C3: apply a baked hierarchical pose to a tree-space vertex.
 * Inputs: uPoseQ/uPoseT - the two MRT rows from windPose.frag.glsl (quaternion, translation),
 *   indexed by (axis, phase-copy); uTreeWind - this tree's gust weight 0..1.5.
 * Outputs: windPose() = the posed tree-space point; windPoseRot() rotates a normal by the
 *   same quaternion (kept separate so a normal does not pay for the translation fetch).
 * Invariants: small angles only, so mix(p, posed, uTreeWind) is a safe linear strength blend;
 *   the pose is a RIGID transform, so a leaf and its parent twig (same axis) stay attached to
 *   within float precision - no CPU per-leaf distance fixup is needed.
 * How to change safely: the (axis, copy) fetch layout is the CPU<->GPU contract with
 *   windPose.ts / windPose.frag.glsl; change all three together. */
#ifndef STRAND_WIND_POSE_GLSL
#define STRAND_WIND_POSE_GLSL
uniform sampler2D uPoseQ;
uniform sampler2D uPoseT;
uniform float uTreeWind;
uniform int uPoseRows; // rows per phase copy (256 axes per row)

void windPosePair(float axis, float row, out vec4 q, out vec3 t) {
  int a = int(axis + 0.5);
  ivec2 c = ivec2(a % 256, int(row) * uPoseRows + a / 256);
  q = texelFetch(uPoseQ, c, 0);
  t = texelFetch(uPoseT, c, 0).xyz;
}
vec3 windPoseRot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
vec3 windPose(float axis, vec3 p, float row) {
  vec4 q; vec3 t; windPosePair(axis, row, q, t);
  return mix(p, windPoseRot(q, p) + t, uTreeWind);
}
#endif
`,It=`// worldDepth.glsl - the coarse whole-world water depth map (one R16F texel
// per 32 m across LOD_V1.worldSizeM), shared by the sea's depthSample and by
// lib/shore.glsl's misses past the camera-following shore window. Value =
// metres of water above the bed: positive offshore, negative on land (the
// same sign as lib/sea.glsl depthSample; shore height above sea = -depth).
uniform sampler2D uWorldDepthTex;
uniform float uWorldDepthExtent;

/** Metres of water at world xz from the coarse whole-world map. */
float worldDepthM(vec2 xz) {
  return texture2D(uWorldDepthTex, xz / uWorldDepthExtent + 0.5).r;
}
`,P=`// macroBake.frag.glsl - the bake of lib/macro.glsl's groundMacro().
// Purpose: render the exact compute field once at boot into an RGBA8 target
// (render/materials/macroTexture.ts) so the ground fragment past macroBakeM and
// every grass/veg/forb VERTEX read a texture fetch instead of 8 gNoise calls.
// This is the ONLY writer; consumers sample the texture, so they still agree
// with each other (the invariant lib/macro.glsl guards).
// Inputs: gl_FragCoord - the target pixel; uMacroBake (metres per texel, half
// world M): texel centre i maps to world (i+0.5) * mpp - half; uMacro - the same
// SPLAT_V1.render rows every consumer's groundMacroCalc would use.
// Outputs: outColor = groundMacroCalc + 0.5 (all four channels live in
// -0.5..0.5, so the 0.5 lift makes the RGBA8 encoding lossless in range).
// Invariants: fragCoord space == target texel space, origin bottom-left, which
// is also texture() uv space, so the sample in groundMacroBaked lands on the
// same world point the bake wrote. The field is seed-free (hash22 is
// coordinate-only), so the bake is reproducible across runs and seeds.
// How to change safely: the encoding (+0.5, RGBA8) is mirrored in
// macro.glsl's groundMacroBaked - change both or the field shifts by half a
// texel. RawShaderMaterial gets NO three prefix: keep the explicit float AND
// int precision lines (hash22's uint mixing wraps to garbage without highp
// int, and the whole field silently bakes as zero).
precision highp float;
precision highp int;
#include "lib/macro.glsl"

uniform vec2 uMacroBake; // (worldSizeM / px, worldSizeM / 2)
layout(location = 0) out vec4 outColor;

void main() {
  vec2 world = gl_FragCoord.xy * uMacroBake.x - vec2(uMacroBake.y);
  outColor = vec4(groundMacroCalc(world) + vec4(0.5));
}
`,F=`/* plumeCardBake.frag.glsl - CP2.6: bake the grass seed-head card, one draw.
 *
 * Purpose: paint a 128x256 RGBA seed-spike card: ~60 soft ellipses (semi-axes
 * uCard.yz of the card) climbing the card, each pushed sideways by a hash within
 * +-uCard.w, alpha the union of their soft masks, colour uColour modulated per
 * ellipse and darker toward the base. Nothing samples it live until CP2.7.
 * Inputs (uniforms): uColour vec3 linear; uCard vec4 (ellipses, axX, axY, spread);
 * uPx vec2 (target size). Varyings: none - the full-screen triangle's
 * gl_FragCoord gives the texel centre.
 * Outputs: fragColor = vec4(colour, alpha), linear, premultiplied nowhere.
 * Invariants:
 *   - the hash is lib/hash.glsl (sin-free, deterministic): the same card every boot;
 *   - the loop bound is a constant 128 with an early break, so \`ellipses\` is a knob;
 *   - union alpha (\`ea > a\` wins the colour) so later ellipses never dim earlier ones.
 * How to change safely: keep uv in [0,1] of the card; the plate view and the mean
 * read-back (Recipe H7) both assume one card filling the target. */
// highp int is load-bearing: hash.glsl's uint mixing wraps to ~0 without it
// (the macroBake.frag trap, same lesson).
precision highp float;
precision highp int;

#include "lib/hash.glsl"

uniform vec3 uColour;
uniform vec4 uCard; // (ellipses, axX, axY, spread)
uniform vec2 uPx;
layout(location = 0) out vec4 fragColor;

void main() {
  vec2 uv = gl_FragCoord.xy / uPx;
  float a = 0.0;
  vec3 col = vec3(0.0);
  for (int i = 0; i < 128; i++) {
    float fi = float(i);
    if (fi >= uCard.x) break;
    float t = fi / uCard.x; // 0 at the base of the spike, 1 at the tip
    float hs = hash12(vec2(fi + 1.0, 3.7));
    float hc = hash12(vec2(fi + 1.0, 9.1));
    vec2 c = vec2(0.5 + (hs - 0.5) * 2.0 * uCard.w, 0.25 + 0.7 * t);
    float r = length((uv - c) / uCard.yz);
    float ea = 1.0 - smoothstep(0.8, 1.0, r);
    if (ea > a) {
      a = ea;
      col = uColour * (0.8 + 0.4 * hc) * (0.78 + 0.22 * t); // lower ellipses darker
    }
  }
  fragColor = vec4(col, a);
}
`,Lt=`// bloomStage.glsl - the preamble every full-screen bloom stage shares.
// Purpose: prefilter, down and up are the same shape - one quad, one source
// texture, one texel step - so the boilerplate lives here once and the three
// entry shaders (shaders/bloomPrefilter.frag.glsl, bloomDown.frag.glsl,
// bloomUp.frag.glsl) carry only what differs between them.
// Inputs: none - it declares, it does not compute.
// Outputs: precision for float and sampler2D, uSrc, uTexel, vUv, outColor.
// Invariants:
// - RawShaderMaterial gets no three prefix, so the precision statements are this
//   file's job; a sampler2D without one is a compile error on ANGLE.
// - \`uTexel\` is always 1 over the size of the texture the stage READS, so a kernel
//   written in texels means the same thing in every stage; the up pass multiplies it
//   by \`post.bloom.radius\`. Each entry shader says which, and the CPU
//   (render/post/postSystem.ts) is the only writer.
// - Guarded, so a stage may include it twice (through another chunk) without a
//   redefinition.
// How to change safely: anything added here lands in every bloom stage at once,
// including its cost. A uniform only one stage wants belongs in that stage.

#ifndef STRAND_BLOOM_STAGE_GLSL
#define STRAND_BLOOM_STAGE_GLSL

precision highp float;
precision highp sampler2D;

uniform sampler2D uSrc;
uniform vec2 uTexel;

in vec2 vUv;
layout(location = 0) out vec4 outColor;

#endif
`,Rt=`// grade.glsl - CP1.12: the analytic grade, in LINEAR light, after bloom and
// before the tone curve.
// Purpose: the reference look is not just a curve - the sward sits a little
// desaturated, the shadows are lifted AND cool (the sky lights them) and the
// greens sit a hair toward cyan. All four knobs are analytic so they stay
// measurable: each one has a band in \`docs/TUNING.md\` and a plate box in
// \`tools/realism_cams.json\`, and the arm that wins is chosen from those numbers,
// not from taste (planner, R1_light_shadow CP1.12).
// Inputs (arguments, not uniforms - the caller reads REAL_V1.post.grade):
// c - LINEAR radiance (NOT encoded, NOT exposed: exposure is applied inside
// acesFilmic afterwards, so every threshold here is a threshold on scene linear);
// contrast - pivot contrast about 0.18 linear (1 = unchanged);
// sat - saturation multiplier toward luma (1 = unchanged);
// shadowTint - the colour the sky gives a shadow, applied below the tint window;
// tintLo / tintHi - the window's edges in LINEAR luma: full tint at or under lo,
//   none at or over hi (CP1.12: see the finding under Invariants);
// hlDesat - how much the highlights give back toward grey (luma 0.6 -> 1.5);
// greenDeg - rotation of the green axis about grey, in radians.
// Outputs: the graded colour, still linear, still for acesFilmic.
// Invariants (SHADING.md s13, verbatim - the constants are the spec's, not knobs):
// - Identity at (contrast 1, sat 1, tint 1, hlDesat 0, greenDeg 0) for every
//   NON-NEGATIVE input: mix(l, c, 1) = c, and 0.18 * pow(c/0.18, 1) = c. It is
//   NOT identity for a negative input, because pow() clamps the base - so the
//   kill switch is the caller's \`mix(c, grade(c), uGradeOn)\`, never a set of
//   identity uniforms, and \`?rk=GRADE\` is byte-identical to CP1.11b.
// - Order is grade -> exposure -> ACES. Grading after ACES would multiply codes
//   the curve has already crushed, and the shadow tint would cool the sun.
// - The highlight window (0.6..1.5) is LINEAR: the sward sits far below it and
//   the sky (2-8 linear) sits inside it, so the highlights desaturate and the sky
//   stays white (grey in, grey out - pinned in postSystem.test.ts).
// - CP1.12 MEASURED FINDING, why the tint window is a config pair and not the
//   spec's 0.0..0.25: with 0.25 the LIT sward (0.135 linear) sits at 54 % inside
//   the window, so the shadow tint cools the sunlit grass almost as much as the
//   shade. No value of shadowTint could then satisfy the brief's cool-shade gate
//   (shade B/G >= lit B/G + 0.05) - the tint cancels on both sides. The window's
//   edges are therefore arguments (config \`shadowTintLo\`/\`Hi\`), and the shipped
//   pair brackets the shade rather than the whole mid-tone range.
// How to change safely: this runs at canvas resolution over every pixel inside
// the r:post budget (1.2 ms with bloom, 1920x1080 default quality on a 3060).
// \`sat\` and \`greenDeg\` both move the G/R band the c1 sward is gated on
// (1.20-1.40); \`contrast\` moves p2/p50/p98 together; a \`shadowTint\` with B < G
// warms the shade and fails the cool-shade gate (shade B/G >= lit B/G + 0.05).

#ifndef STRAND_POST_GRADE
#define STRAND_POST_GRADE

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

vec3 hueShift(vec3 c, float a) { // rotation about the grey axis
  const vec3 k = vec3(0.57735);
  float cs = cos(a), sn = sin(a);
  return c * cs + cross(k, c) * sn + k * dot(k, c) * (1.0 - cs);
}

vec3 grade(vec3 c, float contrast, float sat, vec3 shadowTint, float tintLo, float tintHi,
           float hlDesat, float greenDeg) {
  float l = luma(c);
  c = mix(vec3(l), c, sat);
  c = 0.18 * pow(max(c, vec3(0.0)) / 0.18, vec3(contrast));
  c *= mix(shadowTint, vec3(1.0), smoothstep(tintLo, tintHi, l));
  c = mix(c, vec3(luma(c)), smoothstep(0.6, 1.5, l) * hlDesat);
  float g = clamp((c.g - max(c.r, c.b)) / max(c.g, 1e-3), 0.0, 1.0);
  return mix(c, hueShift(c, radians(greenDeg)), g);
}

#endif
`,zt=`// knee.glsl - the bloom brightness threshold with a soft knee (SHADING.md §13).
// Purpose: pick what is bright enough to glow, and by how much, without a hard
// edge. A hard \`br > t\` test makes a tip flicker as it crosses the threshold and
// makes the halo start as a ring; the knee ramps the weight in over [t-k, t+k].
// Inputs: c - LINEAR colour (this runs before the tone curve, so "bright" means
// above 1.0 in scene-linear, not near 255 on screen); t - the threshold; k - the
// knee half-width, both from REAL_V1.post.bloom.
// Outputs: the part of c that goes into the bloom chain (c * w, w in 0..1).
// Invariants:
// - w never exceeds 1 and the function is continuous: at br = t-k it is 0, at
//   br = t+k it is (t+k-t)/(t+k) < 1, and above that it is the hard ratio.
// - Grey in, grey out: the weight is one scalar for all three channels, so the
//   prefilter cannot shift hue, only brightness.
// - \`4.0 * k + 1e-5\` guards k = 0 (a hard threshold) without dividing by zero.
// How to change safely: this is the whole of "what glows". t = 1.0 means only
// pixels above display white glow, which is the CP1.11 gate (no halo on
// mid-grey). Lowering t toward 0.5 makes the whole frame bloom - if a pair shows
// a halo on the ground, fix t here, in config, not in the shader.

#ifndef STRAND_BLOOM_KNEE_GLSL
#define STRAND_BLOOM_KNEE_GLSL

/** The bright part of \`c\`: c * w, with w ramped over [t-k, t+k]. */
vec3 bloomKnee(vec3 c, float t, float k) {
  float br = max(c.r, max(c.g, c.b));
  float soft = clamp(br - t + k, 0.0, 2.0 * k);
  soft = soft * soft / (4.0 * k + 1e-5);
  float w = max(soft, br - t) / max(br, 1e-5);
  return c * w;
}

#endif
`,Bt=`// tonemap.glsl - the CP1.10 tone curve: ACES filmic and the sRGB encode, in one
// place so the post composite (postComposite.frag.glsl) and a future per-material
// path can never drift apart.
// Purpose: with the post pass armed the scene renders LINEAR into a half-float
// target and this chunk is the only tone curve in the frame. It must reproduce
// three's ACESFilmicToneMapping exactly - the checkpoint's gate is "the same
// curve within 2/255", and every accepted realism plate so far was shot through
// three's own chunk, so a prettier curve here would read as a regression.
// Inputs: acesFilmic(c, exposure) - linear colour and the rig's exposure;
// linearToSrgb(c) - display-linear colour in 0..1.
// Outputs: display-referred colour, saturated to 0..1 (ACES) / encoded (sRGB).
// Invariants:
// - The matrices, the fit constants and the 1/0.6 exposure scale are copied from
//   three r186 \`tonemapping_pars_fragment.glsl.js\` (MIT, credited in
//   THIRD_PARTY_NOTICES.md). r186's ACESInputMat differs from older three
//   releases (0.90834/0.13383/0.01566/0.83777, not 0.91238/0.10900/...): copying
//   an older table shifts the mids by a few 1/255 and fails the gate.
// - GLSL mat3 literals are COLUMN-major, exactly as three writes them; the CPU
//   twin in render/post/postSystem.test.ts multiplies the same numbers by row.
// - acesFilmic multiplies the exposure INSIDE the curve (three does the same),
//   so a caller must not pre-multiply.
// How to change safely: change the CPU twin and re-pin its three values in the
// same commit; both are checked against the gate plate, not against each other.
#ifndef STRAND_TONEMAP_GLSL
#define STRAND_TONEMAP_GLSL

// three: source https://github.com/selfshadow/ltc_code (BSD-style, see THIRD_PARTY_NOTICES.md) - the RRT+ODT fit.
vec3 rrtOdtFit(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

// three's ACESFilmicToneMapping, exposure included (see the chunk's note: the
// 1/0.6 scale is three's brighter viewing environment, #19621).
vec3 acesFilmic(vec3 color, float exposure) {
  const mat3 acesInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 acesOutputMat = mat3(
    vec3(1.60475, -0.10208, -0.00327),
    vec3(-0.53108, 1.10813, -0.07276),
    vec3(-0.07367, -0.00605, 1.07602)
  );
  vec3 c = color * (exposure / 0.6);
  c = acesInputMat * c;
  c = rrtOdtFit(c);
  c = acesOutputMat * c;
  return clamp(c, 0.0, 1.0);
}

// three's sRGBTransferOETF (colorspace_fragment / linearToOutputTexel for an
// sRGB canvas), written here because this pass is a RawShaderMaterial and gets
// no three prefix. Same constants, same branch, so the encode is bit-for-bit the
// one the materials do on the canvas today.
vec3 linearToSrgb(vec3 v) {
  return mix(pow(v, vec3(0.41666)) * 1.055 - vec3(0.055), v * 12.92,
    vec3(lessThanEqual(v, vec3(0.0031308))));
}

#endif
`,I=`// postComposite.frag.glsl - CP1.10: the one composite pass between the scene
// target and the canvas - bloom in, grade, exposure, ACES, sRGB (the grade
// arrived in CP1.12, in the slot this file always reserved for it).
// Purpose: with the post pass armed the materials stop tone-mapping (the
// renderer is on NoToneMapping) and write LINEAR into a half-float target, so
// highlights survive to be tone-mapped once, at the end, for every pixel of the
// frame including the blends. This file is the whole of that "once".
// Inputs: uScene - the half-float scene target (linear, NoColorSpace);
// uBloom - the bloom chain's finest level (linear, thresholded, blurred; bound to
// uScene itself when the chain is disarmed); uBloomStrength - 0 when disarmed,
// else REAL_V1.post.bloom.strength; uExposure - the rig's exposure times
// REAL_V1.post.exposure (composed on the CPU so the config knob cannot be
// forgotten here); vUv - the canvas texel.
// Outputs: outColor - ACES-tonemapped, sRGB-encoded, alpha 1 (the canvas has no
// alpha: the renderer is created with alpha false).
// Invariants:
// - The curve is post/tonemap.glsl's, copied from three r186, because every
//   accepted realism plate was shot through three's per-material chunk. The gate
//   is mean |difference| <= 2/255 against that plate: this pass must be a move,
//   not a new look.
// - The target is read as LINEAR (its texture colorSpace stays NoColorSpace);
//   encoding is this file's job and this file's only - doing it in the materials
//   too is the double-encode that makes the frame look washed out.
// - Bloom is ADDED BEFORE the curve, in linear light. After ACES it would sit on
//   top of the sun as white scum instead of glowing out of it, and it would be
//   encoded a second time. With uBloomStrength 0 the frame is byte-identical to
//   the CP1.10 plate.
// - The grade runs AFTER bloom and BEFORE exposure/ACES, on linear scene values
//   (post/grade.glsl): its windows are linear thresholds, and grading a code the
//   curve has already crushed cools the sun. With uGradeOn 0 the frame is
//   byte-identical to CP1.11b - the kill mixes grade() out rather than zeroing
//   its knobs, because grade() is only neutral for non-negative input.
// - RawShaderMaterial + GLSL3: explicit precision, explicit \`out\`, texture().
// How to change safely: anything added here runs at canvas resolution over every
// pixel - check the r:post budget (1.2 ms for the whole post pass with the bloom
// chain and the grade, 1920x1080 default quality on a 3060) after changing.
precision highp float;
precision highp sampler2D;

uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform float uBloomStrength;
uniform float uExposure;
// CP1.12 grade (REAL_V1.post.grade, pushed by postSystem.ts). uGradeOn is 0 when
// the grade is killed (\`?rk=GRADE\`) or live, and then grade() is not merely
// weighted 0 - it is mixed out, because grade() is only identity at its neutral
// values for NON-NEGATIVE input and the target can hold a negative texel.
uniform float uGradeOn;
uniform float uGradeContrast;
uniform float uGradeSaturation;
uniform vec3 uGradeShadowTint;
uniform float uGradeShadowTintLo;
uniform float uGradeShadowTintHi;
uniform float uGradeHighlightDesat;
uniform float uGradeGreenHueDeg;

in vec2 vUv;
layout(location = 0) out vec4 outColor;

#if defined(REAL_DBG_LITTERATLAS)
// RL3 CP3.3 \`?dbg=litteratlas\`: the litter atlas plate, drawn instead of the frame. Nothing
// draws the atlas yet - CP3.4 places the cards - so this sampler is the only way to
// photograph it, and the review picture is a plate of it. Declared inside the guard: no
// other program, and no live composite, carries the sampler at all.
uniform sampler2D uLitterAtlas;
#endif

#include "post/tonemap.glsl"
#include "post/grade.glsl"

void main() {
  // Half float tops out at 65504, and a pixel past it makes acesFilmic Inf/Inf =
  // NaN, which prints black. min() before the curve catches the scene target's own
  // overflow; identity for every finite pixel, so the accepted plates do not move.
  // CP1.11c: min() does NOT catch NaN - the comparison is false, so min hands back
  // the clamp and a broken pixel walks in as a full-brightness white one and gets
  // spread by the bloom it just came through. Reject non-finite first.
#if defined(REAL_DBG_LITTERATLAS)
  // The plate stores LINEAR albedo (Recipe H2: no tone mapping in the bake), so it goes
  // through the same encode every other pixel of this pass gets - otherwise the review
  // picture is a dark, curve-less version of what CP3.4 will actually draw.
  outColor = vec4(linearToSrgb(texture(uLitterAtlas, vUv).rgb), 1.0);
  return;
#endif
  vec3 raw = texture(uScene, vUv).rgb;
#if defined(REAL_DBG_NAN)
  // CP1.11d \`?dbg=nan\`: SHOW the broken pixel instead of hiding it. The zeroing below is
  // what turns a non-finite pixel into a black one on an 8-bit canvas, which makes "is
  // this pixel a NaN or just dark?" unanswerable from a normal plate. Painted before it,
  // so the view reports the pixel the shipped path is about to swallow. Compiled only
  // when the URL asks (debug/kills.ts \`nanPaintDefines\`).
  if (any(isnan(raw)) || any(isinf(raw))) {
    outColor = vec4(1.0, 0.0, 1.0, 1.0);
    return;
  }
#endif
  vec3 hdr = min(any(isnan(raw)) || any(isinf(raw)) ? vec3(0.0) : raw, vec3(65000.0));
  vec3 lit = hdr + texture(uBloom, vUv).rgb * uBloomStrength;
  lit = mix(lit, grade(lit, uGradeContrast, uGradeSaturation, uGradeShadowTint,
                       uGradeShadowTintLo, uGradeShadowTintHi,
                       uGradeHighlightDesat, uGradeGreenHueDeg), uGradeOn);
  outColor = vec4(linearToSrgb(acesFilmic(lit, uExposure)), 1.0);
}
`,L=`// postFullscreen.vert.glsl - the CP1.10 composite's full-screen quad.
// Purpose: draw the composite fragment over the whole canvas with one quad, so
// the post pass costs one draw and one fragment per canvas pixel.
// Inputs: \`position\` - a PlaneGeometry(2,2), so xy is already NDC; \`uv\` - 0..1
// with v up, which is the scene target's texture space.
// Outputs: gl_Position = position.xy unchanged; vUv = uv.
// Invariants: no matrices on purpose - reading projectionMatrix would tie this
// pass to a camera and a canvas that change size; the quad covers [-1,1] exactly,
// so any shrink leaves the previous frame's pixels at the edge.
// How to change safely: keep the 1:1 texel mapping (the composite samples
// uScene at vUv with a LinearFilter and must not resample).
precision highp float;
in vec3 position;
in vec2 uv;

out vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`,R=`// rain.frag.glsl - the rain streak's colour and alpha.
// Uniforms (spaces): uStreakColor linear radiance (CPU-side: the sky brightened
// by the key light, so streaks read as lit water and get redder at sunset);
// uOpacity peak alpha at amount 1; uFogDensity 1/m, uFogHeight vec2 (a,b) and
// uFogBank 1/m - the same fog scalars terrain.frag and water.frag use, from
// render/light.ts / render/clouds/cloudSystem.ts through shared/uniforms.ts.
// Varyings: vFade 0..1 (from rain.vert.glsl: amount x edge/near fades);
// vViewDepth metres along -Z.
// Model: a streak is a thin semi-transparent line, so its only job is alpha. It
// fades out with the scene fog rather than being tinted by it: blending a pale
// line to alpha 0 over an already-fogged background looks the same as tinting it
// toward the fog colour, and costs one exp2 instead of a sky evaluation.
// Invariants: transparent, depthWrite off, depthTest on - a streak behind a hill
// must be hidden by it, which is what makes rain feel enclosed by the terrain.
// Tone mapping and the output encode are manual, exactly as in terrain.frag: a
// ShaderMaterial gets neither from the renderer.
// How to change safely: keep the alpha below ~0.6 - dense streaks read as a grey
// curtain and hide the world the shot is supposed to show.

#include "lib/fog.glsl"

uniform vec3 uStreakColor;
uniform float uOpacity;
uniform float uFogDensity;
uniform vec2 uFogHeight;
uniform float uFogBank;

varying float vFade;
varying float vViewDepth;


void main() {
  if (vFade <= 0.0) discard; // amount 0 or fully faded box edge: no blending at all
  // the box is eye-centred, so the ray's mean altitude is the eye's own: pass
  // cameraPosition for both endpoints (fog.glsl averages them anyway)
  float fogD =
    uFogDensity *
      altitudeFalloff(uFogHeight.x, uFogHeight.y, cameraPosition.y, cameraPosition.y) +
    bankFogDensity(uFogBank);
  float alpha = vFade * uOpacity * (1.0 - fogFactor(vViewDepth, fogD));
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(uStreakColor, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,z=`// rain.vert.glsl - one instanced streak per raindrop, recycled in the box.
// Uniforms (spaces): uBox vec3 half-extents in metres, WORLD offsets around
// cameraPosition (the box follows the eye, so rain never streams in);
// uFallMps terminal fall speed (m/s); uStreakLenM streak length in metres
// (fallMps x persistence); uWidthPx streak width in SCREEN pixels; uViewport
// vec2 drawing-buffer size in pixels; uTime seconds (shared U); uWindDir vec2
// unit XZ + uWindSpeed m/s (shared U, written by render/wind.ts); uRainAmount
// 0..1 (shared U, written by render/weather/rainSystem.ts); uSeaLevel m (shared U,
// render/water/waterSurface.ts) - the line a streak has to stop at.
// This pass needs no function from lib/rain.glsl, so it declares its own uniforms
// like every other pass and includes nothing.
// Attributes: position - unit quad, x across the streak 0..1, y along it 0..1;
// aSeed vec3 per instance in [0,1), from core/rng.ts (x,z lateral, y phase).
// Varyings: vFade 0..1 combined alpha (amount x edge/near fades); vViewDepth
// metres along -Z for the fog in the fragment stage.
// Model: each drop falls at a constant terminal speed and wraps through the box,
// so its position is a pure function of (aSeed, uTime) - no CPU update, no buffer
// traffic, and the whole system is one draw call. The streak is a camera-facing
// ribbon along the fall direction, which is the drop's own velocity, so it slants
// exactly as far as the wind blows it.
// Invariants: the width is resolved in PIXELS (world-per-pixel from the
// projection's own cot(fov/2) term), because a millimetre-wide streak at 40 m is
// 0.05 px and flickers; the box fades out at its edges so there is no visible wall
// where the rain ends.
// How to change safely: keep the wrap period equal to box height / fall speed, or
// drops will jump; if you add per-drop size, fold it into BOTH the width and the
// fade, or small drops alias.

uniform vec3 uBox;
uniform float uFallMps;
uniform float uStreakLenM;
uniform float uWidthPx;
uniform vec2 uViewport;
uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindSpeed;
uniform float uRainAmount;
uniform float uSeaLevel;

attribute vec3 aSeed;

varying float vFade;
varying float vViewDepth;

void main() {
  float fall = max(uFallMps, 0.01);
  float boxH = 2.0 * uBox.y;
  // 0 at the box top, 1 at the bottom; aSeed.y offsets the phase per drop
  float prog = fract(aSeed.y + uTime * fall / boxH);
  // lateral box-local coordinates in -1..1
  vec2 lat = fract(aSeed.xz) * 2.0 - 1.0;
  float y = 1.0 - 2.0 * prog;
  // how far this drop has fallen since it entered the box, and the wind drift it
  // accumulated over that fall time: a drop that entered long ago is low AND far
  // downwind, which is what makes the sheet lean instead of shearing
  float fallen = prog * boxH;
  vec3 drift = vec3(uWindDir.x, 0.0, uWindDir.y) * (uWindSpeed * fallen / fall);
  vec3 drop =
    cameraPosition + vec3(lat.x * uBox.x, y * uBox.y, lat.y * uBox.z) + drift;
  // the streak lies along the velocity: straight down plus the horizontal wind
  vec3 dir = normalize(vec3(uWindDir.x * uWindSpeed, -fall, uWindDir.y * uWindSpeed));
  vec3 toCam = cameraPosition - drop;
  float dist = length(toCam);
  // ribbon axis, perpendicular to both the streak and the view ray; the epsilon
  // only guards the degenerate case of looking straight down the fall direction
  vec3 across = normalize(cross(dir, toCam) + vec3(1e-5, 1e-5, 1e-5));
  // world width of one screen pixel at this depth: the frame's world height at
  // distance d is 2d / cot(fov/2), and cot(fov/2) is projectionMatrix[1][1]
  float px = 2.0 * dist / max(projectionMatrix[1][1] * uViewport.y, 1e-3);
  vec3 pos =
    drop + dir * (position.y - 0.5) * uStreakLenM + across * (position.x - 0.5) * uWidthPx * px;
  vec4 mv = viewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;
  vViewDepth = -mv.z;
  // fade the box edges (a hard cut reads as a wall of rain) and the drops within a
  // few metres of the eye, which would otherwise fill the frame with one streak
  float lateral = 1.0 - smoothstep(0.7, 1.0, max(abs(lat.x), abs(lat.y)));
  float vertical = 1.0 - smoothstep(0.75, 1.0, abs(y));
  float near = smoothstep(1.5, 6.0, dist);
  // a drop that has fallen past the sea line is under water, and the sea writes no
  // depth (it is a transparent Fresnel layer), so nothing else would hide it: fade
  // it over the last metre instead of drawing a streak on top of the surface
  float aboveWater = smoothstep(uSeaLevel - 0.2, uSeaLevel + 1.0, drop.y);
  vFade = lateral * vertical * near * aboveWater * clamp(uRainAmount, 0.0, 1.0);
}
`,B=`/* scatter.frag.glsl (PV-a) - shade a scanned rock so it belongs to the ground it
 * stands on: the same key/ambient terms, the same wetness, the same cloud shade
 * and the same aerial perspective as shaders/terrain.frag.glsl.
 * Spaces: world for lighting and fog, view depth for fog; vUv is the scan's own.
 * Uniforms:
 *   uAlbedo    sampler2D  sRGB scan albedo - three.js uploads it as SRGB8_ALPHA8,
 *                         so the fetch is ALREADY linear here (the ground pack
 *                         decodes by hand with groundSrgb() because its array is
 *                         stored NoColorSpace; do not "copy" that into this file)
 *   uNormalMap sampler2D  tangent-space OpenGL normal (green up), x2-1
 *   uArm       sampler2D  Poly Haven ARM: R = AO, G = roughness, B = metallic
 *                         (metal is unused: nothing in this world is metal)
 *   uStone.. uMossK       the close-up stone and moss scans (lib/rockSkin.glsl)
 * plus the shared key/sky/fog/cloud/rain bundle declared by the lib chunks.
 * Outputs: linear HDR, fogged, then tone-mapped and encoded by the renderer's
 *   chunks exactly like the terrain, so a rock at 300 m matches the ridge behind
 *   it instead of sitting in front of it as a different atmosphere.
 * Invariants:
 *   - the TBN is built from screen-space derivatives, not a tangent attribute:
 *     32 decimated scans with a per-vertex tangent buffer would cost more VRAM
 *     than one of the six map triples, and a photogrammetry rock has no clean
 *     tangent direction anyway. The cost is a slightly softer grain at grazing
 *     angles, which the 1K normal map already hides.
 *   - that frame is COLLAPSED at distance (a few pixels per stone), and a
 *     collapsed frame used to write NaN: every lighting comparison against NaN is
 *     false, so nothing early-outs, and the pixel became a black hole on the
 *     canvas and a bloom disc in the HDR target (CP1.11c - the far white ring).
 *     The frame is therefore checked and the geometric normal used when it fails;
 *     never remove that check without a NaN test at the far cam.
 *   - moss is a place, not a time: tree cover, the skyline, the side away from the
 *     noon sun and the scan's own crevices (lib/rockSkin.glsl), never the moving
 *     shadow, or it would crawl over the stone during the day.
 *   - rock albedo is pushed halfway to its own luma before anything else, so a
 *     warm scan cannot read as desert sandstone in a basalt country (PV-a2).
 *   - the far dissolve is a screen-door discard on a 4x4 ordered dither: hard
 *     on/off per pixel, never an alpha blend, so instances need no sorting, no
 *     depth-write change, and cannot brighten the fog behind them.
 * How to change safely: the key and the aerial perspective are the shared
 *   chunks \`vegKeyLight\`/\`vegAtmosphere\` (lib/vegLight.glsl, lib/atmosFog.glsl) -
 *   the two disagreeing about the sun is exactly the "rock from another game"
 *   artifact. Keep the discard before the lighting so a dissolved pixel
 *   costs nothing. */
#include "lib/vegFrag.glsl"
varying vec3 vRockP; // scatter.vert.glsl: metres in the stone's own frame
#include "lib/rockSkin.glsl"
#include "lib/horizon.glsl" // CP1.9s: the sky-visibility map, for the ambient only

uniform sampler2D uAlbedo;
uniform sampler2D uNormalMap;
uniform sampler2D uArm;
uniform vec2 uGrey; // albedo -> own luma: x = mix 0..1, y = brightness gain

/** The scanned normal in world space, from the screen-space derivative frame -
 * or \`nGeo\` when that frame has COLLAPSED. CP1.11c is why the fallback exists and
 * why it is the fix, not a bandage: a stone 150-200 m out is a handful of pixels
 * wide, its projected uv patch degenerates, \`det\` -> 0 and both frame vectors ->
 * the zero vector. \`normalize(0)\` is 0/0 = NaN, every comparison against NaN is
 * false (so sunSpec's \`ndl <= 0.0\` early-out does not catch it), and the fragment
 * writes NaN. On the canvas that encodes to black - the dark dithered checker LIVE
 * shows at exactly this ring. In the half-float scene target it is worse:
 * \`min(NaN, uClamp)\` hands back uClamp on this driver, so the pixel reaches the
 * bloom prefilter as a full 64-linear tap and the 5-level chain paints the white
 * disc the user reported. A collapsed frame carries no tangent direction, so the
 * only honest answer is the geometric normal: those few pixels lose their grain
 * and stop inventing light. All three tests pass on any stone more than a few
 * pixels across, so the accepted plates do not move. */
vec3 stoneNormal(vec3 nGeo, vec3 world, vec2 uv, vec3 nMap) {
  vec3 dpx = dFdx(world);
  vec3 dpy = dFdy(world);
  vec2 duvpx = dFdx(uv);
  vec2 duvpy = dFdy(uv);
  float det = duvpx.x * duvpy.y - duvpx.y * duvpy.x;
  vec3 r1 = cross(dpy, nGeo);
  vec3 r2 = cross(nGeo, dpx);
  vec3 tanVec = r1 * duvpx.x + r2 * duvpy.x;
  vec3 bitVec = r1 * duvpx.y + r2 * duvpy.y;
  bool frameOk = abs(det) > 1e-8 && length(tanVec) > 1e-6 && length(bitVec) > 1e-6;
  vec3 T = normalize(frameOk ? tanVec : nGeo);
  vec3 B = normalize(frameOk ? bitVec : nGeo);
  // One guard lower as well: T/B/nGeo are finite now, but a normal-map texel whose
  // xy cancels the z term still leaves a zero vector.
  vec3 nRaw = T * nMap.x + B * nMap.y + nGeo * max(nMap.z, 0.1);
  return normalize(length(nRaw) > 1e-6 ? nRaw : nGeo);
}

void main() {
#ifdef KILL_REAL_SCATTER
  // RL2.11c attribution arm: the whole rock layer is gone (every fragment discarded before
  // any fetch), so a box that clears under \`?rk=SCATTER\` is owned by the scanned stones.
  // Absent define = the default path below, byte for byte.
  discard;
#endif
  // The dissolve first: a pixel that is not drawn must not pay for six fetches.
  dissolve(vKeep);

  vec3 albedo = texture2D(uAlbedo, vUv).rgb * vTint;
  /* Neutral grey (): every CC0 rock set in the Poly Haven model
   * catalogue measures warm - mean (r-b)/luma 0.28-0.58 for the sets we ship,
   * measured by tools/measure_rock_colour.mjs - so bare stone read as sandstone.
   * Half the way to its own Rec.709 luma (the agreed weights, applied in
   * linear space) and then 0.8 down: the grain and the per-instance variation
   * survive, the desert hue goes, and the rock stops sitting brighter than the
   * dark mossy ground it stands on. \`uGrey.x\` is the mix (the agreed 0.5
   * still reads brown on a 0.20-luma brown scan, so the default is 0.85) and
   * \`uGrey.y\` the gain; both are GUI knobs in config/scatter.ts. */
  albedo = mix(albedo, vec3(dot(albedo, vec3(0.3, 0.59, 0.11))), uGrey.x) * uGrey.y;
  vec3 arm = texture2D(uArm, vUv).rgb;
  float rough = arm.g;
  float ao = arm.r;

  // Tangent-space normal into world, from the derivative frame (see header).
  vec3 nGeo = normalize(vNormal);
  vec3 nMap = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
  nMap.y = -nMap.y; // the maps are green-up, B below runs down the image (three's GLTFLoader flips it too)
  vec3 n = stoneNormal(nGeo, vWorld, vUv, nMap);

  // the close-up scans: grain and relief of the stone, then moss where it is shaded
  vec3 w = rockWeights(nGeo);
  vec3 fine = rockStone(vRockP * uStoneK.x, w);
  vec3 wide = rockStone(vRockP * uStoneK.y + 0.37, w);
  float grain = fine.x * wide.x * 4.0;
  albedo *= mix(1.0, grain, uStoneK.z);
  n = rockBend(n, w, (fine.yz * 2.0 - 1.0), (wide.yz * 2.0 - 1.0), uStoneK.w);
  float skyOpen = horizonAmbient(vWorld.xz);
  float moss = rockMossCover(vWorld.xz, nGeo, skyOpen);
  if (moss > 0.0) {
    vec3 m = rockMoss(vRockP * uMossK.x, w);
    // arm.b ranks the stone's surface by how much rain water runs and stays there: moss takes the
    // wettest share of it, in tufts; far away, where the map blurs to grey, the same share as a tint
    float edge = arm.b - (1.0 - moss);
    float k = smoothstep(-0.03, 0.05, edge + (m.x - 0.5) * 0.16);
    albedo *= 1.0 - 0.35 * smoothstep(-0.22, 0.0, edge); // the damp rim of a run
    k = mix(k, moss, smoothstep(14.0, 60.0, vViewZ));
    albedo = mix(albedo, mix(uMossLo, uMossHi, m.x), k);
    n = normalize(mix(n, rockBend(nGeo, w, m.yz * 2.0 - 1.0, vec2(0.0), uMossK.y), k));
    rough = mix(rough, 1.0, k);
    ao = mix(ao, 0.55 + 0.6 * min(m.x, 0.75), k);
  }
  albedo = wetAlbedo(albedo, n.y);

  // The same three terms the terrain computes at this exact world point. The shadow term
  // takes the GEOMETRIC normal, so a scanned stone biases its own acne away the way the
  // ground under it does (lib/shadow.glsl), not the normal-mapped one.
  vec3 key = vegKeyAt(vWorld, nGeo, vViewZ);
  vec3 viewDir = normalize(cameraPosition - vWorld);
  // Scanned AO dims the ambient fully and the key by GROUND_AO_ON_KEY (the POC
  // rule the ground uses, hard-coded here so the two files cannot drift apart).
  vec3 keyAO = key * mix(1.0, ao, 0.35);
  // CP1.9s: a stone at a slope foot sees less sky than one on the crest, and the
  // hemisphere is most of a stone's light at these hours. Ambient only (see terrainLight).
  vec3 lit = hemiLambertAO(
    n, albedo, uKeyDir, keyAO, uSkyColor, uGroundColor, ao * skyOpen) +
             sunSpec(n, viewDir, uKeyDir, keyAO, rough, uWet);

  // Aerial perspective: the one shared expression (lib/atmosFog.glsl), so a
  // rock at the draw edge arrives at the same colour as the hillside it
  // dissolves into.
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,V=`/* scatter.vert.glsl (PV-a) - plant one scanned rock on the DRAWN terrain.
 * Spaces: aXZ / aCuts / uCamXZ world metres (+Y up); out = world + clip.
 * Attributes - one interleaved 13-float record per instance, the layout
 * src/world/scatter/scatter.ts writes (INSTANCE_STRIDE):
 *   aXZ       vec2  instance root, world XZ
 *   aCuts     vec3  the PLANTED BASE: the R2 cut channels at aXZ minus the sink
 *   aRotTilt  vec4  yaw as cos/sin, then the lean axis-angle (x, z), y implicit 0
 *   aParams   vec3  uniform scale, albedo gain, model index (the mesh already is
 *                   one model, so the shader does not read this one)
 *   aBirth    float the uTime second this instance became drawable
 *             (lib/vegReveal.glsl ramps the keep from it)
 * Uniforms: uCuts (lib/cuts.glsl), uCamXZ this frame's camera XZ,
 *   uFade (x = distance where the far dissolve starts, y = its width, metres).
 * Outputs (varyings): vWorld/vNormal world, vUv the scan's own uv, vTint the
 *   albedo gain, vViewZ for fog, vKeep 1 = solid, 0 = fully dissolved.
 * Invariants: the height comes from \`cutsBlend\` - the same expression the terrain
 *   vertex shader evaluates at the same world XZ - so a rock cannot drift off the
 *   surface it stands on while the LOD cuts cross over as the camera moves, which
 *   is the artifact this whole file exists to avoid. The channels are already
 *   sunk, so nothing here needs to know the model's height.
 *   - the arrival ramp (lib/vegReveal.glsl): a rock whose cell landed this
 *     frame dithers in over \`uRevealS\` instead of appearing at full strength.
 * How to change safely: the transform (yaw-then-lean) is lib/vegPlace.glsl,
 *   shared with shrub/tree - the ORDER and the tilt bound live there. */
#include "lib/cuts.glsl"
#include "lib/vegPlace.glsl"
#include "lib/vegReveal.glsl"
#include "lib/horizonRule.glsl"

uniform vec2 uCamXZ; // camera world XZ, metres
uniform vec2 uFade; // dissolve start m, ramp width m

attribute vec2 aXZ;
attribute vec3 aCuts;
attribute vec3 aParams;

varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying float vTint;
varying vec3 vRockP; // metres in the stone's own frame, shifted per instance (rockSkin.glsl)
varying float vViewZ;
varying float vKeep;
#ifdef HZ_RULE
varying float vHaze; // horizon rule: how far into its leave this rock is (haze weight)
#endif

void main() {
  vec3 p;
  vec3 n;
  vegPlace(position, normal, aParams.x, p, n);

  // from the root, not from vWorld: the ground's LOD cuts move vWorld.y as you walk
  vRockP = p + vec3(fract(aXZ.x * 0.371), 0.0, fract(aXZ.y * 0.457)) * 9.0;

  float base = cutsBlend(aCuts, aXZ, uCamXZ);
  vWorld = vec3(aXZ.x, base, aXZ.y) + p;
#ifdef HZ_RULE
  // horizon rule (src/lod/horizonRule.ts): aParams.z is this rock's own far edge
  // (packed by cellPlanner); it sinks over its band and hazes, no dissolve.
  float dz = distance(aXZ, uCamXZ);
  vec2 hz = hzLeave(aXZ, dz, aParams.z, aParams.z < uFade.x ? HZ_CRUMB_BAND : uFade.y);
  vWorld.y -= hz.x * HZ_SINK_DEPTH * aParams.x;
  vHaze = hz.y;
#endif
  vNormal = normalize(n);
  vUv = uv;
  vTint = aParams.y;

  vec4 mv = viewMatrix * vec4(vWorld, 1.0);
  vViewZ = -mv.z;
  // The dissolve is decided per INSTANCE (not per pixel) from the same planar
  // distance the CPU used to pick the LOD, so the last \`uFade.y\` metres before
  // the draw edge fade instead of popping out of existence.
  float d = distance(aXZ, uCamXZ);
#ifdef HZ_RULE
  vKeep = hz.x < 1.0 ? vegArrive(aXZ) : 0.0;
#else
  // 12-16 (user: "weird terrain texture block square ... fixed long ago, reappeared"):
  // the rock far fade resolves per INSTANCE with the RL2.11e/g coin, never per pixel.
  // A rock resting inside [uFade.x, uFade.x + uFade.y] held a fractional keep forever,
  // and the 4x4 dissolve dither turned every such rock patch into a dotted square on the
  // ground (fly view, coast_forest). Same statistics, one surface per pixel.
  float far = clamp((uFade.x + uFade.y - d) / max(uFade.y, 1e-3), 0.0, 1.0);
  vKeep = (far > vegCoin(aXZ) ? 1.0 : 0.0) * vegArrive(aXZ);
#endif
  gl_Position = projectionMatrix * mv;
}
`,H=`/* shadowDepth.frag.glsl - the caster fragment for the sun's depth maps.
 * Purpose: write nothing but depth. Every caster in the world already has a vertex shader
 * that puts its vertices exactly where the colour pass draws them, so the depth variant
 * reuses that vertex shader (\`shadowCasters.depthMaterialFor\`) and needs a fragment that
 * only decides whether this pixel exists.
 * Inputs: \`vKeep\` from the caster's own vertex shader (the distance dissolve), and under
 * ALPHA_TEX the main material's coverage sampler plus \`vUv\`. ALPHA_TEX is a define whose
 * VALUE names the sampler (\`{ ALPHA_TEX: 'uLeaf' }\`), set per caster by \`depthMaterialFor\`.
 * Under ALPHA_LEAF the caster also publishes \`vLeaf\` (see below).
 * Outputs: no colour (\`colorWrite: false\` on the material); the depth the vertex stage wrote.
 * Invariants: the dissolve and the alpha test are the SAME tests as the colour pass, so a
 * plant that is half-faded casts a half-faded shadow - a shadow that appears before the
 * object does is the bug this file exists to prevent; the threshold is the colour pass's
 * mip-aware \`cutoutThreshold\` (lib/cutout.glsl), not a second knob. CP1.4 changed the bare
 * 0.5 to that call: an ez-tree leaf sprite's mip mean is ~0.15, so a fixed 0.5 would delete
 * a distant crown's shadow whole instead of letting it go solid. \`gl_FragColor\` is written
 * for the driver only.
 * How to change safely: a caster whose vertices move for another reason (wind sway in a
 * later phase) needs that offset in its vertex shader, not here; if a caster needs a
 * different coverage test, add a second define rather than a branch. */
#include "lib/dither.glsl"
#include "lib/cutout.glsl"

varying float vKeep;
#ifdef ALPHA_TEX
varying vec2 vUv;
uniform sampler2D ALPHA_TEX;
#endif
// ALPHA_LEAF: this caster is ONE mesh holding solid parts (bark, twigs) and alpha-cut leaf
// cards, and its vertex shader already says which is which in \`vLeaf\` (\`aPart\`). The colour
// pass cuts only where vLeaf > 0.5 - a twig's uv indexes the leaf map at mostly-transparent
// texels, and cutting on it discarded every trunk in the world (the V1a "nothing renders"
// bug) - so the depth pass must gate the same way or a tree casts its leaves and no trunk.
#ifdef ALPHA_LEAF
varying float vLeaf;
#endif

void main() {
  dissolve(vKeep);
#ifdef ALPHA_TEX
  float cover = texture2D(ALPHA_TEX, vUv).a;
#  ifdef ALPHA_LEAF
  cover = mix(1.0, cover, step(0.5, vLeaf));
#  endif
  if (cover < cutoutThreshold(ALPHA_TEX, vUv, 0.5)) discard;
#endif
  gl_FragColor = vec4(1.0);
}
`,Vt=`/* shoreSwash.glsl - the WebGPU terrain's swash source (S4).
 * Purpose: give the TSL material the SAME swash field the WebGL terrain paints with,
 * instead of a second hand-written copy. This file is only a wrapper: the maths is
 * lib/shore.glsl's swash() (travel-time field -> film thickness, leading-edge foam,
 * wetness), so the two backends cannot drift in a constant.
 * Inputs: xz (world metres) and hgt (ground height above the sea line, m); every
 * uniform and the four shore maps come from the shared bag (U), bound by
 * render/tsl/terrainShoreTsl.ts from the SAME slots the WebGL material uses. It includes
 * lib/shore.glsl only (PI is that chunk's own local) and declares the one uniform the
 * chunk reads but does not declare.
 * Outputs: vec3(film m, edge foam 0..1, wetness 0..1), exactly swash()'s contract.
 * Invariants: no new numbers here; the wrapper adds nothing the GLSL does not do.
 * How to change safely: change lib/shore.glsl and check the SEA_SHORE pair; this file
 * stays a pass-through. */
// shore.glsl reads uTime but does not declare it (each pass declares its own), so the
// wrapper supplies it exactly like terrain.frag.glsl does.
uniform float uTime;
// swash never reads the shore height channel; keep the terrain at its existing
// sampler count by not binding the whole-world depth map here
#define SHORE_NO_WORLD_DEPTH 1
#include "lib/shore.glsl"
#undef SHORE_NO_WORLD_DEPTH

vec3 shoreSwash(vec2 xz, float hgt) {
  return swash(xz, hgt);
}

// GROUND-V2: expose lib/shore.glsl's own coast signed distance to the TSL terrain
// sand paint, so both backends read the exact same bake (no second distance field).
vec4 shoreSdfSample(vec2 xz) {
  return shoreSample(xz);
}

/** GROUND-V2: shared swash body using the shore field the terrain already fetched
 * for the sand band (no second texture lookup per ground pixel). */
vec3 shoreSwashWithSample(vec2 xz, float hgt, vec4 sh) {
  return swashWithShore(xz, hgt, sh);
}
`,U=`// skyDome.frag.glsl - the dome's fragment stage (analytic sky, clouds).
// Purpose: evaluate the sky for one view direction and composite the cloud sheet
// into it, so the dome, the sea's mirror and the terrain's fog show the same
// weather (they all call the same two chunk functions).
// Uniforms: uSunDir the ASTRONOMICAL sun (the disc and the sunset glow must sit
//   where the sun really is, not at the night-blended key light);
//   uSkyParams/uSkyTune/uSkyMoon for lib/sky.glsl; uTime, uWindDir, uWindSpeed
//   for the sheet's drift; uCloudTex/uCloudShape/uCloudGeom/uCloudLit/
//   uCloudAmbient/uCloudShadow come from lib/clouds.glsl, which declares them.
//   All of them are the shared object U (render/shared/uniforms.ts), spread by
//   the material, so nothing is copied per frame.
// Varyings: vDir - object-space position on the sphere, i.e. the view ray.
// Spaces: world for dir and for the sheet's ground hit; \`cameraPosition\` is the
//   three.js built-in eye position.
// Order matters: lib/sky.glsl BEFORE lib/clouds.glsl (cloudOverSky calls
// skyHgPhase). Tonemapping/colour space run last, so the sky lands on the same
// curve as fully-fogged terrain - the reason the horizon has no band.

#include "lib/sky.glsl"
#include "lib/clouds.glsl"

varying vec3 vDir;
uniform vec3 uSunDir;
uniform float uTime;
uniform vec2 uWindDir;
uniform float uWindSpeed;

void main() {
  vec3 dir = normalize(vDir);
  vec3 sun = normalize(uSunDir);
  vec3 sky = skyRadiance(dir, sun);
  sky = cloudOverSky(sky, dir, cameraPosition, sun, uWindDir * uWindSpeed, uTime);
  gl_FragColor = vec4(sky, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,W=`// skyDome.vert.glsl - the dome's vertex stage.
// Purpose: turn a sphere around the eye into a full-screen direction field.
// Uniforms: none of its own; the three.js matrices (modelViewMatrix,
//   projectionMatrix) place the dome, which skyDome.ts moves onto the eye.
// Varyings: vDir - the object-space position, which on a centred sphere IS the
//   view ray direction; translation never enters it, so moving the dome with the
//   camera cannot skew the sky.
// Spaces: object for vDir; clip for gl_Position, with z pinned to w so the dome
//   always sits on the far plane (the three.js Sky trick) and its radius of
//   100 m never matters.

varying vec3 vDir;

void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position.z = gl_Position.w;
}
`,Ht=`/* terrain/terrainDebug.glsl - \`?dbg=N\` views of the terrain (compiled only in
 * the STRAND_DEBUG_VIEWS variant). Each view replaces the lit colour with ONE
 * stage's own answer - no lighting, cloud, shore or fog unless named - so a
 * patch on screen can be traced to the stage that painted it. The view list,
 * by number, is in src/debug/debugViews.ts and docs/CODEMAP.md.
 * Groups: terrainDebugRules (1-5 splat), terrainDebugProbe (6-15 node/normal/
 * light/fog), terrainDebugBlend (16-31 blend and grids), terrainDebugFields
 * (32-50 fields, grass floor, moss, macro, NaN), terrainDebugReal (60-79 realism mode). */

struct TerrainDebugCtx {
  GroundOut go;
  GroundDebug dbg;
  TerrainLit tl;
  ShorePaint sp;
  vec3 col;       // albedo after every paint, before light
  vec3 lit;       // the normal lit colour
  float parentW;  // own -> parent normal weight
  vec4 nLow;      // raw LOW normal grid texel
  vec3 n;         // the shading normal the key term lights with (realism view 61)
};

/** Dev-only (RL1 CP1.3c): the world point __STRAND.shadowProbe() measured on the CPU, so view
 * 62 projects the SAME point the CPU projected. Written by the probe only; nothing else sets it. */
uniform vec3 uProbeWorld;

/** CP2.5c view 67 only: the metres of view depth the grey ramp spans (0 = black at the eye,
 * white at this distance). A debug ramp, not a tunable - it frames the 10-20 m blade-end band. */
const float BLADE_DEBUG_MAX_M = 50.0;

/** Layer id -> flat colour (order = config/materials.ts MATERIALS_V1).
 * RL3.1b: the three REAL-only rows (8 thatch, 9 litter, 10 scree) have colours too, so
 * \`?dbg=1\` can NAME them. Before this they fell into the grey fallback, which is also
 * "no runner-up", so the mode that is supposed to show them was blind to them.
 * snow (7) got its own near-white so grey stays reserved for "nothing there".
 * The trio reads as the earth family it is (brown / deep humus purple / pale stone),
 * each one a step away from the eight live colours it could be confused with. */
vec3 debugLayerColour(int layer) {
  if (layer == 0) return vec3(0.90, 0.20, 0.20); // grass_ground  red
  else if (layer == 1) return vec3(0.20, 0.85, 0.20); // forest_floor  green
  else if (layer == 2) return vec3(0.95, 0.90, 0.20); // dirt  yellow
  else if (layer == 3) return vec3(0.20, 0.35, 0.95); // gravel  blue
  else if (layer == 4) return vec3(0.90, 0.25, 0.90); // rock  magenta
  else if (layer == 5) return vec3(0.20, 0.85, 0.90); // cliff_rock  cyan
  else if (layer == 6) return vec3(0.95, 0.55, 0.15); // sand  orange
  else if (layer == 7) return vec3(0.95, 0.96, 0.98); // snow  near-white
  else if (layer == 8) return vec3(0.55, 0.30, 0.10); // meadow_thatch  brown (real)
  else if (layer == 9) return vec3(0.45, 0.15, 0.55); // forest_litter  humus purple (real)
  else if (layer == 10) return vec3(0.65, 0.75, 0.85); // scree  pale stone (real)
  return vec3(0.62, 0.62, 0.62); // grey: -1, no runner-up
}

/** White line along this node's border (width ~1.5 px). */
float debugNodeEdge() {
  vec2 nl = (vWorld.xz - uOrigin) / max(uSize, 1.0);
  float e = min(min(nl.x, 1.0 - nl.x), min(nl.y, 1.0 - nl.y));
  float w = max(fwidth(vWorld.x), fwidth(vWorld.z));
  return 1.0 - smoothstep(0.0, w * 1.5, e * uSize);
}

/** 1 winner layer, 2 runner-up share, 3 rule inputs (slope/curv/moist),
 * 4 runner-up layer, 5 scan slot (black = base scan). */
bool terrainDebugRules(int v, TerrainDebugCtx c, inout vec3 lit) {
  if (v == 1) lit = debugLayerColour(c.go.layerOut);
  else if (v == 2) lit = mix(vec3(0.03), vec3(1.0, 0.95, 0.25), clamp(c.go.secondWeight * 2.0, 0.0, 1.0));
  else if (v == 3) lit = vec3(clamp(c.go.ruleFields.x / 60.0, 0.0, 1.0),
                              clamp(c.go.ruleFields.y * 0.5 + 0.5, 0.0, 1.0),
                              clamp(c.go.ruleFields.z, 0.0, 1.0));
  else if (v == 4) lit = debugLayerColour(c.go.secondLayer);
  else if (v == 5) {
    float s = c.go.variantSlot;
    lit = s < 0.5 ? vec3(0.02)
        : (s < 1.5 ? vec3(1.0, 0.1, 0.1)
        : (s < 2.5 ? vec3(0.1, 1.0, 0.1)
        : (s < 3.5 ? vec3(0.15, 0.3, 1.0) : vec3(0.55, 0.55, 0.06))));
  } else return false;
  return true;
}

/** 6 node id, 7 shading normal, 8 height wrapped 16 m, 9 swash mask,
 * 10 caustic net, 11 albedo only, 12 light transfer (white albedo),
 * 13 key visibility, 14 scanned AO/roughness, 15 fog transmission. */
bool terrainDebugProbe(int v, TerrainDebugCtx c, inout vec3 lit) {
  vec3 dN = c.go.nrm;
  if (v == 6) lit = mix(lit, vec3(hash12(floor(uOrigin * 0.001)) * 0.618,
                                 fract(log2(max(uSize, 1.0)) * 0.37), 0.5), 0.5);
  else if (v == 7) lit = dN * 0.5 + 0.5;
  else if (v == 8) lit = vec3(fract(vWorld.y * 0.0625), 0.0, 0.0);
  else if (v == 9) lit = vec3(clamp(c.sp.sw.x * 3.333, 0.0, 1.0), c.sp.wet, c.sp.foam);
  else if (v == 10) lit = vec3(c.tl.depth > 0.0 ? clamp(c.tl.caustic * 0.25, 0.0, 1.0) : 0.0);
  else if (v == 11) lit = c.col;
  else if (v == 12) lit = hemiLambertAO(dN, vec3(1.0), uKeyDir, c.tl.keyAO, uSkyColor, uGroundColor, 1.0);
  else if (v == 13) lit = vec3((1.0 - c.tl.cloudShade) * mix(1.0, c.go.sr.y, GROUND_AO_ON_KEY));
  else if (v == 14) lit = vec3(c.go.sr.y, c.go.sr.x, 0.0);
  else if (v == 15) lit = exp2Fog(vec3(1.0), vViewZ, vec3(0.0), c.tl.fogD);
  else return false;
  return true;
}

/** 16 node + far-tile grids, 17 tile stream state, 18 stored mean, 19 textured
 * blend, 20 texFade, 21 selector, 22 top-K miss, 23 landform slope, 24 curvature,
 * 27-30 blend dump, 31 node borders only. */
bool terrainDebugBlend(int v, TerrainDebugCtx c, inout vec3 lit) {
  GroundDebug d = c.dbg;
  if (v == 16) {
    float farTileM = max(uMatTile[0].y, 0.05); // layer 0's far tile as reference cell
    vec2 fc = abs(fract(vWorld.xz / farTileM) - 0.5);
    float wpx = max(fwidth(vWorld.x), fwidth(vWorld.z));
    lit = mix(lit, vec3(1.0), debugNodeEdge());
    lit = mix(lit, vec3(1.0, 0.0, 1.0), 1.0 - smoothstep(0.0, wpx * 1.5, (0.5 - max(fc.x, fc.y)) * farTileM));
  } else if (v == 17) {
    vec3 st = uTileState.x < 0.5 ? vec3(0.10, 0.65, 0.15)
        : (uTileState.x < 1.5 ? vec3(0.85, 0.08, 0.08) : vec3(0.95, 0.75, 0.10));
    st.b = clamp(uTileState.y / 2000.0, 0.0, 1.0);
    lit = mix(st, vec3(1.0), debugNodeEdge());
  } else if (v == 18) lit = d.avg;
  else if (v == 19) lit = d.tex;
  else if (v == 20) lit = vec3(d.fade);
  else if (v == 21) lit = vec3(clamp(d.sel.x / 4.0, 0.0, 1.0), clamp(d.sel.y / 8.0, 0.0, 1.0), clamp(d.sel.z, 0.0, 1.0));
  else if (v == 22) lit = vec3(d.fifth * 20.0);
  else if (v == 23) lit = vec3(clamp(d.landSlope / 60.0, 0.0, 1.0));
  else if (v == 24) lit = vec3(clamp(d.curv * 0.5 + 0.5, 0.0, 1.0));
  else if (v == 27) lit = vec3(d.useTex, d.n / 4.0, clamp(d.hs, 0.0, 1.0));
  else if (v == 28) lit = vec3(d.fade, clamp(d.hs, 0.0, 1.0), clamp(d.tex.r, 0.0, 1.0) * 0.5);
  else if (v == 29) lit = d.weights.xyz;
  else if (v == 30) lit = vec3(d.weights.w, d.layers.x / 8.0, d.layers.y / 8.0);
  else if (v == 31) lit = vec3(debugNodeEdge());
  else return false;
  return true;
}

/** 32 forest field, 33 grass tint weight, 34 floor colour, 35 layer grass
 * density, 36 light transfer (dark albedo), 37 sun N.L, 38 ambient, 39 normal y
 * stretched, 40 own->parent normal weight, 41 macro (x, dry), 42 xz/64,
 * 43 xz 1 m, 44 macro step, 45 xz 2 m, 46 NaN paint, 47 albedo, 48/49 LOW
 * normal slope (parent / own), 50 moss mask. */
bool terrainDebugFields(int v, TerrainDebugCtx c, inout vec3 lit) {
  // 69 (CP2.10): view depth as grey over 0-100 m - places the 38/42 m hand-over
  // boxes at h1. (?dbg=64 was asked for; 64 is the cascade depth ramp, CP2.5c.)
  if (v == 69) { lit = vec3(clamp(vViewZ / 100.0, 0.0, 1.0)); return true; }
  GroundDebug d = c.dbg;
  vec3 dN = c.go.nrm;
  if (v == 32) lit = vec3(d.forest);
  else if (v == 33) lit = vec3(d.gd);
  else if (v == 34) lit = d.grassCol;
  else if (v == 35) lit = vec3(d.dens * 0.5);
  else if (v == 36) lit = hemiLambertAO(dN, vec3(0.12), uKeyDir, c.tl.keyAO, uSkyColor, uGroundColor, 1.0);
  else if (v == 37) lit = vec3(max(dot(dN, normalize(uKeyDir)), 0.0) * 2.0);
  else if (v == 38) lit = mix(uGroundColor, uSkyColor, 0.5 + 0.5 * dN.y) * 2.0;
  else if (v == 39) lit = vec3(pow(clamp(dN.y, 0.0, 1.0), 12.0));
  else if (v == 40) lit = vec3(c.parentW);
  else if (v == 41) lit = vec3(d.m.x * 0.5 + 0.5, d.m.y * 0.5 + 0.5, 0.0);
  else if (v == 42) lit = vec3(fract(d.xz.x / 64.0), fract(d.xz.y / 64.0), 0.0);
  else if (v == 43) lit = vec3(fract(d.xz.x), fract(d.xz.y), 0.0);
  else if (v == 44) lit = vec3(clamp(d.macroStep * 200.0, 0.0, 1.0));
  else if (v == 45) lit = vec3(fract(d.xz.x * 0.5), fract(d.xz.y * 0.5), 0.0);
  else if (v == 46) lit = (any(isnan(lit)) || any(isinf(lit))) ? vec3(1.0, 0.0, 1.0) : lit * 0.15;
  else if (v == 47) lit = c.col;
  else if (v == 48 || v == 49) {
    vec3 nn = unpackNormal(v == 48 ? c.nLow.zw : c.nLow.xy);
    lit = vec3(clamp(degrees(atan(length(nn.xz), max(nn.y, 1e-5))) / 60.0, 0.0, 1.0));
  } else if (v == 50) lit = vec3(d.moss);
  else return false;
  return true;
}

/** 60 the shadow cascade bands (realism R1 CP1.2): red = cascade 0, green = 1, blue = 2,
 * split at uShadowSplit.x / .y. It reads the SAME uniform the shadow term will read (Recipe
 * I step 2: never a copy), so a band edge on screen is exactly where the shader will hand
 * the map over - and where the blend band of .w metres will sit. */
/** 61 the shadow LOOKUP (realism R1 CP1.3): red = no cascade map holds this point at all,
 * green = the coverage the shading would use (bright = lit, dark = shadowed), blue = which
 * cascade answered. Red everywhere means the world-to-map transform is wrong; no red and no
 * dark means the maps are empty, which are two different bugs with the same symptom. It calls
 * the same \`shadowProbe\` that reads the same uniforms as the shading (Recipe I). */
/* 68 (planner fc222be, RL2.5c-3): the stand-in weight itself, \`siK = gd x (1 - cover)\` -
 * exactly what RL2.5c-2's tint and RL2.5c-3's mottle are multiplied by. White = this ground
 * IS standing in for the canopy, black = it is the floor under blades (cover 1) or ground
 * the grass paint never claimed (gd 0). Read it WITH \`?blades=0\` (the blade kinds gone):
 * where siK is dark WITH blades and bright without them, the blades own the pixel and the
 * term is alive but occluded, not dead - the distinction RL2.5c-2's "byte-identical at c1"
 * left open, and the one the band mask cannot make (blades and ground both read green). */
/* terrainDebugReal views (notes kept out of the body so it stays under the function cap;
 * the program is unchanged):
 * - 60: which shadow cascade (red 0, green 1, blue 2).
 * - 61: the shadow probe at this pixel.
 * - 62: does the FRAGMENT SHADER's uShadowVP1 hold the matrix U holds? \`uProbeWorld\` is the
 *   world point __STRAND.shadowProbe() measured on the CPU (the ground under the screen
 *   centre), so the whole frame answers at once: GREEN = the GPU's projection of it is
 *   inside [0,1] like the CPU's, RED = it is not, i.e. the program's matrix differs (CP1.3c).
 * - 63: the world position the shading hands the shadow lookup, at 1 cycle / 100 m. It must
 *   slide smoothly; blocky, static or saturated colour means vWorld is not world space.
 * - 64: the view depth the cascade choice uses, ramped over the far split (uShadowSplit.z,
 *   160 m). Black at the eye, white at the cascade-2 edge.
 * - 65 (CP1.8): lib/horizon.glsl's answer for this point and the current sun - white = the
 *   sun clears the DEM skyline, dark = a mountain owns it. \`?rk=HORIZON\` -> white.
 * - 66 (CP1.9s): the SKY half of the same map - the fraction of the dome this point sees
 *   (the ambient multiplier). Crest white, hollow grey; flat white = the bake never ran.
 * - 67 (CP2.5c): view depth as grey over 0-50 m, the band of the blade fade and the canopy
 *   stand-in (lib/bladeCover.glsl): a pixel the stand-in changed must read past the fade
 *   start (7.35 m = code 37).
 * - 68: grass cover x (1 - blade cover) - where the stand-in carries the canopy.
 * - 70 (RL2.11e): the depth checker detector. \`fract(viewZ / 20 m)\` turns any pixel-to-pixel
 *   depth alternation into speckle, while a single surface reads as a smooth band. */
bool terrainDebugReal(int v, TerrainDebugCtx c, inout vec3 lit) {
  if (v == 60) {
    int i = vViewZ < uShadowSplit.x ? 0 : (vViewZ < uShadowSplit.y ? 1 : 2);
    lit = i == 0 ? vec3(1.0, 0.0, 0.0) : (i == 1 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0));
    return true;
  }
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW)
  if (v == 61) {
    vec3 q = shadowProbe(vWorld, c.n, vViewZ);
    lit = vec3(1.0 - q.x, q.y, q.z);
    return true;
  }
  if (v == 62) {
    vec4 q = uShadowVP1 * vec4(uProbeWorld, 1.0);
    vec3 s = q.xyz / q.w;
    bool inside = s.x >= 0.0 && s.x <= 1.0 && s.y >= 0.0 && s.y <= 1.0 && s.z >= 0.0 && s.z <= 1.0;
    lit = inside ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    return true;
  }
#endif
  if (v == 63) {
    lit = vec3(fract(vWorld.xz * 0.01), 0.0);
    return true;
  }
  if (v == 64) {
    lit = vec3(vViewZ / uShadowSplit.z, 0.0, 0.0);
    return true;
  }
  if (v == 65) {
    lit = vec3(horizonShade(vWorld.xz, uSunDir));
    return true;
  }
  if (v == 66) {
    lit = vec3(horizonSkyVis(vWorld.xz));
    return true;
  }
  if (v == 67) {
    lit = vec3(clamp(vViewZ / BLADE_DEBUG_MAX_M, 0.0, 1.0));
    return true;
  }
  if (v == 68) {
    lit = vec3(clamp(c.go.grassCover * (1.0 - bladeCoverAt(vViewZ)), 0.0, 1.0));
    return true;
  }
  if (v == 70) {
    lit = vec3(fract(vViewZ / 20.0));
    return true;
  }
  return false;
}

vec3 terrainDebugView(int v, TerrainDebugCtx c) {
  vec3 lit = c.lit;
  if (terrainDebugRules(v, c, lit)) return lit;
  if (terrainDebugProbe(v, c, lit)) return lit;
  if (terrainDebugBlend(v, c, lit)) return lit;
  if (terrainDebugReal(v, c, lit)) return lit;
  terrainDebugFields(v, c, lit);
  return lit;
}
`,Ut=`/* terrain/terrainLight.glsl - light the shaded ground, then fog it.
 *
 * Same rig as every world material (lib/lighting.glsl): hemisphere ambient x
 * scanned AO, the key dimmed by the cloud shadow (only the key: a cloud takes
 * the sun, not the sky) and by GROUND_AO_ON_KEY of the AO, sun + sky specular
 * with the shared wet sheen. Under the sea line the bed gives way to the water
 * body colour (Beer-Lambert cover) and the direct sun carries the caustic net
 * from the entry point of the refracted ray. Aerial perspective: the fog colour
 * is the sky along this view ray (cloud-overridden), altitude-falloff exp2.
 * How to change safely: the aerial perspective is the shared chunk
 *   lib/atmosFog.glsl (grass/forb/scatter/tree reach it through vegLight) -
 *   materials disagreeing about the sun or the haze is the "vegetation from
 *   another game" look. The hemisphere/key terms below still need mirroring
 *   in the vegetation fragment shaders. */

#include "lib/atmosFog.glsl"

struct TerrainLit {
  vec3 lit;        // fogged linear radiance
  float cloudShade;
  vec3 keyAO;      // key after cloud + AO (debug 12, 36)
  float fogD;      // fog density (debug 15)
  float caustic;   // caustic multiplier (debug 10)
  float depth;     // metres below the sea line
};

/** The caustic net the bed's direct sun gets (1 = undisturbed). */
float terrainCaustic(float depth) {
  if (!(depth > 0.0 && uCausticGain > 0.0)) return 1.0;
  vec3 rs = refract(-uKeyDir, vec3(0.0, 1.0, 0.0), 0.751879699); // 1/1.33
  vec2 entryXZ = vWorld.xz + rs.xz * (depth / rs.y);
  float lod = log2(max(abs(fwidth(vWorld.x)), abs(fwidth(vWorld.z))) * CAUSTIC_TEXELS_PER_M);
  return waveCaustic(entryXZ, depth, lod);
}

TerrainLit terrainLight(vec3 col, vec3 detailN, vec3 n, vec2 sr, float wet) {
  TerrainLit t;
#ifdef KILL_CLOUD
  // cost-probe arm (\`?tk=CLOUD\`): the cloud sheet's key dimming only. Its
  // inputs (world XZ, sun, wind, time) stay live in atmosFog below, so this
  // arm prices cloudShadowAt itself.
  t.cloudShade = 0.0;
#else
  t.cloudShade = cloudShadowAt(vWorld.xz, uSunDir, uWindDir * uWindSpeed, uTime);
#endif
  vec3 key = uKeyColor * (1.0 - t.cloudShade);
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW)
  // The occluder term, on the key only: the sky bounce and the fog stay as they are, so a
  // shadow darkens toward the light's colour, not toward black (SHADING.md §4).
  key *= sunShadowAt(vWorld, n, vViewZ);
#endif
  vec3 viewDir = normalize(cameraPosition - vWorld);
  t.keyAO = key * mix(1.0, sr.y, GROUND_AO_ON_KEY);
  float sheen = min(1.0, uWet + wet * uShoreC.w);
  t.depth = uSeaLevel - vWorld.y;
  t.caustic = terrainCaustic(t.depth);
  vec3 sunKey = t.keyAO * mix(1.0, t.caustic, uCausticGain);
  // CP1.9s (ADOPT_PETALWAKE C): how much of the sky dome this ground point sees. It
  // rides in the AO argument, which hemiLambertAO multiplies into the ambient ONLY - the
  // key keeps every lumen, so a hollow goes cool and skyless rather than under-exposed
  // the way a term on both lights would. One fetch pair per fragment, and the map is the
  // CP1.8 bake: no new texture, no new memory, no new bake pass.
  float ao = sr.y * horizonAmbient(vWorld.xz);
  vec3 lit = hemiLambertAO(detailN, col, uKeyDir, sunKey, uSkyColor, uGroundColor, ao);
#ifdef KILL_SPEC
  // cost-probe arm (\`?tk=SPEC\`): both specular terms. viewDir, sheen and the
  // roughness stay live in the 1e-30 sink (uniform-scaled, unfoldable), so the
  // arm prices the two BRDF calls and not their inputs.
  lit += uSize * 1e-30 * vec3(viewDir.x + viewDir.z, sheen, sr.x);
#else
  lit += sunSpec(detailN, viewDir, uKeyDir, sunKey, sr.x, sheen) +
         skySpec(detailN, viewDir, uSkyColor, sr.x, sheen);
#endif
  if (t.depth > 0.0) {
    float cover = 1.0 - exp(-t.depth * uWaterAbsorb);
    vec3 bed = hemiLambert(n, uWaterDeep, uKeyDir, sunKey, uSkyColor, uGroundColor);
    if (!OFFB(256)) lit = mix(lit, bed * uBedLight, cover);
  }
#ifdef KILL_FOG
  // cost-probe arm (\`?tk=FOG\`): aerial perspective off. \`lit\` is still written
  // out, so nothing upstream dies; this arm prices atmosFog (its sky-along-ray
  // colour, the cloud override and the altitude exp2).
  t.fogD = 0.0;
  t.lit = lit;
#else
  t.lit = atmosFog(
    lit, vWorld, vViewZ, t.fogD,
    uSunDir, uWindDir * uWindSpeed, uTime, uFogHeight, uFogDensity, uFogBank
  );
#endif
  return t;
}
`,Wt=`/* terrain/terrainNormal.glsl - the terrain's shading normal and landform normal.
 *
 * Each node has three normal grids (one per LOD cut, RGBA16 65x65, written by
 * workers/terrainJob.ts): xy = nx,nz at the node's own step, zw = the same cut
 * at the PARENT step. Per pixel: own -> parent by the morph weight (evaluated
 * at the surface point, so both sides of a node border agree), the rim texel
 * pulled onto zw where the neighbour is coarser (uEdgeBlend +1) or pinned to
 * own where it is finer (-1), then the cut blend by the live camera distance
 * (lib/cuts.glsl), so the shade follows the height the vertex stage drew.
 * The LANDFORM normal is the LOW cut alone (160 m band-limited): the material
 * rules threshold on it, so a 3 m dip cannot move a material boundary.
 * How to change safely: GRID_N comes from lib/grid.glsl (included at the top
 *   of terrain.frag.glsl); it mirrors quadtree.GRID / terrainSystem.GRID_N.
 *   A corner texel lies on two edges; where -1 meets +1 it cancels to the morph
 *   ramp (the least-bad choice, one texel per junction; seamCheck.ts skips it). */

vec3 unpackNormal(vec2 xz) {
  return vec3(xz.x, sqrt(max(0.0, 1.0 - dot(xz, xz))), xz.y);
}

/** Own -> parent weight at this pixel: the morph ramp, overridden on the rim. */
float terrainParentWeight() {
  vec2 lat = vTex * GRID_N - 0.5; // lattice index in [0, GRID_N-1]
  vec2 far = vec2(GRID_N - 1.0) - lat;
  float w = clamp((length(vWorld.xz - uMorphCam) - uMorphSplit) / uMorphSplit, 0.0, 1.0);
  vec4 sel = vec4(
    lat.x < 0.5 ? 1.0 : 0.0,
    far.x < 0.5 ? 1.0 : 0.0,
    lat.y < 0.5 ? 1.0 : 0.0,
    far.y < 0.5 ? 1.0 : 0.0
  );
  float eb = clamp(dot(uEdgeBlend, sel), -1.0, 1.0);
  return eb > 0.0 ? mix(w, 1.0, eb) : mix(w, 0.0, -eb);
}

/** n = cut-blended shading normal, nLand = LOW-cut landform normal,
 * parentW = own -> parent weight (debug view 40), nLow = raw LOW grid (48/49). */
void terrainNormals(out vec3 n, out vec3 nLand, out float parentW, out vec4 nLow) {
  vec4 nFull = texture2D(uNormalFull, vTex);
  vec4 nMid = texture2D(uNormalMid, vTex);
  nLow = texture2D(uNormalLow, vTex);
  float w = terrainParentWeight();
  parentW = w;
  n = cutsBlendN(
    mix(unpackNormal(nFull.xy), unpackNormal(nFull.zw), w),
    mix(unpackNormal(nMid.xy), unpackNormal(nMid.zw), w),
    mix(unpackNormal(nLow.xy), unpackNormal(nLow.zw), w),
    vWorld.xz,
    uMorphCam
  );
  nLand = mix(unpackNormal(nLow.xy), unpackNormal(nLow.zw), w);
  nLand /= max(length(nLand), 1e-5);
}
`,Gt=`/* terrain/terrainShore.glsl - the beach, painted on the ground (the sea is a
 * flat transparent sheet and cannot paint the land).
 *
 *   sand   flat ground from the waterline to uShoreA.y m up; the top edge moves
 *          +-uShoreC.z m with the macro field (a ragged front, not a height
 *          contour), the slope term keeps sea cliffs out, and it is gated by the
 *          splat's own sand share. Colour = the sand layer's stored mean, part
 *          desaturated, times the pixel's own grain (no extra fetch or tiling).
 *   swash  lib/shore.glsl: the same travel-time field the sea displaces with
 *          gives film thickness, leading-edge foam and wetness - one wave.
 *   damp   a narrow ragged strip above the waterline (works with no shore bake).
 * Nothing below -0.3 m is painted: the submerged bed keeps its splat colour and
 * the sea's absorption tints it (a pale film there showed as white squares).
 * Writes col and sr; returns the masks (lighting and debug view 9 read them). */

struct ShorePaint {
  vec3 sw;     // swash(): (film m, foam, wetness)
  float sand;  // sand mask
  float film;  // moving water sheet
  float wet;   // max(damp, swash wetness, film)
  float foam;  // leading-edge foam
};

/** Sand band: colour and mask. */
float terrainSand(float slope, float sandW, float hAbove, float under, float sdfToCoast, inout vec3 col) {
  // GROUND-V2 ("beach must be sand"): the old height-only band is only a few metres
  // wide on a gentle shore, so the splat gate and the height contour let grass and
  // oaks reach the swash. The shore bake's signed distance to the coast (sdf < 0 on
  // land, > 0 offshore, 1e4 outside the camera window) gives a width in METRES;
  // the window's own edge weight already fades |sdf| to 1e4, so this band fades out
  // with the window instead of drawing a line.
  float sdfSand = 1.0 - smoothstep(uSandWidth.x - uSandWidth.y, uSandWidth.x, abs(sdfToCoast));
  float heightSand =
    (1.0 - smoothstep(uShoreA.x, uShoreA.y, hAbove + uShoreC.z * groundMacroCalc(vWorld.xz).x)) *
    (1.0 - smoothstep(uShoreA.z, uShoreA.w, slope)) *
    smoothstep(uSandGate.x, uSandGate.y, sandW);
  float sand = max(heightSand, sdfSand * (1.0 - smoothstep(uShoreA.z, uShoreA.w, slope)));
  float luma = max(dot(col, vec3(0.2126, 0.7152, 0.0722)), 1e-3);
  int sandLayer = int(uSandLayer);
  vec3 sandCol = uMatAvgCol[sandLayer].rgb * uMatTint[sandLayer];
  sandCol = mix(sandCol, vec3(dot(sandCol, vec3(0.2126, 0.7152, 0.0722))), uSandDesat);
  // S3: the pixel's own grain may only TINT the sand (20 %); multiplying the sand
  // colour by the full grass albedo ratio (the old 100 %) turned a green splat's
  // luma-normalised hue into green sand on the whole apron.
  const float SAND_GRAIN = 0.2;
  if (!OFFB(16)) col = mix(col, sandCol * mix(vec3(1.0), clamp(col / luma, 0.55, 1.8), SAND_GRAIN), sand * under);
  return sand;
}

ShorePaint terrainShorePaint(float slope, float sandW, inout vec3 col, inout vec2 sr) {
  ShorePaint sp;
  float hAbove = vWorld.y - uSeaLevel;
  // a smoothstep: the mesh's cm relief crosses the sea line over and over, and a
  // step switched the paint off in short dashes along the waterline
  float under = smoothstep(-0.3, -0.05, hAbove);
  // One shore fetch feeds BOTH the sand band's sdf and the swash (GROUND-V2).
  vec4 sh = shoreSample(vWorld.xz);
  sp.sand = terrainSand(slope, sandW, hAbove, under, sh.y, col);
  sp.sw = swashWithShore(vWorld.xz, hAbove, sh);
  sp.film = smoothstep(0.0, 0.015, sp.sw.x) * under; // 1.5 cm reads as a sheet
  float dampTop = uShoreB.x * (0.55 + 0.9 * shoreNoise(vWorld.xz * 0.55));
  float damp = (1.0 - smoothstep(0.35 * uShoreB.x, dampTop, hAbove)) * under;
  sp.wet = max(damp, max(sp.sw.z, sp.film));
  if (!OFFB(32)) col *= mix(1.0, uShoreB.y, sp.wet);
  if (!OFFB(32)) col = mix(col, col * vec3(0.8, 0.88, 0.92), sp.film);
  sp.foam = uShoreC.x * sp.sw.y * sp.sand * smoothstep(-0.05, 0.02, hAbove) *
    (1.0 - smoothstep(0.6 * uShoreC.y, uShoreC.y, hAbove));
  if (!OFFB(32)) col = mix(col, vec3(0.92, 0.94, 0.95), sp.foam);
  // wet mirrors the sky, a moving film harder; dry sand is matte, little AO
  sr.x = mix(sr.x, uShoreB.z, sp.wet);
  sr.x = mix(sr.x, uShoreB.w, sp.film);
  sr.x = mix(sr.x, 0.92, sp.sand * (1.0 - sp.wet));
  sr.y = mix(sr.y, 0.9, sp.sand);
  return sp;
}

/** Strata banding on bare rock: the CPU strata transform (world/height/
 * strata.ts strataCoord) evaluated analytically, so a band sits on the riser
 * the mesh drew. Soil and litter hide the bedding (slope-gated). */
void terrainStrata(float slope, inout vec3 col) {
  float tt = (vWorld.y + uStrata2.x * vWorld.x + uStrata2.y * vWorld.z) / uStrata.x +
             uStrata3.x * sin(6.283185307179586 * vWorld.x / uStrata3.y);
  float center = 0.5 + uStrata2.z * sin(6.283185307179586 * tt / uStrata2.w);
  float phase = fract(tt);
  float band = 1.0 - uStrata.y * (1.0 - smoothstep(center - 0.15, center + 0.15, phase));
  if (!OFFB(64)) col *= mix(1.0, band, smoothstep(uRockSlope.x, uRockSlope.y, slope));
}
`,G=`/* terrain.frag.glsl - shade one terrain pixel.
 *
 * Pipeline (each stage one file):
 *   terrainNormals     cut-blended shading normal + landform normal   terrain/terrainNormal.glsl
 *   groundShade        material: rules, blend, detail, grass floor, moss  lib/ground.glsl
 *   terrainShorePaint  sand, swash, damp, foam                         terrain/terrainShore.glsl
 *   terrainStrata      rock bedding bands                              terrain/terrainShore.glsl
 *   wetAlbedo          rain-wet ground (flat ground only)              lib/rain.glsl
 *   terrainLight       key/sky/spec, cloud shadow, seabed, fog         terrain/terrainLight.glsl
 *   terrainDebugView   \`?dbg=N\` (STRAND_DEBUG_VIEWS variant only)      terrain/terrainDebug.glsl
 * Symptom -> stage: docs/CODEMAP.md.
 * Uniforms: the shared light rig U (render/shared/uniforms.ts, written by
 *   render/light.ts each frame), the ground bag (render/materials/
 *   groundUniforms.ts), the water/shore set (render/water/waterSurface.ts) and the
 *   per-node set (render/terrain/terrainMaterial.ts). Each is commented at its
 *   declaration below or in its lib chunk.
 * Varyings from terrain.vert.glsl. Output: linear HDR through the renderer's
 *   ACES tone map and sRGB encode, the same chunks the sky dome runs, so fully
 *   fogged terrain lands exactly on the sky behind it. */

#include "lib/grid.glsl" // GRID_N: node lattice, shared by ground.glsl + terrainNormal.glsl
#include "lib/lighting.glsl"
#include "lib/fog.glsl"
#include "lib/sky.glsl"
#include "lib/clouds.glsl"
#include "lib/rain.glsl"
// owns GROUND_LAYERS: must precede splat.glsl / ground.glsl
#include "lib/groundTables.glsl"
#include "lib/trailBump.glsl" // the tread's relief and pebbles; needs the noise prototypes
#include "lib/trail.glsl" // the worn path: the uTrail* uniforms + trailInfluenceAt (before splat.glsl, which reads them)
#include "lib/skirt.glsl" // the ring at a stone: the uSkirt* uniforms + skirtWeightAt (the ground's darker, moister soil)
#include "lib/splat.glsl"
#include "lib/hextile.glsl"
#include "lib/macro.glsl"
#include "lib/horizon.glsl" // CP1.8: the skyline map (uHorizonA/B, uHorizon)
#include "lib/moss.glsl"
#include "lib/meadow.glsl"
// CP2.5c: uKeyDir moved above the ground include - the ground's canopy stand-in lights
// itself with the blade's own wrap (ground/groundGrassFloor.glsl), which needs the key.
uniform vec3 uKeyDir;
#include "lib/ground.glsl"

uniform vec3 uSunDir; // astronomical sun: what the sky (and so the fog) is lit by
uniform vec3 uKeyColor;
uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform float uFogDensity;
uniform float uFogBank; // extra 1/m inside the low bank (cloudSystem)
uniform vec2 uFogHeight; // (baseY m, e-folding height m): the altitude term
uniform float uSeaLevel; // world Y of the sea surface, metres
uniform vec3 uWaterDeep; // body colour of the water (same as the surface shader)
uniform float uWaterAbsorb; // Beer-Lambert cover constant, 1/m
uniform float uBedLight; // how much light reaches the submerged bed, 0..1
uniform vec4 uShoreA; // (sandFootM, sandTopM, slopeFoot, slopeTop)
uniform vec4 uShoreB; // (wetDepthM, wetAlbedo, wetRough, filmRough)
uniform vec4 uShoreC; // (foamStrength, foamMaxM, sandEdgeJitterM, wetSheen)
uniform vec2 uSandGate; // (foot, top) of the splat-sand-weight gate, shared with grass
uniform float uSandDesat; // how far the beach colour goes to its own luma
uniform vec2 uSandWidth; // GROUND-V2: (sandWidthM, sandWidthFadeM) on |shore sdf|
#include "lib/cuts.glsl"
uniform sampler2D uNormalFull;
uniform sampler2D uNormalMid;
uniform sampler2D uNormalLow;
uniform vec2 uMorphCam; // camera world XZ, metres
uniform float uMorphSplit; // k * node size, metres
uniform vec4 uEdgeBlend;
uniform float uTime; // seconds since boot: the cloud drift term

// the swash (lib/shore.glsl reads uTime, so it comes after that declaration);
// swash never reads the shore height channel, so skip the world-depth sampler
#define SHORE_NO_WORLD_DEPTH 1
#include "lib/shore.glsl"
#undef SHORE_NO_WORLD_DEPTH

// the seabed light net (render/water/caustics.ts writes it; the bed is terrain geometry)
uniform sampler2D uCaustics; // near slice (1.5 m), R16F 512^2, tiled every 12 m
uniform sampler2D uCausticsDeep; // 4 m (r) and 10 m (g), RG16F 256^2
uniform float uCausticGain; // 0 = no sea, no sun, or the switch off
#include "lib/caustics.glsl"

uniform vec2 uWindDir; // unit XZ heading, the same one the cloud sheet drifts on
uniform float uWindSpeed; // m/s
uniform vec2 uStrata; // (bench metres, band contrast): the terrace phase
uniform vec4 uStrata2; // bed dip X/Z (m height per m ground), spacing jitter, bed period
uniform vec2 uStrata3; // wobble in beds, and its ground wavelength (m)
uniform vec2 uRockSlope; // source rockSlopeLo/Hi on 1 - normal.y
uniform int uDebugView; // 0 off; the views are listed in terrain/terrainDebug.glsl
// The cascade edges are declared HERE and not in lib/shadow.glsl, because debug view 60
// needs them in every variant, real or not. The define makes shadow.glsl skip its own copy.
#define STRAND_SHADOW_EDGES
uniform vec4 uShadowSplit; // cascade far edges (m of view depth) x3, .w blend band m; debug 60
uniform vec2 uOrigin; // node west/north corner, world m (debug views 6, 16, 17)
// tile-stream probe (debug view 17): (0 baked / 1 never streamed / 2 queued, age ms,
// level, 0), written per node by terrainSystem
uniform vec4 uTileState;
uniform float uSize; // node extent, m (debug view 6 only)
varying vec3 vWorld; // world position (its y drives the altitude splat bands)
varying vec2 vTex; // texel uv (lattice->texel mapping done in the vertex shader)
varying float vViewZ;
#include "terrain/terrainNormal.glsl"
#include "terrain/terrainShore.glsl"
// The sun's cascaded shadow, for the key in terrainLight. The terrain declares its own rig
// (no lib/vegLight.glsl here), so it includes the chunk itself, under the same guard.
#if defined(REAL_SHADOW) && !defined(KILL_REAL_SHADOW)
#include "lib/shadow.glsl"
#endif
#include "terrain/terrainLight.glsl"
#ifdef STRAND_DEBUG_VIEWS
#include "terrain/terrainDebug.glsl"
#endif

/** The material inputs for this pixel; the debug A/B flags only exist in the
 * debug variant (views 25/26 skip macro terms, 44 evaluates the macro step). */
GroundIn terrainGroundIn(vec3 n, vec3 nLand) {
#ifdef STRAND_DEBUG_VIEWS
  return GroundIn(vWorld, n, nLand, vViewZ, vTex, uDebugView == 25, uDebugView == 26, uDebugView == 44);
#else
  return GroundIn(vWorld, n, nLand, vViewZ, vTex, false, false, false);
#endif
}

/** L1 (the lab lag): the path frame ONCE per pixel. groundRules, the dirt look and
 * labSoftenFinal all read gTrail (lib/trail.glsl). Unarmed it is the uTrailCount 0
 * early return; \`?tk=TRAIL\` empties it to price the path per pixel. */
void terrainTrailFrame() {
#ifdef KILL_TRAIL
  gTrail = TrailFrame(0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
#else
  gTrail = trailFrameAt(vWorld.xz, ragged(vWorld.xz, 77.0));
#endif
  gTrailSet = true;
}

/** The worn path's surface, from the frame terrainTrailFrame() cached; \`?tk=TRAILLOOK\` skips it. */
vec3 trailDirtLookArm(vec3 col, inout vec3 nrm) {
#ifdef KILL_TRAILLOOK
  return col;
#else
  col = trailDirtLook(col, vWorld.xz, gTrail, vViewZ, nrm);
  /* P3k (planner 04:15): the SCANNED tread. ONE fetch of the \`trail_dirt\` scan at the world
   * xz, mixed by the CORE - the walked line - so outside the core the code path is exactly the
   * shipped one and the world cannot move. The flat \`uTrailSoil\` fill above only replaces
   * \`soilMix\` (0.5) of the ground, and the ground under the killed sward is dark olive, which
   * is the whole of the dark green the user saw. Armed by \`uTrailDirtTint.x > 1\` (a scan slice),
   * which only a measurement mode sets; \`?tk=TRAILSCAN\` compiles it out. */
#ifndef KILL_TRAILSCAN
  if (uTrailDirtTint.x > 1.0 && gTrail.core > 0.0) {
    /* P3l (planner 04:46): past the post the strip was a bright orange ribbon - the scan at
     * full strength on a strip seen edge-on 30 m away. It now fades back into the ground it
     * sits in by VIEW DISTANCE (uTrailScanTint.z, gone by 1.5x it) and by how NARROW the
     * drawn strip is (uTrailScanTint.w, full width at twice it), so the far path reads as a
     * worn line (1 - smoothstep: near it is 1). .xy = desaturate and lift - ref A is duller. */
    float farK = 1.0 - smoothstep(uTrailScanTint.z, uTrailScanTint.z + uTrailScanTint.z * 0.5, vViewZ);
    float wideK = smoothstep(uTrailScanTint.w, uTrailScanTint.w + uTrailScanTint.w, gTrail.halfW);
    vec3 sat = vec3(vWorld.xz / max(uTrailDirtTint.y, 1.0e-3), uTrailDirtTint.x - 1.0);
    vec3 scan = groundSrgb(texture2D(uMatAlbedo, sat).rgb);
    scan = mix(scan, vec3(dot(scan, vec3(0.5))), uTrailScanTint.x) * uTrailScanTint.y;
    col = mix(col, scan, gTrail.core * uTrailDirtTint.z * farK * wideK);
#ifndef KILL_TRAILNORMAL
    // \`?tk=TRAILNORMAL\` prices the scan's bump on its own (P3l item 3: the dark right edge).
    vec2 sn = texture2D(uMatDetail, sat).xy * 2.0 - 1.0;
    nrm = normalize(mix(nrm, normalize(nrm + vec3(sn.x, 0.0, sn.y)), gTrail.core * uTrailDirtTint.w * farK));
#endif
  }
#endif
  return col;
#endif
}

void main() {
#ifdef KILL_ALLFRAG
  // cost-probe arm \`?tk=ALLFRAG\` (debug/kills.ts): the fragment's floor; absent define = same program
  gl_FragColor = vec4(0.1, 0.15, 0.05, 1.0); return;
#endif
  vec3 n;
  vec3 nLand;
  float parentW;
  vec4 nLow;
  terrainNormals(n, nLand, parentW, nLow);
  float slope = 1.0 - n.y;
  terrainTrailFrame();
  GroundOut go;
  GroundDebug dbg;
  groundShade(terrainGroundIn(n, nLand), go, dbg);
  vec3 col = go.albedo;
  /* the rock's skirt: the ground at a stone's foot is darker and moister
   * (docs/G13_HABITAT.md 4 H4b). With no composition the mask is a 1x1 zero and
   * uSkirtSoil is 0, so this multiplies the shipped ground by exactly 1.0. */
  col = skirtFootDirt(col, vWorld.xz);
  col *= 1.0 - uSkirtSoil * skirtFootAt(vWorld.xz);
  /* R3 (planner 03:18): the worn path's own SURFACE - a lighter trodden line down
   * the middle, a darker damper edge, 0.5 m compaction mottling, two faint ruts
   * along the walking direction, and grit catching the light. The frame is asked
   * with the SAME wobble noise the material table used (ground/groundRules), so
   * the dirt these terms paint and the dirt the splat rows won are one strip. Both
   * style uniforms are (0,0,0,0) with no composition armed: an early return. */
  col = trailDirtLookArm(col, go.nrm);
#ifdef STRAND_DEBUG_VIEWS
  /* dbg=41 (R-F2j): R = shelter weight, G = foot weight, B = inside the window -
   * the skirt mask itself, painted on the ground, to see where its bytes land. */
  if (uDebugView == 41) { vec2 w41 = vec2(skirtWeightAt(vWorld.xz), skirtFootAt(vWorld.xz)); gl_FragColor = vec4(w41.x, w41.y, 0.0, 1.0); return; }
#endif
#ifdef STRAND_DEBUG_VIEWS
  /* dbg=42 (R-F2l): R = trail core, G = trail edge, as splatTop receives them. */
  if (uDebugView == 42) { vec2 w42 = trailInfluenceAt(vWorld.xz, ragged(vWorld.xz, 77.0)); gl_FragColor = vec4(w42.x, w42.y, 0.0, 1.0); return; }
#endif
  vec2 sr = go.sr;
  col = labSoftenFinal(col, go.grassCover, trailInfluenceOf(gTrail));
#ifdef STRAND_DEBUG_VIEWS
  /* dbg=37 (R-F2f): the final albedo, before lighting and the shore paint. */
  if (uDebugView == 37) { gl_FragColor = vec4(col, 1.0); return; }
#endif
  ShorePaint sp = terrainShorePaint(slope, go.sandWeight, col, sr);
#ifndef KILL_STRATA
  if (stageAt(1.0, vViewZ)) terrainStrata(slope, col);
#endif
  if (!OFFB(128)) col = wetAlbedo(col, n.y);
  vec3 lit;
#ifdef KILL_ALL
  // cost-probe arm (debug/kills.ts \`?tk=ALL\`): the lighting call only. The
  // albedo, the shading normal and (roughness, AO) are still produced and are
  // kept LIVE by the 1e-30 term (a uniform-scaled sink the driver cannot fold),
  // so this arm prices terrainLight and nothing downstream of it.
  lit = col + uSize * 1e-30 * vec3(sr.x + sp.wet, sr.y, go.nrm.z);
#else
  TerrainLit tl = terrainLight(col, go.nrm, n, sr, sp.wet);
  lit = tl.lit;
/* dbg=40 (the lit colour) and 38/39 lived here and came back byte-equal to 37 in
 * lab and live, which ruled sand and damp out; removed to hold the fn cap. */
#ifdef STRAND_DEBUG_VIEWS
  go.sr = sr; // the views read the shore-adjusted roughness/AO
  if (uDebugView != 0) lit = terrainDebugView(uDebugView, TerrainDebugCtx(go, dbg, tl, sp, col, lit, parentW, nLow, n));
#endif
#endif
  gl_FragColor = vec4(lit, 1.0);
  // a ShaderMaterial gets no tone mapping / colour-space encode by itself
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`,K=`/* terrain.vert.glsl - CDLOD node vertex displacement.
 * Spaces: position/aMorph are unit lattice coords [0,1]; world = metres.
 * Uniforms:
 *   uOrigin  vec2   world XZ of the node's west/north corner
 *   uSize    float  node edge, metres
 *   uMorph   float  0 = own grid, 1 = parent grid (geomorph)
 *   uSkirtH  float  skirt extrusion depth, metres (size * skirtFactor)
 *   uHeight  sampler2D RGBA32F 65x65: rgb = the three R2 CUT channels of the
 *            field at this node's vertex step (r = full, g = mid, b = low;
 *            workers/terrainJob.ts), a unused
 *   uHeightParent sampler2D RGBA32F: the same three cuts sampled on the PARENT
 *            lattice (vertex step x 2), bilinearly spread over this one
 *   uCamXZ   vec2 camera world XZ, metres, LIVE every frame: the cut blend input
 *   uCuts    vec4 the two blend bands (lib/cuts.glsl), from HEIGHT_V1
 *   uSeaLevel  float world Y of the sea plane, metres (shared U, waterSurface owns)
 *   uShoreLod vec2 (clamp the drawn height to the true one up to sea+this m, fade the
 *              rule out by sea+this m) - the R1d shore clamp below
 *   position   vec3  x,z = own lattice unit coords (y unused)
 *   aMorph     vec2  parent-lattice unit coords for this vertex
 *   aSkirt     float 1 for the extruded edge ring, else 0
 * Varyings: vWorld (world), vTex (texel uv), vViewZ (positive metres).
 * Texel-centre mapping: the lattice has GRID points on [0,1] (u(i) = i/64)
 * but the texture has GRID texels whose centres sit at (i+0.5)/65. Sampling
 * at u(i) directly would read half a texel off (about 0.5 m at a 64 m node,
 * and at the node border it clamps and repeats the edge texel), so the mesh
 * and the CPU height field would disagree by slope*0.5 m. vTex converts
 * lattice -> texel exactly; the fragment shader samples normals with it too.
 * Height is SAMPLED here (never re-derived): the CPU worker owns the height
 * function (AGENTS "single source of height"). Sampling at the morphed
 * position is what makes geomorphed vertices land exactly on the parent's
 * surface - do not bake heights into the geometry.
 * Cut blend, then geomorph (T0b / TERRAIN_GUIDE R2): each texture carries three
 * camera-independent height channels, \`cutsBlend\` (lib/cuts.glsl) cross-fades them
 * by the LIVE camera distance every frame, and uMorph then selects the surface the
 * coarser neighbour draws. Nothing is re-baked when the camera moves: a shared
 * lattice point has one world position, so it answers one height to every node
 * that draws it, and the terrain stops flashing on every 64 m cell the camera
 * crosses (the T0b bug). */
#include "lib/cuts.glsl"
#include "lib/grid.glsl"
uniform vec2 uOrigin;
uniform vec2 uCamXZ;
uniform float uSize;
uniform float uMorph;
uniform float uSkirtH;
uniform sampler2D uHeight;
uniform sampler2D uHeightParent;
uniform float uSeaLevel;
uniform vec2 uShoreLod; // (clamp up to sea+this m, fade out by sea+this m) - R1d
attribute vec2 aMorph;
attribute float aSkirt;
varying vec3 vWorld;
varying vec2 vTex;
varying float vViewZ;

void main() {
  vec2 g = mix(position.xz, aMorph, uMorph); // lattice coord in [0,1]
  vec2 tex = (g * (GRID_N - 1.0) + 0.5) / GRID_N; // texel centre of that point
  vec2 worldXZ = uOrigin + g * uSize;
  // three fixed cuts blended by the live distance, then the geomorph mix:
  // uMorph must land on what the coarser neighbour WILL draw, so the parent
  // texture is blended the same way before the mix (mixing first and blending the
  // cuts after would give the same result, but only because the weights are
  // per-point - keep the order of cuts.ts \`blend3\` in both stages).
  vec3 own = texture2D(uHeight, tex).rgb;
  float hOwn = cutsBlend(own, worldXZ, uCamXZ);
  float hPar = cutsBlend(texture2D(uHeightParent, tex).rgb, worldXZ, uCamXZ);
  float h = mix(hOwn, hPar, uMorph);
  /* shore clamp: near the coast the TRUE surface sits
   * within a few centimetres of the waterline over a wide flat plain, while the LOD
   * surface (the morphed, band-limited cut) is +0.1..0.3 m off it. A hard "only where
   * the true height is under the water" test misses those cells by centimetres, and
   * every one of them becomes a flat sand plate floating in the shallows - the squares
   * in shore_fly.png, confirmed by the false-colour debug (drawn height saturated red,
   * true height green at exactly the waterline). So the rule is a BAND: up to
   * \`uShoreLod.x\` above the waterline the drawn height may never exceed the TRUE height
   * of that very vertex (the r channel = cut 0 = the CPU walk surface), and the rule
   * fades out by \`uShoreLod.y\`, where the beach is high enough that an LOD error of a
   * few decimetres is invisible. Both bounds are pure functions of world position, so a
   * shared lattice point still answers one height to every node that draws it (the T0b
   * invariant), and \`min\` means the clamp can only ever lower the surface: a coarse
   * triangle whose vertices are all under the waterline stays under it at any spacing. */
  float shoreBand =
    1.0 - smoothstep(uSeaLevel + uShoreLod.x, uSeaLevel + uShoreLod.y, own.r);
  h = min(h, mix(h, own.r, shoreBand));
  vec3 world = vec3(worldXZ.x, h - aSkirt * uSkirtH, worldXZ.y);
  vTex = tex;
  // the palette bands on the true surface height, not the skirt-extruded y
  vWorld = vec3(world.x, h, world.z);
  vec4 view = viewMatrix * vec4(world, 1.0);
  vViewZ = -view.z;
  gl_Position = projectionMatrix * view;
}
`,q=`/* tree.frag.glsl (V1b) - shade a tree, in BOTH its forms, from ONE file.
 * Purpose: a tree is either generated geometry (near) or a baked billboard (far),
 * and the two must not disagree about the sun, the wetness or the fog by even one
 * term - a crossfade between two shaders that differ is the pop the LOD exists to
 * hide. So this file is compiled twice (once per program) and the only thing
 * \`IMPOSTOR\` changes is where the albedo comes from.
 * Spaces: world for lighting and fog, view depth for fog; vUv is the leaf card's
 *   own uv (mesh) or the atlas cell's uv (IMPOSTOR).
 * Uniforms:
 *   uLeaf   sampler2D  the ez-tree leaf alpha texture (sRGB: three uploads it as
 *                      SRGB8_ALPHA8, so the fetch is ALREADY linear here) - mesh
 *   uBark   per-vertex THIS variant's bark colour, on the geometry (treeAssets.ts)
 *   uAtlas  sampler2D  the baked albedo+coverage atlas, LINEAR half-float - IMPOSTOR
 *   uDryMix float      cap on the field-driven straw share (applied in the vert)
 * plus the shared key/sky/fog/cloud/rain bundle declared by the lib chunks.
 * Outputs: linear HDR, fogged, then tone-mapped and encoded by the renderer's
 *   chunks, exactly like the shrubs, the rocks and the terrain.
 * Invariants:
 *   - the atlas holds ALBEDO and COVERAGE, never lit colour (the shrub rule): baking
 *     the sun into the billboard would freeze this frame's lighting on every distant
 *     tree, and a sunset would light the mesh and not the billboard.
 *   - leaf cards and the billboard are alpha-CUTOUT, never blended: instanced draws
 *     stay unsorted and depth-correct, and the dissolve (which IS a discard)
 *     composes with them. The threshold is mip-aware (lib/cutout.glsl): the leaf
 *     sprite covers ~15% of its texture, so a hard 0.5 cut deletes a minified card
 *     whole and leaves the trunk standing (the bare-pole bug, 10-31).
 *   - HQ2: with OPAQUE_LEAF defined (the settled Q1 hero-crown twin only), all five
 *     discard sites - tier split, atlas cutout, 3d cross-dissolve, card cutout and
 *     LOD dissolve (in lib/dither.glsl) - compile out, leaving ZERO discard in the
 *     generated WGSL so early-Z works. Never use it on a fading tree.
 *   - \`gl_FrontFacing\` flips the normal: a leaf card is double-sided, and the back
 *     of a card lit from the front shades as if the sun came through the crown.
 *   - the ambient is dimmed to 0.85: the inside of a crown is shaded by the crown.
 *     A tree has no scanned AO, so this is the only self-shadow it gets in V1b.
 * How to change safely: the key and the aerial perspective are the shared
 *   chunks \`vegKeyLight\`/\`vegAtmosphere\` (lib/vegLight.glsl, lib/atmosFog.glsl)
 *   - materials disagreeing about the sun is the "vegetation from another
 *   game" artifact, so a lighting change lands in the chunk, not here. */
#include "lib/vegFrag.glsl"
uniform float uLodDissolve; // >0.5 = use vBirthKeep instead of vKeep

/* OAK1-L7 (LAB ONLY): the near 3D leaves - (amount, fade-from m, fade-to m, -) and their
 * albedo. Zeroes are off, and the aPart 1.4 vertices exist only in the lab's own copy of
 * the tree, so \`?hero=1\`, the grove and the golden plates draw what they always did. */
uniform vec4 uLeaf3d;
uniform vec3 uLeaf3dColor;
/* OAK1-L7b (LAB ONLY): the near leaf's baked albedo detail (midrib, veins, pale margin),
 * baked once in render/veg/oakLeafTexture.ts. Fetched only inside the uLeaf3d.x branch. */
uniform sampler2D uLeaf3dTex;
varying vec4 vLeafPack; // x=vNear y=vLeaf3d z=vLeafF w=vShapeTier
#ifdef IMPOSTOR
uniform sampler2D uAtlas;
#else
uniform sampler2D uLeaf;
// Written by tree.vert.glsl, which only the TREE3D compile uses - so the varying is
// declared for that compile alone, or the impostor program would fail to link.
#endif
uniform float uDryMix;
uniform vec3 uStraw;
/** The ground mark (V1b2): (radius x height, offset x height, strength, near-fade
 * m). The vertex shader builds the ellipse; this is its darkness. */
uniform vec4 uShadow;
/** The surface the mark lies on: moss under a tree, bleached sand under a palm
 * (config/scatter.ts \`treeMarkAlbedo\` / \`palmMarkAlbedo\`). */
uniform vec3 uMark;
#ifndef IMPOSTOR
varying float vLeaf;
varying vec4 vBark; // xyz bark, w = aBirth (R6d signed LOD keep)
varying vec4 vMacro; // SC2d: see tree.vert
varying float vDepth;
#endif
#ifdef TREE3D
/* P2a contrast correction (Cook et al. 2007): as the kept leaf fraction f falls,
 * every leaf's colour runs toward the crown's mean - "less contrast, less
 * resolution" - and at the draw edge the crown is the mean colour, which the
 * shared haze then finishes into the fog.
 * P2c self-shadow (brief step 1): a thinned crown has fewer leaves in front of
 * each other, so the kept leaves must pay back the occlusion the full crown had.
 * \`uLeafAo\` is the bucket's (interior, shell) AO pair: near = the shipped mesh
 * pair (0.6, 1.0); mid/far = the crown read as AGGREGATE foliage, every leaf at
 * the interior shading - the same self-shadow the baked billboard carries as its
 * flat 0.6 (the IMPOSTOR path), which is what keeps a 100-300 m crown from
 * arriving lighter than the shipped one. */
uniform vec3 uLeafMean;
/* OAK3-N4 SEASONS: tints multiplied onto the baked leaf albedo. (1,1,1) at both ends is a
 * no-op, so every shipped/game pixel is unchanged; the lab drives these from the phenology. */
uniform vec4 uPheno; // OAK3 polish: (leafFrac, sizeFrac, turnFrac, -); shared with the vertex pass
uniform vec3 uPhenoGreen;
uniform vec3 uPhenoTurn;
#ifdef LEAF_INSTANCED
varying float vTurn;
#endif
uniform vec2 uLeafAo;
#ifdef LOD_VOLUME
/* USER 11-17 leaf shapes ("lod 0 real leaf, lod 1 rounded leaf, lod 2/3 fine"): every leaf is
 * submitted as the tier-2 blade (the volume mesh) and, near the camera, ALSO as the lobed tier-0
 * and/or rounded tier-1 leaf (sotmLeaves pickShapeChunks). Each pixel keeps exactly ONE of them:
 * the pixel-rule weights c0 (lobed) / c1 (lobed+rounded) cut one ordered-dither threshold into
 * three complementary ranges, so across a band a leaf trades shapes gradually with distance and
 * at rest outside the bands only one shape draws. uShapeForce >= 0 pins the shape (lab LOD test). */
uniform vec4 uShapeBands; // (lobed start, lobed end, rounded start, rounded end) metres
uniform float uShapeForce;
void leafShapeClip() {
  if (vLeafPack.w < -0.5 || vLeafPack.w > 2.5) return; // not a leaf / the macro close-up leaf
  float c0, c1;
  float d = distance(cameraPosition, vWorld);
  if (uShapeForce > -0.5) { c0 = uShapeForce < 0.5 ? 1.0 : 0.0; c1 = uShapeForce < 1.5 ? 1.0 : 0.0; }
  else if (uShapeBands.x > 0.0 && uShapeBands.x < 1e8 && d <= uShapeBands.y) {
    // The CPU picks one tier inside the lobed band (pickShapeChunks' singleTier) and
    // pins uShapeForce there. Derive the same rule here: a pinned tier must never
    // pay the split dither, whichever backend last applied the camera.
    c0 = vLeafPack.w < 0.5 ? 1.0 : 0.0;
    c1 = vLeafPack.w < 1.5 ? 1.0 : 0.0;
  } else {
    float s0 = smoothstep(uShapeBands.x, uShapeBands.y, d), s1 = smoothstep(uShapeBands.z, uShapeBands.w, d);
    c0 = 1.0 - s0; c1 = c0 + s0 * (1.0 - s1);
  }
  float lo = vLeafPack.w < 0.5 ? 0.0 : (vLeafPack.w < 1.5 ? c0 : c1);
  float hi = vLeafPack.w < 0.5 ? c0 : (vLeafPack.w < 1.5 ? c1 : 1.0);
  float h = bayer4(gl_FragCoord.xy); // (k + 0.5) / 16, never 0 or 1
#ifndef OPAQUE_LEAF
  if (h <= lo || h > hi) discard;
#endif
}
#endif
#endif
#ifdef HERO
/* TB1 (planner TB1 brief 00:30): the hero terms - PBR bark, per-leaf hue
 * jitter, back-light. Compiled only with { TREE3D, HERO } (heroSystem.ts), so
 * no streamed tree and no live pixel ever sees them. */
#include "lib/heroShade.glsl"
varying float vLeafHue;
#endif

vec3 treeAlbedo() {
  vec3 albedo;
#ifdef IMPOSTOR
  vec4 baked = texture2D(uAtlas, vUv);
  // The cut and the colour are the shared rule of lib/cutout.glsl. The atlas is
  // baked with no blending, so its mip chain averages the tree's albedo with the
  // cleared (black, alpha 0) background and the two fall off together; \`cutoutColour\`
  // un-multiplies that, which is what stops a distant crown being a black mark, and
  // the floor in \`cutoutThreshold\` is what stops it being a dot grid.
#ifndef OPAQUE_LEAF
  if (baked.a < cutoutThreshold(uAtlas, vUv, 0.5)) discard;
#endif
  albedo = cutoutColour(baked.rgb, baked.a);
#else
  if (vLeaf > 1.5) {
    // The ground mark has no surface to shade; \`lit\` is replaced below. It must
    // not fall into the leaf branch: its uv is ellipse space, and cutting on the
    // leaf alpha there would punch holes in the shadow.
    albedo = vec3(1.0);
  } else {
    vec4 leaf = texture2D(uLeaf, vUv);
    // OAK1-L7 (lab only): the real leaves (vLeaf 1.4) and the cards they replace cross-
    // dissolve across uLeaf3d.y..z with the repo's dithered discard, so nothing pops -
    // one side thins exactly as the other grows. A real leaf has no sprite: it skips the
    // cutout and takes the row's albedo, while everything downstream (hue jitter, leaf
    // AO, translucency) stays the same leaf path the card rode.
    float near3d = vLeafPack.x;
    // LEAF vertices only: bark and the ground mark sit at vLeaf 0 and 2 and must never
    // dissolve (the first cut gated nothing, and the trunk vanished inside the band).
    // Only a card that GREW real leaves trades places with them (aBark.x is the mark the
    // generator stamps on it): any other card keeps drawing, so the crown never thins inside
    // the band. Past the band the real leaf collapses to a point and its card is back.
    if (uLeaf3d.x > 0.5 && vLeaf > 0.5 && vLeaf < 1.5) {
      float keep3d = near3d > 0.5 ? vLeafPack.y : (vBark.x > 0.5 ? 1.0 - vLeafPack.y : 1.0);
      dissolve(keep3d);
    }
    // Only the LEAF cards are alpha-cutout: a twig's uv indexes the leaf texture at
    // mostly-transparent pixels, and cutting on it discarded the whole trunk (the
    // V1a "nothing renders" bug, same trap for the same reason).
    if (vLeaf > 0.5 && near3d < 0.5) {
      // Mip-aware: the sprite's mip mean is ~0.15, so a fixed 0.5 would drop the
      // whole card once it samples above mip 1.
#ifndef OPAQUE_LEAF
      if (leaf.a < cutoutThreshold(uLeaf, vUv, 0.5)) discard;
#endif
    }
    albedo = mix(vBark.rgb, cutoutColour(leaf.rgb, leaf.a), min(vLeaf, 1.0));
    // OAK1-L7b: the leaf's own detail, fetched in the leaf's OWN uv (across / along the
    // blade), multiplied by the row's colour. No noise here - the veins are a picture.
    if (near3d > 0.5) albedo = uLeaf3dColor * texture2D(uLeaf3dTex, vUv).rgb;
#ifdef TREE3D
    // Leaves only (vLeaf == 1): the bark keeps its own grain. P2c: \`uLeafMean\` is
    // averaged over the texels THIS fetch keeps, in the SAME transform as the
    // \`cutoutColour\` it replaces (treeFar.meanLeafColour) - a raw-texel mean sat
    // in a darker, less saturated space than the albedo being replaced.
    // L7a contrast correction: strength <= 0.6 (Cook) so far leaves keep some variation.
    albedo = mix(albedo, uLeafMean, (1.0 - vLeafPack.z) * 0.6 * step(0.5, vLeaf) * (1.0 - step(1.5, vLeaf)));
#endif
#ifdef HERO
    // TB1: real bark on the wood; the leaf keeps the sprite's OWN colour (the
    // cutoutColour above) with a per-leaf hue jitter so no two leaves match.
    // OAK1-L5: moss crusts the top faces and the base (heroMoss returns \`albedo\`
    // untouched for every shipped material, whose uMoss is zeroes).
    // SC2d (planner item c): heroBarkMacro adds the per-tree macro drift and the moss the scan lost;
    // it is gated on uHexA.y, so the shipped hero tree and the grove are untouched.
    if (vLeaf < 0.5) albedo = heroBarkMacro(heroMoss(heroBarkAlbedo(vUv), vNormal, vWorld, vUv), heroBarkAO(vUv), vMacro, vNormal);
    else albedo = heroLeafGain(heroHueRot(albedo, vLeafHue * uHero.y));
#ifdef LEAF_INSTANCED
    albedo *= mix(uPhenoGreen, uPhenoTurn, vTurn); // N4 path: keeps summer byte-identical
    if (uPheno.z > 0.0) { // a turn key is active: dry leaves take an ABSOLUTE tan, no green boost
      vec3 dry = uPhenoTurn * (0.85 + 0.3 * texture2D(uLeaf3dTex, vUv).r);
      albedo = mix(albedo, dry, vTurn);
    }
#endif
#endif
  }
#endif
  return albedo;
}

/* A shadow IS the missing key light. The ground under a canopy keeps only the
 * hemisphere, so the mark is the surface's own albedo lit by the sky and the
 * bounce alone - the same expression the terrain uses with the sun switched
 * off. \`uMark\` carries WHICH surface: moss for a tree in grass, sand for a palm
 * on a beach (the moss value punched a green hole in the sand, \`shore_fly\`).
 * \`treeShadowStrength\` then adds back the sun's share: at 0 the patch arrives
 * at the colour the open ground has (no mark), at 1 it is the full shadow. Both
 * halves follow the hour on their own, and the cloud sheet is already inside
 * \`key\`, so a shadow thins with the light that casts it.
 *
 * The sun's share comes back as a FLOOR on the key, not as \`key * keyDir.y\`:
 * at a 4 deg sun that product is ~0, and the mark was then a black ellipse on
 * bright sand (\`shore_fly\`, 11-01) because the dusk hemisphere alone is an
 * order of magnitude dimmer than sunlit ground. A shaded patch really does
 * keep what the low sky and the sand itself scatter back, so the floor is a
 * constant of the key's own colour - warm at dusk, washed out at noon - and it
 * still dies with the light that casts it. */
#ifndef IMPOSTOR
vec3 markLit(vec3 key) {
  return uMark *
    (mix(uGroundColor, uSkyColor, 0.5) +
      key * (0.3 + 0.45 * uKeyDir.y) * (1.0 - uShadow.z));
}
#endif

vec3 shadeTree(vec3 albedo) {
  vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
  albedo = wetAlbedo(albedo, n.y);

  vec3 key = vegKeyLight(vWorld.xz);
  vec3 viewDir = normalize(cameraPosition - vWorld);
  /* AO, the rock rule ()): the key keeps 65 % of itself under AO
   * (the 0.35 mix scatter.frag hard-codes so the two files cannot drift apart) and
   * nothing goes below the 0.6 floor. Before this a trunk's unlit side had only the
   * hemisphere times a 0.05-linear bark, which after ACES is a black silhouette -
   * the agreed "trunks in shadow are flat BLACK".
   * Leaves pay for the crown's interior: \`vDepth\` is 0 at the crown centre and 1 at
   * the shell, so the inside of a crown sits at 0.6 and its sunlit shell at 1.0.
   * That, plus the dome normals treeAssets.ts bakes, is what gives a crown volume
   * instead of one even green mass of flat cards. */
  float ao = 0.6;
#ifndef IMPOSTOR
#ifdef TREE3D
  // P2c: the bucket's (interior, shell) pair. near = the shipped pair; mid/far
  // sit BOTH at the interior 0.6 - a 35 %/12 % crown has lost the self-shadow
  // the full one had, and the aggregate-foliage darkening is what pays it back
  // (and matches the flat 0.6 the baked billboard of the same tree carries).
  if (vLeaf > 0.5) ao = mix(uLeafAo.x, uLeafAo.y, clamp(vDepth, 0.0, 1.0));
#ifdef LOD_SHELL
  ao = mix(uLeafAo.x, 1.0, clamp(vDepth, 0.0, 1.0)); // L3g: lit shell, not the darkest interior
#endif
#else
  if (vLeaf > 0.5) ao = mix(0.6, 1.0, clamp(vDepth, 0.0, 1.0));
#endif
#endif
#ifdef HERO
  // TB1: the wood takes the bark map's crevice AO and its tangent detail (the
  // ground mark keeps its own shading below - heroBark is 0 there).
  float heroBark = (1.0 - step(0.5, vLeaf)) * (1.0 - step(1.5, vLeaf));
  if (heroBark > 0.5) {
    ao = heroBarkAO(vUv);
    n = heroBarkNormal(n, vUv, dFdx(vWorld), dFdy(vWorld));
  } else if (vLeaf > 0.5 && vLeaf < 1.5) {
    // OAK1-L3 (lab only): uLabCrown is zeroes for the hero plant and every grove tree,
    // so this line returns \`ao\` untouched outside treelab.html.
#ifndef LEAF_INSTANCED // OAK3-5f2 H3: vDepth is shadow LIGHT here, not a radial crown radius
    ao = heroCrownAo(ao, clamp(vDepth, 0.0, 1.0), n);
#endif
  }
#endif
  vec3 keyAO = key * mix(1.0, ao, 0.35);
#ifdef IMPOSTOR
  float leafW = 1.0; // the impostor variant is all crown (no vLeaf)
#else
  float leafW = (vLeaf > 0.5 && vLeaf < 1.5) ? 1.0 : 0.0;
#endif
  vec3 lit = hemiLambertAO(n, albedo, uKeyDir, keyAO, uSkyColor, uGroundColor, ao) +
             sunSpec(n, viewDir, uKeyDir, keyAO, 0.75, uWet) * mix(1.0, VEG_LEAF_SPEC, leafW);
  lit += leafW * albedo * keyAO * VEG_LEAF_WRAP * (1.0 - max(dot(n, uKeyDir), 0.0));
  /* Translucency (): a back-lit crown glows instead of cutting a
   * black hole in the sky. The cheap leaf term - light arriving on the far side of
   * the card, \`dot(-n, keyDir)\` - weighted by the albedo, so dense dark bark barely
   * transmits and no extra uniform is needed. */
  // Dry leaves do not transmit green, but only when a turn key is actually active - summer's
  // step(0,0) leaves must keep the shipped translucency.
  float dryTrans = 1.0;
#ifdef LEAF_INSTANCED
  if (uPheno.z > 0.0) dryTrans = 1.0 - vTurn;
#endif
  lit += albedo * key * VEG_LEAF_TRANSMIT * max(dot(-n, uKeyDir), 0.0) * dryTrans;
#ifndef IMPOSTOR
  if (vLeaf > 1.5) lit = markLit(key);
#endif
#ifdef HERO
  // TB1: the bark's roughness-driven sheen, and the back-light lobe on leaves
  // only (the mark is not a leaf - it must stay a shadow).
  if (heroBark > 0.5) lit += heroBarkSpec(key, n, viewDir, vUv);
  else if (vLeaf > 0.5 && vLeaf < 1.5) {
    // OAK1-L7b (LAB ONLY): the real leaves transmit MORE, scaled by how THIN the leaf is -
    // the same crown-depth term heroCrownSun shades with, since that IS the thickness of
    // foliage behind a leaf. The game's vLeafPack.x is 0, so \`thin\` is exactly 1 and its pixels do
    // not move; the lab's gain rides uLeaf3d.w.
    float thin = mix(1.0, uLeaf3d.w * (0.4 + clamp(vDepth, 0.0, 1.0)), vLeafPack.x * uLeaf3d.x);
    lit += heroBack(key, albedo, viewDir, thin);
#ifndef LEAF_INSTANCED // OAK3-5f2 H3: no shell-radius rim on clump-shaded leaves
    lit = heroCrownSun(lit, clamp(vDepth, 0.0, 1.0), n);
#endif
  }
#endif

  return lit;
}

#ifdef BAKE_PASS
/* Impostor bake (bakeFromStand.ts): the impostor atlas is baked by drawing the stand tree with
 * THIS material - the reference method (agargaro/octahedral-
 * impostor createTextureAtlas: the target is drawn with its own material inputs). The bake
 * camera is ortho along uBakeF; outputs are the mesh's own pre-light inputs:
 *   BAKE_PASS 1  the albedo shadeTree lights (treeAlbedo x vTint, straw mix) of the bake tree
 *   BAKE_PASS 2  the shading normal (facing the frame) as a plain vector n * 0.5 + 0.5: MSAA and mips
 *                then AVERAGE it linearly, and the shortened length is the leaf spread the relight needs
 *   BAKE_PASS 3  r = vDepth (crown depth shadeTree reads), g = leaf flag, b = frame depth 1.05 - t/R
 *   BAKE_PASS 4  DIAGNOSTIC (?bakeLit=1): the mesh's own lit colour x 0.5 at the page's sun
 * MSAA resolve against a zero clear premultiplies every output by coverage. */
uniform vec3 uBakeF;
uniform vec3 uBakeEye;
uniform float uBakeInvR;
vec4 bakeOut(vec3 albedo) {
  if (vLeaf > 1.5) discard; // the ground mark is not part of the tree
#if BAKE_PASS == 1
  return vec4(clamp(albedo, 0.0, 1.0), 1.0);
#elif BAKE_PASS == 2
  vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
#ifdef HERO
  if (vLeaf < 0.5) n = heroBarkNormal(n, vUv, dFdx(vWorld), dFdy(vWorld));
#endif
  if (dot(n, uBakeF) < 0.0) n = -n;
  return vec4(n * 0.5 + 0.5, 1.0);
#else
  float leaf = step(0.5, vLeaf) * (1.0 - step(1.5, vLeaf));
  float hs = 1.05 - dot(uBakeEye - vWorld, uBakeF) * uBakeInvR;
  return vec4(clamp(vDepth, 0.0, 1.0), leaf, clamp(hs, 0.0, 1.0), 1.0);
#endif
}
#endif

void main() {
  // The dissolve first: a pixel that is not drawn must not pay for the fetches.
  float keep = vKeep;
#ifndef IMPOSTOR
  if (uLodDissolve > 0.5) keep = vBark.w; // R6d: fade buckets carry signed keep in aBark slot
#endif
#ifndef IMPOSTOR
  // The mark's alpha is a dither, so its falloff belongs INSIDE the dissolve: the
  // edge gets dithered too and there is no hard rim ("a tree
  // standing in sun with no shadow reads fake").
  if (vLeaf > 1.5) {
    // R6h: preserve the sign of a hand-off keep (negative = outgoing half).
    float fall = 1.0 - smoothstep(0.3, 1.0, length(vUv));
    keep = (keep < 0.0 ? -1.0 : 1.0) * abs(keep) * fall;
  }
#endif
#ifdef LOD_SHELL
  keep = 1.0; // the shell has no per-tree arrival ramp; never dissolve it
#else
  dissolve(keep);
#endif
#ifdef LOD_VOLUME
  leafShapeClip(); // USER 11-17: one leaf shape per pixel (lobed / rounded / blade)
#endif

  vec3 albedo = treeAlbedo();
  albedo *= vTint;
  // vDry already carries the uDryMix cap (the vert clamps it), so no second mix.
  albedo = mix(albedo, uStraw, vDry);

  vec3 lit = shadeTree(albedo);
  // Aerial perspective: the one shared expression (lib/atmosFog.glsl), so a
  // tree at 1 km arrives at the same colour as the hillside behind it.
  lit = vegAtmosphere(lit, vWorld, vViewZ);
  gl_FragColor = vec4(lit, 1.0);
#ifdef BAKE_PASS
  // The full program runs unchanged and only the written colour is swapped: an early return
  // let the driver strip the crown program differently and its link failed (empty log).
  gl_FragColor = BAKE_PASS == 4 ? vec4(clamp(lit * 0.5, 0.0, 1.0), 1.0) * step(vLeaf, 1.5) : bakeOut(albedo); // the albedo shadeTree lights: tinted + straw
#else
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
#endif
}
`,J=`/* tree.vert.glsl (V1b) - one generated tree, standing on the DRAWN terrain,
 * bending in the one wind everything else reads.
 * Spaces: aXZ / aCuts / uCamXZ world metres (+Y up); \`position\` is the variant's
 * own model space with y = 0 at the root plate; out = world + clip.
 * Attributes - the same interleaved 13-float record as rocks and shrubs
 *   (world/scatter/scatter.ts, INSTANCE_STRIDE):
 *   aXZ       vec2  the planted root, world XZ
 *   aCuts     vec3  the R2 cut channels at aXZ minus the sink (the planted base)
 *   aRotTilt  vec4  yaw as cos/sin, then the lean axis-angle (x, z), y implicit 0
 *   aParams   vec3  scale, albedo gain, model index (species x variants + variant)
 *   aPart     float 0 = bark (trunk and branches), 1 = leaf card, 2 = the ground
 *                     mark (V1b2): a flat ellipse the shader builds under the tree
 *   aBark       vec3  THIS VARIANT's bark colour (linear): birch is pale, pine is
 *                     dark, and a shared material cannot carry a per-model uniform,
 *                     so it rides on the geometry like aHeight
 *   aHeight   float THIS VARIANT's height in metres at scale 1 (treeAssets.ts)
 * Uniforms: uCuts (lib/cuts.glsl), uCamXZ this frame's camera XZ, uFade (x = the
 *   distance the mesh starts dissolving, y = its width), uFadeIn (the impostor's
 *   arrival band, unused by the mesh but shared so one call sets both), uSway
 *   (x = tip lean metres per m/s for a tree of its OWN height, y = the sway rate
 *   1/s, z = leaf flutter as a fraction of the tree's height), uDryMix, plus the
 *   shared wind and the macro field's own three (lib/macro.glsl owns uHexA,
 *   uMacro, uDryRamp - declaring them again is a redefinition that kills the
 *   program, which is how V1a lost every shrub once).
 * Outputs (varyings): vWorld/vNormal world, vUv the leaf card's uv - and for the
 *   ground mark the ellipse space (-1..1, the fragment's falloff), vTint the albedo
 *   gain, vDry this tree's straw share, vViewZ for fog, vKeep 1 = solid.
 * Invariants:
 *   - the base is \`cutsBlend(aCuts, aXZ, uCamXZ)\`, the terrain's OWN expression at
 *     this world XZ, so a tree cannot float when the GPU drops a height cut the CPU
 *     bake did not know about (the PV-a rule).
 *   - the bend is \`(h/H)^2 * H\` with h = height above the root and H = this
 *     instance's own height: the root plate never moves, the tip moves by
 *     uSway.x per m/s whatever the tree's size (PLAN V1b "trunk bend ~ height^2").
 *     A 12 m pine and a 3 m birch in the same wind therefore tip by the same ANGLE,
 *     which is what makes a hillside sway as one.
 *   - the flutter is cross-wind and only on the leaf cards (aPart), so the trunk
 *     stays heavy and the crown shivers.
 *   - both fades multiply into ONE keep value: a pixel is drawn or discarded
 *     (lib/dither.glsl in the fragment), so the mesh/impostor crossfade needs no
 *     sorting and no per-instance transparency.
 * How to change safely: the instance transform is lib/vegPlace.glsl (the
 *   yaw-then-lean ORDER lives there now) and keep aHeight in step with the
 *   geometry treeAssets.ts bakes (it is measured from the same bounding
 *   box). */
#include "lib/vegVert.glsl"
#ifdef WIND_POSE
#include "lib/windPose.glsl"
uniform sampler2D uNodeAxis; // node -> axis id (RGBA32F, 256/row)
uniform int uPoseCopies;           // rows of the pose target (phase variants)
// No new attribute (T1): bark's aRank is all-zero and unused (aPart=0), so sotmOakSystem
// writes the node id there for the wind pose. Instanced leaves carry their axis in iLevel.
#endif

uniform vec3 uSway;
/* The mark a tree casts on the sward under it (V1b2). uKeyDir is the light the
 * mark stands in for; uShadow is (radius x height, offset x height, strength,
 * near-fade m) and uShadowLift the height above the planted base, all from
 * config/scatter.ts. */
uniform vec3 uKeyDir;
/* OAK1-L7 (LAB ONLY): the near 3D-leaf cross-fade, (amount, fade-from m, fade-to m, -).
 * Zeroes are off, and only the lab's own tree geometry carries the real-leaf vertices this
 * branch owns (aRank < 0), so the game compiles the same pixels it did. Declared for every
 * compile because the cross-fade is written outside the TREE3D block. */
uniform vec4 uLeaf3d;
/* OAK1-L10a: the leaf LOD bands - nearEnd m, midEnd m, cross-fade width m, - (lab only) */
uniform vec4 uLeaf3dBands;
uniform vec4 uShadow;
uniform float uShadowLift;
/* OAK3-N14 LIVE: relative scale about the planted base (1 = the built profile). The whole
 * model scales; leaf BLADES divide it out in leafInstance.glsl so they keep their real size. */
uniform float uTreeScale;
/* OAK3-LOD L1: when uLodMode > 0.5 the decider's per-level weights replace the distance bands,
 * so a level change is a stable-hash dithered cross-fade played over fadeS (HARD RULE). */
uniform float uLodMode;
uniform vec4 uLodWeights;
uniform vec4 uLodFade; // x = progress, y = stagger spread, z = from tier, w = to tier
uniform float uShellW; // OAK3-LOD L3g: the shell's own 2 s fade weight
uniform vec3 uShellCentre; // L4c: crown centre in leafLocal space - fade grows from inside the crown

attribute float aPart;
#ifdef LOD_VOLUME
/* L7a fix B: the removal level L_i gets its OWN attribute slot. iData.w (turn rank) is left
 * alone, so autumn still turns leaves in turn order. The 16 slots forced it before: position,
 * normal, uv, aPart, aRank | aXZ, aCuts, aRotTilt, aParams, aBirth | iPos, iQuat, iData,
 * iClump, iDensity, iBirth. iDensity and iBirth are both per-leaf-constant ranks in [0,1],
 * so they now share ONE vec2 (iRank) and the freed slot carries iLevel. */
attribute float iLevel;      // L7a removal level L_i (0 = removed first); OAK4-C packs axis*64 + level
// OAK4-C: the high bits carry the wind axis; decode the level so LOD is identical with wind off.
#define aLeafLevel mod(iLevel, 64.0)
uniform float uVolLambda; // L7a: continuous level from the tau=1px error rule (distance only)
uniform vec2 uVolBand;   // L7a: (floor lambda, growth scale at continuous lambda)
uniform float uVolKept;  // L7a: kept fraction, drives the fragment's (1-f) contrast mix
#endif
#ifndef LEAF_INSTANCED
attribute float aHeight;
#endif
/* How deep a leaf vertex sits inside its crown, 0 at the crown centre to 1 at the
 * shell (treeAssets.ts bakes it from the leaf-card bounding box); the fragment
 * spends it as ambient occlusion. 0 on bark and on the ground mark. */
#ifndef LEAF_INSTANCED
attribute float aDepth;
#endif
#ifndef LEAF_INSTANCED
attribute vec3 aBark;
#endif

varying float vLeaf;
varying vec4 vLeafPack; // x=vNear y=vLeaf3d z=vLeafF w=vShapeTier
varying vec4 vBark; // xyz = bark colour, w = aBirth (R6d signed LOD keep)
// SC2d: per-vertex bark macro detail for the space-colonized trunk (moss patch, brightness, hue
// lean, damp). Absent (0) on every other geometry, and the fragment only reads it when uHexA.y > 0.
#ifndef LEAF_INSTANCED
attribute vec4 aMacro;
#endif
varying vec4 vMacro;
varying float vDepth;
#ifdef LEAF_INSTANCED
varying float vTurn; // OAK3-N4: 1 when this leaf has turned colour this season
#endif
// OAK1-L7 (LAB ONLY): declared for EVERY compile, because the fragment reads them on the
// leaf path and tree.vert.glsl is also compiled without TREE3D (the hero/grove trees).
// \`vLeafPack.x\` is 1 on the lab's real 3D leaf geometry (aRank < 0, render/veg/oakLeaf.ts) and
// \`vLeafPack.y\` is 1 inside the near band, 0 past it; no game vertex has a negative rank and
// the game's uLeaf3d.x is 0, so both are dead terms there.

/* The per-leaf hue jitter seed (TB1). Declared HERE, above the TREE3D block, because
 * BOTH writers sit below it - \`t3LeafNormal\` inside that block and the plain-mesh
 * path after it - and GLSL needs the declaration before the first write. It used to
 * live INSIDE the TREE3D block, which quietly made \`HERO\` a TREE3D-only define; the
 * real-mode grove wears HERO without TREE3D too (TE1), and tree.frag declares this
 * varying under \`HERO\` alone. */
#ifdef HERO
varying float vLeafHue;
#endif

#ifdef TREE3D
/* P2a, the card-free 3D tree (docs/arch/P2_TREE3D_BRIEF.md, Cook et al. 2007).
 * The three buckets are drawRange PREFIXES of one rank order, so a nearer bucket
 * is a superset of a farther one: the tree thins, it never changes form.
 * - aRank: the leaf's rank in [0,1) (treeRank.ts), 0 on bark and on the mark;
 * - aLeafC: the leaf's centre in object space - the point a dying leaf shrinks to;
 * - uLeafCap: this bucket's leaf prefix (cap, the next bucket's cap, and the
 *   ramp between them over the final overlap before this bucket exits - the
 *   leaving bucket shrinks exactly the leaves the next one will not submit, so
 *   the handover cannot pop);
 * - uLeafCurve: f(d) anchors (fullM, midM, farM, draw edge m);
 * - uLeafTune: (f at midM, f at farM, area-keep gain cap, rank band m).
 * NO vegCoin on this path: every leaf leaves by shrinking, never a per-tree flip. */
attribute float aRank;
#ifndef LEAF_INSTANCED
attribute vec3 aLeafC;
#endif
/* OAK3-5f/ N2: one template per tier, one instance per leaf. The instance transform lives in
 * lib/leafInstance.glsl so the colour program and the sun's depth caster share ONE definition. */
#ifdef LEAF_INSTANCED
#define STRAND_TREE_SCALE_DECL // declared above for the bark program; don't redeclare here
#include "lib/leafInstance.glsl"
#endif
uniform vec3 uLeafBark;
uniform float uLeafHeight;
#ifdef LEAF_INSTANCED
#define LEAF_CENTER iPos
#else
#define LEAF_CENTER aLeafC
#endif
uniform vec4 uLeafCap;
uniform vec4 uLeafCurve;
uniform vec4 uLeafTune;
/** P2c: 1 on the mid/far buckets - leaves shade with the aggregate (impostor)
 * normal; 0 on near, which keeps the per-leaf dome normals. */
uniform float uLeafFace;
#ifdef LOD_VOLUME
#endif

float t3KeepF(float d) {
  if (d <= uLeafCurve.x) return 1.0;
  if (d >= uLeafCurve.w) return 0.0;
  if (d < uLeafCurve.y) return mix(1.0, uLeafTune.x, smoothstep(uLeafCurve.x, uLeafCurve.y, d));
  if (d < uLeafCurve.z) return mix(uLeafTune.x, uLeafTune.y, smoothstep(uLeafCurve.y, uLeafCurve.z, d));
  return uLeafTune.y * (1.0 - smoothstep(uLeafCurve.z, uLeafCurve.w, d));
}

float t3Cap(float d) {
  return uLeafCap.x + (uLeafCap.y - uLeafCap.x) * smoothstep(uLeafCap.z, uLeafCap.w, d);
}

/* P2c (brief step 1, the second cause): a thinned crown has lost the leaves
 * that used to stand between the sun and each kept leaf - per-leaf DOME normals
 * then hand every kept leaf a sun-facing \`ndl\`, and the crown arrives lighter
 * and yellower than the shipped billboard of the same tree (measured: the AO
 * pair alone did not close it - the KEY term owns the delta). So mid/far
 * (\`uLeafFace\` 1) leaves shade with the impostor's own aggregate normal: the
 * direction back to the eye with the same upward bias as impostor.vert.glsl,
 * the "right average" for a dome's visible side. near keeps the dome normals -
 * its crown is full and self-shadows on its own. Bark and mark keep theirs.
 * TB1: this runs for EVERY body vertex on the TREE3D path, so it is also where
 * the hero's per-leaf hue jitter seed is written (before the early return:
 * bark gets a seed too, and the fragment only spends it on leaves anyway). */
/* TE1: \`varying float vLeafHue\` used to be declared HERE, inside the TREE3D block,
 * and written by the non-TREE3D path below - so \`HERO\` alone never compiled. HERO is
 * no longer only the hero lab's define (the real-mode grove wears the same terms by
 * default), so the declaration now sits after this block, for every HERO compile. */

/* TB1 (planner review 02:36b): the Double billboard is a CROSS of two quads,
 * so one of them is edge-on to every view and rasterises as a 1 px dark line
 * where the crown silhouettes against the sky. Collapse a card about its leaf
 * centre as it turns edge-on (horizontal view dir only - the instance
 * transform runs after this, and leaf cards stand near-vertical anyway; a
 * flat card (n.xz ~ 0) never turns edge-on horizontally and keeps 1.0).
 * Non-HERO compiles to a constant 1.0 - the streamed trees are untouched. */
float heroEdgeF(vec3 local) {
/* (orbit every 30 deg: "leaf hidden even if front faced"): under LEAF_INSTANCED
 * \`normal\` is the shared blade's UN-rotated normal (each leaf's iQuat is applied in leafBasis),
 * so this test collapsed whole swaths of correctly facing leaves at some view angles. Real
 * instanced blades are single quads seen double-sided, not a billboard cross, and read thin
 * edge-on by themselves, so the collapse is off for them. Cross-card (non-instanced) HERO
 * builds keep it. */
#if defined(HERO) && !defined(LEAF_INSTANCED)
  vec2 toCam = uCamXZ - (aXZ + local.xz);
  vec2 n2 = normal.xz;
  if (dot(n2, n2) < 1e-6 || dot(toCam, toCam) < 1e-6) return 1.0;
  return smoothstep(0.10, 0.35, abs(dot(normalize(n2), normalize(toCam))));
#else
  return 1.0;
#endif
}

vec3 t3LeafNormal(vec3 n) {
#ifdef HERO
  vLeafHue = hash12(vec2(LEAF_CENTER.x + LEAF_CENTER.y * 1.7, LEAF_CENTER.z - LEAF_CENTER.y * 0.9)) * 2.0 - 1.0;
#endif
  // OAK1-L7: 1.25, not 1.5 - the lab's real leaves (aPart 1.4) keep their OWN normal, or
  // the dome normal flattens exactly the geometry that step exists to give thickness to.
  // The hue jitter above still runs for them. No game vertex is ever in (1.25, 1.5).
  // OAK1-L7: a real leaf (aRank < 0) keeps its OWN normal - the dome normal is the aggregate
  // normal of a card cluster, and painting it on real geometry flattens exactly the
  // thickness this step exists to add. The hue jitter above still runs for them.
  if (uLeafFace < 0.5 || aPart <= 0.5 || aPart >= 1.5 || aRank < -0.5) return n;
  vec3 toEye = vec3(cameraPosition.x - aXZ.x, 0.0, cameraPosition.z - aXZ.y);
  return normalize(vec3(toEye.x, 0.8 * max(1.0, length(toEye)), toEye.z));
}
#endif



void groundMark(float ownH, float base) {
    /* The mark: a flat ellipse at the top of the sward, pushed down-sun.
     * Deliberately NOT a sun-length projection - the scatter shaders have no
     * height field to walk (only a CDLOD node's own lattice), so a long quad would
     * float over the downhill side of every slope, which is a worse artefact than
     * a short shadow. The blob is trunk-weighted and small enough (0.36 h) that a
     * 20 deg slope moves the ground under it by less than its own soft edge.
     *
     * It sits \`uShadowLift\` above the base, not on the soil: the shadow of a
     * canopy falls on the grass, and at ground height the sward hides the mark
     * completely (veg_grove, 10-31 23:55).
     *
     * It fades out inside uShadow.w metres because its alpha is a dither: up
     * close the screen-door pattern would be the thing you see. */
    float r = uShadow.x * ownH;
    vec2 away = length(uKeyDir.xz) > 1e-3 ? -normalize(uKeyDir.xz) : vec2(0.0, 1.0);
    vec2 xz = aXZ + away * (uShadow.y * ownH + uv.x * r) + vec2(-away.y, away.x) * (uv.y * r);
    vWorld = vec3(xz.x, base + uShadowLift, xz.y);
    vNormal = vec3(0.0, 1.0, 0.0);
    vUv = uv;
    vLeaf = 2.0;
    vBark = vec4(0.0);
    vDepth = 1.0;
#ifdef HERO
    vLeafHue = 0.0;
#endif
    vTint = 1.0;
    vDry = 0.0;
    float md = distance(aXZ, uCamXZ);
    // Same far edge as the tree it belongs to, so a tree never keeps its shadow
    // after the tree itself has dissolved into the fog.
    float mfar = clamp((uFade.x + uFade.y - md) / max(uFade.y, 1e-3), 0.0, 1.0);
    vKeep = mfar * smoothstep(uShadow.w, uShadow.w + 6.0, md);
#ifdef TREE3D
    // The mark dies with its tree: it shrinks out on the same bark ramp.
    float bf = smoothstep(0.0, uLeafTune.w, min(t3KeepF(md), t3Cap(md)));
    vKeep *= bf;
    vLeafPack.z = t3KeepF(md);
#endif
    vec4 mvm = viewMatrix * vec4(vWorld, 1.0);
    vViewZ = -mvm.z;
    gl_Position = projectionMatrix * mvm;
}

/* OAK1-L7 (LAB ONLY): the near 3D oak leaves, kept out of treeBody so that function stays
 * the same shape it had. \`aRank\` is the stochastic leaf rank and is always in [0,1) for a
 * card, so the lab's stamped -1 is the discriminator (render/veg/oakLeaf.ts).
 * - heroNear3dPos: a real leaf is geometry, not a card - no stochastic shrink, no edge-on
 *   collapse; past the fade band it collapses onto its own centre so it costs no pixels at
 *   all, and the card it replaced has faded fully back in by then, so the crown never thins.
 * - heroNear3dFade: the pair the fragment cross-dissolves on, written on EVERY compile. The
 *   distance sits behind a uniform test, so the game (uLeaf3d.x = 0) never pays it. */
bool heroNear3d() {
#ifdef TREE3D
  return aRank < -0.5;
#else
  return false;
#endif
}

/* OAK1-L10a: the leaf LOD. Every card grew THREE copies of the same leaf - near (132 tris),
 * mid (24), far (8) - and the vertex shader keeps exactly one of them by camera distance, so the
 * lab has no sprite leaf anywhere. Which copy wins is hashed from the card centre and compared to
 * the band weight, so at a band edge some leaves are already on the next tier and some are not:
 * the crown cross-fades instead of popping, which a hard test cannot do. Gated on uLeaf3d.x, so
 * the game (0) never takes the test, and every vertex of one leaf shares one instance distance,
 * so a leaf clips whole and never leaves a sliver behind. */
float heroLeafHash() {
#ifdef TREE3D
  return fract(sin(dot(LEAF_CENTER.xz, vec2(127.1, 311.7))) * 43758.5453);
#else
  return 0.0;
#endif
}

/* OAK3-LOD L1 HARD RULE: each leaf has its own delayed slice of the 2 s fade (stable hash), so
 * only a few leaves change size in any frame. The leaving tier shrinks to 0 while the arriving
 * tier grows from 0 - a geometry morph, not a dither flip and never a screen door. */
float lodScale(vec3 centre) {
#ifdef LOD_SHELL
  return uShellW; // the shell owns its fade; never inherit the chunks' uLodFade
#endif
#ifdef TREE3D
  if (uLodMode < 0.5) return 1.0;
  float h = fract(sin(dot(centre.xz, vec2(127.1, 311.7))) * 43758.5453);
  float tier = -aRank - 1.0;
  // A settled level keeps its tier fully drawn. (L1 bug: from==to hit the leaving branch and
  // scaled every leaf to 0 - the exact bare-tree pop the rule forbids.)
  if (abs(uLodFade.z - uLodFade.w) < 0.5) return abs(tier - uLodFade.w) < 0.5 ? 1.0 : 0.0;
  // Short staggered swap; square roots preserve blade AREA (s²_leave + s²_arrive = 1),
  // so the crown never thins mid-fade. uLodFade.y is the short own-morph window (0.06).
  float wnd = uLodFade.y, margin = 0.06;
  float ts = margin + (1.0 - 2.0 * margin) * h;
  float u = clamp((uLodFade.x - ts) / wnd, 0.0, 1.0);
  u = u * u * (3.0 - 2.0 * u);
  return abs(tier - uLodFade.z) < 0.5 ? sqrt(1.0 - u) : (abs(tier - uLodFade.w) < 0.5 ? sqrt(u) : 0.0);
#else
  return 1.0;
#endif
}

bool heroLeafClip(float d) {
#ifdef LOD_VOLUME
  return false; // L7a: ONE leaf set is thinned by the stochastic rank, never a band switch
#endif
#ifdef LOD_SHELL
  return false; // a shell is never band-clipped as a macro leaf
#endif
#ifdef TREE3D
  if (uLeaf3d.x < 0.5 || aRank > -0.5) return false;
  float tier = -aRank - 1.0;
  // OAK3-LOD L1: the decider's slow fade overrides distance bands. Each leaf's stable hash
  // decides which of the two active tiers it belongs to; both draw through the whole fade.
  if (uLodMode > 0.5) return false; // no dither swap: the staggered scale morph below does the fade
  float near = uLeaf3dBands.x, mid = uLeaf3dBands.y, w = uLeaf3dBands.z;
  // OAK3-5c: tier 3 is the < 0.5 m MACRO leaf (smooth outline + vein relief).
  // Its end rides the unused .w of the existing vec4, so the game (uLeaf3d.x = 0,
  // .w = 0) compiles the same pixels it did before. The macro cross-fade is a
  // fixed 0.12 m - inside the brief's 0.1 m band, and narrow enough to cost
  // nothing outside the close view.
  float mac = uLeaf3dBands.w;
  float mw = 0.12;
  float on = tier > 2.5 ? (mac > 1e8 ? 1.0 : 1.0 - smoothstep(mac - mw, mac + mw, d))
    : tier < 0.5 ? (1.0 - smoothstep(near, near + w, d)) * (mac > 0.0 ? smoothstep(mac - mw, mac + mw, d) : 1.0)
    : tier < 1.5 ? smoothstep(near - w, near + w, d) * (1.0 - smoothstep(mid - w, mid + w, d))
    : smoothstep(mid - w, mid + w, d);
  return heroLeafHash() >= on;
#else
  return false;
#endif
}


void heroNear3dFade() {
  bool isLeaf = heroNear3d();
  vLeafPack.x = isLeaf ? 1.0 : 0.0;
  vLeafPack.y = 1.0;
  // OAK1-L10a: a leaf that was SUBMITTED is already the active LOD tier (the CPU picked it, and in
  // a fade band heroLeafClip above decides per leaf which of the two goes through), so it is
  // opaque. Fading it by distance here dissolved every leaf past \`fadeEnd\` - the crown drew bare
  // twigs with 336k leaf triangles in the frame. Only the cards still fade, and the lab draws none.
  if (uLeaf3d.x > 0.5 && !isLeaf) {
    vLeafPack.y = 1.0 - smoothstep(uLeaf3d.y, uLeaf3d.z, distance(aXZ, uCamXZ));
  }
}

#ifdef LEAF_INSTANCED
/* OAK3-5f item 3: rebuild stampLeaf's (u,axis,face) basis from the leaf's quaternion, so
 * one 96-sample template serves all leaves instead of copies of its vertices. Keeps
 * treeBody short and lets vegPlace read leafNrm on both the bark and leaf paths. */
void leafBasis(out vec3 leafPos, out vec3 leafNrm) {
  leafPos = leafLocal(position); // the shared chunk: exactly what the shadow caster uses
  vec3 nLeaf = normalize(leafQrot(iQuat, normal));
#ifdef LOD_SHELL
  nLeaf = normalize(normal); // shell envelope normal (identity iQuat would flatten it)
#endif
  // OAK3-5f2 H2 (foliage normal bending): blend each leaf's own normal toward the outward
  // direction of its clump, so a mass reads as a lit ball (bright top, dark underside) instead
  // of a hedge of independent light/dark flecks. The specular/alpha edge still uses nLeaf.
  vec3 nClump = normalize(iPos - iClump.xyz + vec3(1e-5));
  leafNrm = normalize(mix(nLeaf, nClump, iClump.w));
}
#endif

/** L7a: the shared wind displacement, kept out of treeBody so that function stays under the cap. */
vec3 treeSway(vec3 p, float h, float ownH) {
  vec2 w = windAt(aXZ, uWindDir, uWindSpeed, uGust, uTime);
  float phase = hash12(aXZ) * 6.2831853, ratio = h / ownH;
  float bend = uSway.x * ratio * ratio * ownH * length(w);
  vec2 dir = length(w) > 1e-4 ? w / length(w) : uWindDir;
  p.xz += dir * (bend * (0.75 + 0.25 * sin(uTime * uSway.y + phase)))
    + vec2(-dir.y, dir.x) * (uSway.z * ownH * ratio * ratio * sin(uTime * 4.7 + phase * 1.7) * aPart);
  return p;
}

#ifdef TREE3D
/** L7a: the retired ?lodv=tiers stochastic leaf position, kept for A/B outside treeBody. */
vec3 t3TierPos(vec3 leafPos, float f, float g) {
  if (heroNear3d()) return leafPos;
  if (aPart < 0.5) return position * smoothstep(0.0, uLeafTune.w, g);
  float gain = min(uLeafTune.z, 1.0 / sqrt(max(f, 0.05)));
  float s = clamp((g * (1.0 + uLeafTune.w) - aRank) / max(uLeafTune.w, 1e-4), 0.0, 1.0);
  return LEAF_CENTER + (leafPos - LEAF_CENTER) * clamp(s * gain, 0.0, uLeafTune.z) * heroEdgeF(leafPos);
}
#endif

void treeBody(float ownH, float base) {
#ifdef LEAF_INSTANCED
  if (iRank.x >= uDensity || iRank.y > uBirth) { gl_Position = vec4(2.0); return; } vec3 leafPos, leafNrm; leafBasis(leafPos, leafNrm);
#ifdef LOD_SHELL
  leafPos = uShellCentre + (leafPos - uShellCentre) * uShellW; // grow from the crown
#else
  leafPos = LEAF_CENTER + (leafPos - LEAF_CENTER) * lodScale(LEAF_CENTER);
#endif
#else
  vec3 leafPos = position; vec3 leafNrm = normal;
#endif
#ifdef TREE3D
  float d = distance(aXZ, uCamXZ);
  if (heroLeafClip(d)) { gl_Position = vec4(2.0); return; }
#ifdef LOD_VOLUME
  // Review 3: tree.frag mixes the leaf albedo toward uLeafMean by (1 - f) * 0.6, a weight tuned for
  // the retired pixel-rule fade. Fed the deep level's kept fraction it darkened the far crown by
  // ~18 % and failed the RGB gate, so f stays CONTINUOUS (fix A) but only 20 % of it buys contrast:
  // measured -4 % mean crown RGB from 60 m to 1000 m. Nothing outside LOD_VOLUME changes.
  float f = 1.0 - (1.0 - uVolKept) * 0.2, g = f;
#else
  float f = t3KeepF(d), g = min(f, t3Cap(d));
#endif
  vLeafPack.z = f; vec3 pos3 = leafPos;
#ifdef LOD_VOLUME
  // L7a (threejs-nanites): L_i < floor(lambda) gone; floor level shrinks over fract(lambda)
  // about its own centre; survivors grow by the MEASURED scale. Distance-only -> orbit invariant.
  if (aPart > 0.5) {
    float fl = uVolBand.x, fr = clamp(uVolLambda - fl, 0.0, 1.0);
    float keep = aLeafLevel < fl ? 0.0 : (aLeafLevel > fl ? 1.0 : 1.0 - fr);
    pos3 = LEAF_CENTER + (leafPos - LEAF_CENTER) * (keep * uVolBand.y) * heroEdgeF(pos3);
  }
#else
  pos3 = t3TierPos(leafPos, f, g);
#endif
  float h = max(pos3.y * aParams.x * uTreeScale, 0.0); // dying leaves stop paying wind
#else
  float h = max(position.y * aParams.x * uTreeScale, 0.0); // foot stays, crown bends
  vec3 pos3 = position;
#endif
#ifdef WIND_POSE
  // OAK4-C: hierarchical pose in TREE space, before placement. Wood reads its node->axis
  // map; a leaf's axis is packed in the high bits of iLevel (its parent twig's axis), so
  // leaf and twig get the SAME rigid transform and stay attached. Phase copy is a stable
  // hash of the tree position, so neighbours do not sway in lockstep.
  float wrow = floor(hash12(aXZ) * float(uPoseCopies));
#ifdef LEAF_INSTANCED
  float wax = floor(iLevel / 64.0);
#else
  int vnode = int(aRank + 0.5); // bark's aRank carries the node id under WIND_POSE
  float wax = texelFetch(uNodeAxis, ivec2(vnode % 256, vnode / 256), 0).r;
#endif
  vec4 wq; vec3 wt; windPosePair(wax, wrow, wq, wt);
  pos3 = mix(pos3, windPoseRot(wq, pos3) + wt, uTreeWind);
  leafNrm = windPoseRot(wq, leafNrm);
#endif
  vec3 p; vec3 n; vegPlace(pos3, leafNrm, aParams.x * uTreeScale, p, n);
#ifndef WIND_POSE
  p = treeSway(p, h, ownH); // the old rubber sway is REPLACED, never added to
#endif
  vWorld = vec3(aXZ.x, base, aXZ.y) + p;
#ifdef TREE3D
  n = t3LeafNormal(n);
#endif
  vNormal = normalize(n); vUv = uv; vLeaf = aPart;
#ifdef LOD_VOLUME
  vLeafPack.w = (aPart > 0.5 && aPart < 1.5) ? -aRank - 1.0 : -1.0; // aRank = rankFlag(-1) - tier
#endif

#ifdef LEAF_INSTANCED
  vTurn = step(iData.w, uPheno.z); // L7a fix B: turn rank again (iData.w is never overloaded)
#endif
  heroNear3dFade(); // OAK1-L7: the near-leaf cross-fade pair (0 = off, and off in the game)
#ifdef LEAF_INSTANCED
  vBark = vec4(uLeafBark, aBirth); vMacro = vec4(0.0);
#else
  vBark = vec4(aBark, aBirth); vMacro = aMacro;
#endif
#ifdef LOD_SHELL
  vDepth = mix(0.35, 1.0, clamp(dot(normalize(leafNrm), normalize(uKeyDir)) * 0.5 + 0.5, 0.0, 1.0)); // L3g
#elif defined(LEAF_INSTANCED)
  vDepth = iData.y;
#else
  vDepth = aDepth;
#endif

  vegTintDry(aParams.y);

  vec4 mv = viewMatrix * vec4(vWorld, 1.0);
  vViewZ = -mv.z;
#ifdef TREE3D
  // No coin, no dissolve band: the far edge IS the shrink (f -> 0 at the draw
  // edge), and the only on/off left is the arrival reveal when a cell streams in.
  vKeep = vegArrive(aXZ);
#else
  vKeep = vegFade();
#endif
  gl_Position = projectionMatrix * mv;
}

void main() {
#ifdef LEAF_INSTANCED
  float ownH = max(uLeafHeight * aParams.x * uTreeScale, 1e-3);
#else
  float ownH = max(aHeight * aParams.x * uTreeScale, 1e-3);
#endif
  float base = cutsBlend(aCuts, aXZ, uCamXZ);
  if (aPart > 1.5) {
#ifdef SHADOW_PASS
    // The ground mark is a dark disc painted on the soil under the crown - contact
    // shading, not geometry. In the sun's depth map it would throw a solid ellipse
    // beside the tree's own dappled shadow, so it draws nothing here (CP1.4).
    // z = 2 is outside the clip cube; the primitive is dropped before the fragment.
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
#endif
    groundMark(ownH, base);
    return;
  }
  treeBody(ownH, base);
}
`,Kt=`/* water/seaFog.glsl - the shared fog tail, identical to terrain.frag's, so the
 * sea and the distant land haze the same amount. Runs last on both faces.
 * How to change safely: any change here must be mirrored in terrain.frag - the
 * two must land on the same number at the horizon. */
#include "water/seaState.glsl"

void seaFog(inout SeaState st) {
  // Sky-coloured along this exact ray plus the altitude term. The alpha is
  // pushed up with it so a fogged-out distance never lets the horizon bleed
  // through.
  vec3 Vfog = vWorld - cameraPosition;
  vec3 fogDir = normalize(vec3(Vfog.x, max(Vfog.y, 0.02), Vfog.z));
  // the fog colour carries the clouds too, so a hazy distance shows the weather
  // that is actually over it (same function as the dome, origin = the eye)
  vec3 fogColor = cloudOverSky(
    skyRadiance(fogDir, uSunDir), fogDir, cameraPosition, uSunDir, uWindDir * uWindSpeed, uTime
  );
  float fogD =
    uFogDensity *
      altitudeFalloff(uFogHeight.x, uFogHeight.y, vWorld.y, cameraPosition.y) +
    bankFogDensity(uFogBank);
  float fog = fogFactor(vViewDepth, fogD);
  // Fogging in this space matches the terrain exactly: terrain.frag mixes the
  // same fog colour into its linear colour and tone-maps the result, which lands
  // on the same number as mixing the tone-mapped fog colour in here.
  st.col = mix(st.col, tm(fogColor), fog);
  st.alpha = clamp(st.alpha + fog, 0.0, 1.0);
}
`,qt=`/* water/seaState.glsl - the state the sea's fragment stages pass along, plus the
 * small helpers every stage shares.
 *
 * water.frag.glsl runs the stages in order; each stage writes only its own
 * fields and reads what earlier stages left (one writer per field):
 *   the caller (main)  p, uv
 *   seaWaves           sh, depthBelow, damp, shore, gust, s0..s3, grad
 *   seaNormal          n, under, V, dist, nS, NoV, NoL, viewCos
 *   seaRoughness       rough, variance, geoVar
 *   seaLight           shade, sun, ambient
 *   seaFoamSources     j, jac, foamCrest
 *   seaUnderSide       col, alpha                      (back face only)
 *   seaRefraction      thick, refracted
 *   seaBody            T, body
 *   seaReflection      F, refl, planar
 *   seaSpecular        Hv, spec
 *   the caller         src, alpha (composite), col
 *   seaFoamLayer       fm, and it mixes foam into src/alpha
 *   seaDebug           src, alpha (only while uDebug > 0)
 *   seaFog             col, alpha                      (last stage)
 * PORT EDITS (WebGPU TSL mapping): the slope cascades are bound as one 2d-array
 * texture - WebGPU allows 16 sampled textures per fragment stage, the GLSL
 * samples 18 distinct samplers. Layer c is the same texel uSlope{c} sampled.
 * How to change safely: a new field gets exactly one writing stage; the debug
 * views read, never write. Keep the stage order - roughness must run before
 * reflection (F90 reads rough), and fog runs after both faces. */
#include "lib/shore.glsl"

const float PI = 3.141592653589793; // three.js does not inject <common> into a
// ShaderMaterial, so the GGX normalisation brings its own.

struct SeaState {
  vec2 p;           // world XZ, metres
  vec2 uv;          // fragment uv in the drawing buffer
  vec4 sh;          // shoreSample(p): the shore field's packed channels at p
  float depthBelow; // depthSample(p): metres of water at p
  vec3 damp;        // cascadeDamp(depthBelow): shallow weight per cascade
  Shore shore;      // shoreWaves(p, sh): surf slope, foam, lip, residual lace
  float gust;       // local wind / reference speed, clamped 0.35..2.2
  vec4 s0, s1, s2, s3; // cascade slopes: xy = slope, zw = second moments
  vec2 grad;        // summed surface slope d/dx, d/dz (cascades + shore + rain)
  vec3 n;           // wave normal (unit, flipped to the face the eye sees)
  bool under;       // camera below the surface (back face)
  vec3 V;           // unit vector from the surface point to the camera
  float dist;       // metres to the camera
  float pxM;        // the pixel's world footprint, metres (fwidth of XZ, uniform flow)
  float pxMin;      // the pixel's SHORT world side (across the view), metres
  vec2 nS;          // surface tilt projected to screen space (distortion push)
  float NoV;        // dot(n, V), floored
  float NoL;        // dot(n, key light)
  float viewCos;    // cosine against the camera forward, floored
  float rough;      // specular roughness (sqrt of the total alpha squared)
  float variance;   // resolved slope variance the cascades delivered
  float geoVar;     // Kaplanyan geometric variance from dFdx/dFdy of n
  float shade;      // cloud shade (1 = full sun)
  vec3 sun;         // key light x cloud shade
  vec3 ambient;     // sky integral
  vec3 j;           // the three displacement-cascade Jacobians (debug view 13)
  float jac;        // summed fold measure (1 = calm)
  float foamCrest;  // crest foam 0..1 from the Jacobian
  vec3 Hv;          // half vector V + key light (specular + foam)
  float thick;      // water column thickness along the ray, metres
  vec3 refracted;   // the bed sample through the surface (tone-mapped)
  vec3 T;           // Beer-Lambert transmission of that column
  vec3 body;        // refracted * T + (inscatter + sss) * (1 - T)
  float F;          // Fresnel with the roughness-aware F90
  vec3 refl;        // analytic sky + planar mirror composite (tone-mapped)
  vec4 planar;      // the raw planar-mirror tap (debug view 15)
  vec3 spec;        // sun specular (tone-mapped, HDR-clamped)
  vec4 fm;          // foam layer: rgb + coverage
  vec3 src;         // the top-side composite before fog
  vec3 col;         // the face's colour before fog
  float alpha;      // final alpha
};

/** Non-linear window depth -> metres. The depth texture holds the same [0,1]
 * values the depth test consumed, so the camera's own near/far undo the
 * projection (uNearFar). */
float seaLinearDepth(float d) {
  float z = d * 2.0 - 1.0;
  return 2.0 * uNearFar.x * uNearFar.y / (uNearFar.y + uNearFar.x - z * (uNearFar.y - uNearFar.x));
}

/** One FFT cascade's slope contribution at world p. The uv is the world position
 * in units of that cascade's tile (the sim tiles at \`tileM\` metres by
 * construction), and the sampler's own mip choice IS the band-limit: the
 * capillary cascade's texels are millimetres of slope, so past a few metres
 * they must average out - and the .zw second moments report that loss honestly,
 * which a normal map cannot. \`gust\` scales the slope and its square together, so
 * a steepened cascade is also a rougher one. \`damp\` is the same shallow-water
 * weight the vertex applies to the displacement (cascadeDamp): a wave that is
 * not moving the surface must not tilt its normal either. */
vec4 cascadeSlope(sampler2D tex, vec2 p, float tileM, float gust, float damp) {
  vec4 s = texture2D(tex, p / tileM);
  float g = gust * damp;
  return vec4(s.xy * g, s.zw * g * g);
}

/** The offscreen buffers (uSceneColor, uReflection) are drawn by THIS renderer,
 * which applies ACES per material, so their content arrives tone-mapped. Every
 * colour this shader generates goes through the same curve here, so the
 * composite never mixes two encodings. The alternative - one tone map at the
 * tail - compresses the seabed twice and dulls the 10 cm shelf next to dry
 * sand, which is the seam the eye checks. \`toneMapping()\` is three's own prefix
 * helper and exists only when the renderer has a tone mapper, hence the guard. */
vec3 tm(vec3 c) {
#ifdef TONE_MAPPING
  return toneMapping(c);
#else
  return c;
#endif
}

/* NaN-paint helper. TV static over the sea is one non-finite texel per
 * speckle; the debug views name the STAGE that holds it (magenta on dark grey),
 * so the guard goes at the source - a divide, a pow, a normalize - not as a
 * clamp at the end. isnan/isinf are GLSL ES 3.00 (WebGL2). */
bool nf1(float v) { return isnan(v) || isinf(v); }
bool nf2(vec2 v) { return nf1(v.x) || nf1(v.y); }
bool nf3(vec3 v) { return nf2(v.xy) || nf1(v.z); }
bool nf4(vec4 v) { return nf3(v.xyz) || nf1(v.w); }
`,Jt=`/* water/seaTop.glsl - the sea seen from above: the column (refraction,
 * absorption, in-scatter, crest SSS), the reflection (analytic sky + planar
 * mirror), the sun specular, the bubble layer, and the debug views.
 * The caller composites: src = mix(body, refl, F) + spec, then these stages
 * refine src/alpha in order.
 * How to change safely: each term is invisible in the final colour alone - use
 * the uDebug views (?wdbg=) before touching one, and keep every generated
 * colour going through tm() so the composite never mixes encodings. */
#include "water/seaState.glsl"

/** Linear scene depth at screen uv from the refraction target's depth texture.
 * The depth target is rendered at \`WATER_V1.refraction.scale\` (0.35) with
 * NEAREST filtering because WebGPU depth textures are not linearly filterable;
 * one raw texel fetch upsamples to ~3 screen rows, so \`st.thick\` (scene depth
 * minus the per-pixel water view depth) and the contact foam threshold sawtooth
 * on screen rows. Reconstruct the same bilinear footprint manually on LINEAR
 * depth (4 taps) before returning metres. */
float seaSceneDepth(vec2 uv) {
  vec2 size = vec2(textureSize(uSceneDepth, 0));
  vec2 stp = clamp(uv, 0.0, 1.0) * size - 0.5;
  vec2 i0 = floor(stp);
  vec2 f = stp - i0;
  vec2 t0 = clamp(i0, vec2(0.0), size - vec2(1.0));
  vec2 t1 = clamp(i0 + vec2(1.0), vec2(0.0), size - vec2(1.0));
  vec2 h = vec2(0.5) / size;
  float d00 = seaLinearDepth(texture2D(uSceneDepth, t0 * h * 2.0 + h).r);
  float d10 = seaLinearDepth(texture2D(uSceneDepth, vec2(t1.x, t0.y) * h * 2.0 + h).r);
  float d01 = seaLinearDepth(texture2D(uSceneDepth, vec2(t0.x, t1.y) * h * 2.0 + h).r);
  float d11 = seaLinearDepth(texture2D(uSceneDepth, t1 * h * 2.0 + h).r);
  return mix(mix(d00, d10, f.x), mix(d01, d11, f.x), f.y);
}

/** The bed seen through the surface: the refraction pass sample with the
 * down-slope push, or the CPU depth field when the pass did not draw. Writes
 * thick (metres) and refracted (tone-mapped). */
void seaRefraction(inout SeaState st) {
  // Without the pass (quality flag off, or no water in range) the CPU depth field
  // still knows how much water is here, and the body stands in for the bed.
  // uRefractOn is a weight: it fades the pass in over this, never a switch.
  float thick0 = max(st.depthBelow, 0.0) / st.viewCos;
  vec3 bed0 = tm(uWaterDeep * (st.ambient * 2.0 + st.sun * (0.15 * max(uKeyDir.y, 0.0))));
  st.thick = thick0;
  st.refracted = bed0;
  if (uRefractOn > 0.0 && seaCutBit(8.0) < 0.5) {
    float waterDepth = vViewDepth;
    float sceneDepth = seaSceneDepth(st.uv);
    st.thick = max(sceneDepth - waterDepth, 0.0) / st.viewCos;
    vec2 ruv = st.uv + st.nS * uSurface.y * clamp(st.thick * 0.25, 0.0, 1.0) / max(waterDepth * 0.02, 1.0);
    float rDepth = seaSceneDepth(ruv);
    // The offset landed on something IN FRONT of the water (a rock, a pier
    // pile): fall back towards no offset, smoothly, so object edges do not get
    // a hard white outline.
    float keep = smoothstep(waterDepth - 0.3, waterDepth + 0.3, rDepth);
    ruv = mix(st.uv, ruv, keep);
    st.thick = mix(st.thick, max(rDepth - waterDepth, 0.0) / st.viewCos, keep);
    st.thick = mix(thick0, st.thick, uRefractOn);
    st.refracted = mix(bed0, texture2D(uSceneColor, ruv).rgb, uRefractOn);
  }
}

/** Beer-Lambert absorption of the column, its in-scatter, and the Atlas-style
 * sub-surface glow on the thin crests and the breaking lip. */
void seaBody(inout SeaState st) {
  st.T = exp(-uAbsorption * st.thick);
  // In-scatter of the column (sun + sky), then SSS on the crests: k1 fires when
  // the sun is BEHIND the crest and the eye looks into it, k2 lifts every crest
  // toward the eye, and the third term is the ordinary forward scatter.
  vec3 inscatter = tm(uScatterColor * (st.ambient + st.sun * (0.3 + 0.7 * st.shade) * max(uKeyDir.y, 0.0)));
  float crestH = max(vWorld.y - uSeaLevel, 0.0);
  float backlit = pow(clamp(dot(uKeyDir, -st.V), 0.0, 1.0), 4.0);
  float k1 = uSSS.x * crestH * backlit * pow(0.5 - 0.5 * st.NoL, 3.0);
  float k2 = uSSS.y * pow(st.NoV, 2.0);
  vec3 sssLinear = (k1 + k2) * uScatterColor * st.sun + uSSS.z * max(st.NoL, 0.0) * uScatterColor * st.sun;
  // A thin breaking lip is about a metre of water with the sun behind it: it
  // glows turquoise, strongest looking into the sun.
  sssLinear += st.shore.lip * st.sun * exp(-uAbsorption * 2.0) * 0.06 * (0.3 + 2.5 * pow(clamp(dot(uKeyDir, -st.V), 0.0, 1.0), 3.0));
  vec3 sss = tm(sssLinear);
  st.body = st.refracted * st.T + (inscatter + sss) * (1.0 - st.T);
}

/** Fresnel, the analytic sky reflection blurred by roughness, and the planar
 * mirror composited over it where the pass drew something. */
void seaReflection(inout SeaState st) {
  // Fresnel with the roughness-aware F90 (Lagarde & Dubois 2016): a perfect
  // mirror reflects everything at grazing, a rough one does not.
  float f90 = max(1.0 - 0.7 * sqrt(st.rough), uFresnel0);
  st.F = uFresnel0 + (f90 - uFresnel0) * pow(1.0 - st.NoV, 5.0);
  // The SAME analytic sky the dome draws and the terrain fogs into, blurred
  // toward the sky integral by roughness (our stand-in for the reference's
  // mip-blurred sky cube).
  vec3 R = reflect(-st.V, st.n);
  R.y = abs(R.y);
  st.refl = seaCutBit(1.0) > 0.5
    ? uScatterColor
    : cloudOverSky(skyRadiance(R, uSunDir), R, vWorld, uSunDir, uWindDir * uWindSpeed, uTime);
  st.refl = tm(mix(st.refl, st.ambient, clamp(st.rough * uRoughSkyMix, 0.0, 1.0)));
  st.planar = vec4(0.0); // hoisted for debug view 15 (NaN/Inf hunt in the target)
  if (uReflOn > 0.0 && seaCutBit(16.0) < 0.5) {
    // The target is premultiplied (it clears to alpha 0), so a mip-blurred tap
    // fades toward the sky rather than toward black. Level 0 only: mips read
    // black on ANGLE-GL.
    vec4 pc = uReflMatrix * vec4(vWorld.x, uSeaLevel, vWorld.z, 1.0);
    vec2 puv = pc.xy / pc.w + st.nS * uSurface.z / max(1.0, vViewDepth * 0.01);
    // WebGPU render targets put row 0 at the TOP (GL at the bottom); the tex
    // matrix maps clip y into GL's [0,1], so the mirror must be y-flipped on
    // WebGPU only. \`uReflFlipV\` is a backend constant, never a GUI knob.
    puv.y = mix(puv.y, 1.0 - puv.y, uReflFlipV);
    st.planar = textureLod(uReflection, puv, 0.0) * uReflOn; // premultiplied: a weight fades it to sky
    st.refl = st.refl * (1.0 - st.planar.a) + st.planar.rgb;
  }
}

/** Sun specular: GGX with a Smith visibility term and an alpha floor, so the
 * sun behaves as a small area light, plus the glitter where the pixel runs out
 * of facets. Writes Hv for the foam layer. */
void seaSpecular(inout SeaState st) {
  float aS = max(st.rough, 0.015);
  float aS2 = aS * aS;
  st.Hv = normalize(st.V + uKeyDir);
  float NoH = max(dot(st.n, st.Hv), 0.0);
  float nl = max(st.NoL, 0.0);
  float VoH = max(dot(st.V, st.Hv), 0.0);
  float dd = NoH * NoH * (aS2 - 1.0) + 1.0;
  float D = aS2 / (PI * dd * dd);
  float vis = 0.5 / (nl * sqrt(st.NoV * st.NoV * (1.0 - aS2) + aS2) + st.NoV * sqrt(nl * nl * (1.0 - aS2) + aS2) + 1e-5);
  float Fs = uFresnel0 + (1.0 - uFresnel0) * pow(1.0 - VoH, 5.0);
  st.spec = st.sun * (PI * D * vis * Fs * nl);
  // Glitter: where the pixel holds fewer than a few sun-facing facets, the lobe
  // breaks into points (lib/glint.glsl). Gated on the lobe being visible at all,
  // so the 99 % of the sea away from the sun path never runs the loop.
  // st.pxM: the pixel footprint, taken in seaWaves() in uniform control flow.
  if (uGlint > 0.0 && seaCutBit(2.0) < 0.5 && dot(st.spec, vec3(1.0)) > 0.02) {
    // Cells stretched along the view: pxM is the pixel's LONG (into-the-distance)
    // side, so square cells of that size were one pixel tall and many wide at a
    // grazing view - every glint drew as a horizontal tan dash. In view-aligned
    // coordinates with the across axis scaled by pxM / pxMin a cell covers about
    // one pixel both ways; D scales by the cell's true world area.
    vec2 along = normalize(st.V.xz + vec2(1e-5, 0.0));
    float an = clamp(st.pxM / st.pxMin, 1.0, 64.0);
    vec2 gq = vec2(dot(st.p, vec2(-along.y, along.x)) * an, dot(st.p, along));
    st.spec *= glintScale(
      gq,
      uTime,
      D / an,
      NoH,
      VoH,
      st.pxM,
      st.dist,
      uGlint
    );
  }
  st.spec = tm(min(st.spec, vec3(uSpecClamp)));
}

/** The bubble layer: crest foam plus the shoreline contact band, through the
 * shared foam chunk. Mixes into src and pushes alpha. */
void seaFoamLayer(inout SeaState st) {
  if (seaCutBit(4.0) > 0.5) { /* stage cost arm: foam off, nothing written */ }
  else {
  // Contact foam: where the column is thinner than the band AND the bed is close
  // enough that this is a shoreline, not a floating prop (the reference's
  // comment; around a hull a contact term would draw a white frill).
  float contact = (1.0 - smoothstep(0.0, uFoam.z, st.thick * st.viewCos)) * smoothstep(6.0, 2.0, st.depthBelow);
  FoamField ff;
  ff.cover = max(st.foamCrest, contact * 0.9);
  ff.shore = clamp(st.shore.foam, 0.0, 1.0);
  ff.residual = st.shore.residual;
  ff.flowVel = st.shore.dir * st.shore.wave0.z / max(st.shore.wave0.y, 1e-3);
  ff.drift = st.shore.dir * 2.8;
  // Pixel footprint in metres with the grazing stretch (/|V.y|): the far surf
  // at a shallow view angle covers metres per pixel and aliases into dashes.
  float footM = vViewDepth * 2.0 * uTanHalfFov / uResolution.y /
    max(abs(normalize(vWorld - cameraPosition).y), 0.05);
  const float FOAM_LINE_WIDTH_M = 1.5; // whitewater crest strip width
  float bandMask = smoothstep(0.05, 0.55, st.shore.breaking0 + 0.2 * st.shore.residual);
  st.fm = foamLayer(
    uFoamTex,
    vWorld,
    st.n,
    st.V,
    st.Hv,
    uKeyDir,
    st.sun,
    st.ambient,
    uFoam,
    uFoamTint,
    uTime,
    ff,
    footM,
    FOAM_LINE_WIDTH_M,
    bandMask
  );
    if (st.fm.w > 0.0) {
      st.src = mix(st.src, tm(st.fm.rgb), st.fm.w);
      st.alpha = max(st.alpha, st.fm.w);
    }
  }
}

/** The ?wdbg= views: each names one term of the composite, so a term can be
 * judged before it is blended away. 1-10 show values; 11-15 paint magenta where
 * that stage's inputs are non-finite (the static hunt's per-stage guards). */
void seaDebug(inout SeaState st) {
  if (uDebug == 1.0) st.src = st.n * 0.5 + 0.5;
  else if (uDebug == 2.0) st.src = st.spec;
  else if (uDebug == 3.0) st.src = vec3(st.foamCrest, st.fm.w, clamp(st.shore.foam, 0.0, 1.0));
  else if (uDebug == 4.0) st.src = vec3(st.rough, sqrt(st.geoVar) * 5.0, sqrt(st.variance) * 5.0);
  else if (uDebug == 5.0) st.src = vec3(st.F);
  else if (uDebug == 6.0) st.src = st.body;
  else if (uDebug == 7.0) st.src = st.refl;
  else if (uDebug == 8.0) st.src = st.refracted; // the raw refraction sample: bed, not composite
  else if (uDebug == 9.0) st.src = vec3(st.thick * 0.25); // water column thickness, 4 m -> mid grey
  else if (uDebug == 10.0) st.src = st.T; // Beer-Lambert transmission of that column
  // Magenta = this stage is non-finite, dark grey = finite. 11 the cascade slope
  // samples and the summed gradient, 12 the normal and the view ray, 13 the foam
  // Jacobian, 14 the depth/shore path (depth map, shore map, cascadeDamp,
  // breaker trains). Shoot cams at each view: the FIRST one that turns magenta
  // is the source of the static.
  else if (uDebug == 11.0)
    st.src = (nf4(st.s0) || nf4(st.s1) || nf4(st.s2) || nf4(st.s3) || nf2(st.grad)) ? vec3(1.0, 0.0, 1.0) : vec3(0.08);
  else if (uDebug == 12.0) st.src = (nf3(st.n) || nf3(st.V)) ? vec3(1.0, 0.0, 1.0) : vec3(0.08);
  else if (uDebug == 13.0)
    st.src = (nf3(st.j) || nf1(st.jac) || nf1(st.foamCrest)) ? vec3(1.0, 0.0, 1.0) : vec3(0.08);
  else if (uDebug == 14.0)
    st.src = (nf4(st.sh) || nf1(st.depthBelow) || nf3(st.damp) || nf3(st.shore.disp) || nf2(st.shore.slope) || nf1(st.shore.foam))
      ? vec3(1.0, 0.0, 1.0)
      : vec3(0.08);
  // The PLANAR tap itself. Magenta = the mirrored pass wrote a non-finite texel
  // here (HalfFloat target: an HDR value over 65504 reads Inf, and
  // generateMipmap then smears it over the mip chain the far water taps).
  // Otherwise the raw planar colour, clamped so a blown texel is white, not
  // invisible.
  else if (uDebug == 15.0) st.src = nf4(st.planar) ? vec3(1.0, 0.0, 1.0) : clamp(st.planar.rgb, 0.0, 4.0);
  if (uDebug > 0.0) st.alpha = 1.0;
}
`,Yt=`/* water/seaUnder.glsl - the sea seen from below: Snell's window plus total
 * internal reflection. Writes col and alpha; nothing else runs on this face
 * except the shared fog tail.
 * How to change safely: the window cone comes from the IOR (1.33); the roughness
 * widens the edge and the transmission lobe, never the cone itself. */
#include "water/seaState.glsl"

void seaUnderSide(inout SeaState st) {
  // Outside the ~97-degree cone the underside is a mirror of the deep water;
  // inside it the whole sky is squeezed through, bent by the local roughness.
  vec3 deep = tm(uScatterColor * (st.ambient + st.sun * max(uKeyDir.y, 0.0)) * mix(0.55, 1.35, reflect(-st.V, st.n).y * 0.5 + 0.5));
  const float COS_CRIT = 0.6614; // sqrt(1 - 1/1.33^2)
  float edge = max(st.rough * 1.5, 0.02);
  float win = smoothstep(COS_CRIT - edge, COS_CRIT + edge, dot(st.V, st.n));
  st.col = deep;
  if (win > 0.0) {
    vec3 Tdir = refract(-st.V, st.n, 1.33);
    if (dot(Tdir, Tdir) == 0.0) Tdir = normalize(-st.V - st.n * dot(-st.V, st.n)); // just past the edge
    float Fu = 0.02 + 0.98 * pow(1.0 - max(dot(Tdir, st.n), 0.0), 5.0);
    vec2 wuv = st.uv + st.nS * 0.04;
    // Sky through the window comes from the analytic sky (the depth buffer's far
    // plane says "nothing there"); anything opaque above the water comes from
    // the frame - the hull of a boat, the cliff you are swimming under.
    vec3 above = uRefractOn > 0.5 && texture2D(uSceneDepth, wuv).r < 0.999999
      ? texture2D(uSceneColor, wuv).rgb
      : tm(cloudOverSky(skyRadiance(Tdir, uSunDir), Tdir, vWorld, uSunDir, uWindDir * uWindSpeed, uTime));
    // The sun through the window: a GGX transmission lobe, widened by the roughness.
    float aT = max(st.rough * 1.4, 0.03), mu = max(dot(Tdir, uKeyDir), 0.0);
    float dT = mu * mu * (aT * aT - 1.0) + 1.0;
    st.col = mix(deep, mix(above + tm(st.sun * (aT * aT / (PI * dT * dT)) * 0.25), deep, Fu), win);
  }
  st.col *= 1.0 - 0.55 * max(st.foamCrest, clamp(st.shore.foam, 0.0, 1.0));
  // No Fresnel-driven see-through here: the medium between the eye and the
  // surface is water, so the surface itself is what the pixel is.
  st.alpha = clamp(0.35 + 0.65 * win, 0.0, 1.0);
}
`,Xt=`/* water/seaWaves.glsl - the sea's first stages: the wave state at this point,
 * the normal and view frame, the specular roughness, the light, and the crest
 * foam source. Every value the later stages share is written here once.
 * Reads the uniforms water.frag declares and the varyings from water.vert.glsl.
 * How to change safely: keep the arithmetic order inside each stage (the golden
 * gate compares pixels); new shared state goes through SeaState, not locals. */
#include "water/seaState.glsl"

/** Wind, shallow-water damping, the four FFT cascades, the surf trains and the
 * rain lattice -> \`grad\`, the summed surface slope. */
void seaWaves(inout SeaState st) {
  // The pixel footprint, taken HERE because seaWaves runs before main()'s per-pixel
  // \`if (st.under)\` branch: a derivative inside non-uniform control flow is undefined
  // in WGSL (three switches the derivative_uniformity diagnostic off, so it compiles
  // and returns garbage per 2x2 quad) - on WebGPU the glitter, which reads it, drew
  // as coarse white blocks. WebGL gets the same value as before.
  st.pxM = max(abs(fwidth(st.p.x)), abs(fwidth(st.p.y)));
  st.pxMin = max(min(length(dFdx(st.p)), length(dFdy(st.p))), 1e-4);
  // One wind: the local velocity at this point, from the shared heading, mean
  // speed and gust amplitude. windAt() advects the gust field downwind, so the
  // steepness moves with the weather; it samples uTime (real seconds). The
  // spectrum itself is a mean-wind state baked on the CPU, so this only
  // re-weights chop.
  vec2 windV = windAt(st.p, uWindDir, uWindSpeed, uGust, uTime);
  st.gust = clamp(length(windV) / max(uWindRefMps, 0.1), 0.35, 2.2);
  float chop = mix(1.0, st.gust, uGustSteep);
  // Shallow water: the swell hands over to the shore trains at about the depth
  // where cascadeDamp starts to bite, so the cascades fade out with it here as
  // well as in the vertex shader, and the surf zone's slope comes from the
  // breakers instead.
  st.sh = shoreSample(st.p);
  st.depthBelow = depthSample(st.p);
  st.damp = cascadeDamp(st.depthBelow);
  st.shore = shoreWaves(st.p, st.sh);
  st.s0 = cascadeSlope(uSlope0, st.p, uLength.x, 1.0, st.damp.x);
  st.s1 = cascadeSlope(uSlope1, st.p, uLength.y, 1.0, st.damp.y);
  st.s2 = cascadeSlope(uSlope2, st.p, uLength.w, chop, st.damp.z);
  st.s3 = cascadeSlope(uSlope3, st.p, uLength.w, chop, st.damp.z);
  st.grad = st.s0.xy + st.s1.xy + st.s2.xy + st.s3.xy + st.shore.slope;
  // Rain: rain stamps the sea with a lattice of expanding splash annuli. The
  // amplitude arrives pre-multiplied by the rain amount, so a dry frame pays
  // only the branch. The chunk widens each annulus to this fragment's world
  // footprint and fades the lattice out past its Nyquist limit - without it a
  // 2.5 m lattice shimmers at 200 m.
  if (uRainRingAmp > 1e-4) {
    st.grad += rainRippleGrad(
      st.p,
      uTime,
      uRainRings.x,
      uRainRings.y,
      uRainRings.z,
      uRainRings.w,
      uRainRingAmp,
      max(abs(fwidth(st.p.x)), abs(fwidth(st.p.y)))
    );
  }
}

/** The wave normal, the face the eye sees, and the view frame shared by every
 * shading term. */
void seaNormal(inout SeaState st) {
  st.n = normalize(vec3(-st.grad.x, 1.0, -st.grad.y));
  // A camera below the surface sees the underside; flip the normal once here so
  // every term below (roughness, foam, the Snell window) reads the face it is on.
  st.under = !gl_FrontFacing;
  if (st.under) st.n.y = -st.n.y;
  st.V = normalize(cameraPosition - vWorld);
  st.dist = length(cameraPosition - vWorld);
  // The surface tilt projected to screen space: the refraction and reflection
  // samples are pushed DOWN-SLOPE by this, which is why a wave crest bends the
  // image below it instead of smearing it uniformly.
  vec3 dv = mat3(viewMatrix) * vec3(st.n.x, 0.0, st.n.z);
  st.nS = dv.xy - vView.xy / vView.z * dv.z;
  st.NoV = max(dot(st.n, st.V), 1e-4);
  st.NoL = dot(st.n, uKeyDir);
  st.viewCos = max(dot(-st.V, uCamForward), 0.05);
}

/** Specular roughness: the unresolved Cox-Munk slope plus the cascades'
 * unresolved second moments plus the normal's change across the pixel. */
void seaRoughness(inout SeaState st) {
  // Mean square slope of the sea at this pixel. \`carried\` is the second moment
  // the four cascades delivered here (already mip-averaged); \`variance\` is the
  // part of it that is real slope rather than the mean tilt of the sampled
  // patch. Cox-Munk (1954, large-scale fit) says a sea with a 10 m wind of W m/s
  // has mss ~ 0.0029 + 0.0051 * W of slope in the bands a renderer can never
  // resolve; whatever the cascades did not bring is added back as UNRESOLVED
  // slope, so the glint widens both when the mips averaged the chop away (far
  // sea) and when the wind rose faster than the spectrum's finest cascade can
  // show. The unresolved term is wind-driven chop, which the shallows do not
  // have once the swell has broken (damp.z^2), while the resolved \`variance\`
  // stays - the breakers themselves are real slope, and they are in \`grad\`.
  float carried = st.s0.z + st.s0.w + st.s1.z + st.s1.w + st.s2.z + st.s2.w + st.s3.z + st.s3.w;
  st.variance = max(st.s0.z - st.s0.x * st.s0.x, 0.0) + max(st.s0.w - st.s0.y * st.s0.y, 0.0) +
    max(st.s1.z - st.s1.x * st.s1.x, 0.0) + max(st.s1.w - st.s1.y * st.s1.y, 0.0) +
    max(st.s2.z - st.s2.x * st.s2.x, 0.0) + max(st.s2.w - st.s2.y * st.s2.y, 0.0) +
    max(st.s3.z - st.s3.x * st.s3.x, 0.0) + max(st.s3.w - st.s3.y * st.s3.y, 0.0);
  float mss =
    max(uMssBase + uMssPerMps * uWindSpeed - carried, 0.0) * st.damp.z * st.damp.z + st.variance;
  // Geometric specular AA (Kaplanyan 2010, "Dirt/Liquid"): the normal's change
  // across the pixel IS variance the shader cannot see. On the damped far field
  // this is the only term left - the mesh there is metres per triangle and the
  // cascades have been mip-averaged away - and it is what keeps a distant flat
  // sea from mirroring the sun glow as one white sheet along every coastline.
  vec3 dndx = dFdx(st.n), dndy = dFdy(st.n);
  st.geoVar = min(0.25 * (dot(dndx, dndx) + dot(dndy, dndy)), 0.18);
  float alpha2 = max(uSurface.x * uSurface.x + max(mss, uMssFloor) + st.geoVar, 1e-6);
  st.rough = sqrt(alpha2);
}

/** Cloud shade and the two light colours every later term reads. */
void seaLight(inout SeaState st) {
  // The same soft cloud field the terrain, the rocks and the grass are lit by,
  // so a cloud shadow crossing the bay darkens the water and the beach together.
  // The sea has no shadow map of its own.
  st.shade = 1.0 - cloudShadowAt(vWorld.xz, uSunDir, uWindDir * uWindSpeed, uTime);
  st.sun = uKeyColor * st.shade;
  st.ambient = uSkyColor;
}

/** Crest foam from the displacement textures' Jacobian. */
void seaFoamSources(inout SeaState st) {
  // The displacement textures carry the temporally recovered Jacobian in .w
  // (1 = calm, < 1 where the field is folding): three cascades summed with the
  // same shallow-water weights the vertex used, minus the 2 that the three
  // mixtures of 1 contribute.
  st.j.x = texture2D(uDisp0, st.p / uLength.x).w;
  st.j.y = texture2D(uDisp1, st.p / uLength.y).w;
  st.j.z = texture2D(uDisp2, st.p / uLength.z).w;
  st.jac = mix(1.0, st.j.x, st.damp.x) + mix(1.0, st.j.y, st.damp.y) + mix(1.0, st.j.z, st.damp.z) - 2.0;
  st.foamCrest = clamp((uFoam.x - st.jac) * uFoam.y, 0.0, 1.0);
}
`,Y=`// water.frag.glsl - the sea surface: a real air/water interface.
// Purpose: make every basin where H < uSeaLevel read as WATER, with the physics that
// does it: the bed seen THROUGH a column that absorbs per channel, light in-scattered
// by that column, sub-surface glow on the thin crests, the sky and the mirrored
// coastline reflected with a roughness-aware Fresnel, foam where the FFT displacement
// folds over, lace where the last set left it, and sun glitter where the pixel runs
// out of facets. Port of the fragment half of ultra-water's OceanSurface.js (MIT, pin
// in THIRD_PARTY_NOTICES.md), adapted to this renderer's sky, fog, wind and shore.
//
// Depth look: the bed used to be tinted by terrain.frag
// (\`mix(albedo, uWaterDeep, 1 - exp(-depth * uWaterAbsorb))\`) because
// this pass knew nothing about depth. It knows now - render/water/sceneBuffers.ts
// renders the opaque scene plus a depth texture before the frame - so absorption lives
// HERE and the terrain's own tint is switched off while refraction is on (one source
// of truth, config/water.ts \`refraction\`).
// Why alpha is 1 and not a Fresnel/depth ramp: \`uSceneColor\` holds the opaque scene
// rendered before this frame, so the bed the pixel looks through is ALREADY inside
// \`refracted\` - attenuating it by T = exp(-absorption*thickness) and adding the
// in-scattered column plus the mirror is the whole composite, and any transparency
// left in the blend would count the bed twice. The cost of that choice is resolution:
// the seabed arrives at \`refraction.scale\` of the drawing buffer, which is where the
// tuning knob is. When the pass is skipped (the \`low\` quality preset, or a frame with
// no sea in the frustum) \`uRefractOn\` is 0, the body falls back to \`uWaterDeep\`, and
// Fresnel-driven transparency over the terrain-tinted bed is the pre-pass look again.
//
// Waves: a band-limited JONSWAP sea simulated on the GPU by the vendored
// OceanSim (third_party/ultra-water: Tessendorf FFT, four cascades of 256^2 stacked
// in one atlas - 600 m swell, 85 m wind sea, 12 m chop, 2.1 m capillary, a 300 s
// seamless loop). This shader reads the SLOPE textures - RGBA = (dh/dx, dh/dz,
// dh/dx^2, dh/dz^2) - for the normal and the unresolved slope, and the DISPLACEMENT
// textures' .w (the temporally recovered Jacobian, 1 = calm) for the breaking crests.
//
// Distance: each cascade's own mip chain is its band-limit, and the alpha channels
// make that loss measurable - a texel of the 2.1 m capillary cascade is millimetres of
// slope, so past a few metres the mips have to average it away or the sea is moire.
// What the mips drop widens the glint (the roughness stage), and Kaplanyan's
// geometric variance (the normal's change across the pixel) widens it further, which
// is also what stops the flat, damped far field from becoming one white mirror at
// grazing angles: roughness-aware F90 (Lagarde & Dubois 2016) then refuses the last
// 15 % of the sky return.
//
// Wind: the SPECTRUM is a MEAN-wind state, baked on the CPU side by
// render/water/oceanSim.ts only when WIND_V1 moves past a threshold. A gust is ~250 m
// across and crosses a point in ~42 s, so windAt() cannot re-bake it per pixel; it
// scales the two choppiest cascades instead (uGustSteep), which is what makes a gust
// read as steeper water where it is.
// Shore: the same eikonal field the vertex displaces with (lib/shore.glsl)
// gives this pass the crest slope in the surf zone, the foam on the breaking crests,
// the thin glowing lip and the lace that outlives them. The FFT cascades are weighted
// by \`cascadeDamp(depth)\` here exactly as the vertex weights the displacement, so the
// shading and the geometry agree where the swell hands over to the breakers.
//
// Stages (the R-split, one writer per field - see water/seaState.glsl): main() only
// wires them. water/seaWaves.glsl (wind, cascades, normal, roughness, light, crest
// foam), water/seaUnder.glsl (the underside: Snell's window), water/seaTop.glsl
// (column, reflection, specular, bubble layer, debug views), water/seaFog.glsl (the
// fog tail).
// Uniforms: the shared object U (render/shared/uniforms.ts), spread by the material -
//   uSunDir (astronomical sun: what skyRadiance() and the mirrored sky see),
//   uKeyDir/uKeyColor (the light that shades and glints: sun by day, moon at night),
//   uSkyColor (the sky integral: in-scatter, ambient, the blurred-sky stand-in),
//   uSeaLevel, uFogDensity + uFogHeight + uFogBank, uTime (seconds), uWindDir (unit XZ
//   heading), uWindSpeed + uGust, uWaterDeep (the fallback body without refraction).
//   Private to this material: uFresnel0, uWindRefMps, uSlope0..3, uGustSteep,
//   uMssBase/uMssPerMps/uMssFloor, uSpecClamp, uRoughSkyMix, uRainRings/uRainRingAmp,
//   and the offscreen-pass set - uResolution (drawing buffer px), uNearFar (camera,
//   metres), uCamForward, uSceneColor/uSceneDepth (the refraction pass), uReflection +
//   uReflMatrix + uRefractOn/uReflOn (the planar pass and the two "did it draw this
//   frame" flags), uFoamTex (render/water/foamTexture.ts), uAbsorption (1/m),
//   uScatterColor, uFoamTint, uSSS (peak, view, diffuse, -), uFoam (jacBias, jacScale,
//   contactBand m, brightness), uSurface (baseRoughness, refraction, reflection
//   distortion), uGlint, uDebug.
// Varyings from water.vert.glsl: vWorld (world metres), vView (view space), vViewDepth.
// Output: linear colour + alpha; the tail applies ACES and the sRGB encode by hand, so
//   the sea tone-maps on the same curve as the land and the sky.
// Invariants: the normal comes from the simulated slopes only (no analytic sine, no
//   tiling noise texture); fog is applied last with the shared chunks, so the sea fogs
//   into the same horizon band as the terrain; the two extra passes are skipped
//   together whenever the sea plane is not in the frustum, and \`uRefractOn\`/\`uReflOn\`
//   say so, so a stale target is never sampled; the underside of the surface shades
//   Snell's window instead of the top-side model.
// How to change safely: reuse lib/lighting.glsl, lib/fog.glsl, lib/sky.glsl,
//   lib/clouds.glsl, lib/rain.glsl, lib/foam.glsl and lib/glint.glsl through
//   resolveGlsl(), never fork them. Never add a second wave model here - change the
//   SPECTRUM (render/water/oceanSim.ts + WATER_V1.fft). \`uDebug\` (URL \`?wdbg=\`) draws
//   1 normal, 2 specular, 3 foam (crest, cover, shore), 4 roughness (alpha, geometric,
//   unresolved), 5 Fresnel, 6 the water body, 7 the reflection: use it before changing
//   any of the terms, because each one is invisible in the final colour alone.

#include "lib/sky.glsl"
#include "lib/clouds.glsl"
#include "lib/lighting.glsl"
#include "lib/fog.glsl"
#include "lib/wind.glsl"
#include "lib/rain.glsl"
// the FFT helpers (cascadeDamp, depthSample, uDisp0..2) - the displacement itself
// stays in water.vert.glsl; uLength comes from this chunk now.
#include "lib/sea.glsl"
// The bubble layer and the glitter take every input as a parameter, so they may be
// included before this pass declares its own uniforms.
#include "lib/foam.glsl"
#include "lib/glint.glsl"

uniform vec3 uSunDir;
uniform vec3 uKeyDir;
uniform vec3 uKeyColor;
uniform vec3 uSkyColor;

uniform float uFogDensity;
uniform float uFogBank; // extra 1/m inside the low bank (cloudSystem)
uniform vec2 uFogHeight;
uniform float uTime;
uniform float uSeaLevel;

// The shore fields (uShore* are declared by this chunk, along with shoreSample).
#include "lib/shore.glsl"

uniform vec2 uWindDir;
uniform vec3 uWaterDeep;
uniform float uWindSpeed;
uniform float uGust;

uniform vec4 uRainRings; // (cell spacing m, ring life s, final radius m, sigma m)
uniform float uRainRingAmp;

uniform float uFresnel0;
uniform float uWindRefMps; // the m/s the gust scale is calibrated at

uniform sampler2D uSlope0;
uniform sampler2D uSlope1;
uniform sampler2D uSlope2;
uniform sampler2D uSlope3;

uniform float uGustSteep; // 0..1: how far the local gust moves the chop cascades
uniform float uMssBase; // Cox-Munk large-scale mean square slope at zero wind
uniform float uMssPerMps; // ... and per m/s of the 10 m wind
uniform float uMssFloor; // roughness floor, mean square slope units
uniform float uSpecClamp; // HDR clamp on the specular term, before the tone map
uniform float uRoughSkyMix; // roughness -> whole-sky return, see config/water.ts

uniform vec2 uResolution;
uniform float uTanHalfFov; // tan(camera.fov/2): foam Nyquist footprint (seaFoamLayer)
uniform vec2 uNearFar;
uniform vec3 uCamForward;
uniform sampler2D uSceneColor;
uniform sampler2D uSceneDepth;
uniform sampler2D uReflection;
uniform mat4 uReflMatrix;
uniform float uRefractOn; // weight 0..1 of the refraction pass (0 = it did not draw)
uniform float uReflOn; // ... and the planar reflection pass
uniform float uReflFlipV; // 1 on WebGPU (target row 0 at top), 0 on GL
uniform sampler2D uFoamTex;
uniform vec3 uAbsorption; // Beer-Lambert, 1/m per channel
uniform vec3 uScatterColor; // what the column scatters back
uniform vec3 uFoamTint; // thin foam: the water showing through the bubbles
uniform vec4 uSSS; // peak, view, diffuse, -
uniform vec4 uFoam; // jacBias, jacScale, contact band m, brightness
uniform vec3 uSurface; // base roughness, refraction strength, reflection distort
uniform float uGlint;
uniform float uDebug;
/* Stage-cost mask (URL \`?seacut=\`, debug only, 0 = the shipped shader): bit 1 drops
 * the per-pixel sky+cloud reflection (uses the ambient instead), 2 the glint, 4 the
 * foam layer, 8 the refraction sample, 16 the planar mirror, 32 the whole surface
 * (a flat colour after the vertex stage). It exists so the sea's GPU cost can be
 * attributed term by term on the real card; every bit off is the live program. */
uniform float uSeaCut;
/* GLSL ES 1.00 has no bitwise operators: read one bit of the mask arithmetically. */
float seaCutBit(float bit) { return mod(floor(uSeaCut / bit), 2.0); }

varying vec3 vWorld;
varying vec3 vView;
varying float vViewDepth;

#include "water/seaState.glsl"
#include "water/seaWaves.glsl"
#include "water/seaUnder.glsl"
#include "water/seaTop.glsl"
#include "water/seaFog.glsl"

void main() {
  if (seaCutBit(32.0) > 0.5) { gl_FragColor = vec4(0.10, 0.22, 0.30, 1.0); return; }
  SeaState st;
  st.p = vWorld.xz;
  st.uv = gl_FragCoord.xy / uResolution;
  seaWaves(st);
  seaNormal(st);
  seaRoughness(st);
  seaLight(st);
  seaFoamSources(st);
  if (st.under) {
    seaUnderSide(st);
  } else {
    seaRefraction(st);
    seaBody(st);
    seaReflection(st);
    seaSpecular(st);
    // The composite. WITH the refraction pass the bed has already arrived inside
    // \`refracted\`, so the sea REPLACES the pixel (alpha 1): blending a translucent
    // surface over the framebuffer would add the bed a second time, and it is the
    // per-channel transmission \`T\` that carries the depth look, which a scalar
    // blend factor cannot express. WITHOUT the pass (the quality tier that skips
    // it, or a frame the pass was skipped on) the bed stays in the framebuffer and
    // Fresnel transparency is what makes a 1 m shelf see-through.
    st.src = mix(st.body, st.refl, st.F) + st.spec;
    st.alpha = mix(clamp(0.22 + 6.0 * st.F, 0.0, 1.0), 1.0, uRefractOn);
    seaFoamLayer(st);
    seaDebug(st);
    st.col = st.src;
  }
  seaFog(st);

  gl_FragColor = vec4(st.col, st.alpha);
  // Only the linear->sRGB encode: the tone mapping already happened per term
  // inside \`tm\`, because the sampled buffers come in pre-tone-mapped (see the
  // helper).
  #include <colorspace_fragment>
}
`,X=`// water.vert.glsl - the sea surface: the vendored camera-centred polar grid,
// displaced by the FFT cascades. PO1 drew this mesh as a flat quad and put the waves
// in the normal only; this is the half where the water actually moves.
//
// Uniforms: uGridScale - camera-height scale on the LOCAL ring radii (the reference's
//   \`max(1, |camY| / 2)\`, so a camera 40 m up does not spend its near rings on
//   sub-pixel ripples); uCellStep - \`2*PI/ANGULAR\`, the ring pitch in radians, which
//   times the ring radius is the vertex spacing the band-limit needs; uWaveOuterM -
//   the radius where the geometry's fine ladder ends and its coarse tail starts, and
//   uTailStep - that tail's pitch in the same units, so the band-limit can switch with
//   the vertices instead of shading the tail with waves finer than it holds;
//   uSeaLevel - the mean water line (shared U, written every frame by
//   render/water/waterSurface.ts);
//   uTime - seconds since boot, the wave clock the shore trains need (declared here
//   because lib/shore.glsl reads it and chunks declare only their own uniforms); plus
//   the sea.glsl set (uDisp0..2, uLength, uWaveDamp, uDepthTex, uDepthCentre,
//   uDepthExtent, uWorldDepthTex) and the shore.glsl set (uShore/uTravel + their
//   previous bakes, centres, extent, fade, uShoreWave, uSwellDir).
// Varyings: vWorld - world position of the DISPLACED vertex (metres, +Y up);
//   vView - the same point in VIEW space, which needs for the screen-space
//   normal offset (the direction the surface tilt points on screen, used to push the
//   refraction and planar-reflection samples down-slope); vViewDepth - positive view
//   depth of that vertex (-view.z), the space lib/fog.glsl expects and the water
//   column length divides by the view angle.
// Spaces: \`position\` is LOCAL metres around the camera (the grid's own frame, y = 0);
//   everything from \`xz\` on is world.
// Invariants: the mesh's world matrix stays identity - the grid is re-centred in the
//   SHADER by \`cameraPosition.xz\`, so the wave phase is a function of world XZ and can
//   never swim with the camera. The skirt ring (r > 2*OUTER) is deliberately NOT
//   scaled: it remains one fixed 60 km circle behind the far plane, so the sea has no
//   visible end and no far-plane seam, and past the world border it is the only
//   surface left. The mean height of the displaced surface is still uSeaLevel (the FFT
//   field is zero-mean), so the waterline cannot rise off the beach; near the shore
//   \`cascadeDamp\` fades the displacement to zero, which is what stops a 300 m swell
//   swimming over the sand. Drawn DoubleSide: the player can stand below the surface
//   (no wading until P7) and the underside must still shade.
//   The shore trains of take over exactly where \`cascadeDamp\` has removed the swell,
//   and their horizontal push is capped by lib/shore.glsl's shared \`pinch\` budget, so
//   neighbouring rings can slow down and bunch up but never cross into each other.
// How to change safely: keep \`vWorld\` world-space (the fragment shader derives the
//   view vector, the wave phase and the fog from it). The lod term
//   \`log2(cell * N_TEX / uLength) + 1.0\` is the band-limit and the +1 is a bias because
//   a box-filtered mip still leaks past Nyquist - lowering it re-introduces the
//   swimming this task exists to remove, and the gate (two frames 0.5 s apart must
//   differ by > 2 % of the sea pixels, with no shore seam) is what catches that.
//   Geometry and uCellStep are a matched pair: third_party/ultra-water/OceanSurface.ts
//   builds the grid and exports its pitch, its tail ratio (TAIL_STEP) and the radius
//   where the two meet - change the grid and all three uniforms move together.

#include "lib/sea.glsl"

uniform float uGridScale;
uniform float uCellStep;
uniform float uWaveOuterM;
uniform float uTailStep;
uniform float uSeaLevel;
uniform float uTime;

// After the uniform block: shore.glsl reads uTime, and GLSL wants it declared first.
#include "lib/shore.glsl"

varying vec3 vWorld;
varying vec3 vView;
varying float vViewDepth;

void main() {
  vec2 local = position.xz;
  float r = length(local);
  // The skirt is world-fixed (see the header); everything inside follows the camera.
  float scale = r > 6000.0 ? 1.0 : uGridScale;
  vec2 xz = cameraPosition.xz + local * scale;
  // The band-limit: one ring step at radius r is r * uCellStep metres, and a cascade
  // texel is uLength / N_TEX metres, so their ratio is the mip this vertex may read.
  // Past uWaveOuterM the geometry is the coarse tail, so its own pitch is the limit
  // without the switch the tail would sample a mip finer than its vertices.
  float stepF = r > uWaveOuterM ? uTailStep : uCellStep;
  float cell = max(r, 1.0) * stepF * scale;
  vec3 lod = log2(cell * N_TEX / uLength.xyz) + 1.0;
  // The FFT field plus the shore trains: outside the shore window \`shoreSample\`
  // reports "no coast" and shoreWaves returns zero, so this costs one texture fetch for
  // every vertex that is not near land.
  vec4 sh = shoreSampleVertex(xz);
  vec3 d = waterDisplacement(xz, lod) + shoreWaves(xz, sh).disp;
  vec3 world = vec3(xz.x + d.x, uSeaLevel + d.y, xz.y + d.z);
  vWorld = world;
  vec4 view = viewMatrix * vec4(world, 1.0);
  vView = view.xyz;
  vViewDepth = -view.z;
  gl_Position = projectionMatrix * view;
}
`,Z=`// windPose.frag.glsl - OAK4 Step C2: one fragment = one axis in one phase copy.
// Purpose: walk each branch axis from the root to itself ONCE per frame (Pivot Painter,
// GPU Gems 3 ch.16) and write its rigid tree-space pose as a quaternion + translation.
// Every vertex of every kind with an axis table then pays only 2 texel fetches + 1 rotate,
// whatever its depth in the hierarchy - the hierarchy cost is moved off the vertex path.
// Inputs: gl_FragCoord - x = axis id, y = phase copy K. uRest - RGBA32F, 3 texels per axis:
//   t0=(pivot.xyz, parentAxis), t1=(dir.xyz, lengthM), t2=(radius, level, attachS, hash01).
//   uCount - valid axes; uTime/uSpeed/uGust/uWindDir - the game's wind field; uGain/uFreq -
//   per-level (0..3) bend amplitude (rad at 10 m/s) and frequency (Hz).
// Outputs: oQ = the composed rotation, oT = the composed translation (xyz), MRT count 2.
// Invariants: the root axis parents to ITSELF (windAxes.ts) so the walk terminates; the rest
// table is finite; no randomness - all variation comes from axis hash and smooth waves.
// How to change safely: the t0/t1/t2 layout is the CPU<->GPU contract with windAxes.ts and
// the fetch layout in windPose.ts; change all in one commit. Gains/freqs are catalog data.
precision highp float;
precision highp sampler2D;

uniform highp sampler2D uRest;
uniform int uCount, uRowsPerCopy;
uniform int uWhich; // 0 = write quaternion, 1 = write translation
uniform float uTime, uSpeed, uGust;
uniform vec2 uWindDir;
uniform vec4 uGain, uFreq;

out vec4 oColor;

// Rest table: 256 axes per row, 3 texels each (768 px wide), rows stacked.
vec4 R(int a, int k) {
  int idx = a * 3 + k;
  return texelFetch(uRest, ivec2(idx % 768, idx / 768), 0);
}
vec4 SmoothCurve(vec4 x) { return x * x * (3.0 - 2.0 * x); }
vec4 TriangleWave(vec4 x) { return abs(fract(x + 0.5) * 2.0 - 1.0); }
vec4 SmoothTriangleWave(vec4 x) { return SmoothCurve(TriangleWave(x)); }
vec4 qAxis(vec3 ax, float ang) { return vec4(ax * sin(0.5 * ang), cos(0.5 * ang)); }
vec4 qMul(vec4 a, vec4 b) {
  return vec4(a.w * b.xyz + b.w * a.xyz + cross(a.xyz, b.xyz), a.w * b.w - dot(a.xyz, b.xyz));
}
vec3 qRot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }

void main() {
  int a = int(gl_FragCoord.x) + (int(gl_FragCoord.y) % uRowsPerCopy) * 256;
  int copy = int(gl_FragCoord.y) / uRowsPerCopy;
  if (a >= uCount) { oColor = uWhich == 0 ? vec4(0.0, 0.0, 0.0, 1.0) : vec4(0.0); return; }

  int chain[8]; int n = 0; int c = a;
  for (int i = 0; i < 8; i++) {
    chain[n++] = c;
    int p = int(R(c, 0).w + 0.5);
    if (p == c || p < 0) break; // root parents to itself (windAxes.ts)
    c = p;
  }

  vec3 W3 = normalize(vec3(uWindDir.x, 0.0, uWindDir.y));
  float s2 = uSpeed * uSpeed / 100.0; // drag ~ speed^2, 1.0 at 10 m/s
  vec4 q = vec4(0.0, 0.0, 0.0, 1.0);
  vec3 t = vec3(0.0);
  for (int i = n - 1; i >= 0; i--) { // root first: each axis inherits its parent's motion
    int b = chain[i];
    vec4 r0 = R(b, 0), r1 = R(b, 1), r2 = R(b, 2);
    int lvl = min(int(r2.y + 0.5), 3);
    float stiff = pow(clamp(0.02 / max(r2.x, 1e-3), 0.05, 1.0), 1.5); // thin bends more
    float ph = r2.w * 6.2831853 + float(copy) * 1.7;
    vec4 w = SmoothTriangleWave(vec4(
      uTime * uFreq[lvl] + ph, uTime * uFreq[lvl] * 0.37 + ph * 1.3,
      uTime * uFreq[lvl] * 2.31 + ph, uTime * 0.193 + ph * 0.5)) * 2.0 - 1.0;
    float gust = 0.6 + 0.4 * w.w * uGust;
    float ang = uGain[lvl] * s2 * stiff * (0.55 + 0.30 * w.x + 0.15 * w.y) * gust;
    vec3 dir = qRot(q, r1.xyz);
    vec3 ax = cross(dir, W3);
    ax = length(ax) > 1e-4 ? normalize(ax) : vec3(1.0, 0.0, 0.0);
    vec4 qb = qMul(qAxis(ax, ang), qAxis(dir, 0.15 * ang * w.z)); // lean + small twist
    vec3 piv = qRot(q, r0.xyz) + t;
    q = qMul(qb, q);
    t = qRot(qb, t - piv) + piv;
  }
  oColor = uWhich == 0 ? q : vec4(t, 0.0);
}
`,Q=`// windPose.vert.glsl - OAK4 Step C2: the full-screen quad for the wind pose pass.
// Purpose: draw one clip-volume quad so the fragment pass writes one texel per
//   (axis, phase copy). No camera matrices: the quad is PlaneGeometry(2,2), so
//   position.xy is already NDC.
// Inputs: \`position\` - PlaneGeometry(2,2). Outputs: gl_Position = position.xy.
// Invariants: self-declaring GLSL3 stage (RawShaderMaterial), no shared chunks.
precision highp float;
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`,Zt=Object.fromEntries(Object.entries(Object.assign({"../../shaders/bladeStripBake.frag.glsl":r,"../../shaders/bladeStripBake.vert.glsl":i,"../../shaders/bloomDown.frag.glsl":a,"../../shaders/bloomPrefilter.frag.glsl":o,"../../shaders/bloomUp.frag.glsl":s,"../../shaders/bush.frag.glsl":c,"../../shaders/bush.vert.glsl":l,"../../shaders/causticsPass.frag.glsl":u,"../../shaders/causticsPass.vert.glsl":d,"../../shaders/cloudlab/bake.glsl":f,"../../shaders/cloudlab/layer.glsl":p,"../../shaders/cloudlab/volume.glsl":m,"../../shaders/forb/daisy.glsl":ee,"../../shaders/forb/headAttribs.glsl":te,"../../shaders/forb/headDiscCap.glsl":ne,"../../shaders/forb/headDiscPaint.glsl":re,"../../shaders/forb/headFrame.glsl":ie,"../../shaders/forb/headGrade.glsl":ae,"../../shaders/forb/headPlace.glsl":oe,"../../shaders/forb/headRayShade.glsl":se,"../../shaders/forb/headUniforms.glsl":ce,"../../shaders/forb/headVert.glsl":le,"../../shaders/forb/plume.glsl":ue,"../../shaders/forb/poppy.glsl":de,"../../shaders/forb/yarrow.glsl":fe,"../../shaders/forb.frag.glsl":h,"../../shaders/forb.vert.glsl":g,"../../shaders/forbCaps.frag.glsl":_,"../../shaders/forbCaps.vert.glsl":v,"../../shaders/forbHead.frag.glsl":y,"../../shaders/forbHead.vert.glsl":b,"../../shaders/forbHeadDandelion.frag.glsl":x,"../../shaders/forbHeadDandelion.vert.glsl":S,"../../shaders/forbHeadPoppy.frag.glsl":C,"../../shaders/forbHeadPoppy.vert.glsl":w,"../../shaders/forbHeadYarrow.frag.glsl":T,"../../shaders/forbHeadYarrow.vert.glsl":E,"../../shaders/grass/bladeBacklight.glsl":pe,"../../shaders/grass/bladeColour.glsl":me,"../../shaders/grass/bladeCrease.glsl":he,"../../shaders/grass/bladeDryness.glsl":ge,"../../shaders/grass/bladeFootprint.glsl":_e,"../../shaders/grass/bladeFragAlbedo.glsl":ve,"../../shaders/grass/bladeFragDebug.glsl":ye,"../../shaders/grass/bladeFragLight.glsl":be,"../../shaders/grass/bladeFragMoss.glsl":xe,"../../shaders/grass/bladeFrame.glsl":Se,"../../shaders/grass/bladeGround.glsl":Ce,"../../shaders/grass/bladeHash.glsl":we,"../../shaders/grass/bladeHeight.glsl":Te,"../../shaders/grass/bladeLod.glsl":Ee,"../../shaders/grass/bladeMoss.glsl":De,"../../shaders/grass/bladePlace.glsl":Oe,"../../shaders/grass/bladeReveal.glsl":ke,"../../shaders/grass/bladeShadow.glsl":Ae,"../../shaders/grass/bladeSheen.glsl":je,"../../shaders/grass/bladeSkyAo.glsl":Me,"../../shaders/grass/bladeSpecGroup.glsl":Ne,"../../shaders/grass/bladeState.glsl":Pe,"../../shaders/grass/bladeTrail.glsl":Fe,"../../shaders/grass/bladeUniforms.glsl":Ie,"../../shaders/grass/bladeVein.glsl":Le,"../../shaders/grass/bladeVertex.glsl":Re,"../../shaders/grass/bladeWidth.glsl":ze,"../../shaders/grass.frag.glsl":D,"../../shaders/grass.vert.glsl":O,"../../shaders/ground/groundBlend.glsl":Be,"../../shaders/ground/groundDetail.glsl":Ve,"../../shaders/ground/groundGrassFloor.glsl":He,"../../shaders/ground/groundLayerForms.glsl":Ue,"../../shaders/ground/groundLayers.glsl":We,"../../shaders/ground/groundMoss.glsl":Ge,"../../shaders/ground/groundRules.glsl":Ke,"../../shaders/ground/groundShell.glsl":qe,"../../shaders/ground/groundState.glsl":Je,"../../shaders/ground/groundUniforms.glsl":Ye,"../../shaders/horizonBake.frag.glsl":t,"../../shaders/impostor.vert.glsl":k,"../../shaders/impostorLight.glsl":Xe,"../../shaders/lib/atmosFog.glsl":Ze,"../../shaders/lib/bladeCover.glsl":Qe,"../../shaders/lib/caustics.glsl":$e,"../../shaders/lib/clouds.glsl":et,"../../shaders/lib/cutout.glsl":tt,"../../shaders/lib/cuts.glsl":nt,"../../shaders/lib/dither.glsl":rt,"../../shaders/lib/foam.glsl":it,"../../shaders/lib/fog.glsl":at,"../../shaders/lib/glint.glsl":ot,"../../shaders/lib/grid.glsl":st,"../../shaders/lib/ground.glsl":ct,"../../shaders/lib/groundTables.glsl":e,"../../shaders/lib/hash.glsl":lt,"../../shaders/lib/hemiOctFrame.glsl":A,"../../shaders/lib/heroCrown.glsl":ut,"../../shaders/lib/heroShade.glsl":dt,"../../shaders/lib/hextile.glsl":ft,"../../shaders/lib/horizon.glsl":pt,"../../shaders/lib/horizonRule.glsl":mt,"../../shaders/lib/leafInstance.glsl":ht,"../../shaders/lib/lighting.glsl":j,"../../shaders/lib/macro.glsl":gt,"../../shaders/lib/meadow.glsl":_t,"../../shaders/lib/moss.glsl":vt,"../../shaders/lib/rain.glsl":yt,"../../shaders/lib/rockSkin.glsl":bt,"../../shaders/lib/sea.glsl":xt,"../../shaders/lib/shadow.glsl":St,"../../shaders/lib/shore.glsl":Ct,"../../shaders/lib/skirt.glsl":wt,"../../shaders/lib/sky.glsl":M,"../../shaders/lib/splat.glsl":Tt,"../../shaders/lib/trail.glsl":Et,"../../shaders/lib/trailBay.glsl":Dt,"../../shaders/lib/trailBump.glsl":Ot,"../../shaders/lib/trailGrain.glsl":kt,"../../shaders/lib/vegFrag.glsl":At,"../../shaders/lib/vegLight.glsl":N,"../../shaders/lib/vegPlace.glsl":jt,"../../shaders/lib/vegReveal.glsl":Mt,"../../shaders/lib/vegVert.glsl":Nt,"../../shaders/lib/wind.glsl":Pt,"../../shaders/lib/windPose.glsl":Ft,"../../shaders/lib/worldDepth.glsl":It,"../../shaders/macroBake.frag.glsl":P,"../../shaders/macroBake.vert.glsl":n,"../../shaders/plumeCardBake.frag.glsl":F,"../../shaders/post/bloomStage.glsl":Lt,"../../shaders/post/grade.glsl":Rt,"../../shaders/post/knee.glsl":zt,"../../shaders/post/tonemap.glsl":Bt,"../../shaders/postComposite.frag.glsl":I,"../../shaders/postFullscreen.vert.glsl":L,"../../shaders/rain.frag.glsl":R,"../../shaders/rain.vert.glsl":z,"../../shaders/scatter.frag.glsl":B,"../../shaders/scatter.vert.glsl":V,"../../shaders/shadowDepth.frag.glsl":H,"../../shaders/shoreSwash.glsl":Vt,"../../shaders/skyDome.frag.glsl":U,"../../shaders/skyDome.vert.glsl":W,"../../shaders/terrain/terrainDebug.glsl":Ht,"../../shaders/terrain/terrainLight.glsl":Ut,"../../shaders/terrain/terrainNormal.glsl":Wt,"../../shaders/terrain/terrainShore.glsl":Gt,"../../shaders/terrain.frag.glsl":G,"../../shaders/terrain.vert.glsl":K,"../../shaders/tree.frag.glsl":q,"../../shaders/tree.vert.glsl":J,"../../shaders/water/seaFog.glsl":Kt,"../../shaders/water/seaState.glsl":qt,"../../shaders/water/seaTop.glsl":Jt,"../../shaders/water/seaUnder.glsl":Yt,"../../shaders/water/seaWaves.glsl":Xt,"../../shaders/water.frag.glsl":Y,"../../shaders/water.vert.glsl":X,"../../shaders/windPose.frag.glsl":Z,"../../shaders/windPose.vert.glsl":Q})).map(([e,t])=>[e.replace(`../../shaders/`,``),t]));function $(e,t=new Set){return e.replace(/#include "([^"]+)"/g,(e,n)=>{if(t.has(n))return``;let r=Zt[n];if(r===void 0)throw Error(`resolveGlsl: unknown chunk "${n}"`);return t.add(n),$(r,t)})}export{n as $,T as A,h as B,j as C,O as D,k as E,b as F,u as G,p as H,y as I,s as J,l as K,v as L,C as M,S as N,D as O,x as P,r as Q,_ as R,M as S,tt as T,f as U,m as V,d as W,a as X,o as Y,i as Z,L as _,Y as a,P as b,K as c,U as d,t as et,H as f,R as g,z as h,X as i,w as j,E as k,G as l,B as m,Q as n,J as o,V as p,c as q,Z as r,q as s,$ as t,e as tt,W as u,I as v,A as w,N as x,F as y,g as z};
//# sourceMappingURL=glslIncludes-BqhDYQas.js.map