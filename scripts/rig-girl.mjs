/**
 * Puts the girl (a Meshy auto-rig with a Mixamo-style skeleton) on the game's
 * own 17-bone runner skeleton, so everything built for the boy works for her:
 * same bone names, bone axes = model axes, model space height 2 (feet y = -1,
 * head top y = 1), facing +z with her left at +x.
 *   node scripts/rig-girl.mjs [in.glb] [out.glb]
 * Her mesh and Meshy's skin weights are kept; each Mixamo joint's weight goes
 * to the matching game bone (shoulders -> chest, toes -> foot, head ends -> head).
 */
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { textureCompress, meshopt, prune, dedup } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { Matrix4, Vector3 } from 'three';

await MeshoptEncoder.ready;
const [IN = 'assets/raw/anim/girl-mixamo.glb', OUT = 'public/assets/models/runner-girl.glb'] = process.argv.slice(2);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const doc = await io.read(IN);
const root = doc.getRoot();
for (const a of root.listAnimations()) a.dispose();   // the run is driven by the game

const prim = root.listMeshes()[0].listPrimitives()[0];
const meshNode = root.listNodes().find((n) => n.getMesh());
const skin = meshNode.getSkin();
const joints = skin.listJoints();
const jName = joints.map((j) => j.getName().replace(/^mixamorig:?/, ''));
// rest world matrices (node TRS, the Armature's 0.01 scale included)
const world = new Map();
const W = (n) => { if (world.has(n)) return world.get(n); const m = new Matrix4().fromArray(n.getMatrix()); const p = n.getParentNode(); const w = p ? new Matrix4().multiplyMatrices(W(p), m) : m; world.set(n, w); return w; };
const jointPos = {}; joints.forEach((j, i) => { const e = W(j).elements; jointPos[jName[i]] = [e[12], e[13], e[14]]; });
// skinned vertex positions at rest: sum_k w_k * (jointWorld_k * IBM_k) * p
const ibmA = skin.getInverseBindMatrices().getArray();
const skinM = joints.map((j, i) => new Matrix4().multiplyMatrices(W(j), new Matrix4().fromArray(ibmA, i * 16)));
const P = prim.getAttribute('POSITION'), NRM = prim.getAttribute('NORMAL'), TAN = prim.getAttribute('TANGENT');
const JT = prim.getAttribute('JOINTS_0'), WT = prim.getAttribute('WEIGHTS_0');
const nV = P.getCount();
const pos = new Float32Array(nV * 3);
{ const p = [0, 0, 0], j = [0, 0, 0, 0], w = [0, 0, 0, 0], t = new Vector3(), acc = new Vector3();
  for (let i = 0; i < nV; i++) { P.getElement(i, p); JT.getElement(i, j); WT.getElement(i, w); acc.set(0, 0, 0);
    for (let k = 0; k < 4; k++) if (w[k] > 0) { t.fromArray(p).applyMatrix4(skinM[j[k]]); acc.addScaledVector(t, w[k]); }
    pos.set([acc.x, acc.y, acc.z], i * 3); } }
let minY = Infinity, maxY = -Infinity; for (let i = 0; i < nV; i++) { minY = Math.min(minY, pos[i * 3 + 1]); maxY = Math.max(maxY, pos[i * 3 + 1]); }
const hips = jointPos.Hips; const S = 2 / (maxY - minY);
const toModel = (q) => [(q[0] - hips[0]) * S, (q[1] - minY) * S - 1, (q[2] - hips[2]) * S];
console.log('height', (maxY - minY).toFixed(3), 'scale', S.toFixed(4), 'hips at', toModel(hips).map((v) => v.toFixed(3)).join(','));
for (let i = 0; i < nV; i++) pos.set(toModel([pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]), i * 3);
// facing check: the toes are in front of the ankles (+z) and her left is +x
const tz = jointPos.LeftToeBase[2] - jointPos.LeftFoot[2], lx = jointPos.LeftUpLeg[0] - jointPos.RightUpLeg[0];
console.log('toes ahead (+z):', tz.toFixed(3), ' left at +x:', lx.toFixed(3));
if (tz < 0 || lx < 0) throw new Error('unexpected orientation');

