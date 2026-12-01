// Analyse CMU running clips: speed, cadence, a clean loop; draw stick figures (side view).
import * as THREE from 'three';
import { BVHLoader } from 'three/addons/loaders/BVHLoader.js';
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
const [dir, out] = process.argv.slice(2);
const names = ['09_01', '09_02', '16_35', '16_36', '35_17', '35_22', '35_26', '02_03'];
const svgs = [];
for (const n of names) {
  const { skeleton, clip } = new BVHLoader().parse(readFileSync(`${dir}/${n}.bvh`, 'utf8'));
  const root = skeleton.bones[0]; const mixer = new THREE.AnimationMixer(root); const act = mixer.clipAction(clip); act.play();
  const by = Object.fromEntries(skeleton.bones.map((b) => [b.name, b]));
  const N = Math.round(clip.duration * 120); const fr = [];
  for (let i = 0; i < N; i++) { mixer.setTime(i / 120); root.updateMatrixWorld(true);
    const P = (k) => new THREE.Vector3().setFromMatrixPosition(by[k].matrixWorld);
    fr.push({ hip: P('Hips'), lf: P('LeftFoot'), rf: P('RightFoot'), lt: P('LeftToeBase'), rt: P('RightToeBase'), head: P('Head') }); }
  const v = fr[N - 1].hip.clone().sub(fr[0].hip); const dur = (N - 1) / 120;
  // left foot lowest moments = contacts
  const ly = fr.map((f) => Math.min(f.lf.y, f.lt.y)); const mins = [];
  for (let i = 3; i < N - 3; i++) if (ly[i] <= Math.min(...ly.slice(i - 3, i + 4)) && ly[i] < Math.min(...ly) + 0.6) mins.push(i);
  const height = fr[0].head.y - Math.min(...ly);
  console.log(n, 'frames', N, 'speed', (v.length() / dur).toFixed(1), 'u/s dir', v.clone().normalize().toArray().map((x) => x.toFixed(2)).join(','), 'height', height.toFixed(1), 'L contacts', mins.join(' '));
  // stick figure sheet: 16 frames side view
  const lines = []; const W = 120, H = 170;
  const segs = [['Hips', 'LeftUpLeg'], ['LeftUpLeg', 'LeftLeg'], ['LeftLeg', 'LeftFoot'], ['LeftFoot', 'LeftToeBase'], ['Hips', 'RightUpLeg'], ['RightUpLeg', 'RightLeg'], ['RightLeg', 'RightFoot'], ['RightFoot', 'RightToeBase'], ['Hips', 'Spine1'], ['Spine1', 'Neck'], ['Neck', 'Head'], ['Spine1', 'LeftArm'], ['LeftArm', 'LeftForeArm'], ['LeftForeArm', 'LeftHand'], ['Spine1', 'RightArm'], ['RightArm', 'RightForeArm'], ['RightForeArm', 'RightHand']];
  const fwd = v.clone().setY(0).normalize();
  for (let k = 0; k < 16; k++) { const i = Math.floor(k * (N - 1) / 15); mixer.setTime(i / 120); root.updateMatrixWorld(true);
    const hip = new THREE.Vector3().setFromMatrixPosition(by.Hips.matrixWorld);
    const pr = (b) => { const p = new THREE.Vector3().setFromMatrixPosition(by[b].matrixWorld).sub(hip); return [k * W + W / 2 + p.dot(fwd) * 2.4, 70 - p.y * 2.4]; };
    for (const [a, b] of segs) { const [x1, y1] = pr(a), [x2, y2] = pr(b); const c = a.startsWith('Left') || b.startsWith('Left') ? '#e3262e' : '#1d5fc4'; lines.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${c}" stroke-width="3" stroke-linecap="round"/>`); } }
  svgs.push(`<g transform="translate(0,${svgs.length * H})"><text x="4" y="14" font-size="14" font-family="sans-serif">${n}</text>${lines.join('')}</g>`);
}
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${16 * 120}" height="${svgs.length * 170}"><rect width="100%" height="100%" fill="#fff"/>${svgs.join('')}</svg>`)).png().toFile(out);
