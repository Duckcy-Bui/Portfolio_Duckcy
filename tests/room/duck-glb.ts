export function animatedDuckGlb(skinned = false, duration = 1): Uint8Array<ArrayBuffer> {
  const positions = [-0.35, 0.1, 0, 0.35, 0.1, 0, 0, 0.7, 0, 0, 0.26, 0.24];
  const indices = [0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2];
  // Cả bốn đỉnh nhận toàn bộ trọng số từ một joint.
  const joints = Buffer.alloc(16);
  const weights = Buffer.alloc(64);
  for (let vertex = 0; vertex < 4; vertex++) weights.writeFloatLE(1, vertex * 16);
  const floats = (values: number[]) => {
    const bytes = Buffer.alloc(values.length * 4);
    values.forEach((value, index) => bytes.writeFloatLE(value, index * 4));
    return bytes;
  };
  const indexBytes = Buffer.alloc(indices.length * 2);
  indices.forEach((index, offset) => indexBytes.writeUInt16LE(index, offset * 2));
  const chunks = [floats(positions), indexBytes, joints, weights, floats([0, duration]), floats([0, 0, 0, 1.25, 0, 0])];
  let offset = 0;
  const bufferViews = chunks.map(({ length }) => {
    const view = { buffer: 0, byteOffset: offset, byteLength: length };
    offset += length;
    return view;
  });
  const binary = Buffer.concat(chunks);
  const json = JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: skinned ? [{ name: 'DuckBody', mesh: 0, skin: 0, children: [1] }, { name: 'WingJoint' }] : [{ name: 'DuckBody', mesh: 0 }],
    meshes: [{ primitives: [{ indices: 1, attributes: skinned ? { POSITION: 0, JOINTS_0: 2, WEIGHTS_0: 3 } : { POSITION: 0 }, material: 0 }] }],
    materials: [{ doubleSided: true }],
    skins: skinned ? [{ joints: [1] }] : undefined,
    animations: [{
      name: 'Wave', samplers: [{ input: 4, output: 5 }],
      channels: [{ sampler: 0, target: { node: skinned ? 1 : 0, path: 'translation' } }],
    }],
    accessors: [
      { bufferView: 0, componentType: 5126, type: 'VEC3', count: 4, min: [-0.35, 0.1, 0], max: [0.35, 0.7, 0.24] },
      { bufferView: 1, componentType: 5123, type: 'SCALAR', count: 12 },
      { bufferView: 2, componentType: 5121, type: 'VEC4', count: 4 },
      { bufferView: 3, componentType: 5126, type: 'VEC4', count: 4 },
      { bufferView: 4, componentType: 5126, type: 'SCALAR', count: 2, min: [0], max: [duration] },
      { bufferView: 5, componentType: 5126, type: 'VEC3', count: 2 },
    ],
    bufferViews,
    buffers: [{ byteLength: binary.length }],
  });
  const description = Buffer.alloc(Math.ceil(Buffer.byteLength(json) / 4) * 4, ' ');
  description.write(json);
  const header = Buffer.alloc(20);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(28 + description.length + binary.length, 8);
  header.writeUInt32LE(description.length, 12);
  header.write('JSON', 16);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binary.length);
  binHeader.write('BIN\0', 4);
  return Uint8Array.from(Buffer.concat([header, description, binHeader, binary]));
}