// ---------------------------------------------------------------- skeleton
const map = { Hips: 'hips', Spine: 'spine', Spine1: 'spine', Spine2: 'chest', Neck: 'neck', Head: 'head', HeadTop_End: 'head', headfront: 'head',
  LeftShoulder: 'chest', RightShoulder: 'chest', LeftArm: 'upperarm_L', LeftForeArm: 'forearm_L', LeftHand: 'hand_L', RightArm: 'upperarm_R', RightForeArm: 'forearm_R', RightHand: 'hand_R',
  LeftUpLeg: 'thigh_L', LeftLeg: 'shin_L', LeftFoot: 'foot_L', LeftToeBase: 'foot_L', LeftToe_End: 'foot_L', RightUpLeg: 'thigh_R', RightLeg: 'shin_R', RightFoot: 'foot_R', RightToeBase: 'foot_R', RightToe_End: 'foot_R' };
const unmapped = jName.filter((n) => !map[n]); if (unmapped.length) console.log('unmapped joints (weights to nearest mapped parent):', unmapped.join(','));
const names = ['hips', 'spine', 'chest', 'neck', 'head', 'upperarm_L', 'forearm_L', 'hand_L', 'thigh_L', 'shin_L', 'foot_L', 'upperarm_R', 'forearm_R', 'hand_R', 'thigh_R', 'shin_R', 'foot_R'];
const parent = { hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', upperarm_L: 'chest', forearm_L: 'upperarm_L', hand_L: 'forearm_L', thigh_L: 'hips', shin_L: 'thigh_L', foot_L: 'shin_L', upperarm_R: 'chest', forearm_R: 'upperarm_R', hand_R: 'forearm_R', thigh_R: 'hips', shin_R: 'thigh_R', foot_R: 'shin_R' };
const src = { hips: 'Hips', spine: 'Spine', chest: 'Spine2', neck: 'Neck', head: 'Head', upperarm_L: 'LeftArm', forearm_L: 'LeftForeArm', hand_L: 'LeftHand', thigh_L: 'LeftUpLeg', shin_L: 'LeftLeg', foot_L: 'LeftFoot', upperarm_R: 'RightArm', forearm_R: 'RightForeArm', hand_R: 'RightHand', thigh_R: 'RightUpLeg', shin_R: 'RightLeg', foot_R: 'RightFoot' };
const J = {}; for (const n of names) J[n] = toModel(jointPos[src[n]]);
// this kind of rig can put the Neck joint below the top of the spine: keep the
// chain going upward (neck between the chest and the head)
if (J.neck[1] <= J.chest[1] + 0.02) { J.neck = J.chest.map((v, k) => (v + J.head[k]) / 2); console.log('neck moved between chest and head'); }
for (const n of names) console.log(n.padEnd(11), J[n].map((v) => v.toFixed(3)).join(', '));

// ---------------------------------------------------------------- weights
const nameIdx = Object.fromEntries(names.map((n, i) => [n, i]));
const nearestMapped = (i) => { let n = joints[i]; while (n) { const k = n.getName().replace(/^mixamorig:?/, ''); if (map[k]) return map[k]; n = n.getParentNode(); } return 'hips'; };
const jmap = jName.map((n, i) => nameIdx[map[n] || nearestMapped(i)]);
const J2 = new Uint16Array(nV * 4), W2 = new Float32Array(nV * 4);
{ const j = [0, 0, 0, 0], w = [0, 0, 0, 0];
  for (let i = 0; i < nV; i++) { JT.getElement(i, j); WT.getElement(i, w); const acc = new Map();
    for (let k = 0; k < 4; k++) if (w[k] > 0) { const b = jmap[j[k]]; acc.set(b, (acc.get(b) || 0) + w[k]); }
    const top = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4); const s = top.reduce((a, [, x]) => a + x, 0) || 1;
    top.forEach(([b, x], k) => { J2[i * 4 + k] = b; W2[i * 4 + k] = x / s; }); } }

