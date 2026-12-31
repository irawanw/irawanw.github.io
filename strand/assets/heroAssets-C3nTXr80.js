const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/ez-tree.es-BbZAH77A.js","assets/three.core-CidjuJP3.js","assets/meshopt_simplifier-CLOotXuq.js","assets/meshopt_simplifier-PNivYh_Y.js"])))=>i.map(i=>d[i]);
import{$t as e,Et as t,It as n,Kr as r,St as i,Tr as a,Y as o,fr as s,l as c,lr as l,nr as u,u as d,v as f,wt as p}from"./three.core-CidjuJP3.js";import{n as m,t as h}from"./rng-Edc04m8Q.js";import{t as g}from"./scatter-gOSKQ50c.js";import{n as _}from"./bakeSession-BXPVLDM9.js";import{t as v}from"./tree3d-CAe9rjFV.js";import{t as y}from"./preload-helper-hrUdmeuN.js";import{t as b}from"./hero-Bvhw2BAC.js";import{i as x,n as S,r as C,t as w}from"./oak_ao_1k-DyKAwXio.js";var T=[`grass_ground`,`forest_floor`],E=[`birch`,`pine`,`broadleaf`];async function D(e,t=5e3){let n=performance.now()+t;for(;!e.image;){if(performance.now()>n)throw Error(`ez-tree texture never loaded`);let{promise:e,resolve:t}=Promise.withResolvers();setTimeout(t,16),await e}let r=e.image;typeof r.decode==`function`&&!r.complete&&await r.decode().catch(()=>void 0)}function O(e,t,n,r){let i=1/0,a=1/0,o=1/0,s=-1/0,c=-1/0,l=-1/0,u=0;for(let t=0;t<r;t++){if(n[t]!==1)continue;let r=e[t*3],d=e[t*3+1],f=e[t*3+2];i=Math.min(i,r),a=Math.min(a,d),o=Math.min(o,f),s=Math.max(s,r),c=Math.max(c,d),l=Math.max(l,f),u++}let d=new Float32Array(r);if(u===0)return d;let f=(i+s)/2,p=(a+c)/2,m=(o+l)/2,h=.001;for(let t=0;t<r;t++){if(n[t]!==1)continue;let r=Math.hypot(e[t*3]-f,e[t*3+1]-p,e[t*3+2]-m);r>h&&(h=r)}for(let i=0;i<r;i++){if(n[i]!==1)continue;let r=e[i*3]-f,a=e[i*3+1]-p,o=e[i*3+2]-m,s=Math.max(Math.hypot(r,a,o),1e-4),c=.7/s,l=t[i*3]+r*c,u=t[i*3+1]+a*c,g=t[i*3+2]+o*c,_=Math.max(Math.hypot(l,u,g),1e-6);t[i*3]=l/_,t[i*3+1]=u/_,t[i*3+2]=g/_,d[i]=Math.min(s/h,1)}return d}function k(e,t={}){let n=0,r=0;for(let t of e)n+=t.geo.getAttribute(`position`).count,r+=t.geo.index?t.geo.index.count:0;let i=new Float32Array(n*3),a=new Float32Array(n*3),o=new Float32Array(n*2),s=new Float32Array(n),l=t.bark?new Float32Array(n*3):void 0,u=t.heightM===void 0?void 0:new Float32Array(n),f=new Uint32Array(r),p=0,m=0;for(let{geo:n,part:r}of e){let e=n.getAttribute(`position`),c=n.getAttribute(`normal`),d=n.getAttribute(`uv`),h=e.count;for(let n=0;n<h;n++){let f=p+n;i[f*3]=e.getX(n),i[f*3+1]=e.getY(n),i[f*3+2]=e.getZ(n),c?(a[f*3]=c.getX(n),a[f*3+1]=c.getY(n),a[f*3+2]=c.getZ(n)):a[f*3+1]=1,d&&(o[f*2]=d.getX(n),o[f*2+1]=d.getY(n)),s[f]=r,l&&t.bark&&(l[f*3]=t.bark.r,l[f*3+1]=t.bark.g,l[f*3+2]=t.bark.b),u&&t.heightM!==void 0&&(u[f]=t.heightM)}if(n.index){for(let e=0;e<n.index.count;e++)f[m+e]=p+n.index.getX(e);m+=n.index.count}p+=h}let h=t.crownNormals?O(i,a,s,n):void 0,g=new d;return g.setAttribute(`position`,new c(i,3)),g.setAttribute(`normal`,new c(a,3)),g.setAttribute(`uv`,new c(o,2)),g.setAttribute(`aPart`,new c(s,1)),l&&g.setAttribute(`aBark`,new c(l,3)),u&&g.setAttribute(`aHeight`,new c(u,1)),h&&g.setAttribute(`aDepth`,new c(h,1)),g.setIndex(new c(f,1)),g.computeBoundingBox(),g}var A=[{name:`bush_a`,seed:7,leaves:3,length:[.34,.3,.22,.14],levels:3,leafSize:.17},{name:`bush_b`,seed:23,leaves:3,length:[.42,.26,.2,.13],levels:3,leafSize:.15},{name:`bush_c`,seed:91,leaves:4,length:[.26,.24,.18,.11],levels:3,leafSize:.19}],j=new f(.16,.13,.095);function M(e,t,n){let r=Math.max(e.max.x-e.min.x,e.max.z-e.min.z),i=e.max.y-e.min.y,a=.55*Math.max(r,i),o=(e.min.y+e.max.y)*.5,s=t/n,l=(t+1)/n,u=o-a,f=o+a,p=new Float32Array([-a,u,0,a,u,0,a,f,0,-a,f,0,0,u,-a,0,u,a,0,f,a,0,f,-a]),m=new Float32Array([0,0,1,0,0,1,0,0,1,0,0,1,1,0,0,1,0,0,1,0,0,1,0,0]),h=new Float32Array([l,0,s,0,s,1,l,1,l,0,s,0,s,1,l,1]),g=new d;return g.setAttribute(`position`,new c(p,3)),g.setAttribute(`normal`,new c(m,3)),g.setAttribute(`uv`,new c(h,2)),g.setIndex([0,1,2,0,2,3,4,5,6,4,6,7]),g}var ee=`
attribute float aPart;
varying vec2 vUv;
varying float vLeaf;
void main() {
  vUv = uv;
  vLeaf = aPart;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,te=`
