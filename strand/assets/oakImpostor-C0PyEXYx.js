import{$t as e,Hr as t,It as n,Kr as r,Lr as i,M as a,P as o,St as s,Ur as c,Vr as l,Y as u,c as d,dr as f,fr as p,hn as m,q as h,v as g,wt as _}from"./three.core-CidjuJP3.js";var v=`
  out vec3 vWorld;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`,y=`
precision highp float;
precision highp sampler2D;
in vec3 vWorld;
out vec4 fragColor;

uniform sampler2D uColor;   // rgb = baked albedo, a = coverage
uniform sampler2D uDepth;   // window depth of the bake (ortho -> linear)
uniform vec2 uCell;         // (1/views, 1/viewsElevation)
uniform vec2 uTexel;        // one atlas texel, for the depth dilation
uniform vec2 uView;         // selected cell (col,row) in the atlas
uniform vec3 uCenter;       // crown centre, world
uniform float uR;           // crown radius, world metres
uniform float uDist;        // bake camera distance from centre, world metres
uniform float uNear, uFar;  // bake camera clip
uniform vec3 uF;            // frame direction (tree -> the baked viewpoint), normalised
uniform vec3 uLight;        // sun direction (to the light), world
uniform float uThr;         // bayer threshold for the coverage decision
uniform float uDebug;       // >0.5 = show the raw bake instead of the march
// three declares viewMatrix in the fragment prefix but NOT projectionMatrix; the depth
// write needs the latter here too.
uniform mat4 projectionMatrix;

// ordered 4x4 dither (src/shaders/lib/dither.glsl) — no TAA, so a fixed screen-space pattern.
float bayer4(vec2 px) {
  vec2 i = floor(mod(px, 4.0)), lo = mod(i, 2.0), hi = floor(i / 2.0);
  float a = mod(2.0 * lo.x + 3.0 * lo.y, 4.0), b = mod(2.0 * hi.x + 3.0 * hi.y, 4.0);
  return (4.0 * a + b + 0.5) / 16.0;
}

// frameBasis (SmartImposter shared.glsl): orthographic basis of frame f.
void frameBasis(vec3 f, out vec3 r, out vec3 u) {
  vec3 up = abs(f.y) > 0.999 ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0);
  r = normalize(cross(up, f));
  u = cross(f, r);
}

// One ray/height-field test in frame space. s.xy in [0,1] (atlas cell uv), s.z the frame depth.
bool solid(vec2 uv, float z, float bias, float thick) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return false;
  vec2 auv = (uView + clamp(uv, vec2(0.004), vec2(0.996))) * uCell;
  // The baked depth has empty texels BETWEEN leaves; a single tap makes the marched crown a
  // speckle field. Dilate by a few texels (closest valid surface wins) so the height field is
  // continuous — that is what gives the real tree's dense, filled crown.
  // WIDE dilation: a leaf is ~4 texels, so a ±12 texel neighbourhood fills the gaps between
  // leaves and across small branches, giving the SOLID crown the user asked for.
  vec2 e = uTexel * 12.0;
  float d01 = 1.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    d01 = min(d01, texture(uDepth, auv + vec2(float(i) * e.x, float(j) * e.y)).r);
  }
  if (d01 >= 0.9999) return false;                 // no surface in the neighbourhood
  float frameZ = (uDist - (uNear + d01 * (uFar - uNear))) / uR;
  return z <= frameZ - bias && (thick <= 0.0 || z >= frameZ - thick);
}

void main() {
  // SHIPPING PATH for the POC: display the raw bake as a cylindrical (camera-facing) card.
  // This is the path that was VERIFIED to reproduce the real tree's dense green crown; the
  // raymarch below was the experiment that could not match the colour (see tracker D23).
  if (uDebug > 0.5 && uDebug < 1.5) {
    vec3 camRight = vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]);
    vec3 right = length(camRight) > 1e-4 ? normalize(camRight) : vec3(1.0, 0.0, 0.0);
    vec3 rel = vWorld - uCenter;
    vec2 duv = vec2(dot(rel, right) / (2.0 * uR) + 0.5, rel.y / (2.0 * uR) + 0.5);
    vec4 t = texture(uColor, vec2(duv.x * uCell.x, duv.y));
    if (t.a < 0.04 || duv.x < 0.0 || duv.x > 1.0 || duv.y < 0.0 || duv.y > 1.0) discard;
    fragColor = vec4(t.rgb / max(t.a, 0.05), 1.0);
    return;
  }
  // Ray in NORMALISED tree space (centre = 0, radius = 1), so the box is [-1,1]^3.
  vec3 o = (cameraPosition - uCenter) / uR;
  vec3 d = normalize(vWorld - cameraPosition);
  // Slab intersection with the proxy box.
  vec3 inv = 1.0 / mix(d, vec3(1e-6), lessThan(abs(d), vec3(1e-6)));
  vec3 t0v = (vec3(-1.0) - o) * inv, t1v = (vec3(1.0) - o) * inv;
  vec3 tn = min(t0v, t1v), tf = max(t0v, t1v);
  float t0 = max(max(tn.x, tn.y), tn.z);
  float t1 = min(min(tf.x, tf.y), tf.z);
  if (t0 >= t1) discard;
  t0 = max(t0, 0.0);

  vec3 r, u; frameBasis(uF, r, u);
  // Frame-space position is linear in t: S(t) = A + B t (SmartImposter marchFrame).
  vec3 A = vec3(dot(o, r) * 0.5 + 0.5, dot(o, u) * 0.5 + 0.5, dot(o, uF));
  vec3 B = vec3(dot(d, r) * 0.5, dot(d, u) * 0.5, dot(d, uF));
  const float SHELL = 0.12;
  float span = abs(B.z) * (t1 - t0);
  int steps = clamp(int(ceil(span / (0.8 * SHELL))), 6, 64);
  float dt = (t1 - t0) / float(steps);
  float tPrev = t0;
  bool inside = false;
  for (int i = 0; i <= steps; ++i) {
    float t = t0 + dt * float(i);
    vec3 S = A + B * t;
    bool s = solid(S.xy, S.z, 0.0, 0.0);
    if (inside || i == 0) { inside = s; tPrev = t; continue; }
    if (s) {
      float lo = tPrev, hi = t;
      for (int k = 0; k < 6; ++k) {
        float mid = 0.5 * (lo + hi);
        if (solid((A + B * mid).xy, (A + B * mid).z, 0.0, 0.0)) hi = mid; else lo = mid;
      }
      vec3 Sc = A + B * hi;
      if (uDebug > 1.5 && uDebug < 2.5) { fragColor = vec4(Sc.xy, 0.0, 1.0); return; } // UV diagnostic
      // Coverage-weighted mip: three's naive mip averages rgb with the black clear, so dividing
      // by the mipped alpha recovers the leaf colour AND gives coverage-weighted filtering.
      // A coarse mip makes the crown SOLID (no leaf-scale holes); the ordered dither at SCREEN
      // resolution keeps the few real gaps without a checkerboard or TAA (no TAA in STRAND).
      // Global mips are WRONG for a multi-cell atlas (cell boundaries shift per level, so a
      // coarse lod samples the black gutter). Sample lod 0: the wide depth dilation already
      // gives the solid crown, and the raw bake is the colour that tested good.
      vec4 tex = texture(uColor, (uView + clamp(Sc.xy, vec2(0.004), vec2(0.996))) * uCell);
      if (uDebug > 2.5) { vec4 t = texture(uColor, (uView + clamp(Sc.xy, vec2(0.004), vec2(0.996))) * uCell); fragColor = vec4(t.rgb * 8.0, t.a); return; }
      // No screen dither: the mipped alpha is well below 1 (leaf gaps), so a dither would
      // reject most pixels and reproduce the speckle. Accept every dilated hit for a SOLID crown.
      // The bake writes colour in rgb but its alpha channel is ~0 in the crown, so dividing by
      // alpha would blacken it. Use the baked rgb directly with a small display gain.
      // Per-channel calibration measured against the live tree at 25 m (POC only): the bake
      // carries the warm game sun, so red is a little too strong for the crown's green.
      vec3 albedo = tex.rgb * vec3(7.3, 9.1, 5.7);
      vec3 hit = uCenter + (o + d * hi) * uR;
      vec4 clip = projectionMatrix * viewMatrix * vec4(hit, 1.0);
      gl_FragDepth = clip.z / clip.w * 0.5 + 0.5;
      fragColor = vec4(albedo, 1.0);
      return;
    }
    tPrev = t;
  }
  discard;
}
`;function b(b){let x=b.views??8,S=b.cellPx??256,C=b.radius,w=new r(S*x,S,{type:u,format:m,minFilter:_,magFilter:s,generateMipmaps:!0,depthBuffer:!0});w.texture.name=`oakImpostor.color`;let T=new o(S*x,S,i);T.format=a,w.depthTexture=T;let E=C*3.2,D=.1,O=E+C*1.5,k=new f;for(let e of b.meshes){let t=e.clone();t.frustumCulled=!1,k.add(t)}let A=new e(-C*1.08,C*1.08,C*1.08,-C*1.08,D,O),j=new p({name:`oak.impostorMarch`,glslVersion:h,vertexShader:v,fragmentShader:y,uniforms:{uColor:{value:w.texture},uDepth:{value:T},uCell:{value:new l(1/x,1)},uTexel:{value:new l(1/(x*S),1/S)},uView:{value:new l(0,0)},uCenter:{value:b.center.clone()},uR:{value:C},uDist:{value:E},uNear:{value:D},uFar:{value:O},uF:{value:new t(0,0,1)},uLight:{value:new t(.4,.8,.3)},uThr:{value:.5},uDebug:{value:1}},side:2,transparent:!1,depthWrite:!0,depthTest:!0}),M=new n(new d(C*2.12,C*2.12,C*2.12),j);M.name=`oakImpostorProxy`,M.position.copy(b.center),M.frustumCulled=!1;let N=[],P=b.renderer;return{mesh:M,bake(){let e=P.getRenderTarget(),n=P.autoClear,r=P.getViewport(new c),i=P.getScissor(new c),a=P.getClearColor(new g),o=P.getClearAlpha(),s=[];for(let e of k.children){let t=e.material;t?.uniforms?.uShapeForce&&(s.push([t.uniforms.uShapeForce,t.uniforms.uShapeForce.value]),t.uniforms.uShapeForce.value=0)}P.setRenderTarget(w),P.setClearColor(0,0),P.autoClear=!1,P.setScissorTest(!0);for(let e=0;e<x;e++){let n=e/x*Math.PI*2,r=e===0&&b.camera?b.camera.position.clone().sub(b.center).setY(0).normalize():new t(Math.sin(n),0,Math.cos(n));A.position.copy(b.center).addScaledVector(r,E),A.lookAt(b.center),A.updateMatrixWorld(),P.setScissor(e*S,0,S,S),P.setViewport(e*S,0,S,S),P.clear(!0,!0,!1),P.render(k,A),N[e]=r}P.setRenderTarget(e),P.setViewport(r),P.setScissor(i),P.setScissorTest(!1),P.autoClear=n,P.setClearColor(a,o);for(let[e,t]of s)e.value=t},update(e){let t=e.position.clone().sub(b.center).setY(0);t.lengthSq()<1e-6||(t.normalize(),j.uniforms.uView.value.set(0,0),j.uniforms.uF.value.copy(N[0]),j.uniforms.uThr.value=.5)},dispose(){w.dispose(),T.dispose(),j.dispose(),M.geometry.dispose()}}}export{b as createOakImpostor};
//# sourceMappingURL=oakImpostor-C0PyEXYx.js.map