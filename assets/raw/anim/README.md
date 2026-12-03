# Runner animation source

`runner-mixamo.glb`: our runner auto-rigged and animated (Meshy AI, Mixamo-style
skeleton), supplied by the client. Clips: Running (0.633 s), Walking, Run_02, Run_03.

The game plays the **Running** clip, retargeted exactly (no adjustments) onto the
game's own runner model, which keeps our hair and gloves:

    node scripts/mocap/bake-glb.cjs assets/raw/anim/runner-mixamo.glb Running   # with public/ served on :8080

which writes `public/js/runclip.js`. Then re-render the How to Play sprite with
`node scripts/build-runner-sprite.cjs`.

## The girl

`girl-mixamo.glb`: the girl, auto-rigged and animated in Meshy (Mixamo-style
skeleton, clips Running and Walking), supplied by the client.

    node scripts/rig-girl.mjs                         # -> public/assets/models/runner-girl.glb (game skeleton)
    RUNNER=runner-girl node scripts/build-runner-clean.mjs   # -> runner-girl-clean.webp / runner-girl-outfit.webp
    node scripts/mocap/bake-glb.cjs assets/raw/anim/runner-mixamo.glb Running public/js/runclip-girl.js

She runs with the boy's approved Running clip (retargeted onto her rig), so both
move the same. Which runner the game uses: `RUNNER_MODEL` in public/js/config.js
('runner-girl' or 'runner'). Bake the clip with that model active (the bake
targets the runner the game has loaded), and re-render the How to Play sprite
with scripts/build-runner-sprite.cjs.