uniform sampler2D uLeaf;
uniform vec3 uBark;
varying vec2 vUv;
varying float vLeaf;
void main() {
  vec4 leaf = texture2D(uLeaf, vUv);
  if (leaf.a < 0.5) discard;
  gl_FragColor = vec4(mix(uBark, leaf.rgb, vLeaf), 1.0);
}`;function ne(t,n){let r=Math.max(t.max.x-t.min.x,t.max.z-t.min.z),i=t.max.y-t.min.y,a=.55*Math.max(r,i),o=(t.min.y+t.max.y)*.5,s=a*6+2,c=n===0?[0,o,-s]:[s,o,0],l=new e(-a,a,a,-a,.01,s*3);return l.position.set(c[0],c[1],c[2]),l.lookAt(0,o,0),l}function N(e,t,a){let c=t.length,l=c*2,u=new r(256*l,256,{type:o,minFilter:i,magFilter:i,depthBuffer:!0});u.texture.name=`bushAtlas`;let d=new s({name:`bush.bake`,vertexShader:ee,fragmentShader:te,uniforms:{uLeaf:{value:a[0]},uBark:{value:j}},side:2}),f=new n(t[0].mesh,d),{scene:p,session:m}=_(e,u,d,f);for(let n=0;n<c;n++){let r=t[n].mesh.boundingBox;d.uniforms.uLeaf.value=a[n]??a[0];for(let i=0;i<2;i++){let a=(n*2+i)*256;m.cell(a,0,256),f.geometry=t[n].mesh,e.render(p,ne(r,i))}}return m.end(),u.texture}function re(e,t,n){e.seed=t.seed,e.bark.type=n.bark.Oak,e.bark.textured=!0,e.bark.flatShading=!1,e.branch.levels=t.levels,e.branch.length={0:t.length[0],1:t.length[1],2:t.length[2],3:t.length[3]},e.branch.radius={0:.028,1:.018,2:.011,3:.007},e.branch.sections={0:3,1:2,2:2,3:1},e.branch.segments={0:4,1:3,2:3,3:2},e.branch.children={0:5,1:4,2:3},e.branch.angle={1:58,2:66,3:72},e.branch.start={1:.06,2:.28,3:.4},e.branch.taper={0:.7,1:.7,2:.7,3:.7},e.branch.twist={0:0,1:0,2:0,3:0},e.branch.gnarliness={0:.12,1:.2,2:.24,3:.24},e.branch.force.strength=.04,e.leaves.type=n.leaf.Ash,e.leaves.billboard=n.bill.Double,e.leaves.count=t.leaves,e.leaves.start=.05,e.leaves.size=t.leafSize,e.leaves.sizeVariance=.5,e.leaves.alphaTest=.5,e.trellis.enabled=!1}function P(e,t,n,r=[]){return{variants:e,leaf:t[0],leafByVariant:t,atlas:n,trisMesh:e.reduce((e,t)=>e+t.trisMesh,0),trisCard:e.length*4,dispose(){for(let t of e)t.mesh.dispose(),t.card.dispose();n.dispose();for(let e of r)e.dispose()}}}async function ie(e){let{Tree:t,BarkType:n,LeafType:r,Billboard:i}=await y(async()=>{let{Tree:e,BarkType:t,LeafType:n,Billboard:r}=await import(`./ez-tree.es-BbZAH77A.js`);return{Tree:e,BarkType:t,LeafType:n,Billboard:r}},__vite__mapDeps([0,1])),a=[],o=null;for(let s of A){let c=new t;re(c.options,s,{bark:n,leaf:r,bill:i}),c.generate();let u=c.branchesMesh.geometry,d=c.leavesMesh.geometry,f=k([{geo:u,part:0},{geo:d,part:1}]);u.dispose(),d.dispose();let p=f.boundingBox,m=(f.index?.count??0)/3;if(a.push({name:s.name,mesh:f,card:M(p,a.length*2,A.length*2),heightM:p.max.y,acrossM:Math.max(p.max.x-p.min.x,p.max.z-p.min.z),trisMesh:m}),!o){let t=c.leavesMesh.material.map;if(!t)throw Error(`ez-tree gave the leaves no alpha texture`);t.colorSpace=l,t.anisotropy=e.capabilities.getMaxAnisotropy(),o=t}}if(!o)throw Error(`ez-tree gave the leaves no alpha texture`);return await D(o),P(a,a.map(()=>o),N(e,a,a.map(()=>o)))}function F(e,t){let n=0,r=0,i=0;for(let a of t)n+=e[a*3],r+=e[a*3+1],i+=e[a*3+2];let a=Math.max(t.length,1);return[n/a,r/a,i/a]}function ae(e,t,n=.001){let r=new Map,i=e=>{let t=[...e].sort((e,t)=>e-t);return[`${t[0]},${t[1]}`,`${t[0]},${t[2]}`,`${t[1]},${t[2]}`]};t.forEach((e,t)=>{for(let n of i(e)){let e=r.get(n);e?e.push(t):r.set(n,[t])}});let a=[],o=new Set;for(let e=0;e<t.length;e++){if(o.has(e))continue;let n=t[e],s=-1;for(let a of i(n)){for(let i of r.get(a)??[]){if(i===e||o.has(i))continue;let r=t[i];if(n.filter(e=>r.includes(e)).length===2&&new Set([...n,...r]).size===4){s=i;break}}if(s>=0)break}let c=s>=0?[e,s]:[e];s>=0&&o.add(s),o.add(e),a.push({tris:c,verts:[...new Set(c.flatMap(e=>t[e]))]})}let s=[];for(let r of a){let[i,a,o]=F(e,r.verts),c;for(let e of s)if(Math.abs(e.cx-i)<=n&&Math.abs(e.cy-a)<=n&&Math.abs(e.cz-o)<=n){c=e;break}c||(c={cx:i,cy:a,cz:o,tris:[]},s.push(c)),c.tris.push(...r.tris.map(e=>t[e]))}return s}function oe(e,t,n){let r=e.getIndex(),i=e.getAttribute(`position`).array,a=e.getAttribute(`aPart`).array,o=r.count/3,s=[],c=[],l=[];for(let e=0;e<o;e++){let t=[r.getX(e*3),r.getX(e*3+1),r.getX(e*3+2)],n=Math.max(a[t[0]],a[t[1]],a[t[2]]);n>1.5?c.push(t):n>.5?l.push(t):s.push(t)}let u=ae(i,l),d=u.length,f=h(`treeRank`),p=u.map((e,r)=>({i:r,r:m(t,f,n,r)}));p.sort((e,t)=>e.r-t.r);let g=Math.max(d,1),_=i.length/3,v=new Float32Array(_),y=new Float32Array(_*3),b=new Uint32Array(d+1),x=new Uint32Array(r.count),S=(e,t)=>{let n=t;for(let t of e)x[n++]=t[0],x[n++]=t[1],x[n++]=t[2];return n},C=S(s,0);C=S(c,C);let w=C;b[0]=w;for(let e=0;e<d;e++){let t=u[p[e].i],n=e/g;for(let e of t.tris.flat())v[e]=n,y[e*3]=t.cx,y[e*3+1]=t.cy,y[e*3+2]=t.cz;C=S(t.tris,C),b[e+1]=C}return{index:x,aRank:v,aLeafC:y,barkIndexCount:w,markIndexCount:c.length*3,leafIndexCount:C-w,leafCount:d,leafQuadCount:l.length/2,leafPrefix:b}}function I(e,t){let n=Math.min(e.leafCount,Math.max(0,Math.round(t*e.leafCount)));return e.leafPrefix[n]}function se(e,t,n){return t*3+e.markIndexCount+(I(e,n)-e.barkIndexCount)}function ce(e,t,n,r){let i=new Uint32Array(e.length),a=0;for(let o=0;o+2<e.length;o+=3){let s=e[o],c=e[o+1],l=e[o+2],u=t[s*n],d=t[s*n+1],f=t[s*n+2],p=t[c*n],m=t[c*n+1],h=t[c*n+2],g=t[l*n],_=t[l*n+1],v=t[l*n+2],y=p-u,b=m-d,x=h-f,S=g-u,C=_-d,w=v-f,T=b*w-x*C,E=x*S-y*w,D=y*C-b*S,O=Math.max(Math.hypot(y,b,x),Math.hypot(S,C,w),Math.hypot(p-g,m-_,h-v));O<=0||1*Math.hypot(T,E,D)/O<r||(i[a++]=s,i[a++]=c,i[a++]=l)}return i.subarray(0,a)}function L(e,t,n){let r=oe(e,t,n);return e.setIndex(new c(r.index,1)),e.setAttribute(`aRank`,new c(r.aRank,1)),e.setAttribute(`aLeafC`,new c(r.aLeafC,3)),r}function le(e,t,n,r,i,a,o,s=!1){let l=t.barkIndexCount-t.markIndexCount,u=new Uint32Array(t.index.subarray(0,l)),f=e.getAttribute(`position`).array,p=u;if(n.supported&&u.length>0){let[e]=n.simplify(u,f,3,Math.max(3,Math.round(l/3*i)*3),a);e.length>=3&&(p=ce(e,f,3,o))}let m=new d;for(let t of[`position`,`normal`,`uv`,`aPart`,`aBark`,`aHeight`,`aDepth`,`aRank`,`aLeafC`]){let n=e.getAttribute(t);n&&m.setAttribute(t,n)}return m.setIndex(new c(ue(t,p,r,s),1)),e.boundingBox&&(m.boundingBox=e.boundingBox),e.boundingSphere&&(m.boundingSphere=e.boundingSphere),{geo:m,farBarkTris:p.length/3}}function ue(e,t,n,r=!1){let i=I(e,n),a=e.barkIndexCount-e.markIndexCount,o=new Uint32Array(t.length+e.markIndexCount+(i-e.barkIndexCount)),s=0;for(let e of t)o[s++]=e;if(r){for(let t=e.barkIndexCount;t<i;t++)o[s++]=e.index[t];for(let t=a;t<e.barkIndexCount;t++)o[s++]=e.index[t];return o}for(let t=a;t<e.barkIndexCount;t++)o[s++]=e.index[t];for(let t=e.barkIndexCount;t<i;t++)o[s++]=e.index[t];return o}var R=new Float32Array(256).map((e,t)=>{let n=t/255;return n<=.04045?n/12.92:((n+.055)/1.055)**2.4});function z(e){let n=e.image,r=document.createElement(`canvas`);r.width=n.width,r.height=n.height;let i=r.getContext(`2d`,{willReadFrequently:!0});if(!i)throw Error(`${e.name}: 2d context unavailable`);i.drawImage(n,0,0);let a=i.getImageData(0,0,r.width,r.height).data,o=0,s=0,c=0,l=0;for(let e=0;e<a.length;e+=4){let t=a[e+3]/255;if(t<.5)continue;let n=1/Math.max(t,.1);o+=R[a[e]]*n,s+=R[a[e+1]]*n,c+=R[a[e+2]]*n,l++}return l===0?new f(0,0,0):new f().setRGB(o/l,s/l,c/l,t)}async function B(e){let{MeshoptSimplifier:t}=await y(async()=>{let{MeshoptSimplifier:e}=await import(`./meshopt_simplifier-CLOotXuq.js`);return{MeshoptSimplifier:e}},__vite__mapDeps([2,3]));await t.ready;for(let n of e){let e=n.tree3d;if(!e)continue;let r=le(n.mesh,e.ranked,t,v.capMid,v.barkTargetFrac,v.barkErrorM,v.barkSliverM,(new URLSearchParams(location.search).get(`t3hide`)??``).includes(`mark`));e.farMesh=r.geo,e.farBarkTris=r.farBarkTris}}function V(e){let t=Math.max(e.max.x-e.min.x,e.max.z-e.min.z),n=e.max.y-e.min.y;return{half:.55*Math.max(t,n),cy:(e.min.y+e.max.y)*.5}}function H(e){let{half:t,cy:n}=V(e),r=n-t,i=n+t,a=new Float32Array([-t,r,0,t,r,0,t,i,0,-t,i,0]),o=new Float32Array([0,0,1,0,0,1,0,0,1,0,0,1]),s=new Float32Array([0,0,1,0,1,1,0,1]),l=new d;l.setAttribute(`position`,new c(a,3)),l.setAttribute(`normal`,new c(o,3)),l.setAttribute(`uv`,new c(s,2));let u=new Float32Array(4).fill(e.max.y);return l.setAttribute(`aHeight`,new c(u,1)),l.setIndex([0,1,2,0,2,3]),l}var de=`
attribute float aPart;
attribute vec3 aBark;
varying vec2 vUv;
varying float vLeaf;
varying vec3 vBark;
void main() {
  vUv = uv;
  vLeaf = aPart;
  vBark = aBark;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`,fe=`
uniform sampler2D uLeaf;
varying vec2 vUv;
varying float vLeaf;
varying vec3 vBark;
void main() {
  vec4 leaf = texture2D(uLeaf, vUv);
  // Leaves only: a twig samples the leaf texture at bark coordinates, where the
  // map is mostly transparent, and cutting there erases the trunk (bush.frag's
  // runtime rule, applied to the bake as well or the picture has no trunk in it).
  if (vLeaf > 0.5 && leaf.a < 0.5) discard;
  gl_FragColor = vec4(mix(vBark, leaf.rgb, vLeaf), 1.0);
}`;function U(t,n){let{half:r,cy:i}=V(t),a=n*Math.PI*2/8,o=r*6+2,s=new e(-r,r,r,-r,.01,o*3);return s.position.set(Math.sin(a)*o,i,Math.cos(a)*o),s.lookAt(0,i,0),s}function pe(e,t,a){let c=t.length,l=new r(3072,384*c,{type:o,minFilter:p,magFilter:i,depthBuffer:!0});l.texture.name=`treeAtlas`,l.texture.generateMipmaps=!1;let u=new s({name:`tree.impostorBake`,vertexShader:de,fragmentShader:fe,uniforms:{uLeaf:{value:a[t[0].species]}},side:2}),d=new n(t[0].mesh,u),{scene:f,session:m}=_(e,l,u,d);for(let n=0;n<c;n++){u.uniforms.uLeaf.value=a[t[n].species];let r=t[n].mesh.boundingBox;for(let i=0;i<8;i++){let a=i*384,o=n*384;m.cell(a,o,384),d.geometry=t[n].mesh,e.render(f,U(r,i))}}return d.geometry=t[0].mesh,d.visible=!1,l.texture.generateMipmaps=!0,m.fullViewport(3072,384*c),e.render(f,U(t[0].mesh.boundingBox,0)),m.end(),l.texture}var me={birch:`Ash`,pine:`Pine`,broadleaf:`Oak`},W=[{name:`birch_a`,species:`birch`,seed:11,length:[4.2,2.4,1.4,.9],radius:[.115,.075,.045,.024],children:[5,4,3],angle:[40,55,66],start:[.3,.55,.75],leaves:6,leafSize:.5,bark:[.23,.2,.16]},{name:`birch_b`,species:`birch`,seed:47,length:[3.6,2.2,1.3,.8],radius:[.13,.085,.05,.026],children:[4,4,3],angle:[44,58,68],start:[.26,.52,.72],leaves:7,leafSize:.55,bark:[.2,.17,.135]},{name:`pine_a`,species:`pine`,seed:19,length:[7.5,3.2,1.9,1.1],radius:[.22,.14,.085,.045],children:[5,4,3],angle:[68,72,76],start:[.1,.3,.52],leaves:6,leafSize:.85,bark:[.085,.06,.045]},{name:`pine_b`,species:`pine`,seed:83,length:[8.5,3.6,2.1,1.2],radius:[.26,.16,.095,.05],children:[4,4,3],angle:[64,70,75],start:[.12,.34,.56],leaves:6,leafSize:.95,bark:[.075,.052,.04]},{name:`broadleaf_a`,species:`broadleaf`,seed:29,length:[2.6,4.6,2.6,1.3],radius:[.2,.13,.08,.042],children:[5,4,3],angle:[55,66,74],start:[.14,.36,.56],leaves:7,leafSize:.7,bark:[.13,.1,.078]},{name:`broadleaf_b`,species:`broadleaf`,seed:61,length:[2.4,4.2,2.4,1.2],radius:[.22,.145,.09,.046],children:[5,4,3],angle:[58,68,76],start:[.12,.34,.54],leaves:7,leafSize:.75,bark:[.14,.11,.085]}];function G(e,t,n,r,i){e.seed=t.seed,e.bark.type=t.species===`birch`?n.Birch:t.species===`pine`?n.Pine:n.Oak,e.bark.textured=!0,e.bark.flatShading=!1,e.branch.levels=3,e.branch.length={0:t.length[0],1:t.length[1],2:t.length[2],3:t.length[3]},e.branch.radius={0:t.radius[0],1:t.radius[1],2:t.radius[2],3:t.radius[3]},e.branch.sections={0:5,1:4,2:2,3:1},e.branch.segments={0:6,1:5,2:4,3:3},e.branch.children={0:t.children[0],1:t.children[1],2:t.children[2]},e.branch.angle={1:t.angle[0],2:t.angle[1],3:t.angle[2]},e.branch.start={1:t.start[0],2:t.start[1],3:t.start[2]},e.branch.taper={0:.72,1:.7,2:.7,3:.7},e.branch.twist={0:0,1:0,2:0,3:0},e.branch.gnarliness={0:.06,1:.16,2:.22,3:.24},e.branch.force.strength=.02,e.leaves.type=r[me[t.species]],e.leaves.billboard=i.Double,e.leaves.count=t.leaves,e.leaves.start=.05,e.leaves.size=t.leafSize,e.leaves.sizeVariance=.4,e.leaves.alphaTest=.5,e.trellis.enabled=!1}function he(e,t){for(let[n,r]of t){let t=r.getAttribute(`position`);for(let r=0;r<t.count*3;r++)if(!Number.isFinite(t.array[r]))throw Error(`tree ${e}: ez-tree produced NaN in its ${n} geometry (a preset it cannot build - see applyPreset)`)}}function K(){let e=new d;return e.setAttribute(`position`,new c(new Float32Array(12),3)),e.setAttribute(`normal`,new c(new Float32Array([0,1,0,0,1,0,0,1,0,0,1,0]),3)),e.setAttribute(`uv`,new c(new Float32Array([-1,-1,1,-1,1,1,-1,1]),2)),e.setIndex([0,1,2,0,2,3]),e}function ge(e,t){if(t===1)return;let n=e.image;if(!n||!n.width||!n.height)throw Error(`${e.name}: no decoded pixels to brighten`);let r=n.width,i=n.height,a=document.createElement(`canvas`);a.width=r,a.height=i;let o=a.getContext(`2d`,{willReadFrequently:!0});if(!o)throw Error(`${e.name}: 2d context unavailable`);o.drawImage(n,0,0);let s=o.getImageData(0,0,r,i),c=s.data;for(let e=0;e<c.length;e+=4)c[e]=Math.min(255,(c[e]??0)*t),c[e+1]=Math.min(255,(c[e+1]??0)*t),c[e+2]=Math.min(255,(c[e+2]??0)*t);o.putImageData(s,0,0),e.image=a,e.needsUpdate=!0}function q(e,t,n,r,i){e.computeBoundingBox();let a=e.boundingBox,o=e.getAttribute(`aHeight`);for(let e=0;e<o.count;e++)o.setX(e,a.max.y);let s=r?L(e,r.seed,r.variantIndex):void 0;return{name:t,...i===void 0?{}:{id:i},species:n,mesh:e,billboard:H(a),heightM:a.max.y,acrossM:Math.max(a.max.x-a.min.x,a.max.z-a.min.z),trisMesh:(e.index?.count??0)/3,leafMean:new f(0,0,0),...s?{tree3d:{ranked:s,farMesh:e,farBarkTris:0}}:{}}}function _e(e,t,n,r,i){let a=new e;G(a.options,t,n.bark,n.leaf,n.bill),a.generate();let o=a.branchesMesh.geometry,s=a.leavesMesh.geometry;he(t.name,[[`branches`,o],[`leaves`,s]]);let c=k([{geo:o,part:0},{geo:s,part:1},{geo:r,part:2}],{bark:new f(t.bark[0]*g.treeBarkGain,t.bark[1]*g.treeBarkGain,t.bark[2]*g.treeBarkGain),heightM:0,crownNormals:!0});return o.dispose(),s.dispose(),{variant:q(c,t.name,t.species,i),leafMat:a.leavesMesh.material}}async function ve(e,t,n){let{Tree:r,BarkType:i,LeafType:a,Billboard:o}=await y(async()=>{let{Tree:e,BarkType:t,LeafType:n,Billboard:r}=await import(`./ez-tree.es-BbZAH77A.js`);return{Tree:e,BarkType:t,LeafType:n,Billboard:r}},__vite__mapDeps([0,1])),s={bark:i,leaf:a,bill:o},c=[],u={},d=0,f=K();for(let[i,a]of W.entries()){let o=_e(r,a,s,f,n?{seed:t,variantIndex:i}:null);if(d+=o.variant.trisMesh,c.push(o.variant),!u[a.species]){let t=o.leafMat.map;if(!t)throw Error(`ez-tree gave ${a.species} leaves no alpha texture`);t.colorSpace=l,t.anisotropy=e.capabilities.getMaxAnisotropy(),t.name=`leaf_${a.species}`,u[a.species]=t}}f.dispose();let p={};for(let e of E){let t=u[e];if(!t)throw Error(`ez-tree gave ${e} leaves no alpha texture`);p[e]=t}await Promise.all(E.map(e=>D(p[e])));for(let e of E)ge(p[e],g.treeSpecies[e].leafGain);return{variants:c,leafTextures:p,trisMesh:d}}async function ye(e,t=7,n=!1){let{variants:r,leafTextures:i,trisMesh:a}=await ve(e,t,n);if(n){for(let e of r)e.leafMean=z(i[e.species]);await B(r)}let o=n?null:pe(e,r,i);return{species:be,variants:r,leaves:{...i},atlas:o,views:8,cellPx:384,trisMesh:a,dispose(){for(let e of r)e.mesh.dispose(),e.billboard.dispose(),e.tree3d?.farMesh.dispose();for(let e of Object.values(i))e.dispose();o?.dispose()}}}var be=E;function J(e,t,n,r,i,a){let o=JSON.parse(e),s=(e,t)=>e[t]??0,c=(e,t)=>[s(e,`0`)*t,s(e,`1`)*t,s(e,`2`)*t,s(e,`3`)*t],l=e=>[s(e,`0`),s(e,`1`),s(e,`2`)],u=e=>[s(e,`1`),s(e,`2`),s(e,`3`)];return{name:t,seed:o.seed,species:n,length:c(o.branch.length,r),radius:[s(o.branch.radius,`0`)*i,s(o.branch.radius,`1`),s(o.branch.radius,`2`),s(o.branch.radius,`3`)],children:l(o.branch.children),angle:u(o.branch.angle),start:u(o.branch.start),leaves:o.leaves.count,leafSize:o.leaves.size*r*.5,bark:a}}var xe=`{
  "seed": 35729,
  "type": "deciduous",
  "bark": {
    "type": "oak",
    "tint": 16774097,
    "flatShading": false,
    "textured": true,
    "textureScale": {
      "x": 1,
      "y": 10
    }
  },
  "branch": {
    "levels": 3,
    "angle": {
      "1": 54,
      "2": 58,
      "3": 32
    },
    "children": {
      "0": 6,
      "1": 4,
      "2": 3
    },
    "force": {
      "direction": {
        "x": 0,
        "y": 1,
        "z": 0
      },
      "strength": -0.01
    },
    "gnarliness": {
      "0": 0,
      "1": -0.1,
      "2": -0.15,
      "3": 0.09
    },
    "length": {
      "0": 37.24,
      "1": 11.08,
      "2": 12.39,
      "3": 7.16
    },
    "radius": {
      "0": 1.41,
      "1": 0.9,
      "2": 0.69,
      "3": 1.19
    },
    "sections": {
      "0": 8,
      "1": 6,
      "2": 3,
      "3": 1
    },
    "segments": {
      "0": 7,
      "1": 5,
      "2": 3,
      "3": 3
    },
    "start": {
      "1": 0.49,
      "2": 0.06,
      "3": 0.12
    },
    "taper": {
      "0": 0.73,
      "1": 0.42,
      "2": 0.69,
      "3": 0.75
    },
    "twist": {
      "0": -0.23,
      "1": 0.42,
      "2": 0,
      "3": 0
    }
  },
  "leaves": {
    "type": "oak",
    "billboard": "double",
    "angle": 42,
    "count": 18,
    "start": 0.16,
    "size": 2.5,
    "sizeVariance": 0.7,
    "tint": 14013901,
    "alphaTest": 0.5
  },
  "trellis": {
    "enabled": false
  }
}
`,Se=`{
  "seed": 31343,
  "type": "evergreen",
  "bark": {
    "type": "oak",
    "tint": 13552830,
    "flatShading": false,
    "textured": true,
    "textureScale": {
      "x": 0.5,
      "y": 5
    }
  },
  "branch": {
    "levels": 3,
    "angle": {
      "1": 66.52173913043478,
      "2": 52.82608695652174,
      "3": 0
    },
    "children": {
      "0": 13,
      "1": 4,
      "2": 4
    },
    "force": {
      "direction": {
        "x": 0,
        "y": 1,
        "z": 0
      },
      "strength": -0.007
    },
    "gnarliness": {
      "0": 0.05434782608695654,
      "1": 0.06521739130434778,
      "2": 0.05,
      "3": 0.09
    },
    "length": {
      "0": 10.958695652173914,
      "1": 21.81739130434783,
      "2": 13.130434782608695,
      "3": 5.529347826086957
    },
    "radius": {
      "0": 0.5793478260869566,
      "1": 0.9521739130434783,
      "2": 0.6858695652173914,
      "3": 0.7391304347826086
    },
    "sections": {
      "0": 4,
      "1": 3,
      "2": 3,
      "3": 10
    },
    "segments": {
      "0": 3,
      "1": 3,
      "2": 3,
      "3": 3
    },
    "start": {
      "1": 0.14130434782608695,
      "2": 0.29347826086956524,
      "3": 0
    },
    "taper": {
      "0": 0.7,
      "1": 0.7,
      "2": 0.7,
      "3": 0.7
    },
    "twist": {
      "0": 0.3,
      "1": -0.03260869565217389,
      "2": 0,
      "3": 0
    }
  },
  "leaves": {
    "type": "pine",
    "billboard": "double",
    "angle": 54,
    "count": 3,
    "start": 0.15217391304347827,
    "size": 3.0434782608695654,
    "sizeVariance": 0.45652173913043476,
    "tint": 10339327,
    "alphaTest": 0.5
  },
  "trellis": {
    "enabled": false
  }
}`;function Ce(e){let t=e.getAttribute(`position`),n=e.getAttribute(`aPart`),r=e.getIndex(),i=new Float32Array(t.count*3);for(let e=0;e<r.count;e+=3){let a=r.getX(e),o=r.getX(e+1),s=r.getX(e+2);if(n.getX(a)<=.5)continue;let c=(t.getX(a)+t.getX(o)+t.getX(s))/3,l=(t.getY(a)+t.getY(o)+t.getY(s))/3,u=(t.getZ(a)+t.getZ(o)+t.getZ(s))/3;for(let e of[a,o,s])i[e*3]=c,i[e*3+1]=l,i[e*3+2]=u}e.setAttribute(`aHeroC`,new c(i,3))}function Y(e,t,n){let r=new a().load(e);return r.wrapS=u,r.wrapT=u,t&&(r.colorSpace=l),r.anisotropy=n.capabilities.getMaxAnisotropy(),r}function X(e,t,n){return e.leaf.colorSpace=l,e.leaf.anisotropy=t.capabilities.getMaxAnisotropy(),e.leaf.name=n,e}function Z(e,t,n){let r=e.getIndex(),i=e.getAttribute(`position`).array,a=[];for(let e=0;e<r.count;e+=3){let o=r.getX(e)*3,s=r.getX(e+1)*3,c=r.getX(e+2)*3,l=Math.hypot(i[o]-i[s],i[o+1]-i[s+1],i[o+2]-i[s+2]),u=Math.hypot(i[s]-i[c],i[s+1]-i[c+1],i[s+2]-i[c+2]),d=Math.hypot(i[c]-i[o],i[c+1]-i[o+1],i[c+2]-i[o+2]),f=Math.max(l,u,d);if(f<=t){a.push(r.getX(e),r.getX(e+1),r.getX(e+2));continue}let p=i[s]-i[o],m=i[s+1]-i[o+1],h=i[s+2]-i[o+2],g=i[c]-i[o],_=i[c+1]-i[o+1],v=i[c+2]-i[o+2],y=m*v-h*_,b=h*g-p*v,x=p*_-m*g;Math.hypot(y,b,x)/f>=n&&a.push(r.getX(e),r.getX(e+1),r.getX(e+2))}e.setIndex(a)}var Q={name:`hero_oak`,raw:xe,leafMul:3,sections:9};function $(e,t,n){let r=W.find(e=>e.species===`broadleaf`).bark,i=J(n.raw,n.name,E[2],b.treeShape.lengthScale,b.treeShape.radiusScale,r);n.leafMul&&(i.leaves=Math.round(i.leaves*n.leafMul));let a=new e;if(G(a.options,i,t.bark,t.leaf,t.bill),n.sections){let e=n.sections;for(let t of[0,1,2,3]){let n=typeof e==`number`?t<2?e:0:e[t];n&&(a.options.branch.sections[t]=n,a.options.branch.segments[t]=n)}}if(n.gnarl){let[e,t,r,i]=n.gnarl;a.options.branch.gnarliness={0:e,1:t,2:r,3:i}}a.generate();let o=K(),s=k([{geo:a.branchesMesh.geometry,part:0},{geo:a.leavesMesh.geometry,part:1},{geo:o,part:2}],{bark:new f(r[0],r[1],r[2]),heightM:0,crownNormals:!0});o.dispose();let c=s.boundingBox,l=s.getAttribute(`aHeight`);for(let e=0;e<l.count;e++)l.setX(e,c.max.y);return L(s,7,0),Z(s,.15,.006),{geo:s,leaf:a.leavesMesh.material.map,heightM:c.max.y,barkType:a.options.bark.type}}function we(e,t,n){let r=J(Se,`hero_bush`,E[0],b.bushShape.lengthScale,b.bushShape.radiusScale,[j.r,j.g,j.b]),i=new e;G(i.options,r,t.bark,t.leaf,t.bill),i.options.bark.type=n,i.options.type=`evergreen`,i.generate();let a=k([{geo:i.branchesMesh.geometry,part:0},{geo:i.leavesMesh.geometry,part:1}],{bark:j.clone(),heightM:0});return Ce(a),Z(a,.06,.004),{geo:a,leaf:i.leavesMesh.material.map,heightM:a.boundingBox.max.y,barkType:n}}async function Te(e,t=Q){let{Tree:n,BarkType:r,LeafType:i,Billboard:a}=await y(async()=>{let{Tree:e,BarkType:t,LeafType:n,Billboard:r}=await import(`./ez-tree.es-BbZAH77A.js`);return{Tree:e,BarkType:t,LeafType:n,Billboard:r}},__vite__mapDeps([0,1])),o={bark:r,leaf:i,bill:a},s=X($(n,o,t),e,`hero_leaf_oak`),c=X(we(n,o,s.barkType),e,`hero_leaf_ash`),l={color:Y(x,!0,e),normal:Y(C,!1,e),rough:Y(S,!1,e),ao:Y(w,!1,e)},u=((s.geo.index?.count??0)+(c.geo.index?.count??0))/3;return{treeGeo:s.geo,treeLeaf:s.leaf,treeHeightM:s.heightM,bushGeo:c.geo,bushLeaf:c.leaf,bushHeightM:c.heightM,bark:l,tris:u,dispose(){s.geo.dispose(),c.geo.dispose(),s.leaf.dispose(),c.leaf.dispose();for(let e of Object.values(l))e.dispose()}}}export{E as _,K as a,se as c,N as d,M as f,D as g,k as h,ye as i,I as l,P as m,Te as n,B as o,ie as p,q as r,z as s,Q as t,j as u,T as v};
//# sourceMappingURL=heroAssets-C3nTXr80.js.map