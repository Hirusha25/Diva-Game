// Cross-section measurements of a runner model (model units, height 2):
// limb thickness at mid segment, torso width/depth at waist and chest, shoe length.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
export async function sections(file) {
  const doc = await io.read(file); const root = doc.getRoot();
  const prim = root.listMeshes()[0].listPrimitives()[0]; const joints = root.listSkins()[0].listJoints(); const names = joints.map((j) => j.getName());
  const J = {}; for (const j of joints) { let p = [0, 0, 0], n = j; while (n && names.includes(n.getName())) { const t = n.getTranslation(); p = [p[0] + t[0], p[1] + t[1], p[2] + t[2]]; n = n.getParentNode(); } J[j.getName()] = p; }
  const P = prim.getAttribute('POSITION'), JT = prim.getAttribute('JOINTS_0'), WT = prim.getAttribute('WEIGHTS_0'); const N = P.getCount();
  const pos = []; const dom = []; const p = [0, 0, 0], j = [0, 0, 0, 0], w = [0, 0, 0, 0];
  for (let i = 0; i < N; i++) { P.getElement(i, p); JT.getElement(i, j); WT.getElement(i, w); pos.push([...p]); let k = 0; for (let q = 1; q < 4; q++) if (w[q] > w[k]) k = q; dom.push(names[j[k]]); }
  const ext = (pts, k) => { const v = pts.map((q) => q[k]).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length * 0.97)] - v[Math.floor(v.length * 0.03)] : 0; };
  // limb: vertices whose closest point on the segment is in the middle 40%, within maxR of the axis; radius = 80th pct distance
  const limb = (a, c, maxR) => { const u = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], L = Math.hypot(...u), d = u.map((x) => x / L); const rs = [];
    for (const q of pos) { const v = [q[0] - a[0], q[1] - a[1], q[2] - a[2]]; const t = (v[0] * d[0] + v[1] * d[1] + v[2] * d[2]) / L; if (t < 0.2 || t > 0.8) continue;
      const r = Math.hypot(v[0] - t * L * d[0], v[1] - t * L * d[1], v[2] - t * L * d[2]); if (r < maxR) rs.push(r); }
    rs.sort((x, y) => x - y); return { r: rs[Math.floor(rs.length * 0.8)] || 0, n: rs.length, len: L }; };
  const out = { J };
  for (const s of ['L', 'R']) {
    out['thigh_' + s] = limb(J['thigh_' + s], J['shin_' + s], 0.16); out['shin_' + s] = limb(J['shin_' + s], J['foot_' + s], 0.11);
    out['upperarm_' + s] = limb(J['upperarm_' + s], J['forearm_' + s], 0.09); out['forearm_' + s] = limb(J['forearm_' + s], J['hand_' + s], 0.08);
    const sg = s === 'L' ? 1 : -1; const shoe = pos.filter((q) => q[1] < -0.9 && sg * q[0] > 0.02); out['shoe_' + s] = { len: ext(shoe, 2), w: ext(shoe, 0) };
  }
  const torsoAt = (y) => { const isTorso = (i) => ['hips', 'spine', 'chest', 'neck'].includes(dom[i]);
    const pts = pos.filter((q, i) => Math.abs(q[1] - y) < 0.015 && Math.abs(q[0]) < Math.abs(J.upperarm_L[0]) - 0.005 && (file.includes('girl') ? !['head', 'neck'].includes(dom[i]) && !(q[2] < -0.12 && q[1] > 0.25) : isTorso(i))); return { w: ext(pts, 0), d: ext(pts, 2), n: pts.length }; };
  out.waist = torsoAt((J.spine[1] + J.chest[1]) / 2); out.chestS = torsoAt(J.chest[1] + 0.6 * (J.upperarm_L[1] - J.chest[1])); out.pelvis = torsoAt((J.hips[1] + J.thigh_L[1]) / 2);
  let mn = Infinity, mx = -Infinity; for (const q of pos) { mn = Math.min(mn, q[1]); mx = Math.max(mx, q[1]); } out.height = mx - mn;
  return out;
}
if (process.argv[1].endsWith('measure-sections.mjs')) {
  const [a, b] = await Promise.all(process.argv.slice(2, 4).map(sections)); const f = (v) => v.toFixed(3);
  for (const k of Object.keys(a)) { if (k === 'J') continue; const x = a[k], y = b[k]; if (typeof x === 'number') { console.log(k.padEnd(12), f(x), f(y)); continue; }
    console.log(k.padEnd(12), Object.keys(x).map((q) => `${q} ${f(x[q])} / ${f(y[q])}${q !== 'n' && y[q] ? ' (x' + (x[q] / y[q]).toFixed(2) + ')' : ''}`).join('   ')); }
}