// shoes follow the foot: Meshy weighted much of each shoe to the shin, so the shoe did not tip with
// the ankle (it hovered when the foot rolled). Below the ankle the weight moves to the foot bone,
// blended over a few centimetres so the sock bends smoothly.
for (const sd of ['L', 'R']) { const fi = nameIdx['foot_' + sd], si = nameIdx['shin_' + sd], ay = J['foot_' + sd][1], fx = J['foot_' + sd][0]; let moved = 0;
  for (let i = 0; i < nV; i++) { const y = pos[i * 3 + 1], x = pos[i * 3];
    if (y > ay + 0.035 || Math.abs(x - fx) > 0.14) continue;
    let best = 0, bj = -1; for (let k = 0; k < 4; k++) if (W2[i * 4 + k] > best) { best = W2[i * 4 + k]; bj = J2[i * 4 + k]; }
    if (bj !== fi && bj !== si) continue;
    const u = Math.min(1, Math.max(0, (ay + 0.035 - y) / 0.07)), t = u * u * (3 - 2 * u);   // 0 above the ankle … 1 below it
    const acc = new Map(); for (let k = 0; k < 4; k++) { const w = W2[i * 4 + k]; if (w > 0) acc.set(J2[i * 4 + k], (acc.get(J2[i * 4 + k]) || 0) + w * (1 - t)); }
    acc.set(fi, (acc.get(fi) || 0) + t);
    const top = [...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4); const sum = top.reduce((a, [, w]) => a + w, 0) || 1;
    for (let k = 0; k < 4; k++) { J2[i * 4 + k] = top[k] ? top[k][0] : 0; W2[i * 4 + k] = top[k] ? top[k][1] / sum : 0; } moved++; }
  console.log('shoe weights to foot_' + sd + ':', moved, 'vertices'); }

