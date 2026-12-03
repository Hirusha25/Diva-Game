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
