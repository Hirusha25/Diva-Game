# Runner animation source

`runner-mixamo.glb`: our runner auto-rigged and animated (Meshy AI, Mixamo-style
skeleton), supplied by the client. Clips: Running (0.633 s), Walking, Run_02, Run_03.

The game plays the **Running** clip, retargeted exactly (no adjustments) onto the
game's own runner model, which keeps our hair and gloves:

    node scripts/mocap/bake-glb.cjs assets/raw/anim/runner-mixamo.glb Running   # with public/ served on :8080

which writes `public/js/runclip.js`. Then re-render the How to Play sprite with
`node scripts/build-runner-sprite.cjs`.
