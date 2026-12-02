// Exports the game runner as a plain, widely compatible GLB (no meshopt, PNG textures).
//   node scripts/export-runner.mjs <out.glb>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { dequantize } from '@gltf-transform/functions';
import sharp from 'sharp';
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read('public/assets/models/runner.glb');
for (const ext of doc.getRoot().listExtensionsUsed()) if (['EXT_meshopt_compression', 'EXT_texture_webp', 'KHR_mesh_quantization'].includes(ext.extensionName)) ext.dispose();
await doc.transform(dequantize());
for (const t of doc.getRoot().listTextures()) if (t.getMimeType() === 'image/webp') { t.setImage(new Uint8Array(await sharp(Buffer.from(t.getImage())).png().toBuffer())); t.setMimeType('image/png'); t.setURI(t.getURI().replace(/\.webp$/, '.png')); }
await io.write(process.argv[2], doc);
const j = await io.writeJSON(doc); console.log('nodes', doc.getRoot().listNodes().map((n) => n.getName()).join(','), '| extensions', doc.getRoot().listExtensionsUsed().map((e) => e.extensionName));
