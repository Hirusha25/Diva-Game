/**
 * Copy the boy's run onto the girl's rig as closely as possible.
 * Both game rigs share the same 17 bones with identity rest rotations, so the boy's clip
 * gives each bone's rotation from its rest pose. The girl's bones take the same rotation,
 * corrected only for the different rest direction of each segment (her arms rest wider,
 * her spine tilts slightly), so every segment points the same way and twists the same way
 * as his, frame by frame (her shins also rest at a slant). Hips and feet keep his exact rotation,
 * so the soles meet the road as his do.
 *   (serve public/ on :8080)  node scripts/mocap/retarget-clip.cjs [out.js]
 */
const { chromium } = require('playwright'); const fs = require('fs');
const out = process.argv[2] || 'public/js/runclip-girl.js';
(async () => {
  const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
  const p = await b.newPage({ viewport: { width: 100, height: 100 } }); const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('http://127.0.0.1:8080/'); await p.waitForFunction('window.__gameReady', null, { timeout: 180000 });
  const clip = await p.evaluate(async () => {
    const THREE = await import('/vendor/three/build/three.module.js');
    const boyC = (await import('/js/runclip.js?' + Date.now())).RUN_CLIP, girlOld = (await import('/js/runclip-girl.js?' + Date.now())).RUN_CLIP;
    const Bb = window.__game.runners.male.bones, Bg = window.__game.runners.female.bones;
    const parentOf = { hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck', upperarm_L: 'chest', forearm_L: 'upperarm_L', hand_L: 'forearm_L', upperarm_R: 'chest', forearm_R: 'upperarm_R', hand_R: 'forearm_R', thigh_L: 'hips', shin_L: 'thigh_L', foot_L: 'shin_L', thigh_R: 'hips', shin_R: 'thigh_R', foot_R: 'shin_R' };
    // segment of each bone = direction to its child at rest (identity rest: model space)
    const childOf = { spine: 'chest', chest: 'neck', neck: 'head', upperarm_L: 'forearm_L', forearm_L: 'hand_L', upperarm_R: 'forearm_R', forearm_R: 'hand_R', thigh_L: 'shin_L', shin_L: 'foot_L', thigh_R: 'shin_R', shin_R: 'foot_R' };
    const R = {};
    for (const n of boyC.bones) {
      const c = childOf[n] || (n.startsWith('hand_') ? 'hand_' + n.slice(5) : null);
      if (childOf[n]) R[n] = new THREE.Quaternion().setFromUnitVectors(Bg[c].position.clone().normalize(), Bb[c].position.clone().normalize());
      else R[n] = new THREE.Quaternion();
    }
    R.hand_L = R.forearm_L.clone(); R.hand_R = R.forearm_R.clone();   // the hand moves with its forearm
    const S = boyC.samples, q = Object.fromEntries(boyC.bones.map((n) => [n, []]));
    for (let s = 0; s < S; s++) {
      const Wb = {}, Wg = {};
      for (const n of boyC.bones) {   // bones are listed parent-first
        const L = new THREE.Quaternion().fromArray(boyC.q[n], s * 4);
        Wb[n] = parentOf[n] ? Wb[parentOf[n]].clone().multiply(L) : L.clone();
        Wg[n] = Wb[n].clone().multiply(R[n]);
        const lq = (parentOf[n] ? Wg[parentOf[n]].clone().invert().multiply(Wg[n]) : Wg[n]).normalize();
        q[n].push(...lq.toArray().map((v) => +v.toFixed(4)));
      }
    }
    return { ...girlOld, src: boyC.src, q };
  });
  if (errs.length) console.log('errors', errs);
  fs.writeFileSync(out, `// The boy's run (public/js/runclip.js) copied onto the girl's rig by scripts/mocap/retarget-clip.cjs:\n// every segment points and twists as his does. ${clip.samples} samples per loop.\nexport const RUN_CLIPS = [${JSON.stringify(clip)}];\nexport const RUN_CLIP = RUN_CLIPS[0];\n`);
  console.log('wrote', out); await b.close();
})();
