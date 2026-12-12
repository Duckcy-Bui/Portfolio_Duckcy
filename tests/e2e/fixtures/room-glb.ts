export function roomGlb(overrides: Record<string, unknown> = {}): Buffer {
  const positions = [0, 0, 0, 2, 0, 0, 0, 0, 2, 0, 2, 0];
  const indices = [0, 1, 2, 0, 3, 1, 0, 2, 3, 1, 3, 2];
  const positionBytes = positions.length * 4;
  const indexBytes = indices.length * 2;
  const bin = Buffer.alloc(positionBytes + indexBytes);
  positions.forEach((value, index) => bin.writeFloatLE(value, index * 4));
  indices.forEach((value, index) => bin.writeUInt16LE(value, positionBytes + index * 2));

  const description = JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ translation: [8, 3, -4], children: [1] }, { scale: [3, 3, 3], mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, type: 'VEC3', count: 4, min: [0, 0, 0], max: [2, 2, 2] },
      { bufferView: 1, componentType: 5123, type: 'SCALAR', count: 12, min: [0], max: [3] },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positionBytes, target: 34962 },
      { buffer: 0, byteOffset: positionBytes, byteLength: indexBytes, target: 34963 },
    ],
    buffers: [{ byteLength: bin.length }],
    ...overrides,
  });
  const json = Buffer.alloc(Math.ceil(Buffer.byteLength(description) / 4) * 4, ' ');
  json.write(description);
  const header = Buffer.alloc(20);
  header.write('glTF');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(header.length + json.length + 8 + bin.length, 8);
  header.writeUInt32LE(json.length, 12);
  header.write('JSON', 16);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(bin.length, 0);
  binHeader.write('BIN\0', 4);
  return Buffer.concat([header, json, binHeader, bin]);
}
