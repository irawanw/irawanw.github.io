import{$t as e,Hr as t,It as n,Kr as r,Nr as i,St as a,Ur as o,dr as s,fr as c,hn as l,q as u,v as d}from"./three.core-CidjuJP3.js";function f(e){return{target:e.getRenderTarget(),viewport:e.getViewport(new o).clone(),scissor:e.getScissor(new o).clone(),autoClear:e.autoClear,clear:e.getClearColor(new d).clone(),clearAlpha:e.getClearAlpha(),pixelRatio:e.getPixelRatio()}}function p(e,t){e.getPixelRatio()!==t.pixelRatio&&e.setPixelRatio(t.pixelRatio),e.setRenderTarget(t.target),e.setViewport(t.viewport),e.setScissor(t.scissor),e.setScissorTest(!1),e.autoClear=t.autoClear,e.setClearColor(t.clear,t.clearAlpha)}function m(e,n){let r=e*2-1,i=n*2-1,a=(r+i)*.5,o=(r-i)*.5,s=1-Math.abs(a)-Math.abs(o),c=Math.hypot(a,s,o)||1;return new t(a/c,s/c,o/c)}function h(e,t,n){return m(e/(n-1),t/(n-1))}function g(e){let n=Math.abs(e.y)>.999?new t(0,0,-1):new t(0,1,0),r=new t().crossVectors(n,e).normalize();return{r,u:new t().crossVectors(e,r)}}var _=`
in float aPart;
out vec2 vUv; out float vPart; out vec3 vN; out vec3 vView;
void main() {
  vUv = uv; vPart = aPart; vN = normal;
  vec4 vp = modelViewMatrix * vec4(position, 1.0);
  vView = vp.xyz;
  gl_Position = projectionMatrix * vp;
}`,v=`
precision highp float;
in vec2 vUv; in float vPart; in vec3 vN; in vec3 vView;
uniform sampler2D uLeafTex; uniform vec3 uLeafColor; uniform vec3 uBarkColor;
out vec4 outColor;
void main() {
  vec3 c = vPart > 0.5
    ? uLeafColor * texture(uLeafTex, vUv).rgb
    : uBarkColor;
  // MSAA resolves this against a clear colour of 0, so rgb is ALREADY premultiplied by
  // coverage. Baking sqrt(albedo) here (the reference's storage trick for a sRGB atlas)
  // breaks at minification: (mean(sqrt(A)*C))^2 / mean(C) is not mean(A), and the runtime's
  // un-premultiply then paints a pale, desaturated crown. Linear albedo keeps rgb/a exact
  // at every mip level, including the 3-4 mips a 100 m crown is sampled at.
  outColor = vec4(clamp(c, 0.0, 1.0), 1.0); // bake.rgen stores premultiplied albedo
}`,y=`
precision highp float;
in vec2 vUv; in float vPart; in vec3 vN; in vec3 vView;
uniform float uRadius; uniform vec3 uFrame; uniform float uDepthFull;
out vec4 outColor;
vec2 octEncode(vec3 n) {
  float s = abs(n.x) + abs(n.y) + abs(n.z);
  vec2 p = n.xz / max(s, 1e-5);
  if (n.y < 0.0) p = (vec2(1.0) - abs(p.yx)) * vec2(n.x < 0.0 ? -1.0 : 1.0, n.z < 0.0 ? -1.0 : 1.0);
  return p;
}
void main() {
  vec3 n = normalize(vN);
  if (dot(n, uFrame) < 0.0) n = -n; // face the frame camera (bake.rgen flips n toward f)
  vec2 oct = octEncode(n) * 0.5 + 0.5;
  float hs = 1.05 - (-vView.z) / uRadius; // hsum = 1.05 - t/R = frame-axis depth / R, in [-1.05, 1.05]
  // uDepthFull: store the WHOLE [-1.05,1.05] range as (hs+1.05)/2.1. The legacy [0,1] clamp zeroes
  // everything behind the frame-centre plane, so an off-centre trunk (big oaks lean ~4 m) vanished in
  // half the frames and the tree read as floating over its shadow (demo fix, 11-20).
  float depth = uDepthFull > 0.5 ? clamp((hs + 1.05) / 2.1, 0.0, 1.0) : clamp(hs, 0.0, 1.0);
  outColor = vec4(oct, depth, 1.0);
}`;function b(r){let i=r.grid??8,a=r.cellPx??320,o=i*a,l=i*a,d=x(o,l),m=x(o,l),h=new c({glslVersion:u,vertexShader:_,fragmentShader:v,uniforms:{uLeafTex:{value:r.leafTex},uLeafColor:{value:r.leafColor},uBarkColor:{value:r.barkColor}},side:2}),g=new c({glslVersion:u,vertexShader:_,fragmentShader:y,uniforms:{uRadius:{value:r.radius},uFrame:{value:new t(0,1,0)},uDepthFull:{value:+!!r.depthFull}},side:2}),b=new s,C=r.radius,w=C*1.05,T=new t(0,C*.9,0),E=r.geometry.clone();if(r.bounds){let e=r.bounds;E.translate(-(e[0]+e[3])*.5,T.y-(e[1]+e[4])*.5,-(e[2]+e[5])*.5)}else{E.computeBoundingBox();let e=E.boundingBox.getCenter(new t);E.translate(-e.x,T.y-e.y,-e.z)}let D=new n(E,h);D.frustumCulled=!1,b.add(D);let O=new e(-C*1.05,C*1.05,C*1.05,-C*1.05,.01,w+C*1.5),k=r.renderer,A=f(k);k.setPixelRatio(1);try{for(let[e,t]of[[d,h],[m,g]])D.material=t,k.setRenderTarget(e),S({renderer:k,scene:b,cam:O,centre:T,dist:w,grid:i,cell:a},e=>g.uniforms.uFrame.value.copy(e));let e=new Uint8Array(o*l*4),t=new Uint8Array(o*l*4);return k.readRenderTargetPixels(d,0,0,o,l,e),k.readRenderTargetPixels(m,0,0,o,l,t),{albedo:e,normal:t,width:o,height:l,frames:i}}finally{E.dispose(),p(k,A),d.dispose(),m.dispose(),h.dispose(),g.dispose()}}function x(e,t){return new r(e,t,{type:i,format:l,samples:4,minFilter:a,magFilter:a,generateMipmaps:!1})}function S(e,t){let{renderer:n,scene:r,cam:i,centre:a,dist:o,grid:s,cell:c}=e;n.setClearColor(0,0),n.autoClear=!1,n.setScissorTest(!0);for(let e=0;e<s*s;e++){let l=e%s,u=Math.floor(e/s),d=h(l,u,s);i.position.copy(a).addScaledVector(d,o),i.up.copy(g(d).u),i.lookAt(a),i.updateMatrixWorld(),t(d),n.setScissor(l*c,u*c,c,c),n.setViewport(l*c,u*c,c,c),n.clear(!0,!0,!1),n.render(r,i)}n.setScissorTest(!1)}function C(e,t,n,r=!0){let i=document.createElement(`canvas`);i.width=t,i.height=n;let a=i.getContext(`2d`),o=a.createImageData(t,n);if(o.data.set(e),!r)return a.putImageData(o,0,0),i.toDataURL(`image/png`);let s=t*4,c=new Uint8ClampedArray(o.data.length);for(let e=0;e<n;e++)c.set(o.data.subarray(e*s,(e+1)*s),(n-1-e)*s);return a.putImageData(new ImageData(c,t,n),0,0),i.toDataURL(`image/png`)}function w(e,t,n,r,i){let a=t,o=n,s=new Float32Array(a*o);for(let t=0;t<s.length;t++)s[t]=e[t*4+3]/255;let c=(e,t)=>{let n=0;for(let r=0;r<e.length;r++)e[r]>t&&n++;return n/e.length},l=c(s,r),u=[r];for(let e=1;e<i;e++){let e=Math.max(1,a>>1),t=Math.max(1,o>>1),n=new Float32Array(e*t);for(let r=0;r<t;r++)for(let t=0;t<e;t++){let i=Math.min(a-1,2*t),c=Math.min(a-1,2*t+1),l=Math.min(o-1,2*r),u=Math.min(o-1,2*r+1);n[r*e+t]=(s[l*a+i]+s[l*a+c]+s[u*a+i]+s[u*a+c])/4}if(s=n,a=e,o=t,Math.abs(c(s,r)-l)<=.01*l){u.push(r);continue}let i=0,d=1;for(let e=0;e<20;e++){let e=(i+d)/2;c(s,e)>=l?i=e:d=e}u.push(Math.floor(i*1e4)/1e4)}return u}var T={grid:12,cellPx:256,coverageRef:.5,coverageLevels:8};export{b as a,h as c,x as i,p as l,w as n,S as o,C as r,g as s,T as t,f as u};
//# sourceMappingURL=impostorBake-Dy5lIsR5.js.map