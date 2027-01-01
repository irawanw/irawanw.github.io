import{At as e,Ft as t,Gt as n,I as r,It as i,J as a,Nt as o,Ot as s,P as c,Pt as l,Q as u,Qt as d,R as f,St as p,T as m,U as h,V as g,Vt as _,Xt as v,Zt as y,_t as b,ct as ee,en as te,g as x,h as S,lt as C,o as w,s as T,st as E,t as D,tn as ne,tt as re,u as ie,x as ae}from"./sceneUniform-GJpdmNwd.js";import{t as O}from"./pageSearch-CjioHqtT.js";import{m as k}from"./materials-DMiwC8WC.js";import{r as A,t as oe}from"./groundNoiseWgsl-CvOAUpfw.js";import{A as j,T as se,l as M}from"./realism-C5QEfs-1.js";import{D as ce,Hr as N,O as P,Pt as le,Qn as ue,St as F,Ur as I,Vr as L,hn as R,nr as de,qn as fe,wt as pe}from"./three.core-CidjuJP3.js";import{r as me,t as he}from"./demMap-BRCY4RhA.js";import{t as z}from"./uniforms-CE6qfLhw.js";import{n as ge}from"./hashNoise-DgKeCDuv.js";import{u as _e}from"./macroTexture-CYKKERLP.js";import{t as ve}from"./farShadeMap-B2vHSvnx.js";var ye={n:2048,cellM:15.625},be=[0,0,0,0,1,1,1,0,0,0,1,1,1,0,1],xe=[0,1,.25,0,.03,.03,0,0,0,.1,0,0,0,0,0],Se=[0,0,0,0,1,0,0,0,0,0,0,0,0,0,0],B=[0,0,0,0,-1,.5,.5,0,0,0,1,.83,.67,.1,.72],Ce=[0,0,0,0,0,0,1,0,0,0,1,1,1,0,1],we=[0,.4,1,1,0,0,0,0,0,0,0,0,0,1,0],Te=[0,0,0,0,0,0,0,0,0,0,0,0,0,0,1],Ee=[0,0,0,0,0,0,.8,0,0,0,0,.3,.62,0,0],V={m:46,raggedM:34,isleM:330,cellM:74,filmM:260,fieldM:290},De=.72;function H(e,t,n,r){let i=e/n,a=t/n,o=Math.floor(i),s=Math.floor(a),c=k(0,1,i-o),l=k(0,1,a-s),u=(e,t)=>ge(e,t,r);return(u(o,s)*(1-c)+u(o+1,s)*c)*(1-l)+(u(o,s+1)*(1-c)+u(o+1,s+1)*c)*l}function Oe(e,t,n,r,i=-1){let a=ye.n,o=n-.5,s=r-.5,c=Math.floor(o),l=Math.floor(s),u=o-c,d=s-l;if(c<0||l<0||c>=a-1||l>=a-1)return i;let f=l*a+c,p=e[f],m=e[f+1],h=e[f+a],g=e[f+a+1];return p*m*h*g===0?i:p===m&&p===h&&p===g?t[p]:(t[p]*(1-u)+t[m]*u)*(1-d)+(t[h]*(1-u)+t[g]*u)*d}function ke(e,t,n){let{n:r,cellM:i}=ye,a=e.cover,o=e=>(e-t)/i+r/2,s=e=>(e-n)/i+r/2,c=(e,t,n)=>Oe(a,e,o(t),s(n),0),l=(e,t,n,r)=>(c(e,t-r,n-.6*r)+c(e,t+.6*r,n-r)+c(e,t+r,n+.6*r)+c(e,t-.6*r,n+r))/4,u=(e,t)=>{let n=e+(H(e,t,61,5)-.5)*2*V.raggedM,r=t+(H(e,t,61,6)-.5)*2*V.raggedM,i=(c(Ce,n,r)+l(Ce,n,r,V.m)*2)/3;if(i<.05)return 0;if(c(Te,e,t)>0)return i;let a=Math.max(l(we,e,t,V.isleM),.75*l(we,e,t,V.isleM*2)),o=(c(Ee,n,r)+2*l(Ee,n,r,V.filmM))/3,s=Math.max(.2*a,.56*o);if(s<=0)return i;let u=H(e,t*1.7,V.cellM,7)*.55+H(e,t*1.4,V.cellM/3.4,8)*.3+H(e,t*1.3,V.fieldM,9)*.34-.095;return i*(1-De*k(.58-s,.94-s,u))};return{bandScale:e.bandScale,clearAt:a?(e,t)=>{let n=c(be,e,t);return c(Se,e,t)>0?n:c(Ce,e,t)>0||n===0?u(e,t):n}:()=>0,fieldsAt:a?(e,t)=>Oe(a,Se,o(e),s(t),0):()=>0,paintAt:a?(e,t)=>{if(c(Se,e,t)>0)return c(B,e,t);let n=u(e,t),r=c(B,e,t);if(n<=0)return Math.min(r,.1);let i=Math.max(r,l(B,e,t,V.m),.5),a=c(B,e,t)<.2?Math.max(0,r):.13;return a+(i-a)*n**1.5}:()=>0,treesAt:a?(e,t)=>Oe(a,xe,o(e),s(t)):()=>-1}}var U={n:3072,cellM:15.625/3},Ae=.09,je=384;U.n/je,je*U.cellM;function W(e,t){let n=t/2,r=new Uint8Array(n*n);for(let i=0;i<n;i++)for(let a=0;a<n;a++){let o=i*2*t+a*2;r[i*n+a]=e[o]+e[o+1]+e[o+t]+e[o+t+1]+2>>2}return r}function Me(e,t,n,r){let i=Math.floor(n),a=Math.floor(r);if(i<1||a<1||i>=t-1||a>=t-1)return 0;let o=n-i,s=r-a,c=.5*(1-o)*(1-o),l=.5*o*o,u=1-c-l,d=a*t+i,f=t=>e[t-1]*c+e[t]*u+e[t+1]*l,p=.5*(1-s)*(1-s),m=.5*s*s;return(f(d-t)*p+f(d)*(1-p-m)+f(d+t)*m)*Ae}function Ne(e){let{n:t,cellM:n}=U,r=Pe(e,0,0),i=W(W(W(e,t),t/2),t/4),a=8*n;return(e,n)=>r(e,n)-Me(i,t/8,e/a+t/16,n/a+t/16)}function Pe(e,t,n){let{n:r,cellM:i}=U,a=W(e,r);return(o,s,c=!1)=>c?Me(a,r/2,(o-t)/(2*i)+r/4,(s-n)/(2*i)+r/4):Me(e,r,(o-t)/i+r/2,(s-n)/i+r/2)}var Fe={n:1024,cellM:15.625,zoom:12},Ie={n:1024,cellM:62.5,zoom:10},G=500,Le={fineM:2e3,fineFromM:1300,wideM:8e3,wideFromM:5e3},Re=(e,t)=>Math.hypot(e.cx-t.cx,e.cz-t.cz)<24e3;function ze(e,t,n,r){let i=r?Le.wideM:Le.fineM,a=r?Le.wideFromM:Le.fineFromM;return Math.max(Math.abs(t-e.cx),Math.abs(n-e.cz))<=a?e:{cx:Math.round(t/i)*i,cz:Math.round(n/i)*i}}var Be=.14,Ve={fromM:.9,perM:.12,most:.3},He={...me,levels:1,cutLevels:[0,0,0]},K={paint:.13,fromM:0,fullM:.9,scrub:.3,forest:.6};function Ue(e,{rills:t,picture:n},r,i,a){return!r||!t?e:{...e,rills:{cells:t,picture:n,cx:i,cz:a},paintAt:(t,n)=>{let o=e.paintAt(t,n);if(o<0||o>=K.paint)return o;let s=k(K.scrub,K.forest,e.treesAt(t,n));return Math.max(o,K.paint*(1-s)*k(K.fromM,K.fullM,-r(t-i,n-a)))},treesAt:(t,n)=>{let o=e.treesAt(t,n),s=o<0||o>.3?0:r(t-i,n-a);return s<Ve.fromM?o:Math.max(o,(1-e.clearAt(t,n))*Math.min(Ve.most,(s-Ve.fromM)*Ve.perM))}}}function We(e){let t=he(e.fine),n=e.land.rills?Pe(e.land.rills,0,0):null,r=e.land.rills?Ne(e.land.rills):null,i=e.wide?he(e.wide,He):null,{cx:a,cz:o}=e.at,s=e.wideAt,c=Ue(ke(e.land,a,o),e.land,r,a,o),l=n&&r?{...t,sampleM:(e,r,i)=>t.sampleM(e,r,i)-n(e,r,i===2),drainageAt:(e,n)=>Math.min(1,t.drainageAt(e,n)+Math.max(0,r(e,n))*Be)}:t,u=(e,t)=>{let n=l.halfM-Math.max(Math.abs(e-a),Math.abs(t-o));return n>=G?1:n<=0?0:k(0,G,n)};return i?{...l,at:e.at,land:c,sampleM:(e,t,n)=>{let r=u(e,t);if(r>=1)return l.sampleM(e-a,t-o,n);let c=i.sampleM(e-s.cx,t-s.cz,n);return r<=0?c:c*(1-r)+l.sampleM(e-a,t-o,n)*r},depthM:(e,t)=>u(e,t)>.5?l.depthM(e-a,t-o):i.depthM(e-s.cx,t-s.cz),outsideM:()=>0,weight:()=>1,drainageAt:(e,t)=>{let n=u(e,t);return n<=0?0:n*l.drainageAt(e-a,t-o)},gullyAt:(e,t)=>{let n=u(e,t);return n<=0?0:n*l.gullyAt(e-a,t-o)}}:{...l,at:e.at,land:c,sampleM:(e,t,n)=>l.sampleM(e-a,t-o,n),depthM:(e,t)=>l.depthM(e-a,t-o),outsideM:(e,t)=>l.outsideM(e-a,t-o),weight:(e,t,n)=>l.weight(e-a,t-o,n),drainageAt:(e,t)=>l.drainageAt(e-a,t-o),gullyAt:(e,t)=>l.gullyAt(e-a,t-o)}}function Ge(e,t,n,r){let i=(e,i,a)=>t-e>=-a&&t+r-e<=a&&n-i>=-a&&n+r-i<=a;return i(e.cx,e.cz,Fe.n*Fe.cellM/2-G)&&(!e.cut||i(e.cut.x,e.cut.z,e.cut.half-G))}var Ke=new P(new Uint8Array([255]),1,1,ue);Ke.needsUpdate=!0;var qe=_(Ke),Je=D(0),Ye=D(new L),Xe=D(1),Ze={minXZ:new L,sizeXZ:1,set(e,t,n){qe.value=e,this.minXZ.copy(t),this.sizeXZ=n,Ye.value.copy(t),Xe.value=1/n,Je.value=1},standTerm(e){let t=e.xz.sub(Ye).mul(Xe),n=i(f(0),t.x).mul(i(t.x,f(1))).mul(i(f(0),t.y)).mul(i(t.y,f(1))),r=qe.sample(v(t.x,t.y)).r;return C(f(1),r,n.mul(Je))},term(e){return this.standTerm(e).mul(ve.term(e))},rgba(e){let t=this.standTerm(e);return d(t,t,t,f(1))}},Qe=Ie.cellM/Fe.cellM,$e=`// groundRill.wgsl - the rain gullies (world/earth/rills.ts) as the eye needs them: light, ribs, beds, thin grooves.
// Column 0: slope added to the ground (x, z), as far as the mesh there cannot carry it; metres a point lies below the
// ground round it (a gully's bed above 0, its ribs below); share of bare rib edge.
// Column 1: groove height 0..1, its share, share of washed ash, how dry ribs are here.
// \`farAt\`, \`farK\`: the far country's picture (layer 1): centre, 1 / span, m; how far it has come in, its reach.
// \`see\`: eye (xy) and how far from it gullies are drawn (z): new ground gets its own little by little.
// \`ash\`: share of bare ash. \`at\`: window centre (xy), 1 / its span, 0 = none; \`n\`: the mesh's normal; the mesh has a point every viewZ / 100 m.
fn groundRill(t: texture_2d_array<f32>, s: sampler, at: vec4<f32>, see: vec3<f32>, farAt: vec4<f32>, farK: vec2<f32>,
	p: vec3<f32>, n: vec3<f32>, viewZ: f32, ash: f32) -> mat4x4<f32> {
	var none = mat4x4<f32>();
	none[1] = vec4(0.5, 0.0, 0.0, 0.7);
	// past the fine window: the big gullies of the far country alone
	let gone = length(p.xz - see.xy) / max(see.z, 1.0);
	var wide = vec3(0.0);
	if (farAt.z > 0.0 && gone > 0.75) {
		let rim = 1.0 - smoothstep(0.88, 0.98, length(p.xz - farAt.xy) / max(farK.y, 1.0));
		wide = rlFar(t, s, farAt, p, viewZ) * farK.x * smoothstep(0.75, 1.0, gone) * rim;
	}
	none[0] = vec4(wide, 0.0);
	if (at.z <= 0.0) { return none; }
	let uv = (p.xz - at.xy) * at.z + 0.5;
	let out = gone;
	if (out >= 1.0 || max(abs(uv.x - 0.5), abs(uv.y - 0.5)) > 0.499) { return none; }
	let lod = max(0.0, log2(viewZ / 4700.0));
	let e = at.z * 5.0 * exp2(lod);
	let k = at.w * (1.0 - smoothstep(0.75, 1.0, out));
	let around = textureSampleLevel(t, s, uv, 0, max(3.0, lod + 2.0)).r;
	// open plains, half of the picture, end here
	if (around * at.w < 0.04) { return none; }
	// three points round the spot give its slope; the spot against them, whether it is an edge
	let a = textureSampleLevel(t, s, uv + vec2(e, 0.0), 0, lod).r;
	let b = textureSampleLevel(t, s, uv + vec2(-0.5, 0.8660254) * e, 0, lod).r;
	let c = textureSampleLevel(t, s, uv + vec2(-0.5, -0.8660254) * e, 0, lod).r;
	let own = textureSampleLevel(t, s, uv, 0, lod).r;
	let ring = (a + b + c) / 3.0;
	let bed = (ring * 0.5 + own * 0.5 - around) * k + wide.z;
	let tilt = vec2(2.0 * a - b - c, 1.7320508 * (b - c)) / (3.0 * e) * smoothstep(150.0, 800.0, viewZ) * k * at.z + wide.xy;
	let grade = length(n.xz) / max(n.y, 0.05);
	// loose ash is grooved on gentler slopes than turf
	let steep = smoothstep(mix(0.3, 0.1, ash), mix(0.6, 0.35, ash), grade) * smoothstep(0.3, 2.0, around * k);
	if (steep <= 0.0) { return mat4x4<f32>(vec4(tilt, bed, 0.0), none[1], vec4(0.0), vec4(0.0)); }
	// no two slopes alike: stretches of sharp bare ribs, others round and grown over; more where the cuts are deep
	let wild = smoothstep(0.4, 0.66, rlNoise(p.xz / 260.0 + 5.0) * 0.6 + min(1.0, around * k / 12.0) * 0.5);
	let seen = 1.0 - smoothstep(1400.0, 3600.0, viewZ);
	let g = rlGroove(p, n.xz, 1.0 - smoothstep(250.0, 800.0, viewZ));
	// no edge runs on evenly: every few dozen metres it is wider or narrower, worn soft or still sharp, or gone
	let here = rlNoise(p.xz / 34.0 + 19.0);
	let about = rlNoise(p.xz / 120.0 + 3.0);
	// the crest breaks into teeth along the grooves
	let ragged = (g.x - 0.5) * mix(2.0, 4.5, here) * seen + (rlNoise(p.xz / 11.0) - 0.5) * 1.6;
	let least = mix(0.75, 1.75, here);
	let edge = (1.0 - ash) * steep * smoothstep(least, least + mix(0.15, 1.1, about), ((ring - own) * k * 1.1 + ragged) * (0.35 + 0.65 * wild))
		* smoothstep(0.1, -0.9, bed)
		* mix(0.5, 1.0, smoothstep(0.25, 0.7, about + 0.5 * here - 0.25));
	// grass hides them; bare ground and ash show them
	let share = steep * seen * max(0.6 * edge, 0.8 * ash);
	// underfoot the mesh has its own shape and the sand its grain
	let far = mix(0.3, 1.0, smoothstep(25.0, 220.0, viewZ));
	let dryness = mix(0.7, 1.4 * smoothstep(0.2, 0.8, 0.6 * about + 0.4 * here), steep);
	return mat4x4<f32>(vec4(tilt - g.yz * 1.9 * share * far, bed, edge), vec4(g.x, share * far, ash * steep, dryness), vec4(0.0), vec4(0.0));
}
`,et=`// rillGroove.wgsl - the thin grooves rain leaves on steep bare ground, metres apart: too small for any height map.
// rlHash, rlNoise: groundNoise.wgsl.
/** Sharp ribs: height 0..1 (x) and its slope along the lattice's two axes (yz). */
fn rlRidge(p: vec2<f32>) -> vec3<f32> {
	let i = floor(p);
	let f = p - i;
	let u = f * f * (3.0 - 2.0 * f);
	let du = 6.0 * f * (1.0 - f);
	let a = rlHash(i).x;
	let b = rlHash(i + vec2(1.0, 0.0)).x - a;
	let c = rlHash(i + vec2(0.0, 1.0)).x - a;
	let d = rlHash(i + vec2(1.0, 1.0)).x - a - b - c;
	let v = 2.0 * (a + b * u.x + c * u.y + d * u.x * u.y) - 1.0;
	return vec3(1.0 - abs(v), -2.0 * sign(v) * du * vec2(b + d * u.y, c + d * u.x));
}
/** Height 0..1 (x) and its slope per metre along x and z (yz) where the ground faces \`face\`: two of eight directions, blended.
 * Big grooves 5 m wide, small ones under 2 m. */
fn rlGroove(p: vec3<f32>, face: vec2<f32>, small: f32) -> vec3<f32> {
	let t = atan2(face.y, face.x) / 0.78539816 + 8.0;
	let w = smoothstep(0.35, 0.65, fract(t));
	var r = vec3(0.0);
	let bend = (rlNoise(p.xz / 23.0 + 7.0) - 0.5) * 16.0 + (rlNoise(p.xz / 7.0 + 31.0) - 0.5) * 4.0;
	for (var i = 0; i < 2; i++) {
		let k = select(w, 1.0 - w, i == 0);
		if (k <= 0.0) { continue; }
		let a = (floor(t) + f32(i)) * 0.78539816;
		let along = vec2(-sin(a), cos(a));
		// water wanders: no groove runs straight for more than a few metres
		let u = dot(p.xz, along) + bend;
		let big = rlRidge(vec2(u / 5.0, p.y / 17.0));
		var h = vec2(big.x, big.y / 5.0);
		if (small > 0.0) {
			let fine = rlRidge(vec2(u / 1.7 + 31.0, p.y / 5.0));
			h = mix(h, vec2(fine.x, fine.y / 1.7), 0.3 * small);
		}
		r += k * vec3(h.x, along * h.y);
	}
	return r;
}
/** A texel averages a whole gully's two walls; this gives them their steepness back. */
const FAR_RELIEF: f32 = 1.8;
/** Far gullies: slope they add to the ground (xy; no far mesh carries them) and how deep a point lies in them (z). */
fn rlFar(t: texture_2d_array<f32>, s: sampler, at: vec4<f32>, p: vec3<f32>, viewZ: f32) -> vec3<f32> {
	let uv = (p.xz - at.xy) * at.z + 0.5;
	let lod = max(0.0, log2(viewZ / 18800.0));
	let e = at.z * 20.0 * exp2(lod);
	let a = textureSampleLevel(t, s, uv + vec2(e, 0.0), 1, lod).r;
	let b = textureSampleLevel(t, s, uv + vec2(-0.5, 0.8660254) * e, 1, lod).r;
	let c = textureSampleLevel(t, s, uv + vec2(-0.5, -0.8660254) * e, 1, lod).r;
	let around = textureSampleLevel(t, s, uv, 1, lod + 3.0).r;
	return vec3(vec2(2.0 * a - b - c, 1.7320508 * (b - c)) / (3.0 * e) * at.z * FAR_RELIEF, ((a + b + c) / 3.0 - around) * 0.25) * at.w;
}
`,tt=`// rillColour.wgsl - the ground's colour on a gully slope. \`rill\`: slope (xy), metres below the ground round a point
// (ribs below 0), share of bare edge; \`groove\`: height 0..1
// and share of the thin grooves, share of washed ash, how dry ribs are here.
// A rib's green dries out (rock and sand stay) as the land paint says near the eye (world/earth/groundWindow.ts RIB),
// whose points lie too far apart to tell a rib from a cut. A bed sees less sky, stays damp and fills with bushes.
// One function on purpose: \`col\` is the whole ground, and a node used twice would compute it twice.
fn rillColour(col: vec3<f32>, rill: vec4<f32>, groove: vec4<f32>, wood: f32, viewZ: f32, dry: vec3<f32>, bare: vec3<f32>) -> vec3<f32> {
	if (rill.z == 0.0) { return col; }
	let green = smoothstep(0.03, 0.25, (col.y - col.x) / max(col.y, 0.001));
	let rib = min(1.0, groove.w) * smoothstep(0.0, 0.9, -rill.z) * smoothstep(60.0, 300.0, viewZ) * (1.0 - smoothstep(0.3, 0.6, wood));
	let turf = col * mix(vec3(1.0), dry, 0.5 * rib * green) * mix(vec3(1.0), vec3(0.8, 0.85, 0.78), smoothstep(0.2, 3.5, rill.z));
	// the ground's own light and dark stays on all of it
	let grain = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)) / 0.058, 0.5, 1.7);
	// washed ash: pale on the ribs, dark in the cuts
	let grown = mix(turf, bare * mix(1.0, 1.3, smoothstep(2.0, -1.5, rill.z)) * grain, 0.8 * groove.z);
	return mix(grown, bare * mix(1.0, grain, 0.6), 0.85 * rill.w) * mix(1.0, 0.82 + 0.36 * groove.x, groove.y);
}
`;function nt(e){let t=new ce(new Uint8Array(e*e*4),e,e,2);return t.format=fe,t.minFilter=pe,t.magFilter=F,t.generateMipmaps=!0,t.needsUpdate=!0,t}var q=null,rt=null,it=_(nt(1)),at=n(new I),ot=n(new N),st=n(0),ct=n(new I),J=n(new L),lt=n(new N(1,1,1)),ut=n(new N(1,1,1)),dt=n(new N),ft=n(1e6),pt=e=>l(ft,ft.add(280),e),mt=n(new le);function ht(e,t=1e6,n=1){It.value=n,ft.value=t,lt.value.set(...e.turfGreen),ut.value.set(...e.turfDry),Rt.value.set(...e.farWood),Pt.value.set(...e.steepTurf),dt.value.set(...e.ribEdge),mt.value.fromArray([...e.sandDark,...e.sandLight,...e.ash])}var gt=450,_t=U.n*U.cellM/2,Y=0,vt=0;function yt(e,t,n){let r=performance.now(),i=Math.min(.1,(r-vt)/1e3),a=e.half-Math.max(Math.abs(t-e.x),Math.abs(n-e.z));Y=a<0?0:Y===0?a:Math.min(a,Y+gt*i),vt=r,ot.value.set(t,n,Y)}var bt=.015,xt=!1;function St(e,t){q?q.addLayerUpdate(t):(q=nt(U.n),it.value=q),q.image.data.set(e,t*e.length),q.needsUpdate=!0}var Ct=120;function wt(e,t){St(e,1);let n=Qe*U.n*U.cellM;ct.value.set(t.cx,t.cz,1/n,255*Ae*Qe),J.value.y=n/2}function Tt(){ct.value.set(0,0,0,0),J.value.set(0,0)}function Et(e){St(e,0),xt=!0}function Dt(e,t){let n=e?.land?.rills??null;n?yt(e?.at?.cut??{x:n.cx,z:n.cz,half:_t},t.x,t.z):Y=0;let r=J.value;r.y>0&&(r.x=Math.min(1,r.x+1/Ct)),st.value=xt?Math.min(1,st.value+bt):0,(n?.cells??null)!==rt&&(rt=n?.cells??null,n?.picture?(St(n.picture,0),e?.at?.cut&&(xt=!1),at.value.set(n.cx,n.cz,1/(U.n*U.cellM),255*Ae)):(xt=!1,at.value.set(0,0,0,0)))}function Ot(e,t){let n=at,r=ot,i=(n,r)=>{let i=it.sample(e.sub(n.xy).mul(n.z).add(.5)).depth(a(r));return t?i.level(f(0)):i},o=ct,s=J,c=f(1).sub(l(f(.75),f(1),e.sub(r.xy).length().div(r.z.max(1)))),u=f(1).sub(l(f(.88),f(.98),e.sub(o.xy).length().div(s.y.max(1))));return C(i(o,1).y.mul(s.x).mul(u),i(n,0).y.mul(st),c)}var kt=ne($e,[te(et,[oe])]),At=ne(tt);function jt(e,t,n,r){let i=kt({t:it,s:s(it),at,see:ot,farAt:ct,farK:J,p:e,n:t,viewZ:n,ash:r}).toVar();return{main:i.element(0),groove:i.element(1)}}var Mt=(e,t,n,r)=>At({col:e,rill:t.main,groove:t.groove,wood:n,viewZ:r,dry:ut,bare:dt}),Nt=[.755,.9],Pt=n(new N(1,1,1)),Ft=(e,t)=>C(lt,ut,l(f(.04),f(.2),e)).mul(C(Pt,y(1,1,1),l(f(Nt[0]),f(Nt[1]),t))),It=n(1),Lt=e=>C(f(1),It,l(f(.84),f(.95),e)),Rt=n(new N(1,1,1)),zt=e=>C(y(1,1,1),Rt,l(f(j.forest*.8),f(j.forest*1.5),e)),Bt=e=>m(e.mul(255).sub(128).div(127),-1,1),Vt=typeof location>`u`||new URLSearchParams(O()).get(`cloudShade`)!==`0`,Ht=256,Ut=.02,Wt=.1113,Gt=4,Kt=1,qt=.07957747154594767,Jt=2,Yt=8,Xt=10,Zt=.8253356,Qt=.5646425,$t=.19,en=.73,tn=new P(new Uint8Array([255,255,255,255]),1,1,R);tn.needsUpdate=!0;var nn=_(tn),rn=new P(new Uint8Array([0,0,0,255]),1,1,R);rn.needsUpdate=!0;var an=_(rn),on=new P(new Uint8Array([0,0,0,255]),1,1,R);on.needsUpdate=!0;var X=_(on),sn=.5/512,cn=D(new L(0,.5)),ln=D(1),un=D(new I(0,0,0,0)),dn=D(new L(60,0)),fn=typeof location<`u`&&new URLSearchParams(O()).get(`cloudShadowOld`)===`1`;function pn(){return!fn}var mn=.15915494309189535,hn=.6366197723675814,gn=D(new I(0,0,0,0)),_n=D(new I(2e3,600,6e3,.7)),vn=D(new N(.173,.3,.5)),yn=D(0),bn=D(new N(0,0,0)),xn=D(new N(0,0,0)),Z=D(new N(0,1,0)),Sn=D(new L(1,0)),Cn=D(0),wn=D(0),Tn=D(0),En=D(0);function Dn(e){nn.value=e}function On(e){an.value=e}function kn(e,t){X.value=e,dn.value.set(t,1)}function An(e,t,n){ln.value=e,cn.value.set(t[0],t[1]),n&&un.value.set(n[0].x,n[0].y,n[1].x,n[1].y)}function jn(){Tn.value=z.uCloudLabOn.value,En.value=z.uCloudScreenOn.value}function Mn(){return En}function Nn(){gn.value.copy(z.uCloudShape.value),_n.value.copy(z.uCloudGeom.value),vn.value.copy(z.uCloudMacro.value),yn.value=Vt?z.uCloudShadow.value:0;let e=z.uCloudLit.value,t=z.uCloudAmbient.value;bn.value.set(e.r,e.g,e.b),xn.value.set(t.r,t.g,t.b),Z.value.copy(z.uSunDir.value),Sn.value.copy(z.uWindDir.value),Cn.value=z.uWindSpeed.value,wn.value=z.uTime.value}function Pn(e,t){let n=nn.sample(e);return t===null?n:n.level(t)}function Fn(e,t){let n=m(t,0,2),i=r(n.mul(n).mul(-1.5)),a=n.sub(1),o=n.sub(2),s=r(a.mul(a).mul(-1.5)),c=r(o.mul(o).mul(-1.5));return e.x.mul(i).add(e.y.mul(s)).add(e.z.mul(c)).div(i.add(s).add(c))}function In(e,t,n){let r=e.x.mul(Zt).sub(e.y.mul(Qt)).mul(t.x).add($t).toVar(),i=e.y.mul(Zt).add(e.x.mul(Qt)).mul(t.x).add(en).toVar(),a=Pn(v(r,i),n).toVar();return y(a.y.sub(.5).mul(t.y),a.w.sub(.5).mul(t.y),a.x.sub(.5))}function Ln(e,t,n){let r=ee(f(1),e.mul(f(4)).mul(f(1).sub(e)));return m(e.add(t.mul(n.z).mul(r)),0,1)}function Rn(t,n,r,i,a,o){let s=Pn(t,o).toVar(),c=Fn(s,n).mul(s.w.mul(.5).add(.75)),u=f(1).sub(r),d=l(u,u.add(a),c).mul(i);return e(r.greaterThan(f(0)),d,f(0))}function zn(e,t,n,r,i,a,o,s,c){let l=i.div(E(t.y,.05)),u=v(t.x,t.z).mul(l.div(r)).toVar(),d=Rn(e.add(u.mul(.5)),n,a,o,s,c).add(Rn(e.add(u),n,a,o,s,c));return m(d.mul(.5),0,1)}function Bn(e,t,n,r,a,o,s,c,l,u){let d=e.add(c.mul(l).mul(u)).div(r.z).toVar(),p=In(d,a,t).toVar(),m=Ln(n.x,p.z,a).toVar(),h=zn(d.add(p.xy),s,f(0),r.z,r.y,m,n.y.mul(Jt),n.z,t),g=i(1e-4,n.x).mul(i(Ut,s.y));return h.mul(o).mul(g)}var Vn=[gn,_n,vn,yn,Z,Sn,Cn,wn],Hn=w(e=>Bn(e[0],null,e[1],e[2],e[3],e[4],e[5],e[6],e[7],e[8])),Un=w(e=>Bn(e[0],f(0),e[1],e[2],e[3],e[4],e[5],e[6],e[7],e[8]));function Wn(e,t,n){let r=e.sub(t).div(dn.x.mul(2e3)).add(.5),i=f(1).sub(ie(g(r.mul(.5)).mul(2).sub(1)));return v(i.x,m(i.y,sn,.9990234375).mul(.5).add(n))}function Gn(e,t=!1,n=null){if(!Vt)return f(0);if(fn)return(t?Un:Hn)(e,...Vn);let r=E(Z.y,.08),a=n===null?e:e.sub(v(Z.x,Z.z).mul(n.div(r))),o=t?f(0):null,s=Wn(a,un.xy,cn.x),c=Wn(a,un.zw,cn.y),l=o===null?X.sample(s):X.sample(s).level(o),u=o===null?X.sample(c):X.sample(c).level(o),d=C(u.r,l.r,ln),p=m(d.mul(yn).mul(i(.5,dn.y)),0,1);return f(1).sub(f(1).sub(p).mul(f(1).sub(Ot(e,t))))}function Kn(e,t){let n=b(t),r=x(n.x,n.z).mul(mn).add(.5),i=S(m(n.y,0,1)).mul(hn),a=an.sample(v(r,i)).level(f(0));return a.xyz.add(m(a.w,0,1).mul(e))}var qn=[gn,_n,vn,bn,xn,Z,Sn,Cn,wn,Tn];function Jn(e,t,n,a,o,s,l,d,g,_,te,x){let S=b(t).toVar(),w=y(0).toVar();return T(x.greaterThan(.5),()=>{w.assign(Kn(e,S))}).Else(()=>{let t=b(d).toVar(),y=g.mul(_).mul(te).toVar(),x=a.z.toVar(),T=a.x.sub(ae.y).div(E(S.y,f(Ut))).toVar(),D=v(ae.x,ae.z).add(v(S.x,S.z).mul(T)).toVar().add(y).div(x).toVar(),ne=u(h(D)).mul(x),ie=x.div(f(Ht)),O=m(f(Kt).sub(re(E(ne,ie).div(ie)).mul(.5)),0,2).toVar(),k=In(D,o,null).toVar(),A=D.add(k.xy).toVar(),oe=Ln(n.x,k.z,o).toVar(),j=Rn(A,O,oe,n.y,n.z,null).toVar(),se=zn(A,t,O,x,a.y,oe,n.y,n.z,null).toVar(),M=c(S,t),ce=a.w,N=ce.mul(ce),P=f(qt).mul(f(1).sub(N)).div(p(f(1).sub(ce.mul(2).mul(M)).add(N),1.5)),le=ee(P.div(f(Wt)),f(Gt)),ue=l.mul(f(1).sub(j.mul(.6))).add(s.mul(le).mul(f(1).sub(se))).mul(f(Yt)).toVar(),F=f(1).sub(r(T.negate().div(E(n.w,1)))),I=C(ue,e,F).toVar(),L=m(j.mul(f(Xt)).mul(f(1).sub(F.mul(.85))),0,1),R=i(1e-4,n.x).mul(i(Ut,S.y)).mul(i(1e-5,T));w.assign(C(e,I,m(L.mul(R),0,1)))}),w}var Yn=w(e=>Jn(e[0],e[1],e[2],e[3],e[4],e[5],e[6],e[7],e[8],e[9],e[10],e[11]));function Xn(e,t){return Yn(e,t,...qn)}function Zn(e,t){let n=Number((M(`crownAO`)??``).split(`,`)[e]??NaN);return Number.isFinite(n)&&n>0?n:t}var Qn={domeK:.55,domeKFar:.85,domeKFarM:[150,600],crownHalfM:10.74,crownCyM:6.32,lowAO:Zn(0,.55),innerAO:Zn(1,.6),innerAOR:[Zn(2,.35),1],sunShadowLiftM:Number(M(`sunLift`)??1.5),castShadeSkyOcc:.45,satGain:1.2,gain:1.25,fill:.45,creaseK:.8,glint:.15};function $n(){return M(`canopy`)!==`0`}var Q={yellow:[.07,.025,-.08],grey:[.05,-.03,.07],value:.13},er=(()=>{let e=Number(M(`meshSat`)??NaN),t=(M(`meshTint`)??``).split(`,`).map(Number);return{lift:Number(M(`meshLift`)??1.25),sat:Number.isFinite(e)&&e>=0?e:.9,tint:t.length===3&&t.every(Number.isFinite)?[t[0],t[1],t[2]]:[1.3,1,1.15]}})(),tr={density:2,freePath:.3,wood:.7},nr=_e.render.fieldTexelN,$=new P(new Uint8Array(nr*nr*4).fill(255),nr,nr,R);for(let e=0,t=$.image.data;e<t.length;e+=4)t[e]=t[e+1]=128;$.colorSpace=``,$.minFilter=$.magFilter=F,$.wrapS=$.wrapT=de,$.needsUpdate=!0;function rr(e){$.image.data=e,$.needsUpdate=!0}var ir=typeof location>`u`||new URLSearchParams(O()).get(`slopeKey`)!==`0`,ar=y(.2126,.7152,.0722),or=_($);function sr(e,n){if(!ir)return f(1);let r=e.div(se.worldSizeM).add(.5),i=or.sample(r).level(f(0)),a=i.x.mul(2).sub(1),o=i.y.mul(2).sub(1),s=t(E(f(1).sub(a.mul(a)).sub(o.mul(o)),f(0))),d=y(a,s,o),p=A.keyDir,h=A.skyColor,g=A.groundColor,_=A.keyColor,v=c(C(g,h,s.mul(.5).add(.5)).add(_.mul(E(c(d,p),0))),ar),b=c(h.add(_.mul(E(p.y,0))),ar),ee=m(v.div(E(b,f(.001))),f(.4),f(1)),te=C(f(1),ee,f(.85)),x=l(f(120),f(180),u(n.xz.sub(e)));return C(f(1),te,x)}var cr=1600,lr=12e3,ur=-1/0,dr=!1;function fr(){dr=!0}var pr=new WeakMap;function mr(e,t){let n=pr.get(e);if(n||pr.set(e,n={first:t,start:dr?null:ur}),n.start===null){if((e.count??e.geometry?.instanceCount??1)===0)return t-n.first>lr&&(n.start=ur),1;n.start=t-n.first>lr?ur:t}let r=Math.min(1,(t-n.start)/cr);return r>=1?1:Math.max(.002,1-(1-r)**3)}function hr(){let e=n(1);return e.onObjectUpdate(e=>e.object?mr(e.object,performance.now()):1),e}var gr=(()=>{let e=typeof location<`u`?new URLSearchParams(O()).get(`tintK`):null,t=e===null?NaN:Number(e);return Number.isFinite(t)&&t>=0?t:1})();function _r(e){let t=o(e.mul(3).add(.9)).mul(.5).add(.5).mul(gr),n=o(e.mul(5).add(2.3)).mul(.5).add(.5).mul(gr),r=o(e.mul(7).add(4.1)),i=e=>1+.5*gr*(Q.yellow[e]+Q.grey[e]);return y(1).add(y(...Q.yellow).mul(t)).add(y(...Q.grey).mul(n)).div(y(i(0),i(1),1)).mul(f(1).add(r.mul(Q.value*gr)))}function vr(e){return x(e.z,e.x)}export{wt as A,Lt as C,Mt as D,Bt as E,ze as F,Ge as I,We as L,Et as M,Ft as N,jt as O,Ze as P,Re as R,pt as S,Tt as T,pn as _,sr as a,Nn as b,tr as c,On as d,kn as f,Gn as g,Mn as h,fr as i,Dt as j,mt as k,er as l,Xn as m,vr as n,rr as o,Dn as p,hr as r,Qn as s,_r as t,$n as u,jn as v,zt as w,ht as x,An as y};
//# sourceMappingURL=crownTintTsl-DIG-riFf.js.map