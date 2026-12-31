import{$t as e,Hr as t,It as n,Kr as r,St as i,Ur as a,Vr as o,Y as s,dr as c,fr as l,hn as u,l as d,nn as f,q as p,u as m,v as h}from"./three.core-CidjuJP3.js";var g=`
in float aPart;
out vec2 vUv; out float vPart; out vec3 vN;
void main() {
  vUv = uv; vPart = aPart; vN = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,_=`
precision highp float;
in vec2 vUv; in float vPart; in vec3 vN;
uniform sampler2D uLeafTex; uniform vec3 uLeafColor; uniform vec3 uBarkColor;
out vec4 outColor;
void main() {
  // Unlit albedo, sqrt-encoded exactly like SmartImposter bake.rgen (runtime squares it back).
  vec3 leaf = uLeafColor * texture(uLeafTex, vUv).rgb;
  vec3 alb = mix(uBarkColor, leaf, step(0.5, vPart));
  outColor = vec4(sqrt(max(alb, vec3(0.0))), 1.0);
}`,v=`
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,y=`
precision highp float;
in vec2 vUv; out vec4 outColor;
uniform sampler2D uSrc; uniform vec2 uTexel;
void main() {
  vec4 acc = vec4(0.0); float wsum = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 o = (vec2(float(i & 1), float(i >> 1)) - 0.5) * uTexel;
    vec4 s = texture(uSrc, vUv + o);
    float w = s.a;
    acc.rgb += s.rgb * w; wsum += w;
  }
  outColor = vec4(wsum > 1e-4 ? acc.rgb / wsum : vec3(0.0), wsum * 0.25);
}`,b=`
out vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,x=`
precision highp float;
in vec2 vUv; out vec4 outColor;
uniform sampler2D uAtlas; uniform vec2 uCell; uniform vec2 uView;
uniform vec3 uLight; uniform vec3 uGain;
float bayer4(vec2 px) {
  vec2 i = floor(mod(px,4.0)), lo = mod(i,2.0), hi = floor(i/2.0);
  float a = mod(2.0*lo.x+3.0*lo.y,4.0), b = mod(2.0*hi.x+3.0*hi.y,4.0);
  return (4.0*a+b+0.5)/16.0;
}
void main() {
  vec2 auv = (uView + vUv) * uCell;
  vec4 t = texture(uAtlas, auv);
  if (t.a < 0.06) discard;
  vec3 albedo = t.rgb * t.rgb;                 // un-square (bake stored sqrt)
  float ndl = 0.55 + 0.45 * max(dot(normalize(vec3(uLight.x, 0.9, uLight.z)), vec3(0,1,0)), 0.0);
  outColor = vec4(albedo * uGain * ndl, 1.0);
}`;function S(e){let t=0;for(let n of e)t+=n.getAttribute(`position`).count;let n=new Float32Array(t*3),r=new Float32Array(t*3),i=new Float32Array(t*2),a=new Float32Array(t),o=0;for(let t of e){let e=t.getAttribute(`position`),s=t.getAttribute(`normal`),c=t.getAttribute(`uv`),l=t.getAttribute(`aPart`);for(let t=0;t<e.count;t++,o++)n[o*3]=e.getX(t),n[o*3+1]=e.getY(t),n[o*3+2]=e.getZ(t),s&&(r[o*3]=s.getX(t),r[o*3+1]=s.getY(t),r[o*3+2]=s.getZ(t)),c&&(i[o*2]=c.getX(t),i[o*2+1]=c.getY(t)),a[o]=l?l.getX(t):0}let s=new m;return s.setAttribute(`position`,new d(n,3)),s.setAttribute(`normal`,new d(r,3)),s.setAttribute(`uv`,new d(i,2)),s.setAttribute(`aPart`,new d(a,1)),s}function C(d){let m=d.grid??8,C=d.cellPx??224,w=m*C,T=C,E=new r(w,T,{type:s,format:u,samples:4,minFilter:i,magFilter:i,generateMipmaps:!1}),D=new r(w,T,{type:s,format:u,minFilter:i,magFilter:i,generateMipmaps:!1}),O=S(d.geometries);d.scale&&d.scale!==1&&O.scale(d.scale,d.scale,d.scale);let k=new l({glslVersion:p,vertexShader:g,fragmentShader:_,uniforms:{uLeafTex:{value:d.leafTex},uLeafColor:{value:d.leafColor},uBarkColor:{value:d.barkColor}},side:2}),A=new c,j=new n(O,k);j.frustumCulled=!1,A.add(j);let M=d.radius,N=M*3.2,P=N+M*1.5,F=new e(-M*1.05,M*1.05,M*1.05,-M*1.05,.1,P),I=new t(0,M*.9,0),L=new l({glslVersion:p,vertexShader:v,fragmentShader:y,uniforms:{uSrc:{value:E.texture},uTexel:{value:new o(1/w,1/T)}},depthTest:!1,depthWrite:!1}),R=new n(new f(2,2),L),z=new c;z.add(R);let B=new l({glslVersion:p,vertexShader:b,fragmentShader:x,uniforms:{uAtlas:{value:D.texture},uCell:{value:new o(1/m,1)},uView:{value:new o(0,0)},uLight:{value:new t(.4,.8,.3)},uGain:{value:new t(1,1,1)}},side:2}),V=new n(new f(M*2.1,M*2.1),B);V.position.copy(d.center),V.frustumCulled=!1;let H=[],U=d.renderer;return{mesh:V,bake(){let n=U.getRenderTarget(),r=U.getViewport(new a),i=U.getScissor(new a),o=U.autoClear,s=U.getClearColor(new h),c=U.getClearAlpha();U.setRenderTarget(E),U.setClearColor(0,0),U.autoClear=!1,U.setScissorTest(!0);for(let e=0;e<m;e++){let n=e===0?d.camera.position.clone().sub(d.center).setY(0).normalize():new t(Math.sin(e*Math.PI*2/m),0,Math.cos(e*Math.PI*2/m));F.position.copy(I).addScaledVector(n,N),F.lookAt(I),F.updateMatrixWorld(),U.setScissor(e*C,0,C,C),U.setViewport(e*C,0,C,C),U.clear(!0,!0,!1),U.render(A,F),H[e]=n}U.setRenderTarget(D),U.setScissorTest(!1),U.setViewport(0,0,w,T),U.clear(),U.render(z,new e(-1,1,1,-1,0,1)),U.setRenderTarget(n),U.setViewport(r),U.setScissor(i),U.setScissorTest(!1),U.autoClear=o,U.setClearColor(s,c)},update(e){let t=e.position.clone().sub(d.center).setY(0);t.lengthSq()<1e-6||(V.rotation.y=Math.atan2(t.x,t.z),B.uniforms.uView.value.set(0,0))},dispose(){E.dispose(),D.dispose(),O.dispose(),k.dispose(),L.dispose(),R.geometry.dispose(),B.dispose(),V.geometry.dispose()}}}export{C as createF1Impostor};
//# sourceMappingURL=oakImpostorF1-DyRCRPxw.js.map