import{Ft as e,Hr as t,It as n,St as r,Tr as i,Vr as a,_ as o,c as s,fr as c,q as l,s as u}from"./three.core-CidjuJP3.js";import{t as d}from"./uniforms-jSqWEqh7.js";import{C as f,t as p,w as m}from"./glslIncludes-U316AZNX.js";var h=`
float signNZ5(float v){ return v >= 0.0 ? 1.0 : -1.0; }
vec3 octDecode2(vec2 e){
  vec3 v = vec3(e.x, 1.0 - abs(e.x) - abs(e.y), e.y);
  if (v.y < 0.0) {
    vec2 p = (1.0 - abs(v.zx)) * vec2(signNZ5(v.x), signNZ5(v.z));
    v.x = p.x; v.z = p.y;
  }
  return normalize(v);
}
${p(f)}
`,g=m,_=`
precision highp float;
uniform vec3 uCentre; uniform vec3 uCamRight; uniform vec3 uCamUp; uniform float uRadius;
uniform int uRung;
out vec2 vQuad; out vec3 vLocal;
void main(){
  if (uRung >= 4) {
    // unit box -> world box of half-size uRadius around the atlas centre
    vec3 off = position * 2.0 * uRadius;
    vLocal = off;
    vQuad = position.xy * 2.0;
    gl_Position = projectionMatrix * viewMatrix * vec4(uCentre + off, 1.0);
  } else {
    vec3 p = uCentre + uCamRight * position.x * 2.0 * uRadius + uCamUp * position.y * 2.0 * uRadius;
    vQuad = vec2(position.x, position.y) * 2.0;
    vLocal = p - uCentre;
    gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  }
}`,v=`
precision highp float;
in vec2 vQuad; in vec3 vLocal;
uniform sampler2D uAlbedo; uniform sampler2D uNormal;
uniform float uGrid; uniform float uRadius; uniform vec3 uCamLocal;
uniform vec3 uCentre; uniform vec3 uCamRight; uniform vec3 uCamUp;
uniform vec3 uKeyDir; uniform vec3 uKeyColor; uniform vec3 uSkyColor; uniform vec3 uGroundColor;
uniform mat4 uViewProj; // projectionMatrix*viewMatrix (three.js does NOT expose these in fragment shaders)
uniform float uGain; // lab-only: compensates the atlas leaf albedo lacking the live leaf translucency term
uniform vec2 uForceCell; // lab-only: override the picked hemi-oct cell (debug 7)
uniform int uRung; uniform int uDebug;
out vec4 outColor;
${g}
${h}

const float SHELL = 0.12;

float coverageAt(vec2 cell, vec2 uv){
  if (!inFrame(uv)) return 0.0;
  return texture(uNormal, atlasUV(cell, uv)).a;
}
// solid() from impostor.rint: depthAtlas(rg) -> (depth*2-1, coverage); front shell only.
bool solid(vec2 cell, vec3 s, float thick){
  if (!inFrame(s.xy)) return false;
  vec4 nd = texture(uNormal, atlasUV(cell, s.xy));
  // bakePackAtlas stores depth = 1.05 - t/R = frameZ directly in [0,1] (NOT remapped to [-1,1])
  float dz = nd.b;
  return nd.a > 0.02 && s.z <= dz && (thick <= 0.0 || s.z >= dz - thick);
}

// marchFrame() from impostor.rint: front-only crossings, binary refine, ONE coverage decision.
bool marchFrame(vec2 cell, vec3 o, vec3 d, float t0, float t1, out float tHit, out vec2 uvHit){
  vec3 f = frameDir(cell, uGrid);
  vec3 r, u; frameBasis(f, r, u);
  float s = 0.5 / uRadius;
  vec3 q0 = o - uCentre;
  vec3 A = vec3(dot(q0, r) * s + 0.5, dot(q0, u) * s + 0.5, dot(q0, f) / uRadius);
  vec3 B = vec3(dot(d, r) * s, dot(d, u) * s, dot(d, f) / uRadius);
  float thick = SHELL;
  // A ~14 m box at 21 steps is ~0.67 m/step and skips the 0.6 m trunk. Step in WORLD units
  // at <=0.2 m so a thin trunk always gets a sample inside its 0.12 R shell.
  int steps = clamp(int(ceil((t1 - t0) / 0.2)), 32, 192);
  float dt = (t1 - t0) / float(steps);
  float tPrev = t0;
  bool inside = false;
  for (int i = 0; i <= steps; i++) {
    float t = t0 + dt * float(i);
    vec3 S = A + B * t;
    bool so = solid(cell, S, thick);
    if (i == 0 || inside) { inside = so; tPrev = t; continue; }
    if (so) {
      float lo = tPrev, hi = t;
      for (int k = 0; k < 6; k++) {
        float mid = 0.5 * (lo + hi);
        if (solid(cell, A + B * mid, thick)) hi = mid; else lo = mid;
      }
      vec3 Sc = A + B * hi;
      if (coverageAt(cell, Sc.xy) > 0.5) { tHit = hi; uvHit = Sc.xy; return true; }
      inside = true;
    }
    tPrev = t;
  }
  return false;
}

void main(){
  gl_FragDepth = gl_FragCoord.z; // rung 2/3: keep the proxy depth; rung 4 overwrites it
  if (uDebug == 1) { outColor = vec4(1.0, 0.0, 0.0, 1.0); return; } // mesh rasterization test
  if (uDebug == 4) { outColor = vec4(normalize(uCamLocal) * 0.5 + 0.5, 1.0); return; } // camera-local vector
  if (uDebug == 5) { vec4 s = texture(uNormal, vec2(0.8125, 0.1875)); outColor = vec4(s.a, uGrid / 8.0, s.b, 1.0); return; } // raw atlas sample + grid
  vec3 viewDir = normalize(uCamLocal);
  vec2 gp = hemiOctEncode(viewDir) * (uGrid - 1.0); // VERTEX convention: picks the solid frame (probes 18:30)
  if (uDebug == 8) { outColor = vec4(gp / uGrid, 0.0, 1.0); return; } // GLSL-side gp probe
  vec2 base = min(floor(gp), vec2(uGrid - 2.0));
  vec2 fr = gp - base;
  vec2 cells[3]; vec3 w;
  if (fr.x + fr.y < 1.0) {
    cells[0] = base; cells[1] = base + vec2(1,0); cells[2] = base + vec2(0,1);
    w = vec3(1.0 - fr.x - fr.y, fr.x, fr.y);
  } else {
    cells[0] = base + vec2(1,1); cells[1] = base + vec2(1,0); cells[2] = base + vec2(0,1);
    w = vec3(fr.x + fr.y - 1.0, 1.0 - fr.y, 1.0 - fr.x);
  }
  w = w * w; w = w * w; w /= max(w.x + w.y + w.z, 1e-6);
  if (uForceCell.x >= 0.0) { cells[0] = uForceCell; w = vec3(1.0, 0.0, 0.0); } // single-cell probe
  if (uDebug == 2) { // atlas coverage of the 3 pick cells at uv 0.5 (R/G/B)
    float c0 = texture(uNormal, atlasUV(cells[0], vec2(0.5))).a;
    float c1 = texture(uNormal, atlasUV(cells[1], vec2(0.5))).a;
    float c2 = texture(uNormal, atlasUV(cells[2], vec2(0.5))).a;
    outColor = vec4(c0, c1, c2, 1.0); return;
  }

  vec3 linear; vec3 relightN = vec3(0.0, 1.0, 0.0);
  if (uRung <= 3) {
    // RUNG 2/3: billboard, NO march
    vec3 p = uCamRight * vQuad.x * uRadius + uCamUp * vQuad.y * uRadius;
    vec4 acc = vec4(0.0); float wsum = 0.0;
    for (int i = 0; i < 3; i++) {
      if (uRung == 2 && i > 0) break;
      vec3 f = frameDir(cells[i], uGrid);
      vec3 r, u; frameBasis(f, r, u);
      vec2 uv = vec2(dot(p, r) / (2.0*uRadius) + 0.5, dot(p, u) / (2.0*uRadius) + 0.5);
      if (!inFrame(uv)) continue;
      acc += texture(uAlbedo, atlasUV(cells[i], uv)) * (uRung == 2 ? 1.0 : w[i]);
      wsum += (uRung == 2 ? 1.0 : w[i]);
    }
    if (wsum < 1e-4) discard;
    linear = (acc / wsum).rgb;
  } else {
    // RUNG 4: box proxy -> ray/box -> depth march, deterministic heaviest frame
    vec3 camWorld = uCamLocal + uCentre;
    vec3 d = normalize(vLocal + uCentre - camWorld);
    vec3 lo = uCentre - vec3(uRadius), hi = uCentre + vec3(uRadius);
    vec3 inv = 1.0 / d;
    vec3 ta = (lo - camWorld) * inv, tb = (hi - camWorld) * inv;
    vec3 tmn = min(ta, tb), tmx = max(ta, tb);
    float t0 = max(max(max(tmn.x, tmn.y), tmn.z), 0.0);
    float t1 = min(min(tmx.x, tmx.y), tmx.z);
    if (t0 >= t1) discard;
    int pick = w.x > w.y ? (w.x > w.z ? 0 : 2) : (w.y > w.z ? 1 : 2);
    float th; vec2 uvh;
    bool hit = marchFrame(cells[pick], camWorld, d, t0, t1, th, uvh);
    if (uDebug == 3) { outColor = hit ? vec4(0.0,1.0,0.0,1.0) : vec4(1.0,0.0,0.0,1.0); return; }
    if (!hit) discard;
    vec4 a = texture(uAlbedo, atlasUV(cells[pick], uvh));
    linear = a.rgb;
    vec2 no = texture(uNormal, atlasUV(cells[pick], uvh)).rg * 2.0 - 1.0;
    relightN = octDecode2(no);
    // write the hit depth so the impostor intersects ground/mesh correctly
    vec3 hitWorld = camWorld + d * th;
    vec4 clip = uViewProj * vec4(hitWorld, 1.0);
    gl_FragDepth = (clip.z / clip.w) * 0.5 + 0.5;
  }
  linear = linear * linear; // undo sqrt(albedo) baked into map A
  if (uRung == 5) {
    // RUNG 5: live relight with the SHARED hemiLambert chunk and the game's own light uniforms.
    // relightN was decoded from the normal atlas at the actual march hit (cells[pick], uvh).
    linear = hemiLambert(relightN, linear, uKeyDir, uKeyColor, uSkyColor, uGroundColor) * uGain;
  }
  if (linear.r + linear.g + linear.b < 1e-4) discard;
  outColor = vec4(linear, 1.0);
  // Output transform without the chunks (they write gl_FragColor, which does not exist
  // in this GLSL3 shader). three injects the pars functions into every ShaderMaterial.
  #if defined( TONE_MAPPING )
    outColor.rgb = toneMapping( outColor.rgb );
  #endif
  outColor = linearToOutputTexel( outColor );
}`;function y(e,t){let n=e.clone();n.y=Math.max(n.y,0);let r=Math.abs(n.x)+n.y+Math.abs(n.z)+1e-8,i=(n.x+n.z)/r*.5+.5,a=(n.x-n.z)/r*.5+.5,o=i*t-.5,s=a*t-.5,c=(e,n)=>{let r=Math.min(Math.floor(e),t-2),i=Math.min(Math.floor(n),t-2),a=e-r,o=n-i,s=a+o<1,c=s?[[r,i],[r+1,i],[r,i+1]]:[[r+1,i+1],[r+1,i],[r,i+1]],l=(s?[1-a-o,a,o]:[a+o-1,1-o,1-a]).map(e=>e*e*e*e),u=l[0]+l[1]+l[2],d=0;for(let e=1;e<3;e++)l[e]>l[d]&&(d=e);return`base=`+r+`,`+i+` cells=`+JSON.stringify(c)+` w=`+JSON.stringify(l.map(e=>+(e/u).toFixed(3)))+` WIN=`+JSON.stringify(c[d])};console.info(`[conv] vertex gp=`+(i*(t-1)).toFixed(3)+`,`+(a*(t-1)).toFixed(3)+` `+c(i*(t-1),a*(t-1))),console.info(`[conv] centre gp=`+o.toFixed(3)+`,`+s.toFixed(3)+` `+c(o,s));let l=Math.min(Math.floor(o),t-2),u=Math.min(Math.floor(s),t-2),d=o-l,f=s-u,p=d+f<1,m=p?[[l,u],[l+1,u],[l,u+1]]:[[l+1,u+1],[l+1,u],[l,u+1]],h=(p?[1-d-f,d,f]:[d+f-1,1-f,1-d]).map(e=>e*e*e*e),g=h[0]+h[1]+h[2],_=h.map(e=>+(e/g).toFixed(3));console.info(`[pick] dir=`+e.toArray().map(e=>e.toFixed(3))+` gp=`+o.toFixed(3)+`,`+s.toFixed(3)+` base=`+l+`,`+u+` split=`+(p?`lower`:`upper`)+` cells=`+JSON.stringify(m)+` w=`+JSON.stringify(_))}function b(r){(r.debug??0)>=6&&y(new t,r.grid);let i=new c({glslVersion:l,vertexShader:_,fragmentShader:v,uniforms:{uAlbedo:{value:r.albedo},uNormal:{value:r.normal},uCentre:{value:r.centre.clone()},uCamRight:{value:new t(1,0,0)},uCamUp:{value:new t(0,1,0)},uCamLocal:{value:new t},uRadius:{value:r.radius},uGrid:{value:r.grid},uRung:{value:r.rung},uDebug:{value:r.debug??0},uGain:{value:r.gain??1},uForceCell:{value:new a(r.forceCell?.[0]??-1,r.forceCell?.[1]??-1)},uViewProj:{value:new e},uKeyDir:d.uKeyDir,uKeyColor:d.uKeyColor,uSkyColor:d.uSkyColor,uGroundColor:d.uGroundColor},transparent:!0,side:2,depthWrite:!0}),o=new s(1,1,1),u=new n(o,i);u.frustumCulled=!1;let f=new t,p=new t,m=new t;return{mesh:u,setCamera(e,t){e.updateMatrixWorld(),f.setFromMatrixColumn(e.matrixWorld,0).normalize(),p.setFromMatrixColumn(e.matrixWorld,1).normalize(),e.getWorldPosition(m),i.uniforms.uViewProj.value.multiplyMatrices(e.projectionMatrix,e.matrixWorldInverse),i.uniforms.uCamRight.value.copy(f),i.uniforms.uCamUp.value.copy(p),i.uniforms.uCamLocal.value.copy(m).sub(t),(r.debug??0)>=6&&y(m.clone().sub(t).normalize(),r.grid),i.uniforms.uCentre.value.copy(t)},dispose(){o.dispose(),i.dispose()}}}function x(e,n){let r=new u;for(let t of e)r.union(new u().setFromObject(t));return r.getCenter(new t).add(n)}function S(e){let n=new i,a=`${e.prefix.replace(/\/$/,``)}/oak-1`,s=n.load(`${a}.albedo.png`),c=n.load(`${a}.normal.png`);for(let e of[s,c])e.minFilter=r,e.magFilter=r,e.wrapS=o,e.wrapT=o;globalThis.__IMPRUNG_TEX={albedo:s,normal:c};let l=new t(e.x,e.y,e.z),u=new URLSearchParams(location.search),d=Number(u.get(`impdbg`)??0),f=Number(u.get(`r5gain`)??1),p=u.get(`impcell`),m=p?p.split(`,`).map(Number):void 0,h=b({albedo:s,normal:c,centre:l,radius:e.radius,grid:8,rung:e.rung,debug:d,gain:f,forceCell:m});return console.info(`[imprung] rung ${e.rung} mounted`),{imp:h,centre:l}}export{x as n,S as t};
//# sourceMappingURL=impostorReview-BkLknLv2.js.map