// ------------------------------------------------- reshape her to the boy's build
// (MATCH=1 to apply) Same skeleton proportions as the boy (leg and arm lengths,
// hip and shoulder heights), his torso width/depth at each height, his limb
// thickness and shoe size; her face, hair and outfit stay hers.
if (process.env.MATCH === '1') {   // reshape to the boy's build: off by default (her original body was chosen)
  const { sections } = await import('./measure-sections.mjs');
  const boy = await sections('public/assets/models/runner.glb'); const BJ = boy.J;
  const nb = names.length, idx = (n) => names.indexOf(n);
  // torso vertical map: hip socket, shoulder, base of skull keep their roles
  const knots = [[-1, -1], [J.thigh_L[1], BJ.thigh_L[1]], [J.upperarm_L[1], BJ.upperarm_L[1]], [J.head[1], BJ.head[1]], [1, 1 - (J.head[1] - BJ.head[1])]];
  const fy = (y) => { for (let k = 0; k < knots.length - 1; k++) { const [a0, b0] = knots[k], [a1, b1] = knots[k + 1]; if (y <= a1 || k === knots.length - 2) { const t = (y - a0) / (a1 - a0); return b0 + t * (b1 - b0); } } };
  // torso width / depth ratios along her height (boy measured at the mapped height)
  const domB = []; const dom = new Int32Array(nV); for (let i = 0; i < nV; i++) dom[i] = J2[i * 4];
  const ext = (pts, k) => { const v = pts.map((q) => q[k]).sort((x, y) => x - y); return v.length > 6 ? v[Math.floor(v.length * 0.96)] - v[Math.floor(v.length * 0.04)] : 0; };
  const girlPts = []; for (let i = 0; i < nV; i++) { const q = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]; const b = names[dom[i]]; if (['hips', 'spine', 'chest'].includes(b) && Math.abs(q[0]) < Math.abs(J.upperarm_L[0]) + 0.02 && !(q[2] < -0.1 && q[1] > 0.2)) girlPts.push(q); }
  const { NodeIO: _N } = await import('@gltf-transform/core');
  const boyPts = await (async () => { const { MeshoptDecoder } = await import('meshoptimizer'); await MeshoptDecoder.ready; const io2 = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
    const d2 = await io2.read('public/assets/models/runner.glb'); const pr = d2.getRoot().listMeshes()[0].listPrimitives()[0]; const jn2 = d2.getRoot().listSkins()[0].listJoints().map((j) => j.getName());
    const PP = pr.getAttribute('POSITION'), JJ = pr.getAttribute('JOINTS_0'), WW = pr.getAttribute('WEIGHTS_0'); const o = []; const q = [0, 0, 0], jj = [0, 0, 0, 0], ww = [0, 0, 0, 0];
    for (let i = 0; i < PP.getCount(); i++) { PP.getElement(i, q); JJ.getElement(i, jj); WW.getElement(i, ww); let k = 0; for (let t = 1; t < 4; t++) if (ww[t] > ww[k]) k = t; if (['hips', 'spine', 'chest'].includes(jn2[jj[k]])) o.push([...q]); } return o; })();
  const prof = []; for (let y = J.thigh_L[1] - 0.02; y <= J.upperarm_L[1] + 0.01; y += 0.03) { const yb = fy(y);
    const g = girlPts.filter((q) => Math.abs(q[1] - y) < 0.02), bpt = boyPts.filter((q) => Math.abs(q[1] - yb) < 0.02 * (yb - BJ.thigh_L[1] > 0 ? 1.4 : 1));
    const gw = ext(g, 0), gd = ext(g, 2), bw = ext(bpt, 0), bd = ext(bpt, 2);
    if (gw > 0.05 && bw > 0.05) prof.push([y, Math.min(1.6, Math.max(0.85, bw / gw)), Math.min(1.6, Math.max(0.85, bd / gd))]); }
  // robust: one width and one depth ratio for the whole torso (median), within a sensible range
  const med = (k) => { const v = prof.map((r) => r[k]).sort((x, y) => x - y); return v[v.length >> 1] || 1; };
  const GX = Math.min(Number(process.env.GX || 9), Math.max(1, Math.min(1.35, med(1)))), GZ = Math.min(Number(process.env.GZ || 9), Math.max(1, Math.min(1.35, med(2))));
  for (const r of prof) { r[1] = GX; r[2] = GZ; }
  console.log('torso width x', GX.toFixed(2), 'depth x', GZ.toFixed(2));
  const prAt = (y, k) => { if (!prof.length) return 1; if (y <= prof[0][0]) return prof[0][k]; if (y >= prof[prof.length - 1][0]) return prof[prof.length - 1][k];
    for (let i = 0; i < prof.length - 1; i++) if (y <= prof[i + 1][0]) { const t = (y - prof[i][0]) / (prof[i + 1][0] - prof[i][0]); return prof[i][k] + t * (prof[i + 1][k] - prof[i][k]); } return 1; };
  // smooth the profile (neighbours) so the body has no ridges
  const torsoT = (q) => { const y = q[1]; const blend = Math.min(1, Math.max(0, (J.head[1] - 0.02 - y) / 0.08));   // no widening at the head
    const gx = 1 + (prAt(y, 1) - 1) * blend, gz = 1 + (prAt(y, 2) - 1) * blend; return [q[0] * gx, fy(y), q[2] * gz]; };
  // limbs: segment a->c maps to a'->c' (her direction, his length); radial thickness scaled
  const boyLen = (a, c) => Math.hypot(BJ[c][0] - BJ[a][0], BJ[c][1] - BJ[a][1], BJ[c][2] - BJ[a][2]);
  // limb thickness (tuned by eye against the boy's silhouette: his legs and arms read fuller)
  const thick = { upperarm: Number(process.env.T_UA || 1.0), forearm: Number(process.env.T_FA || 0.95), thigh: Number(process.env.T_TH || 1.12), shin: Number(process.env.T_SH || 1.14) };
  const shoeK = ((boy.shoe_L.len + boy.shoe_R.len) / 2) / 0.403;
  console.log('limb thickness x', Object.entries(thick).map(([k, v]) => k + ' ' + v.toFixed(2)).join(', '), ' shoe x', shoeK.toFixed(2));
  const NJ = { ...J }; const seg = {};
  for (const sd of ['L', 'R']) {
    const chain = [['upperarm_' + sd, 'forearm_' + sd, 'upperarm'], ['forearm_' + sd, 'hand_' + sd, 'forearm'], ['thigh_' + sd, 'shin_' + sd, 'thigh'], ['shin_' + sd, 'foot_' + sd, 'shin']];
    NJ['upperarm_' + sd] = torsoT(J['upperarm_' + sd]); NJ['thigh_' + sd] = torsoT(J['thigh_' + sd]);
    for (const [a, c, kind] of chain) { const u = [J[c][0] - J[a][0], J[c][1] - J[a][1], J[c][2] - J[a][2]], L = Math.hypot(...u), d = u.map((x) => x / L);
      const L2 = boyLen(a, c) * (kind === 'thigh' || kind === 'shin' ? Number(process.env.LEGK || 1) : 1); NJ[c] = [NJ[a][0] + d[0] * L2, NJ[a][1] + d[1] * L2, NJ[a][2] + d[2] * L2]; seg[a] = { a: J[a], d, L, a2: NJ[a], L2, g: thick[kind] }; }
  }
  for (const n of ['hips', 'spine', 'chest', 'neck', 'head']) NJ[n] = torsoT(J[n]);
  const leafK = { hand_L: 1, hand_R: 1, foot_L: shoeK, foot_R: shoeK };
  const T = (b, q) => { const n = names[b];
    if (seg[n]) { const S = seg[n]; const v = [q[0] - S.a[0], q[1] - S.a[1], q[2] - S.a[2]]; const t = v[0] * S.d[0] + v[1] * S.d[1] + v[2] * S.d[2]; const r = [v[0] - t * S.d[0], v[1] - t * S.d[1], v[2] - t * S.d[2]]; const tt = t * S.L2 / S.L;
      return [S.a2[0] + S.d[0] * tt + r[0] * S.g, S.a2[1] + S.d[1] * tt + r[1] * S.g, S.a2[2] + S.d[2] * tt + r[2] * S.g]; }
    if (leafK[n]) { const k = leafK[n], a = J[n], a2 = NJ[n]; return [a2[0] + (q[0] - a[0]) * k, a2[1] + (q[1] - a[1]) * k, a2[2] + (q[2] - a[2]) * k]; }
    if (n === 'head' || n === 'neck') { const a = J.head, a2 = NJ.head; return n === 'head' ? [q[0] + a2[0] - a[0], q[1] + a2[1] - a[1], q[2] + a2[2] - a[2]] : torsoT(q); }
    return torsoT(q); };
  const np = new Float32Array(nV * 3); const q = [0, 0, 0];
  for (let i = 0; i < nV; i++) { q[0] = pos[i * 3]; q[1] = pos[i * 3 + 1]; q[2] = pos[i * 3 + 2]; let o0 = 0, o1 = 0, o2 = 0;
    for (let k = 0; k < 4; k++) { const w = W2[i * 4 + k]; if (!w) continue; const t = T(J2[i * 4 + k], q); o0 += w * t[0]; o1 += w * t[1]; o2 += w * t[2]; }
    np[i * 3] = o0; np[i * 3 + 1] = o1; np[i * 3 + 2] = o2; }
  // soles back on y = -1
  let mn = Infinity; for (let i = 0; i < nV; i++) mn = Math.min(mn, np[i * 3 + 1]); const dy = -1 - mn;
  for (let i = 0; i < nV; i++) np[i * 3 + 1] += dy; for (const n of names) NJ[n] = [NJ[n][0], NJ[n][1] + dy, NJ[n][2]];
  pos.set(np); for (const n of names) J[n] = NJ[n];
  let mx = -Infinity; for (let i = 0; i < nV; i++) mx = Math.max(mx, pos[i * 3 + 1]); console.log('reshaped: height', (mx + 1).toFixed(3));
  for (const n of names) console.log('  ', n.padEnd(11), J[n].map((v) => v.toFixed(3)).join(', '));
  // normals: recompute on welded positions (UV seams stay smooth), tangents dropped (rebuilt by three if needed)
  const keyOf = (i) => `${Math.round(pos[i * 3] * 2e4)},${Math.round(pos[i * 3 + 1] * 2e4)},${Math.round(pos[i * 3 + 2] * 2e4)}`;
  const oldN = new Float32Array(nV * 3); for (let i = 0; i < nV; i++) oldN.set(NRM.getElement(i, [0, 0, 0]), i * 3);
  const ixa = prim.getIndices().getArray(); const acc = new Map(); const kOf = []; for (let i = 0; i < nV; i++) kOf.push(keyOf(i));
  for (let t = 0; t < ixa.length; t += 3) { const [a, b2, c] = [ixa[t], ixa[t + 1], ixa[t + 2]];
    const e1 = [pos[b2 * 3] - pos[a * 3], pos[b2 * 3 + 1] - pos[a * 3 + 1], pos[b2 * 3 + 2] - pos[a * 3 + 2]], e2 = [pos[c * 3] - pos[a * 3], pos[c * 3 + 1] - pos[a * 3 + 1], pos[c * 3 + 2] - pos[a * 3 + 2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    for (const v of [a, b2, c]) { const k = kOf[v]; const s2 = acc.get(k) || [0, 0, 0]; s2[0] += n[0]; s2[1] += n[1]; s2[2] += n[2]; acc.set(k, s2); } }
  const nn = new Float32Array(nV * 3); for (let i = 0; i < nV; i++) { const s2 = acc.get(kOf[i]); let l = Math.hypot(...s2);
    // keep the original normal's side (Meshy meshes can have inverted faces)
    let v = l ? s2.map((x) => x / l) : [oldN[i * 3], oldN[i * 3 + 1], oldN[i * 3 + 2]];
    if (v[0] * oldN[i * 3] + v[1] * oldN[i * 3 + 1] + v[2] * oldN[i * 3 + 2] < -0.2) v = v.map((x) => -x); nn.set(v, i * 3); }
  NRM.setArray(nn); if (TAN) prim.setAttribute('TANGENT', null);
}

// ---------------------------------------------------------------- rebuild the doc
const buffer = root.listBuffers()[0];
P.setArray(pos);
prim.setAttribute('JOINTS_0', doc.createAccessor().setType('VEC4').setArray(J2).setBuffer(buffer));
prim.setAttribute('WEIGHTS_0', doc.createAccessor().setType('VEC4').setArray(W2).setBuffer(buffer));
// normals / tangents: only a uniform scale and a translation were applied, so they stay valid
const scene = root.listScenes()[0];
for (const n of scene.listChildren()) scene.removeChild(n);
const jn = {}; for (const n of names) { const node = doc.createNode(n); const pp = parent[n] ? J[parent[n]] : [0, 0, 0];
  node.setTranslation([J[n][0] - pp[0], J[n][1] - pp[1], J[n][2] - pp[2]]); jn[n] = node; if (parent[n]) jn[parent[n]].addChild(node); }
const rig = doc.createNode('rig'); rig.addChild(jn.hips); scene.addChild(rig);
const ibm = new Float32Array(names.length * 16); names.forEach((n, b) => { const p = J[n]; ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1], b * 16); });
const newSkin = doc.createSkin('runner').setSkeleton(jn.hips).setInverseBindMatrices(doc.createAccessor().setType('MAT4').setArray(ibm).setBuffer(buffer));
for (const n of names) newSkin.addJoint(jn[n]);
const mesh = meshNode.getMesh(); const node = doc.createNode('runner_mesh').setMesh(mesh).setSkin(newSkin); scene.addChild(node);
for (const n of root.listNodes()) if (n !== node && !names.includes(n.getName()) && n !== rig) n.dispose();
skin.dispose();
await doc.transform(prune(), dedup(),
  textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 86, resize: [2048, 2048] }),
  meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(OUT, doc);
const { statSync } = await import('node:fs');
console.log('wrote', OUT, (statSync(OUT).size / 1024).toFixed(0), 'KB');
