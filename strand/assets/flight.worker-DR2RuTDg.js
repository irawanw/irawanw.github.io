const e=Math.PI/180,t=.0018,n=.05,r={up:2.4,downTo:2.2,last:1.9},i=t=>[Math.cos(t.lat*e)*Math.cos(t.lon*e),Math.cos(t.lat*e)*Math.sin(t.lon*e),Math.sin(t.lat*e)],a=e=>{let t=Math.min(1,Math.max(0,e));return t*t*t*(t*(6*t-15)+10)},o=(e,t,n)=>e*(t/e)**n;function s(e,t){let n=i(e),r=i(t),a=Math.acos(Math.min(1,Math.max(-1,n[0]*r[0]+n[1]*r[1]+n[2]*r[2])));return{from:e,to:t,arc:a,top:Math.min(1.9,.12+1.5*a),cross:1+.9*a}}function c(t,n){let r=i(t.from),a=i(t.to),o=r[1]*a[2]-r[2]*a[1],s=r[2]*a[0]-r[0]*a[2],c=r[0]*a[1]-r[1]*a[0],l=Math.hypot(o,s,c);if(l<1e-5){if(t.arc<1)return t.to;o=-r[1],s=r[0],c=0,l=Math.hypot(o,s)||1}o/=l,s/=l,c/=l;let u=Math.cos(n*t.arc),d=Math.sin(n*t.arc),f=r[0]*u+(s*r[2]-c*r[1])*d,p=r[1]*u+(c*r[0]-o*r[2])*d,m=r[2]*u+(o*r[1]-s*r[0])*d;return{lon:Math.atan2(p,f)/e,lat:Math.atan2(m,Math.hypot(f,p))/e}}function l(e,i,s){let l=r.up*.55,u=r.up+e.cross,d=c(e,a((i-l)/(u-l)));if(i<r.up)return{...d,h:o(t,e.top,a(i/r.up)),done:!1};let f=r.up+e.cross*.6,p=f+r.downTo;if(i<p)return{...d,h:o(e.top,n,a((i-f)/r.downTo)),done:!1};let m=s===null?1/0:Math.max(s,p),h=n*Math.exp(-.05*(Math.min(i,m)-p)),g=i<=m?0:(i-m)/r.last;return{...e.to,h:o(h,t,g*g*(3-2*g)*(g<1)+ +(g>=1)),done:g>=1}}const u=2*Math.PI*6378137,d=e=>e*Math.PI/180;function f(e,t){let n=2**t*512;return{x:(e.lon+180)/360*n,y:(.5-Math.asinh(Math.tan(d(e.lat)))/(2*Math.PI))*n,perM:n/(u*Math.cos(d(e.lat)))}}function p(e,t){let n=f(e,t.zoom),r=t.n*t.cellM/2*n.perM+2,i=n.x+t.cx*n.perM,a=n.y+t.cz*n.perM,o=Math.floor((i-r)/512),s=Math.floor((a-r)/512);return{zoom:t.zoom,x0:o,y0:s,cols:Math.floor((i+r)/512)-o+1,rows:Math.floor((a+r)/512)-s+1}}const m=(e,t)=>(e%2**t+2**t)%2**t,h=/* @__PURE__ */ new Map;async function g(e,t,n){if(n<0||n>=2**e)return null;let r=`${e}/${m(t,e)}/${n}`,i=h.get(r);if(i!==void 0)return h.delete(r),h.set(r,i),i;let a=await fetch(`https://tiles.mapterhorn.com/${r}.webp`,{referrerPolicy:`no-referrer`}),o=null;if(a.status!==404&&a.status!==204){if(!a.ok)throw Error(`elevation tile ${r}: HTTP ${a.status}`);let e=await createImageBitmap(await a.blob(),{colorSpaceConversion:`none`,premultiplyAlpha:`none`});if(e.width!==512)throw Error(`elevation tile ${r}: ${e.width} px`);let t=new OffscreenCanvas(512,512).getContext(`2d`,{willReadFrequently:!0});t.drawImage(e,0,0),e.close();let n=t.getImageData(0,0,512,512).data;o=/* @__PURE__ */ new Float32Array(262144);for(let e=0;e<o.length;e++)o[e]=n[e*4]*256+n[e*4+1]+n[e*4+2]/256-32768}h.set(r,o);for(let e of h.keys()){if(h.size<=40)break;h.delete(e)}return o}const _=e=>Promise.all(Array.from({length:e.cols*e.rows},(t,n)=>g(e.zoom,e.x0+n%e.cols,e.y0+Math.floor(n/e.cols)))),v=self,y=Math.PI/180,b=[{zoom:8,side:4,relief:2.4},{zoom:11,side:4,relief:1.4}],x=[[-500,62,92,50],[0,70,104,54],[300,98,122,66],[900,140,134,88],[2e3,142,116,86],[3500,150,136,122],[5e3,226,228,226],[9e3,250,250,250]];let S=!1,C=null,w=0;const T=()=>(performance.now()-w)/1e3,E={pace:.12,upToS:5};function D(){let e=/* @__PURE__ */ new Uint8ClampedArray(27003);for(let t=0,n=0;t<=9e3;t++){for(;n<x.length-2&&t>x[n+1][0];)n++;let r=x[n],i=x[n+1],a=(t-r[0])/(i[0]-r[0]);for(let n=0;n<3;n++)e[t*3+n]=r[n+1]+(i[n+1]-r[n+1])*a}return e}function O(e,t,n,r,i){let a=t*512,o=new Uint8ClampedArray(a*a*4),s=D(),c=Math.min(1,Math.max(.45,Math.abs(i)/40)),l=r/(2*n);return e.forEach((e,n)=>{let r=n%t*512,i=Math.floor(n/t)*512;for(let t=0,n=0;t<512;t++)for(let u=0;u<512;u++,n++){let d=((i+t)*a+r+u)*4,f=e?e[n]:0;if(o[d+3]=255,!e||Math.abs(f)<=.5){o[d]=24,o[d+1]=62,o[d+2]=98;continue}let p=e[u<511?n+1:n]-e[u>0?n-1:n],m=e[t<511?n+512:n]-e[t>0?n-512:n],h=Math.min(1.4,Math.max(.55,1+(p+m)*l)),g=Math.min(9e3,Math.max(0,Math.round(f*c)))*3;for(let e=0;e<3;e++)o[d+e]=s[g+e]*h}}),new ImageData(o,a,a)}function k(e){let t=e.createProgram(),n=(n,r)=>{let i=e.createShader(n);e.shaderSource(i,r),e.compileShader(i),e.attachShader(t,i)};return n(e.VERTEX_SHADER,`#version 300 es
void main() { vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0; gl_Position = vec4(p, 0.0, 1.0); }`),n(e.FRAGMENT_SHADER,`#version 300 es
// flight.frag.glsl - the Earth from above for the flight between places (ui/globe/flight.worker.ts).
// A ray per pixel against a unit ball; the whole-Earth picture, then sharper squares of ground where they are ready.
precision highp float;
uniform vec2 uSize;
uniform vec3 uEye;    // camera, earth radii
uniform vec3 uEast, uNorth, uDown;
uniform float uH;     // height, earth radii
uniform float uT;
uniform sampler2D uEarth, uNear0, uNear1, uNear2, uNear3;
uniform vec4 uRect[4]; // mercator corner x, y, side; how far it has faded in
out vec4 oColor;
const float PI = 3.14159265;

float hash(vec2 p) { // no sine: every graphics card gives the same
  vec3 a = fract(p.xyx * 0.1031);
  a += dot(a, a.yzx + 33.33);
  return fract((a.x + a.y) * a.z);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { // each octave turned, so the lattice never lines up
  const mat2 R = mat2(1.6, 1.2, -1.2, 1.6);
  float s = 0.0, a = 0.5;
  for (int k = 0; k < 6; k++) { s += a * noise(p); p = R * p + 17.3; a *= 0.5; }
  return s;
}

vec3 over(vec3 c, sampler2D t, vec4 r, vec2 m) {
  vec2 uv = (m - r.xy) / r.z;
  vec2 gx = dFdx(uv), gy = dFdy(uv), e = min(uv, 1.0 - uv);
  float k = smoothstep(0.0, 0.14, min(e.x, e.y)) * r.w;
  vec3 s = textureGrad(t, clamp(uv, 0.0, 1.0), gx, gy).rgb;
  return mix(c, s, k);
}

void main() {
  vec2 q = (gl_FragCoord.xy * 2.0 - uSize) / uSize.y;
  vec3 d = normalize(uDown + 0.364 * (q.x * uEast + q.y * uNorth)); // 40 degrees of view
  float b = dot(uEye, d), c = uH * (2.0 + uH), disc = b * b - c;    // |eye|^2 - 1 without losing digits
  vec3 col = vec3(0.012, 0.018, 0.035);
  if (disc > 0.0 && b < 0.0) {
    vec3 p = uEye + d * (c / (-b + sqrt(disc)));
    vec3 n = normalize(p);
    float lat = asin(clamp(n.z, -1.0, 1.0)), lon = atan(n.y, n.x);
    vec2 uv = vec2(lon / (2.0 * PI) + 0.5, 0.5 - lat / PI), gx = dFdx(uv), gy = dFdy(uv);
    gx.x -= round(gx.x); gy.x -= round(gy.x);
    col = textureGrad(uEarth, uv, gx, gy).rgb;
    vec2 m = vec2(uv.x, 0.5 - atanh(clamp(n.z, -0.9999, 0.9999)) / (2.0 * PI));
    col = over(col, uNear0, uRect[0], m);
    col = over(col, uNear1, uRect[1], m);
    col = over(col, uNear2, uRect[2], m);
    col = over(col, uNear3, uRect[3], m);
    float face = clamp(-dot(n, d), 0.0, 1.0);
    col = mix(col * (0.62 + 0.45 * face), vec3(0.45, 0.66, 0.92), 0.75 * pow(1.0 - face, 3.0));
    col = mix(col, vec3(0.55, 0.68, 0.84), 0.10);
  } else {
    float miss = length(cross(uEye, d)) - 1.0;
    col += step(0.9985, hash(floor(gl_FragCoord.xy / 2.0))) * 0.7;
    if (b < 0.0) col += vec3(0.25, 0.5, 0.95) * exp(-max(0.0, miss) / 0.022) * 0.9;
  }
  // the last kilometres go through cloud: the game's own sky takes over inside it
  float veil = 1.0 - smoothstep(0.0021, 0.0085, uH);
  float puff = fbm(q * (1.4 + 130.0 * uH) + vec2(uT * 0.08, uT * 0.03));
  col = mix(col, vec3(0.80, 0.85, 0.90) * (0.86 + 0.24 * puff), clamp(veil * (0.55 + 1.3 * puff) + veil * veil * veil, 0.0, 1.0));
  oColor = vec4(col, 1.0);
}
`),e.linkProgram(t),e.getProgramParameter(t,e.LINK_STATUS)||console.error(`flight picture`,e.getProgramInfoLog(t)),t}function A(e,t,n,r){let i=e.createTexture();return e.activeTexture(e.TEXTURE0+t),e.bindTexture(e.TEXTURE_2D,i),e.texImage2D(e.TEXTURE_2D,0,e.RGBA,e.RGBA,e.UNSIGNED_BYTE,n),e.generateMipmap(e.TEXTURE_2D),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR_MIPMAP_LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,r?e.REPEAT:e.CLAMP_TO_EDGE),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.CLAMP_TO_EDGE),i}async function j(e,t,n){await Promise.all(t.flatMap((t,r)=>b.map(async({zoom:i,side:a,relief:o},s)=>{let c=p(t,{n:1,cellM:1,cx:0,cz:0,zoom:i}),l=2**i,u=(t.lon+180)/360*l,d=(.5-Math.asinh(Math.tan(t.lat*y))/(2*Math.PI))*l,f=Math.round(u)-a/2,m=Math.round(d)-a/2,h=await _({...c,x0:f,y0:m,cols:a,rows:a}),g=40075017*Math.cos(t.lat*y)/(l*512),v=1+r*b.length+s;n[v-1]={tex:A(e,v,O(h,a,g,o,t.lat),!1),rect:[f/l,m/l,a/l,0],at:T()}}).map(e=>e.catch(e=>console.warn(`flight: ${String(e)}`)))))}function M(e,t,n,r,i,a){let o=n=>e.getUniformLocation(t,n),s=T(),c=Math.sin(n.lon*y),l=Math.cos(n.lon*y),u=Math.sin(n.lat*y),d=Math.cos(n.lat*y);e.viewport(0,0,i,a),e.useProgram(t),e.uniform2f(o(`uSize`),i,a),e.uniform3f(o(`uEye`),d*l*(1+n.h),d*c*(1+n.h),u*(1+n.h)),e.uniform3f(o(`uEast`),-c,l,0),e.uniform3f(o(`uNorth`),-u*l,-u*c,d),e.uniform3f(o(`uDown`),-d*l,-d*c,-u),e.uniform1f(o(`uH`),n.h),e.uniform1f(o(`uT`),s),[`uEarth`,`uNear0`,`uNear1`,`uNear2`,`uNear3`].forEach((t,n)=>e.uniform1i(o(t),n)),e.uniform4fv(o(`uRect`),r.flatMap(e=>e?[e.rect[0],e.rect[1],e.rect[2],Math.min(1,(s-e.at)/.6)]:[0,0,1,0])),e.drawArrays(e.TRIANGLES,0,3)}async function N(e){let t=e.canvas.getContext(`webgl2`,{alpha:!1,antialias:!1}),n=s(e.from,e.to),r=[null,null,null,null];w=performance.now();let i=t&&k(t);if(t){for(let e=1;e<5;e++)A(t,e,new ImageData(1,1),!1);j(t,[e.from,e.to],r);try{A(t,0,await createImageBitmap(await(await fetch(e.earth)).blob()),!0)}catch(e){console.warn(`flight: ${String(e)}`)}w+=Math.max(0,T()*1e3-50);for(let e of r)e&&(e.at=-1)}let a=!0,o=0,c=T(),u=0,d=()=>{let s=T(),f=Math.min(.1,s-c),p=l(n,o,null).h<.16&&!r[o<n.cross?0:2]&&u<E.upToS;c=s,p&&(u+=f),o+=p?f*E.pace:f,S&&(C??=o);let m=l(n,o,C);t&&i&&M(t,i,m,r,e.w,e.h),a&&(a=!1,v.postMessage(`drawn`)),m.done?v.postMessage(`there`):requestAnimationFrame(d)};d()}v.onmessage=e=>{let t=e.data;t===`ready`?S=!0:N(t)};
//# sourceMappingURL=flight.worker-DR2RuTDg.js.map