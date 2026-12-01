# Running motion capture

`09_01.bvh`: subject 9, trial 1 ("run") from the CMU Graphics Lab Motion Capture
Database, http://mocap.cs.cmu.edu (created with funding from NSF EIA-0196217).
The database terms allow use in commercial products; the raw data itself may not
be resold.

The game plays one stride pair of it, retargeted onto the runner:

    node scripts/mocap/bake-run.cjs assets/raw/mocap 09_01   # with public/ served on :8080

which writes `public/js/runclip.js`. `scripts/mocap/analyse.mjs` draws stick figures
of candidate clips for choosing another one.
