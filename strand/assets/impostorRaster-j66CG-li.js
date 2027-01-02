import{t as e}from"./pageSearch-CjioHqtT.js";import{Ft as t,Hr as n,It as r,c as i,fr as a,q as o}from"./three.core-CidjuJP3.js";import{t as s}from"./uniforms-Dj5lOuJ7.js";import{C as c,T as l,t as u,w as d,x as f}from"./glslIncludes-CzFPNOar.js";import{a as p,n as m}from"./impostorMaterialTsl-kO3pq9T-.js";var h=/^\s*uniform\s+\w+\s+(\w+)\s*(?:\[[^\]]*\])?\s*;/gm;function g(e,t){let n={...t},r=s;for(let t of e.matchAll(h)){let e=t[1];if(n[e])continue;let i=r[e];i&&(n[e]=i)}return n}var _=`
out vec3 vLocal;
uniform vec3 uCamLocal;
void main() {
  vLocal = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,v=`
precision highp float;
// The live crown carries leaf-level cast shadows and the sRGB->linear blade colour that
// a coverage atlas cannot bake. uShade supplies the missing self-shadow; uTint keeps the
// spectral balance the atlas bake did not carry. Trees calibrate it against the mesh plate;
// patch kinds (grass/forb) bake their own leaf colour, so their tint is identity.
uniform vec3 uTint;
in vec3 vLocal;
out vec4 outColor;
uniform sampler2D uAlbedo;
uniform sampler2D uNormal;
#ifdef IMP_INSTANCED
  // Per-patch camera position and local->world basis (matrix columns), carried as
  // varyings from the instanced vertex shader (one box instance per patch).
  in vec3 vCamLocal;
  in mat4 vPatchMat;
#else
  uniform vec3 uCamLocal;       // camera in proxy-local space
#endif
uniform float uGrid;
uniform float uRadius;
uniform float uExtent;        // bake ortho half-extent = R * 1.05
uniform float uAtlasPx;       // atlas edge in texels (grid * cell)
uniform mat4 uViewProj;       // projection * view, for the hit's gl_FragDepth
#ifndef IMP_INSTANCED
  uniform mat4 uMeshMat;      // pack-local (bake) space -> world: the LIVE plant's own matrix
#endif
uniform float uDissolve;      // dithered cross-fade with the mesh, 0 = invisible
uniform float uCoverage;      // coverage-to-pixel bias: compensates for the single-sample framebuffer
uniform float uShade;         // crown self-shadow the bake does not carry (see createImpostor)
uniform float uLodBias;       // profiling: negative samples sharper atlas texels (leaf texture vs mip averaging)
uniform float uDithMode;      // profiling: 0 = Bayer 4x4, 1 = stable per-pixel hash (breaks the square grid)

${d}
${u(c)}
${u(f)}
${u(l)}

// The bake's octEncode stores n.xz (folded hemisphere); invert it exactly.
vec3 octDecode(vec2 o){
  vec2 p = o * 2.0 - 1.0;
  float y = 1.0 - abs(p.x) - abs(p.y);
  vec3 n = vec3(p.x, y, p.y);
  if (y < 0.0) {
    n.x = (p.x >= 0.0 ? 1.0 : -1.0) * (1.0 - abs(p.y));
    n.z = (p.y >= 0.0 ? 1.0 : -1.0) * (1.0 - abs(p.x));
  }
  return normalize(n);
}

/** Ray/AABB entry and exit for the proxy box (half-extent e), ro inside allowed. */
bool rayBox(vec3 ro, vec3 rd, float e, out float t0, out float t1){
  vec3 inv = 1.0 / rd;
  vec3 a = (-e - ro) * inv, b = (e - ro) * inv;
  vec3 lo = min(a, b), hi = max(a, b);
  t0 = max(max(lo.x, lo.y), max(lo.z, 0.0));
  t1 = min(min(hi.x, hi.y), hi.z);
  return t1 > t0;
}

float impHash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

/** Frame-space UV of a local point; the same mapping the bake's ortho camera used. */
vec2 frameUV(vec3 p, vec3 r, vec3 u){ return vec2(dot(p, r), dot(p, u)) / (2.0 * uExtent) + 0.5; }

