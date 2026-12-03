// Prints a runner model's proportions: joint positions, segment lengths and the
// thickness of each body part (model units, height 2).  node scripts/measure-runner.mjs <glb> [...]
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
export async function measure(file) {
  const doc = await io.read(file); const root = doc.getRoot();
  const prim = root.listMeshes()[0].listPrimitives()[0]; const skin = root.listSkins()[0]; const joints = skin.listJoints(); const names = joints.map((j) => j.getName());
  const J = {}; for (const j of joints) { let p = [0, 0, 0], n = j; while (n && names.includes(n.getName())) { const t = n.getTranslation(); p = [p[0] + t[0], p[1] + t[1], p[2] + t[2]]; n = n.getParentNode(); } J[j.getName()] = p; }
  const P = prim.getAttribute('POSITION'), JT = prim.getAttribute('JOINTS_0'), WT = prim.getAttribute('WEIGHTS_0');
  const child = { hips: 'spine', spine: 'chest', chest: 'neck', neck: 'head', upperarm_L: 'forearm_L', forearm_L: 'hand_L', upperarm_R: 'forearm_R', forearm_R: 'hand_R', thigh_L: 'shin_L', shin_L: 'foot_L', thigh_R: 'shin_R', shin_R: 'foot_R' };
  const by = {}; const p = [0, 0, 0], j = [0, 0, 0, 0], w = [0, 0, 0, 0];
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < P.getCount(); i++) { P.getElement(i, p); JT.getElement(i, j); WT.getElement(i, w); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
    let k = 0; for (let q = 1; q < 4; q++) if (w[q] > w[k]) k = q; if (w[k] < 0.75) continue; const b = names[j[k]]; (by[b] = by[b] || []).push([...p]); }
  const pct = (a, q) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(q * (s.length - 1))] || 0; };
  const out = { file, minY, maxY, J, girth: {}, ext: {} };
  for (const [b, pts] of Object.entries(by)) {
    const a = J[b], c = child[b] ? J[child[b]] : null;
    if (c) { const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], L = Math.hypot(...u), d = u.map((x) => x / L);
      const rad = pts.map((q) => { const v = [q[0] - a[0], q[1] - a[1], q[2] - a[2]]; const t = v[0] * d[0] + v[1] * d[1] + v[2] * d[2]; return [v[0] - t * d[0], v[1] - t * d[1], v[2] - t * d[2]]; });
      out.girth[b] = { r: pct(rad.map((r) => Math.hypot(...r)), 0.7), x: pct(rad.map((r) => Math.abs(r[0])), 0.85), z: pct(rad.map((r) => Math.abs(r[2])), 0.85), len: L, n: pts.length }; }
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]), zs = pts.map((q) => q[2]);
    out.ext[b] = { w: pct(xs, 0.98) - pct(xs, 0.02), h: pct(ys, 0.98) - pct(ys, 0.02), d: pct(zs, 0.98) - pct(zs, 0.02) };
  }
  return out;
}
if (process.argv[1].endsWith('measure-runner.mjs')) {
  const ms = await Promise.all(process.argv.slice(2).map(measure));
  const f = (v) => v.toFixed(3);
  console.log('joint'.padEnd(12), ms.map((m) => m.file.split('/').pop().padEnd(26)).join(''));
  for (const n of Object.keys(ms[0].J)) console.log(n.padEnd(12), ms.map((m) => (m.J[n] || []).map(f).join(',').padEnd(26)).join(''));
  console.log('\nbody part   ', ms.map(() => 'thick(r) x z    len       '.padEnd(26)).join(''));
  for (const n of Object.keys(ms[0].girth)) console.log(n.padEnd(12), ms.map((m) => { const g = m.girth[n]; return g ? `${f(g.r)} ${f(g.x)} ${f(g.z)} ${f(g.len)}`.padEnd(26) : ''.padEnd(26); }).join(''));
  console.log('\nextent w/h/d');
  for (const n of ['head', 'hand_L', 'foot_L', 'hips', 'chest']) console.log(n.padEnd(12), ms.map((m) => { const e = m.ext[n]; return e ? `${f(e.w)} ${f(e.h)} ${f(e.d)}`.padEnd(26) : ''; }).join(''));
}
