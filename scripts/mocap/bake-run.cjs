/**
 * Bake a CMU motion-capture run onto the game's runner.
 *   (serve public/ on :8080)  node scripts/mocap/bake-run.cjs <bvh dir> <clip> [out.js] [sheet.png]
 * Finds the cleanest one-stride loop in the recording, turns it to face
 * straight ahead, and aligns each runner bone with the matching body segment
 * (hips and chest take their full turn from the hip / shoulder lines).
 * Body height: the planted foot rests on the road; in the flight between
 * steps he lifts as high as the recorded runner (scaled to his legs).
 * Output: public/js/runclip.js (bone quaternions per sample, height, sway).
 * Motion data: CMU Graphics Lab Motion Capture Database (mocap.cs.cmu.edu).
 */
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path');
const [dir, clipArg, out = 'public/js/runclip.js'] = process.argv.slice(2);
const clipNames = clipArg.split(',');   // several clips: the game blends between them
const HARMONICS = 7;                     // smoothing: keep this many harmonics of each joint's loop
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
  const p = await b.newPage({ viewport: { width: 240, height: 360 } }); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.route('**/bake/**', (r) => { const f = r.request().url().split('/bake/')[1];
    const file = f.endsWith('.bvh') ? path.join(dir, f) : path.join('node_modules/three/examples/jsm/loaders', f);
    r.fulfill({ body: fs.readFileSync(file), contentType: f.endsWith('.js') ? 'text/javascript' : 'text/plain' }); });
  await p.addInitScript('window.__DIVA_RUNNER_H=1.55');
  await p.goto('http://127.0.0.1:8080/'); await p.waitForFunction('window.__gameReady', null, { timeout: 180000 });
  const results = [];
  for (const clipName of clipNames) {
  const res = await p.evaluate(async (clipName) => {
    const THREE = await import('/vendor/three/build/three.module.js');
    const { BVHLoader } = await import('/bake/BVHLoader.js');
    const { skeleton, clip } = new BVHLoader().parse(await (await fetch(`/bake/${clipName}.bvh`)).text());
    const root = skeleton.bones[0]; const mixer = new THREE.AnimationMixer(root); mixer.clipAction(clip).play();
    const by = {}; for (const bn of skeleton.bones) by[bn.name === 'ENDSITE' ? bn.parent.name + '_end' : bn.name] = bn;
    const FPS = 120, N = Math.round(clip.duration * FPS);
    const at = (t) => { mixer.setTime(t / FPS); root.updateMatrixWorld(true); const o = {}; for (const k in by) o[k] = new THREE.Vector3().setFromMatrixPosition(by[k].matrixWorld); return o; };
    const frames = []; for (let i = 0; i < N; i++) frames.push(at(i));
    // 1) the cleanest loop: two frames one stride apart with the most similar pose
    const keys = ['LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightLeg', 'RightFoot', 'RightToeBase', 'LeftForeArm', 'LeftHand', 'RightForeArm', 'RightHand', 'Head', 'Spine1'];
    const rel = frames.map((f) => keys.map((k) => f[k].clone().sub(f.Hips)));
    let best = { cost: 1e9 };
    for (let i = 4; i < N; i++) for (let j = i + 55; j < Math.min(N, i + 125); j++) {
      let c = 0; for (let k = 0; k < keys.length; k++) c += rel[i][k].distanceToSquared(rel[j][k]);
      const dy = frames[i].Hips.y - frames[j].Hips.y; c += 4 * dy * dy;
      if (c < best.cost) best = { cost: c, i, j }; }
    const { i: I, j: J } = best;
    // 2) heading: face +z
    const fwd = frames[J].Hips.clone().sub(frames[I].Hips).setY(0).normalize(); const yaw = Math.atan2(fwd.x, fwd.z);
    const Y = new THREE.Vector3(0, 1, 0);
    // 3) retarget onto the runner
    const pl = window.__game.player, B = pl.bones;
    pl.reset(); pl.group.position.set(0, 0, 0); pl.body.rotation.set(0, 0, 0); pl.body.position.set(0, 0, 0);
    const restDir = (child) => child.position.clone().normalize();
    const T0 = frames[0]; const footSlope = (L) => { const d = T0[L + 'ToeBase'].clone().sub(T0[L + 'Foot']).normalize(); return Math.asin(-d.y); };
    const restFoot = (L) => { const s = footSlope(L); return new THREE.Vector3(0, -Math.sin(s), Math.cos(s)); };
    const legLen = (f, L) => f[L + 'UpLeg'].distanceTo(f[L + 'Leg']) + f[L + 'Leg'].distanceTo(f[L + 'Foot']);
    pl.group.updateMatrixWorld(true);
    const wp = (bn) => new THREE.Vector3().setFromMatrixPosition(bn.matrixWorld);
    const ourLeg = wp(B.thigh_L).distanceTo(wp(B.shin_L)) + wp(B.shin_L).distanceTo(wp(B.foot_L));
    const sLeg = ourLeg / legLen(T0, 'Left');
    const S = 96, names = ['hips', 'spine', 'chest', 'neck', 'head', 'upperarm_L', 'forearm_L', 'upperarm_R', 'forearm_R', 'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R'];
    const outQ = Object.fromEntries(names.map((n) => [n, []])); const rootY = [], sway = [], hipYs = [], hipXs = [], lFoot = [], flight = [];
    let ground = 1e9; for (let i = I; i <= J; i++) { const f = frames[i]; ground = Math.min(ground, f.LeftToeBase.y, f.LeftFoot.y, f.RightToeBase.y, f.RightFoot.y); }
    const basis = (left, up) => { const x = left.clone().normalize(); const z = x.clone().cross(up).normalize(); const y = z.clone().cross(x).normalize(); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)); };
    const swing = (Wp, rest, target) => { const now = rest.clone().applyQuaternion(Wp).normalize(); return new THREE.Quaternion().setFromUnitVectors(now, target.clone().normalize()).multiply(Wp); };
    const local = (Wp, W) => Wp.clone().invert().multiply(W);
    // replace a segment's sideways part (along the chest's left axis) with a fixed outward lean
    const ARM_OUT = 0.95, FORE_OUT = -0.12, KEEP = 0.1;
    const steadyX = (v, Wc, side, out) => { const len = v.length(); const ax = new THREE.Vector3(1, 0, 0).applyQuaternion(Wc);
      const lat = v.dot(ax); const rest = v.clone().addScaledVector(ax, -lat);
      return rest.addScaledVector(ax, (side * out * len) * (1 - KEEP) + lat * KEEP); };
    const samples = [];
    const LEG_GAIN = { thigh_L: 1.12, thigh_R: 1.12, shin_L: 1.65, shin_R: 1.65, foot_L: 1.25, foot_R: 1.25 }, FLIGHT = 1.0;   // cartoon game run: big heel kick, compact stride
    for (let s = 0; s < S; s++) {
      const f = at(I + (J - I) * s / S);
      const P = (k) => f[k].clone().applyAxisAngle(Y, -yaw);
      const d = (a, c) => { const v = P(c).sub(P(a)); if (v.lengthSq() < 1e-6) throw new Error(`zero-length segment ${a}->${c}`); return v; };
      const W = {};
      W.hips = basis(d('RightUpLeg', 'LeftUpLeg'), d('Hips', 'Spine1'));
      W.spine = swing(W.hips, restDir(B.chest), d('LowerBack', 'Spine1'));
      W.chest = basis(d('RightArm', 'LeftArm'), d('Spine1', 'Neck1'));   // (CMU 'Neck' sits on 'Spine1')
      W.neck = swing(W.chest, restDir(B.head), d('Neck1', 'Head'));
      W.head = swing(W.neck, new THREE.Vector3(0, 1, 0), d('Head', 'Head_end'));
      for (const [s1, L] of [['_L', 'Left'], ['_R', 'Right']]) {
        // arms swing forward and back (and the elbow folds) as recorded, but
        // their sideways position is held steady: just outside the body, never
        // crossing in front and never flicking out to the side
        const side = L === 'Left' ? 1 : -1;
        W['upperarm' + s1] = swing(W.chest, restDir(B['forearm' + s1]), steadyX(d(L + 'Arm', L + 'ForeArm'), W.chest, side, ARM_OUT));
        W['forearm' + s1] = swing(W['upperarm' + s1], restDir(B['hand' + s1]), steadyX(d(L + 'ForeArm', L + 'Hand'), W.chest, side, FORE_OUT));
        W['thigh' + s1] = swing(W.hips, restDir(B['shin' + s1]), d(L + 'UpLeg', L + 'Leg'));
        W['shin' + s1] = swing(W['thigh' + s1], restDir(B['foot' + s1]), d(L + 'Leg', L + 'Foot'));
        W['foot' + s1] = swing(W['shin' + s1], restFoot(L), d(L + 'Foot', L + 'ToeBase'));
      }
      const parentOf = { hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', upperarm_L: 'chest', forearm_L: 'upperarm_L', upperarm_R: 'chest', forearm_R: 'upperarm_R', thigh_L: 'hips', shin_L: 'thigh_L', foot_L: 'shin_L', thigh_R: 'hips', shin_R: 'thigh_R', foot_R: 'shin_R' };
      const qs = {}; for (const n of names) qs[n] = (parentOf[n] ? local(W[parentOf[n]], W[n]) : W[n]).normalize();
      samples.push({ qs, mocapLow: Math.min(f.LeftToeBase.y, f.LeftFoot.y, f.RightToeBase.y, f.RightFoot.y) - ground });
      hipXs.push(P('Hips').x); lFoot.push(Math.min(f.LeftFoot.y, f.LeftToeBase.y));
    }
    // a running (not jogging) leg action: each leg joint swings further from its
    // average pose (bigger knee drive and heel kick), and more flight between steps
    for (const [n, k] of Object.entries(LEG_GAIN)) {
      const m = new THREE.Vector4(); const ref = samples[0].qs[n];
      for (const sm of samples) { const q = sm.qs[n]; const sg = q.dot(ref) < 0 ? -1 : 1; m.x += q.x * sg; m.y += q.y * sg; m.z += q.z * sg; m.w += q.w * sg; }
      const mean = new THREE.Quaternion(m.x, m.y, m.z, m.w).normalize(), inv = mean.clone().invert();
      for (const sm of samples) { const dq = inv.clone().multiply(sm.qs[n]); if (dq.w < 0) { dq.x = -dq.x; dq.y = -dq.y; dq.z = -dq.z; dq.w = -dq.w; }
        const ang = 2 * Math.acos(Math.min(1, dq.w)), sn = Math.sqrt(Math.max(0, 1 - dq.w * dq.w));
        if (sn > 1e-6) { const ax = new THREE.Vector3(dq.x / sn, dq.y / sn, dq.z / sn); sm.qs[n] = mean.clone().multiply(new THREE.Quaternion().setFromAxisAngle(ax, ang * k)); } }
    }
    const minLow = Math.min(...samples.map((sm) => sm.mocapLow));
    for (const sm of samples) {
      for (const n of names) { const q = sm.qs[n]; B[n].quaternion.copy(q); outQ[n].push(...q.toArray().map((v) => +v.toFixed(4))); }
      B.hand_L.quaternion.identity(); B.hand_R.quaternion.identity();
      // height: plant the lowest foot, then add the recorded flight height
      pl.body.position.set(0, 0, 0); pl.group.updateMatrixWorld(true);
      const low = Math.min(...pl.footPts.map(([bone, pts]) => Math.min(...pts.map((q) => q.clone().applyMatrix4(bone.matrixWorld).y))));
      rootY.push(-low + sm.mocapLow * sLeg + (FLIGHT - 1) * (sm.mocapLow - minLow) * sLeg);   // extra lift only in the air
      flight.push((sm.mocapLow - minLow) * sLeg * FLIGHT);   // how high the lowest foot is off the road (0 while planted)
    }
    const mx = hipXs.reduce((a, c) => a + c, 0) / S;
    for (const x of hipXs) sway.push(+(-(x - mx) * sLeg).toFixed(4));   // runner faces -z in the world: its left is world -x
    return { I, J, cost: best.cost, stride: (J - I) / FPS, S, names, q: outQ, rootY, sway, lFoot, flight, sLeg };
  }, clipName);
  res.name = clipName; results.push(res);
  console.log(`${clipName}: loop frames ${res.I}-${res.J} (${res.stride.toFixed(3)} s per stride pair), match cost ${res.cost.toFixed(2)}`);
  }
  if (errs.length) console.log('errors', errs);
  // post-process: start every clip at the same moment (left foot planted),
  // then smooth each track to its first harmonics: removes the capture jitter
  // and makes the loop seamless (a Fourier series is periodic by nature)
  const smooth = (arr, S) => { const out = new Array(S).fill(0); const a0 = arr.reduce((x, y) => x + y, 0) / S;
    for (let i = 0; i < S; i++) out[i] = a0;
    for (let h = 1; h <= HARMONICS; h++) { let ca = 0, sb = 0; for (let i = 0; i < S; i++) { const t = 2 * Math.PI * h * i / S; ca += arr[i] * Math.cos(t); sb += arr[i] * Math.sin(t); }
      ca *= 2 / S; sb *= 2 / S; for (let i = 0; i < S; i++) { const t = 2 * Math.PI * h * i / S; out[i] += ca * Math.cos(t) + sb * Math.sin(t); } }
    return out; };
  const jerk = (q, S) => { let m = 0; for (let i = 0; i < S; i++) { const a = (i + S - 1) % S, c = (i + 1) % S; for (let k = 0; k < 4; k++) m = Math.max(m, Math.abs(q[a * 4 + k] - 2 * q[i * 4 + k] + q[c * 4 + k])); } return m; };
  const clips = results.map((r) => {
    const S = r.S, start = r.lFoot.indexOf(Math.min(...r.lFoot));
    const rot = (arr, w = 1) => { const o = []; for (let i = 0; i < S; i++) { const k = (i + start) % S; for (let c = 0; c < w; c++) o.push(arr[k * w + c]); } return o; };
    const q = {}; let jb = 0, ja = 0;
    for (const n of r.names) {
      const t = rot(r.q[n], 4);
      for (let i = 1; i <= S; i++) { const a = (i - 1) * 4, b = (i % S) * 4; let d = 0; for (let k = 0; k < 4; k++) d += t[a + k] * t[b + k];   // one hemisphere
        if (d < 0 && i < S) for (let k = 0; k < 4; k++) t[b + k] = -t[b + k]; }
      let seam = 0; for (let k = 0; k < 4; k++) seam += t[(S - 1) * 4 + k] * t[k]; if (seam < 0) console.log('warning: sign flip across the loop for', n);
      const comps = [0, 1, 2, 3].map((k) => smooth(t.filter((_, i) => i % 4 === k), S)); const sm = [];
      for (let i = 0; i < S; i++) { const v = comps.map((c) => c[i]); const l = Math.hypot(...v); sm.push(...v.map((x) => +(x / l).toFixed(4))); }
      jb = Math.max(jb, jerk(t, S)); ja = Math.max(ja, jerk(sm, S)); q[n] = sm;
    }
    console.log(`${r.name}: starts at left-foot plant (sample ${start}); jitter ${jb.toFixed(4)} -> ${ja.toFixed(4)}`);
    return { src: r.name, samples: S, stride: +r.stride.toFixed(4), bones: r.names, q, rootY: smooth(rot(r.rootY), S).map((v) => +v.toFixed(4)), sway: smooth(rot(r.sway), S).map((v) => +v.toFixed(4)), flight: smooth(rot(r.flight), S).map((v) => +Math.max(0, v).toFixed(4)) };
  });
  const body = `// Baked by scripts/mocap/bake-run.cjs from CMU motion capture (mocap.cs.cmu.edu): ${clipNames.join(', ')}.\n` +
    `// Each: one stride pair, ${clips[0].samples} samples, starting at the left foot plant, smoothed to ${HARMONICS} harmonics.\n` +
    `export const RUN_CLIPS = ${JSON.stringify(clips)};\nexport const RUN_CLIP = RUN_CLIPS[0];\n`;
  fs.writeFileSync(out, body); console.log('wrote', out, (body.length / 1024).toFixed(0) + ' KB');
  await b.close();
})();
