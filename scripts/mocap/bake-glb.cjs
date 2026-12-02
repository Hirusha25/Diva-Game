/**
 * Bake a running clip from a rigged GLB (Mixamo-style skeleton, e.g. a Meshy
 * auto-rig of our own runner) onto the game's runner, exactly: each runner
 * bone is aligned with the matching body segment, frame by frame, with no
 * changes to the motion.
 *   (serve public/ on :8080)  node scripts/mocap/bake-glb.cjs <glb> <clip name> [out.js]
 */
const { chromium } = require('playwright'); const fs = require('fs');
const [glb, clipName, out = 'public/js/runclip.js'] = process.argv.slice(2);
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
  const p = await b.newPage({ viewport: { width: 200, height: 200 } }); const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.text().startsWith('src units')) console.log(m.text()); });
  await p.route('**/bake/src.glb', (r) => r.fulfill({ body: fs.readFileSync(glb), contentType: 'model/gltf-binary' }));
  await p.goto('http://127.0.0.1:8080/'); await p.waitForFunction('window.__gameReady', null, { timeout: 180000 });
  const res = await p.evaluate(async (clipName) => {
    const THREE = await import('/vendor/three/build/three.module.js');
    const { GLTFLoader } = await import('/vendor/three/examples/jsm/loaders/GLTFLoader.js');
    const g = await new GLTFLoader().loadAsync('/bake/src.glb');
    const clip = g.animations.find((a) => a.name === clipName); if (!clip) throw new Error('no clip ' + clipName + ' in ' + g.animations.map((a) => a.name));
    const by = {}; g.scene.traverse((o) => { if (o.isBone) by[o.name.replace('mixamorig:', '').replace('mixamorig', '')] = o; });
    g.scene.updateMatrixWorld(true); const bind = {}; for (const k in by) bind[k] = new THREE.Vector3().setFromMatrixPosition(by[k].matrixWorld);   // rest pose (same model as ours)
    const wq = (o) => { const q = new THREE.Quaternion(); o.matrixWorld.decompose(new THREE.Vector3(), q, new THREE.Vector3()); return q; };
    const bindQ = {}; for (const k in by) bindQ[k] = wq(by[k]);   // rest world rotations (full, incl. twist)
    const mixer = new THREE.AnimationMixer(g.scene); mixer.clipAction(clip).play();
    const at = (t) => { mixer.setTime(t); g.scene.updateMatrixWorld(true); const o = {}; for (const k in by) o[k] = new THREE.Vector3().setFromMatrixPosition(by[k].matrixWorld); return o; };
    const S = 96, dur = clip.duration;
    // facing: average of (left x up) over the loop; the clip loops by construction
    const Y = new THREE.Vector3(0, 1, 0); let fx = 0, fz = 0;
    for (let s = 0; s < S; s++) { const f = at(dur * s / S); const left = f.LeftUpLeg.clone().sub(f.RightUpLeg); const fw = left.clone().cross(Y); fx += fw.x; fz += fw.z; }
    // (left x up) points forward for a body with +x left
    const yaw = Math.atan2(fx, fz);
    const pl = window.__game.player, B = pl.bones;
    pl.reset(); pl.group.position.set(0, 0, 0); pl.body.rotation.set(0, 0, 0); pl.body.position.set(0, 0, 0);
    const restDir = (child) => child.position.clone().normalize();
    const T0 = at(0);
    const footRest = (L) => bind[L + 'ToeBase'].clone().sub(bind[L + 'Foot']).normalize();
    const basis = (left, up) => { const x = left.clone().normalize(); const z = x.clone().cross(up).normalize(); const y = z.clone().cross(x).normalize(); return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z)); };
    const swing = (Wp, rest, target) => { const now = rest.clone().applyQuaternion(Wp).normalize(); return new THREE.Quaternion().setFromUnitVectors(now, target.clone().normalize()).multiply(Wp); };
    const local = (Wp, W) => Wp.clone().invert().multiply(W);
    const names = ['hips', 'spine', 'chest', 'neck', 'head', 'upperarm_L', 'forearm_L', 'hand_L', 'upperarm_R', 'forearm_R', 'hand_R', 'thigh_L', 'shin_L', 'foot_L', 'thigh_R', 'shin_R', 'foot_R'];
    const parentOf = { hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', upperarm_L: 'chest', forearm_L: 'upperarm_L', hand_L: 'forearm_L', upperarm_R: 'chest', forearm_R: 'upperarm_R', hand_R: 'forearm_R', thigh_L: 'hips', shin_L: 'thigh_L', foot_L: 'shin_L', thigh_R: 'hips', shin_R: 'thigh_R', foot_R: 'shin_R' };
    // our foot bone's rest "toe" direction in its own space, measured from the rest pose in the source (same model)
    pl.group.updateMatrixWorld(true);
    const ourFootRest = (sd, L) => { const d = footRest(L).applyAxisAngle(Y, -yaw); const wq = new THREE.Quaternion(); B['foot_' + sd].getWorldQuaternion(wq);
      const gq = new THREE.Quaternion(); pl.group.getWorldQuaternion(gq); const dq = gq.clone().invert().multiply(wq); return d.applyQuaternion(dq.invert()).normalize(); };
    const footRestL = ourFootRest('L', 'Left'), footRestR = ourFootRest('R', 'Right');
    // our rest world rotations (identity local rotations = the bind pose of our rig), relative to the rig root
    for (const n of names) B[n].quaternion.identity(); pl.group.updateMatrixWorld(true);
    const rigRoot = B.hips.parent, rootInv = wq(rigRoot).invert();
    const ourBindQ = {}; for (const n of names) ourBindQ[n] = rootInv.clone().multiply(wq(B[n]));
    const Ry = new THREE.Quaternion().setFromAxisAngle(Y, -yaw), RyInv = Ry.clone().invert();
    const LEG = { thigh_L: 'LeftUpLeg', shin_L: 'LeftLeg', foot_L: 'LeftFoot', thigh_R: 'RightUpLeg', shin_R: 'RightLeg', foot_R: 'RightFoot' };
    const q = Object.fromEntries(names.map((n) => [n, []])), low = [], hipY = [];
    for (let s = 0; s < S; s++) {
      const f = at(dur * s / S); const P = (k) => f[k].clone().applyAxisAngle(Y, -yaw); const d = (a, c) => P(c).sub(P(a));
      const W = {};
      W.hips = basis(d('RightUpLeg', 'LeftUpLeg'), d('Hips', 'Spine1'));
      W.spine = swing(W.hips, restDir(B.chest), d('Spine', 'Spine2'));
      W.chest = basis(d('RightArm', 'LeftArm'), d('Spine1', 'Head'));   // (this rig's Neck joint sits below Spine2)
      W.neck = swing(W.chest, restDir(B.head), d('Neck', 'Head'));
      W.head = swing(W.neck, new THREE.Vector3(0, 1, 0), d('Head', 'HeadTop_End'));
      for (const [sd, L] of [['L', 'Left'], ['R', 'Right']]) {
        W['upperarm_' + sd] = swing(W.chest, restDir(B['forearm_' + sd]), d(L + 'Arm', L + 'ForeArm'));
        W['forearm_' + sd] = swing(W['upperarm_' + sd], restDir(B['hand_' + sd]), d(L + 'ForeArm', L + 'Hand'));
        W['hand_' + sd] = W['forearm_' + sd].clone();
        W['thigh_' + sd] = swing(W.hips, restDir(B['shin_' + sd]), d(L + 'UpLeg', L + 'Leg'));
        W['shin_' + sd] = swing(W['thigh_' + sd], restDir(B['foot_' + sd]), d(L + 'Leg', L + 'Foot'));
        W['foot_' + sd] = swing(W['shin_' + sd], sd === 'L' ? footRestL : footRestR, d(L + 'Foot', L + 'ToeBase'));
      }
      // legs: the source bone's full rotation change from its rest pose (twist included), so knees and
      // ankles bend about the right axes and the lower legs keep their shape
      for (const [n, k] of Object.entries(LEG)) { const delta = Ry.clone().multiply(wq(by[k])).multiply(bindQ[k].clone().invert()).multiply(RyInv); W[n] = delta.multiply(ourBindQ[n]); }
      for (const n of names) { const lq = (parentOf[n] ? local(W[parentOf[n]], W[n]) : W[n]).normalize(); q[n].push(...lq.toArray().map((v) => +v.toFixed(4))); }
      low.push(Math.min(f.LeftFoot.y, f.LeftToeBase.y, f.RightFoot.y, f.RightToeBase.y)); hipY.push(f.Hips.y);
    }
    // flight: the lowest foot's height above its lowest point over the loop, in our units
    // scale by leg length (the source is our own model, so proportions match)
    pl.reset(); pl.group.updateMatrixWorld(true); const wp = (bn) => new THREE.Vector3().setFromMatrixPosition(bn.matrixWorld);
    const ourLeg = wp(B.thigh_L).distanceTo(wp(B.shin_L)) + wp(B.shin_L).distanceTo(wp(B.foot_L));
    const srcLeg = T0.LeftUpLeg.distanceTo(T0.LeftLeg) + T0.LeftLeg.distanceTo(T0.LeftFoot);
    const k = ourLeg / srcLeg, mn = Math.min(...low), ext = srcLeg, ourH = ourLeg;
    console.log('src units: ext', ext, 'low', Math.min(...low), Math.max(...low), 'hipY', Math.min(...hipY), Math.max(...hipY), 'ourH', ourH);
    return { S, dur, yaw, names, q, flight: low.map((v) => +((v - mn) * k).toFixed(4)), k };
  }, clipName);
  if (errs.length) console.log('errors', errs);
  console.log(`${clipName}: ${res.dur.toFixed(3)} s per loop, facing yaw ${(res.yaw * 180 / Math.PI).toFixed(1)} deg, max flight ${Math.max(...res.flight).toFixed(3)}`);
  const clip = { src: clipName, exact: true, samples: res.S, stride: +res.dur.toFixed(4), bones: res.names, q: res.q, rootY: new Array(res.S).fill(0), sway: new Array(res.S).fill(0), flight: res.flight };
  fs.writeFileSync(out, `// Baked by scripts/mocap/bake-glb.cjs from ${glb.split('/').pop()} clip "${clipName}" (exact, no adjustments). ${res.S} samples per loop.\nexport const RUN_CLIPS = [${JSON.stringify(clip)}];\nexport const RUN_CLIP = RUN_CLIPS[0];\n`);
  console.log('wrote', out); await b.close();
})();
