/**
 * VRM File Inspector
 * Reads each .vrm file, parses the glTF JSON chunk, and reports:
 *   - File size
 *   - VRM version (0.x vs 1.0)
 *   - Expression / blend shape names
 *   - Any other useful metadata
 *
 * VRM is a glTF Binary (.glb):
 *   - Bytes 0-11:  header (magic "glTF", version, total length)
 *   - Then chunks: each chunk is [4-byte length][4-byte type][data...]
 *   - First chunk type 0x4E4F534A = "JSON" (little-endian)
 *   - Second chunk type 0x004E4942 = "BIN\0" (binary buffer data)
 */

const fs = require('fs');
const path = require('path');

const VRM_DIR = path.join(__dirname, '..', 'public', 'vrm');

function readGltfJsonChunk(buffer) {
  // glTF binary header: 12 bytes
  // [0-3]  magic: 0x46546C67 ("glTF")
  // [4-7]  version: uint32 LE (should be 2)
  // [8-11] total length: uint32 LE
  const magic = buffer.readUInt32LE(0);
  if (magic !== 0x46546C67) {
    throw new Error(`Not a valid glTF binary. Magic: 0x${magic.toString(16)}`);
  }
  const gltfVersion = buffer.readUInt32LE(4);
  const totalLength = buffer.readUInt32LE(8);

  // First chunk starts at offset 12
  let offset = 12;
  const chunkLength = buffer.readUInt32LE(offset);
  const chunkType = buffer.readUInt32LE(offset + 4);

  // JSON chunk type = 0x4E4F534A
  if (chunkType !== 0x4E4F534A) {
    throw new Error(`First chunk is not JSON. Type: 0x${chunkType.toString(16)}`);
  }

  const jsonBytes = buffer.slice(offset + 8, offset + 8 + chunkLength);
  const jsonStr = jsonBytes.toString('utf-8');
  return JSON.parse(jsonStr);
}

function detectVrmVersion(gltf) {
  const extensions = gltf.extensions || {};

  if (extensions['VRMC_vrm']) {
    return { version: '1.0', spec: 'VRMC_vrm' };
  }
  if (extensions['VRM']) {
    const vrmExt = extensions['VRM'];
    const specVersion = vrmExt.specVersion || vrmExt.exporterVersion || 'unknown';
    return { version: '0.x', spec: 'VRM', specVersion };
  }

  return { version: 'unknown', spec: 'none' };
}

function extractExpressionsVrm0(gltf) {
  // VRM 0.x: extensions.VRM.blendShapeMaster.blendShapeGroups
  const vrm = gltf.extensions?.VRM;
  if (!vrm) return [];

  const groups = vrm.blendShapeMaster?.blendShapeGroups || [];
  return groups.map(g => ({
    name: g.name,
    presetName: g.presetName || null,
    binds: (g.binds || []).length,
  }));
}

function extractExpressionsVrm1(gltf) {
  // VRM 1.0: extensions.VRMC_vrm.expressions
  const vrm = gltf.extensions?.VRMC_vrm;
  if (!vrm) return [];

  const expressions = vrm.expressions || {};
  const result = [];

  // VRM 1.0 has separate categories: preset (happy, sad, etc.) and custom
  for (const [category, def] of Object.entries(expressions)) {
    if (category === 'preset') {
      // preset is an object with expression names as keys
      for (const [name, expr] of Object.entries(def)) {
        result.push({
          name,
          category: 'preset',
          isBinary: expr.isBinary || false,
          bindCount: (expr.binds || []).length,
        });
      }
    } else if (category === 'custom') {
      // custom is an array
      if (Array.isArray(def)) {
        for (const expr of def) {
          result.push({
            name: expr.name || 'unnamed',
            category: 'custom',
            isBinary: expr.isBinary || false,
            bindCount: (expr.binds || []).length,
          });
        }
      }
    }
  }

  return result;
}

function extractHumanoidBones(gltf) {
  const vrm0 = gltf.extensions?.VRM;
  const vrm1 = gltf.extensions?.VRMC_vrm;

  if (vrm1?.humanoid?.humanBones) {
    const bones = vrm1.humanoid.humanBones;
    return Object.keys(bones);
  }

  if (vrm0?.humanoid?.boneGroups) {
    return vrm0.humanoid.boneGroups.map(b => b.bone || b.name || 'unknown');
  }

  return [];
}

function extractMaterialCount(gltf) {
  return (gltf.materials || []).length;
}

function extractMeshCount(gltf) {
  return (gltf.meshes || []).length;
}

function extractTextureCount(gltf) {
  return (gltf.textures || []).length;
}

function extractNodeCount(gltf) {
  return (gltf.nodes || []).length;
}

// Main
const files = fs.readdirSync(VRM_DIR).filter(f => f.endsWith('.vrm')).sort();

