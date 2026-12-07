import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/**
 * Loads every runtime asset with one progress callback.
 * Returns { busStand, asphalt, shadows, clouds, trees, bushes, leaf } (sprites are {map, aspect}).
 */
export async function loadAssets(onProgress = () => {}) {
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_url, loaded, total) => onProgress(loaded / total);

  const gltf = new GLTFLoader(manager);
  gltf.setMeshoptDecoder(MeshoptDecoder);
  const tex = new THREE.TextureLoader(manager);

  const loadTex = (url, { srgb = true, repeat = false } = {}) => new Promise((resolve, reject) => {
    tex.load(url, (t) => {
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      if (repeat) { t.wrapS = t.wrapT = THREE.MirroredRepeatWrapping; }
      t.anisotropy = 4;
      resolve(t);
    }, undefined, reject);
  });
  // Hosted single-file builds (see scripts/build-artifact.mjs) embed the model
  // bytes and JSON on window.__DIVA_INLINE, because strict CSPs refuse fetch()
  // on data: URLs. Images still load fine from data: URIs via <img>.
  const inline = globalThis.__DIVA_INLINE || {};
  // iPhone / iPad (every browser there is WebKit) and Safari: the page may only hold so much
  // ImageBitmap texture data; past that a texture uploads as black, and the runner (six 2048px
  // maps between the two models) showed as a black silhouette. Textures decoded through <img>
  // are not under that cap, so the models load theirs that way there. `?imgtex=1` forces it for testing.
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  const appleWebKit = /iP(hone|ad|od)/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) || /^((?!chrome|android).)*safari/i.test(ua);
  const imgTextures = !!inline.models || appleWebKit || /[?&]imgtex=1/.test(location.search);
  const nativeBitmap = globalThis.createImageBitmap;
  if (imgTextures) {
    // GLTFLoader prefers ImageBitmapLoader (fetch + blob:) for embedded textures; it falls back
    // to the <img>-based TextureLoader when createImageBitmap is missing (strict hosted CSPs need that too).
    globalThis.createImageBitmap = undefined;
  }
  const loadGltf = (url) => new Promise((resolve, reject) => {
    const b64 = inline.models?.[url];
    if (b64) {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      gltf.parse(bytes.buffer, '', resolve, reject);
    } else {
      gltf.load(url, resolve, undefined, reject);
    }
  });
  const loadJson = (url) => inline.json?.[url]
    ? Promise.resolve(inline.json[url])
    : fetch(url).then((r) => r.json());

  // both runners: the player's gender (chosen at sign-up) picks one
  const [boyGltf, girlGltf] = await Promise.all([loadGltf('assets/models/runner.glb'), loadGltf('assets/models/runner-girl.glb')]);
  if (imgTextures && !inline.models) globalThis.createImageBitmap = nativeBitmap;   // only the models needed it
  // Diva pack collectibles (scripts/build-packs.mjs) and the runner's clean-shirt map
  const packMeta = await loadJson('assets/textures/packs/packs.json');
  const packUrls = { 'pack-gardenia': 'assets/textures/packs/pack-gardenia.webp', 'pack-jasmine': 'assets/textures/packs/pack-jasmine.webp',
    'pack-lotus': 'assets/textures/packs/pack-lotus.webp', 'pack-rose': 'assets/textures/packs/pack-rose.webp', 'pack-sepalika': 'assets/textures/packs/pack-sepalika.webp' };
  const packs = await Promise.all(Object.entries(packUrls).map(async ([name, url]) => ({ name, map: await loadTex(url), aspect: packMeta[name].aspect })));
  const [boyClean, boyOutfit, girlClean, girlOutfit] = await Promise.all([loadTex('assets/textures/runner-clean.webp'), loadTex('assets/textures/runner-outfit.webp', { srgb: false }),
    loadTex('assets/textures/runner-girl-clean.webp'), loadTex('assets/textures/runner-girl-outfit.webp', { srgb: false })]);
  const [busMap, smokeMap, bonusMap, bananaMap] = await Promise.all([loadTex('assets/textures/props2/bus.webp'), loadTex('assets/textures/props2/smoke.webp'), loadTex('assets/ui/flower-bubble.webp'), loadTex('assets/textures/props2/banana.webp')]);
  const stainMeta = await loadJson('assets/textures/stains/stains.json');
  const stainUrls = { 'mud-1': ['assets/textures/stains/mud-1.webp', 2.4, 3.2], 'mud-2': ['assets/textures/stains/mud-2.webp', 2.3, 3.0], 'sand-1': ['assets/textures/stains/sand-1.webp', 2.3, 2.9] };   // width and length on the road, metres
  const stains = await Promise.all(Object.entries(stainUrls).map(async ([name, [url, width, length]]) => ({ name, width, length, map: await loadTex(url), aspect: stainMeta[name].aspect })));
  // sharp artwork pasted onto the bus stop's panels (scripts/build-busstop-art.mjs)
  // (full literal paths: the single-file build inlines textures by path)
  const [bsPoster, bsSign, bsRoof] = await Promise.all(['assets/textures/busstop/poster.webp', 'assets/textures/busstop/sign.webp', 'assets/textures/busstop/roof.webp'].map((u) => loadTex(u)));
  const coverMeta = { ...(await loadJson('assets/ui/cover.json')), ...(await loadJson('assets/ui/reg/register.json')) };
  const coverImages = {
    bg: 'assets/ui/cover-bg.webp',
    glow: 'assets/ui/glow.webp', hcb: 'assets/ui/hcb.webp', logo: 'assets/ui/logo.webp',
    tagline: 'assets/ui/tagline.webp', heroes: 'assets/ui/heroes.webp', ribbon: 'assets/ui/ribbon.webp', start: 'assets/ui/start.webp',
    // registration screen (scripts/build-register.mjs)
    panel: 'assets/ui/reg/panel.webp', header: 'assets/ui/reg/header.webp', fieldName: 'assets/ui/reg/fieldName.webp', fieldPhone: 'assets/ui/reg/fieldPhone.webp', divider: 'assets/ui/reg/divider.webp', male: 'assets/ui/reg/male.webp', female: 'assets/ui/reg/female.webp', card: 'assets/ui/reg/card.webp', banner: 'assets/ui/reg/banner.webp', cardPlain: 'assets/ui/reg/cardPlain.webp', button: 'assets/ui/reg/button.webp', tick: 'assets/ui/reg/tick.webp', submit: 'assets/ui/reg/submit.webp',
  };
  const treeMeta = await loadJson('assets/textures/trees.json');
  const cloudMeta = await loadJson('assets/textures/clouds.json');
  const bushMeta = await loadJson('assets/textures/bushes.json');
  const propMeta = await loadJson('assets/textures/props.json');

  const [asphalt, shadows, leaf, busStandMap, bushLongMap, bushLong2, bushLong3, bushLong4, bunch1, bunch2, bunch3, longL1, longL2, bunchL1, bunchL2, bunchL3] = await Promise.all([
    loadTex('assets/textures/asphalt.webp', { repeat: true }),
    loadTex('assets/textures/tree-shadows.webp', { srgb: false, repeat: true }),
    loadTex('assets/textures/leaf.webp'),
    loadTex('assets/textures/bus-stand.webp'),
    loadTex('assets/textures/bush-long.webp'),
    loadTex('assets/textures/bush-long-2.webp'),
    loadTex('assets/textures/bush-long-3.webp'),
    loadTex('assets/textures/bush-long-4.webp'),
    loadTex('assets/textures/bunch-1.webp'),
    loadTex('assets/textures/bunch-2.webp'),
    loadTex('assets/textures/bunch-3.webp'),
    loadTex('assets/textures/long-L1.webp'),
    loadTex('assets/textures/long-L2.webp'),
    loadTex('assets/textures/bunch-L1.webp'),
    loadTex('assets/textures/bunch-L2.webp'),
    loadTex('assets/textures/bunch-L3.webp'),
  ]);
  const busStand = { map: busStandMap, aspect: propMeta['bus-stand'].aspect };
  const bushLong = { map: bushLongMap, aspect: propMeta['bush-long'].aspect };
  const bushLongs = [
    bushLong,
    { map: bushLong2, aspect: propMeta['bush-long-2'].aspect },
    { map: bushLong3, aspect: propMeta['bush-long-3'].aspect },
    { map: bushLong4, aspect: propMeta['bush-long-4'].aspect },
  ];
  const bunches = [
    { map: bunch1, aspect: propMeta['bunch-1'].aspect },
    { map: bunch2, aspect: propMeta['bunch-2'].aspect },
    { map: bunch3, aspect: propMeta['bunch-3'].aspect },
  ];
  const leftLongs = [
    { map: longL1, aspect: propMeta['long-L1'].aspect },
    { map: longL2, aspect: propMeta['long-L2'].aspect },
  ];
  const leftBunches = [
    { map: bunchL1, aspect: propMeta['bunch-L1'].aspect },
    { map: bunchL2, aspect: propMeta['bunch-L2'].aspect },
    { map: bunchL3, aspect: propMeta['bunch-L3'].aspect },
  ];
  const treeFiles = [
    ['tree-1', 'assets/textures/tree-1.webp'],
    ['tree-2', 'assets/textures/tree-2.webp'],
    ['tree-3', 'assets/textures/tree-3.webp'],
    ['tree-4', 'assets/textures/tree-4.webp'],
  ];
  const trees = await Promise.all(treeFiles.map(async ([key, url]) => ({
    map: await loadTex(url),
    aspect: treeMeta[key].aspect,
  })));
  // Literal paths (not template strings) so the single-file build can inline them.
  const cloudFiles = [
    ['cloud-1', 'assets/textures/cloud-1.webp'],
    ['cloud-2', 'assets/textures/cloud-2.webp'],
    ['cloud-3', 'assets/textures/cloud-3.webp'],
    ['cloud-4', 'assets/textures/cloud-4.webp'],
  ];
  const cardFiles = [
    ['leaf1', 'assets/textures/card-leaf-1.webp'],
    ['leaf2', 'assets/textures/card-leaf-2.webp'],
    ['leaf3', 'assets/textures/card-leaf-3.webp'],
    ['white', 'assets/textures/card-flower-white.webp'],
    ['pink', 'assets/textures/card-flower-pink.webp'],
  ];
  const cards = {};
  for (const [key, url] of cardFiles) cards[key] = await loadTex(url);
  const bushFiles = [
    ['bush-1', 'assets/textures/bush-1.webp'],
    ['bush-2', 'assets/textures/bush-2.webp'],
    ['bush-3', 'assets/textures/bush-3.webp'],
    ['bush-4', 'assets/textures/bush-4.webp'],
  ];
  const bushes = await Promise.all(bushFiles.map(async ([key, url]) => ({
    map: await loadTex(url),
    aspect: bushMeta[key].aspect,
    side: bushMeta[key].side,
  })));
  const clouds = await Promise.all(cloudFiles.map(async ([key, url]) => ({
    map: await loadTex(url),
    aspect: cloudMeta[key].aspect,
  })));

  return {
    busStand,
    runners: { male: { model: boyGltf.scene, clean: boyClean, outfit: boyOutfit }, female: { model: girlGltf.scene, clean: girlClean, outfit: girlOutfit } },
    busStopArt: { poster: bsPoster, sign: bsSign, roof: bsRoof },
    packs,
    stains,
    roadProps: { bus: busMap, smoke: smokeMap, bonus: bonusMap, banana: bananaMap },
    bushLong,
    bushLongs,
    bunches,
    leftLongs,
    leftBunches,
    asphalt,
    shadows,
    leaf,
    clouds,
    trees,
    bushes,
    cards,
    cover: { meta: coverMeta, images: coverImages },
  };
}