/** SmartImposter atlasUV (impostor.rint:37): clamp inside THIS cell by half a texel of the
 *  sampled mip, or a bilinear/mip fetch at a cell edge mixes in the neighbouring frame.
 *  uAtlasPx = grid * cellPx, so half a mip texel in cell-uv is exp2(lod)*0.5/(uAtlasPx/uGrid). */
vec2 atlasUVLod(vec2 cell, vec2 uv, float lod){
  float pad = exp2(lod) * 0.5 * uGrid / uAtlasPx;
  return (cell + clamp(uv, vec2(pad), vec2(1.0 - pad))) / uGrid;
}

/** 4x4 ordered dither (T18: no TAA on this box, so a STABLE pattern, not per-frame noise).
 *  Used both for the stochastic frame choice and the coverage decision. */
float impBayer(vec2 p){
  const float B[16] = float[16](0.0,8.0,2.0,10.0, 12.0,4.0,14.0,6.0, 3.0,11.0,1.0,9.0, 15.0,7.0,13.0,5.0);
  vec2 q = mod(floor(p), 4.0);
  return (B[int(q.y) * 4 + int(q.x)] + 0.5) / 16.0;
}

/** SmartImposter pickFrame (impostor.rint:147): one of the three hemi-oct triangle frames
 *  around the view, chosen with w^4 sharpening so the nearest view dominates. The reference
 *  relies on TAA to average the stochastic choice; our stable dither averages it in space. */
vec2 pickFrame(vec2 gp, float xi){
  vec2 base = min(floor(gp), vec2(uGrid - 2.0));
  vec2 fr = gp - base;
  vec2 c0, c1, c2;
  vec3 w;
  if (fr.x + fr.y < 1.0) {
    c0 = base; c1 = base + vec2(1.0, 0.0); c2 = base + vec2(0.0, 1.0);
    w = vec3(1.0 - fr.x - fr.y, fr.x, fr.y);
  } else {
    c0 = base + vec2(1.0, 1.0); c1 = base + vec2(1.0, 0.0); c2 = base + vec2(0.0, 1.0);
    w = vec3(fr.x + fr.y - 1.0, 1.0 - fr.y, 1.0 - fr.x);
  }
  w *= w; w *= w;
  w /= max(w.x + w.y + w.z, 1e-8);
  return xi < w.x ? c0 : (xi < w.x + w.y ? c1 : c2);
}