console.log(`Found ${files.length} VRM files in ${VRM_DIR}\n`);
console.log('='.repeat(80));

const results = [];

for (const file of files) {
  const filePath = path.join(VRM_DIR, file);
  const stat = fs.statSync(filePath);
  const sizeMB = (stat.size / (1024 * 1024)).toFixed(2);
  const sizeKB = (stat.size / 1024).toFixed(1);

  let gltf;
  try {
    const buffer = fs.readFileSync(filePath);
    gltf = readGltfJsonChunk(buffer);
  } catch (err) {
    console.log(`\n[ERROR] ${file}: ${err.message}`);
    results.push({ file, error: err.message });
    continue;
  }

  const vrmInfo = detectVrmVersion(gltf);
  const expressions = vrmInfo.version === '1.0'
    ? extractExpressionsVrm1(gltf)
    : extractExpressionsVrm0(gltf);

  const humanoidBones = extractHumanoidBones(gltf);
  const materialCount = extractMaterialCount(gltf);
  const meshCount = extractMeshCount(gltf);
  const textureCount = extractTextureCount(gltf);
  const nodeCount = extractNodeCount(gltf);

  // VRM 0.x meta info
  let metaInfo = {};
  if (gltf.extensions?.VRM?.meta) {
    const m = gltf.extensions.VRM.meta;
    metaInfo = {
      title: m.title || null,
      author: m.author || null,
      version: m.version || null,
      licenseName: m.licenseName || null,
      allowedUserName: m.allowedUserName || null,
    };
  }
  // VRM 1.0 meta info
  if (gltf.extensions?.VRMC_vrm?.meta) {
    const m = gltf.extensions.VRMC_vrm.meta;
    metaInfo = {
      title: m.name || null,
      author: m.authors?.join(', ') || null,
      version: m.version || null,
      licenseUrl: m.licenseUrl || null,
      allowExcessivelySexualUsage: m.allowExcessivelySexualUsage,
      allowExcessivelyViolentUsage: m.allowExcessivelyViolentUsage,
    };
  }

  const entry = {
    file,
    sizeBytes: stat.size,
    sizeMB: `${sizeMB} MB`,
    vrmVersion: vrmInfo.version,
    vrmSpec: vrmInfo.spec,
    specVersion: vrmInfo.specVersion || undefined,
    meta: metaInfo,
    stats: { meshes: meshCount, materials: materialCount, textures: textureCount, nodes: nodeCount, humanoidBones: humanoidBones.length },
    expressions,
  };

  results.push(entry);

  // Pretty print
  console.log(`\n📄 ${file}`);
  console.log(`   Size: ${sizeMB} MB (${stat.size.toLocaleString()} bytes)`);
  console.log(`   VRM Version: ${vrmInfo.version} (spec: ${vrmInfo.spec}${vrmInfo.specVersion ? ', specVersion: ' + vrmInfo.specVersion : ''})`);
  if (metaInfo.title) console.log(`   Title: ${metaInfo.title}`);
  if (metaInfo.author) console.log(`   Author: ${metaInfo.author}`);
  if (metaInfo.version) console.log(`   Model Version: ${metaInfo.version}`);
  console.log(`   Meshes: ${meshCount}, Materials: ${materialCount}, Textures: ${textureCount}, Nodes: ${nodeCount}`);
  console.log(`   Humanoid Bones: ${humanoidBones.length}`);

  if (expressions.length > 0) {
    console.log(`   Expressions (${expressions.length}):`);
    for (const expr of expressions) {
      if (vrmInfo.version === '1.0') {
        console.log(`     - ${expr.name} [${expr.category}] binary=${expr.isBinary}, binds=${expr.bindCount}`);
      } else {
        console.log(`     - ${expr.name} (preset: ${expr.presetName}, binds: ${expr.binds})`);
      }
    }
  } else {
    console.log(`   Expressions: NONE FOUND`);
  }
}

console.log('\n' + '='.repeat(80));
console.log('\nSUMMARY TABLE:');
console.log('-'.repeat(80));
console.log(
  'File'.padEnd(20) +
  'Size'.padEnd(12) +
  'VRM'.padEnd(8) +
  'Exprs'.padEnd(8) +
  'Meshes'.padEnd(8) +
  'Nodes'.padEnd(8) +
  'Title'
);
console.log('-'.repeat(80));
for (const r of results) {
  if (r.error) {
    console.log(`${r.file.padEnd(20)} ERROR: ${r.error}`);
    continue;
  }
  const title = r.meta?.title || '';
  console.log(
    r.file.padEnd(20) +
    r.sizeMB.padEnd(12) +
    r.vrmVersion.padEnd(8) +
    String(r.expressions.length).padEnd(8) +
    String(r.stats.meshes).padEnd(8) +
    String(r.stats.nodes).padEnd(8) +
    title
  );
}