void main(){
  // Two independent per-pixel dithers: the dissolve (vs the mesh) and the stochastic
  // coverage decision. A fixed value per pixel keeps the dither stable across frames
  // while a moving camera, so a crown reads as foliage rather than crawling speckle.
  float thrFade = impHash(gl_FragCoord.xy);
  if (thrFade > uDissolve) discard;
  #ifdef IMP_FLAT
    outColor = linearToOutputTexel(vec4(0.1, 0.5, 0.1, 1.0)); // cost probe: no march, no chunks
    return;
  #endif
  float thrCov = uDithMode > 0.5 ? impHash(gl_FragCoord.xy + 17.0) : impBayer(gl_FragCoord.xy + 17.0);

  #ifdef IMP_INSTANCED
    vec3 o = vCamLocal;
  #else
    vec3 o = uCamLocal;
  #endif
  vec3 rd = normalize(vLocal - o);
  // Tree -> camera direction picks one of the three hemi-oct frames around the view.
  vec2 gp = clamp(hemiOctEncode(normalize(o)) * (uGrid - 1.0), vec2(0.0), vec2(uGrid - 1.0));
  vec2 cell = pickFrame(gp, impBayer(gl_FragCoord.xy + 71.0));
  vec3 fr = hemiOctDecode(cell / (uGrid - 1.0));
  vec3 r, u; frameBasis(fr, r, u);

  float t0, t1;
  if (!rayBox(o, rd, uExtent, t0, t1)) discard;

  // One mip for the whole march (the reference marchLod). The derivative of the
  // frame-space UV at the box entry is the pixel's texel footprint, so a distant
  // crown samples its averaged coverage instead of aliasing into leaf gaps.
  vec2 duv = frameUV(o + rd * t0, r, u) * (uAtlasPx / uGrid);
  vec2 dx = dFdx(duv), dy = dFdy(duv);
  float lod = clamp(0.5 * log2(max(dot(dx, dx), dot(dy, dy)) + 1e-8) + uLodBias, 0.0, 4.0);

  float span = t1 - t0;
  // SmartImposter marchFrame: a 0.12 R shell behind the front surface, with enough steps
  // that one step never jumps over the shell (binary refinement fixes the last 0.8 of it).
  // The old 0.35 shell was a crutch for marching against depth*coverage; now that depth is
  // un-premultiplied the reference's own value reproduces the leaf silhouette.
  float shell = 0.12;
  float depthSpan = abs(dot(rd, fr)) * span / uRadius;
  int steps = clamp(int(ceil(depthSpan / (0.8 * shell))), 6, 40);
  float dt = span / float(steps);
  float prev = t0;
  bool inside = false;
  for (int i = 0; i <= steps; i++) {
    float t = t0 + dt * float(i);
    vec3 p = o + rd * t;
    vec2 uv = frameUV(p, r, u);
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) { prev = t; inside = false; continue; }
    vec4 nd = textureLod(uNormal, atlasUVLod(cell, uv, lod), lod);
    float sd = dot(fr, p) / uRadius;
    // The bake resolves MSAA against a clear of 0, so rgb AND depth are PREMULTIPLIED by
    // coverage. mip.comp (reference) divides by coverage at every level; without it we
    // marched against depth*coverage (~0.2 of the true depth) and the shell test found the
    // wrong surface, which is what made the crown a hollow, blocky blob.
    float ndZ = nd.b / max(nd.a, 0.02);
    bool solid = nd.a > 0.02 && sd <= ndZ - 0.02 && sd >= ndZ - shell - 0.02;
    if (i == 0 || inside) { inside = solid; prev = t; continue; }
    if (solid) {
      float lo = prev, hi = t;
      for (int k = 0; k < 6; k++) {
        float mid = 0.5 * (lo + hi);
        vec3 pm = o + rd * mid;
        vec4 nm = textureLod(uNormal, atlasUVLod(cell, frameUV(pm, r, u), lod), lod);
        float sm = dot(fr, pm) / uRadius;
        float nmZ = nm.b / max(nm.a, 0.02);
        if (nm.a > 0.02 && sm <= nmZ - 0.02 && sm >= nmZ - shell - 0.02) hi = mid; else lo = mid;
      }
      vec3 ph = o + rd * hi;
      vec2 uh = frameUV(ph, r, u);
      vec2 auv = atlasUVLod(cell, uh, lod);
      vec4 hitN = textureLod(uNormal, auv, lod);
      vec4 hitA = textureLod(uAlbedo, auv, lod);
      // ONE coverage decision per crossing (reference marchFrame). SmartImposter spends a
      // 4x MSAA framebuffer on that decision: each of the four samples independently keeps
      // the leaf, so a 25 %-covered mip survives as 25 % of the SAMPLES and the crown reads
      // solid at a distance. We have one sample per pixel, so the same test erased 70 % of
      // the canopy and left a hollow wire outline. Bias the random threshold down by the
      // inverse of the framebuffer's sample count: a 25 % mip now keeps ~70 % of its pixels,
      // which is what the four MSAA samples would have shown blended together.
      // Instanced patch fields overlap on a world grid: feather coverage toward the box
      // footprint so two adjacent 2.5 m patches cross-fade instead of butting up into a
      // hard rectangle. The tree path has a single plant and keeps the full silhouette.
      float cov = uCoverage;
      #ifdef IMP_INSTANCED
        // vLocal is the box-local position; fade in the last 12 % of the horizontal extent.
        vec2 e = abs(vLocal.xz) / uExtent;
        float edge = 1.0 - smoothstep(0.74, 0.98, max(e.x, e.y));
        cov *= edge;
      #endif
      if (hitA.a > thrCov * cov) {
        // Same premultiplication: oct normal must be divided by coverage before decoding,
        // or the leaf normals collapse toward the centre of the octahedron (mip.comp).
        vec3 n = octDecode(hitN.rg / max(hitN.a, 0.02));
        // The bake stores LINEAR albedo premultiplied by its own MSAA coverage, and the
        // mip averages both together: dividing by the sampled coverage recovers exactly
        // mean(albedo | covered). Squaring a sqrt-albedo bake here instead over-brightens
        // and desaturates a minified crown (measured at 100 m: RGB 84/84/49 vs the mesh's
        // 35/63/16), because (mean(sqrt(A)*C))^2 / mean(C) is not mean(A).
        vec3 albedo = cutoutColour(hitA.rgb, hitA.a);
        #ifdef IMP_INSTANCED
          vec3 world = (vPatchMat * vec4(ph, 1.0)).xyz;
        #else
          vec3 world = (uMeshMat * vec4(ph, 1.0)).xyz;
        #endif
        float viewZ = -(viewMatrix * vec4(world, 1.0)).z;
        // The live leaf's own shade (tree.frag.glsl): 0.6 interior AO, the cloud-shadowed
        // key, and the back-lit translucency that keeps a crown from cutting a black hole.
        // No self-shadow map is baked (the reference spends a visibility atlas plus
        // shadow rays on it): one crown factor stands in for the interior darkening the
        // mesh gets from its own cast shadows, so the mean colour at the hand-over
        // distance matches the mesh it replaces. Calibrated against the A/B plate.
        albedo *= uShade * uTint;
        float ao = 0.6;
        vec3 key = vegKeyLight(world.xz);
        vec3 keyAO = key * mix(1.0, ao, 0.35);
        vec3 lit = hemiLambertAO(n, albedo, uKeyDir, keyAO, uSkyColor, uGroundColor, ao)
          + albedo * key * 0.35 * max(dot(-n, uKeyDir), 0.0);
        lit = vegAtmosphere(lit, world, viewZ);
        vec4 clip = uViewProj * vec4(world, 1.0);
        gl_FragDepth = (clip.z / clip.w) * 0.5 + 0.5;
        outColor = vec4(lit, 1.0);
        #if defined( TONE_MAPPING )
          outColor.rgb = toneMapping( outColor.rgb );
        #endif
        outColor = linearToOutputTexel( outColor );
        return;
      }
      inside = true; // passed through this foliage layer: only a later re-entry can hit
    }
    prev = t;
  }
  discard;
}`;function y(t,n){let r=new URLSearchParams(e()).get(t);if(r===null)return n;let i=Number(r);return Number.isFinite(i)?i:n}function b(e){let t=e.meta.radius;return t&&t>0?t:Math.max((e.meta.height??6)*.6,4)}function x(s,c,l){let u=s.meta.radius,d=b(s),f=s.meta.bounds,h=u?new n(0,d*.9,0):new n((f[0]+f[3])/2,(f[1]+f[4])/2,(f[2]+f[5])/2),x=s.meta.atlas.grid||8,S=new a({glslVersion:o,vertexShader:_,fragmentShader:v,uniforms:g(v,{uCamLocal:{value:new n},uAlbedo:{value:s.albedo},uNormal:{value:s.normal},uAux:{value:s.aux??null},uLit:{value:s.lit??null},uGrid:{value:x},uRadius:{value:d},uExtent:{value:d*1.05},uAtlasPx:{value:x*s.meta.atlas.px},uViewProj:{value:new t},uMeshMat:{value:new t},uDissolve:{value:1},uCoverage:{value:y(`impCov`,.7)},uLodBias:{value:y(`impLod`,-1)},uDithMode:{value:y(`impDith`,1)},uShade:{value:.29},uTint:{value:new n(.66,1,.42)}}),side:0,transparent:!0}),C=new URLSearchParams(e()),w=C.get(`gpu`)===`webgpu`&&C.get(`heroLod`)===`1`,T=w?p(S):S,E=new i(d*2.1,d*2.1,d*2.1),D=new r(E,T);w&&m(D,T);let O=new t;if(c instanceof t)O.copy(c);else{let e=l?l/(s.meta.height??6):1;O.makeScale(e,e,e).setPosition(c.x,c.y,c.z)}D.matrixAutoUpdate=!1,D.matrix.copy(O).multiply(new t().makeTranslation(h.x,h.y,h.z)),D.matrixWorld.copy(D.matrix),D.frustumCulled=!1;let k=new t;return{mesh:D,setCamera(e){T.uniforms.uCamLocal.value.copy(e.position).applyMatrix4(k.copy(D.matrixWorld).invert()),T.uniforms.uMeshMat.value.copy(D.matrixWorld),T.uniforms.uViewProj.value.multiplyMatrices(e.projectionMatrix,e.matrixWorldInverse)},dispose(){E.dispose(),T.dispose()}}}export{g as i,x as n,b as r,v as t};
//# sourceMappingURL=impostorRaster-j66CG-li.js.map