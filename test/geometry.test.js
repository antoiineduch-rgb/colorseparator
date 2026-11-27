import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo } from '../src/demo.js';
import { dot, signedVolume, splitModel, subtract, topology } from '../src/geometry.js';

function verifyPartition(model, expectedParts) {
  const source = model.meshes[0];
  const parts = splitModel(model);
  assert.equal(parts.length, expectedParts);
  const expectedVolume = signedVolume(source.vertices, source.faces);
  let volume = 0;
  const faces = new Map();
  const faceKey = (vertices, face) => face.map((id) => vertices[id].join(',')).sort().join(';');
  for (const face of source.faces) faces.set(faceKey(source.vertices, face), []);
  for (const part of parts) {
    topology(part.vertices, part.faces);
    const partVolume = signedVolume(part.vertices, part.faces);
    assert.ok(partVolume > 0);
    volume += partVolume;
    for (const face of part.faces) {
      const key = faceKey(part.vertices, face);
      if (!faces.has(key)) faces.set(key, []);
      const cycle = face.map((id) => part.vertices[id].join(','));
      const start = cycle.indexOf([...cycle].sort()[0]);
      faces.get(key).push(cycle[(start + 1) % 3] < cycle[(start + 2) % 3]);
    }
  }
  for (const face of source.faces) {
    const key = faceKey(source.vertices, face);
    assert.equal(faces.get(key).length, 1);
    faces.delete(key);
  }
  for (const directions of faces.values()) {
    assert.equal(directions.length, 2);
    assert.notEqual(...directions);
  }
  assert.ok(Math.abs(volume - expectedVolume) / expectedVolume < 1e-10);
  return parts;
}

test('demo parts share identical mating faces and reconstruct the original volume', () => {
  verifyPartition(makeDemo(), 3);
});

test('a color band can form a closed part with two boundary loops', () => {
  const model = makeDemo();
  const mesh = model.meshes[0];
  mesh.colors = mesh.faces.map((face) =>
    face.every((id) => Math.abs(mesh.vertices[id][2]) < 9) ? 'copper' : 'jade');
  verifyPartition(model, 2);
});

function makeConcavePrism(orient) {
  const outline = [[0, 0], [2, 0], [4, 0], [4, 1], [4, 4], [3, 4],
    [3, 1], [1, 1], [1, 4], [0, 4], [0, 1]];
  const cap = [[0, 1, 10], [1, 7, 10], [1, 2, 3], [1, 3, 6], [1, 6, 7],
    [10, 7, 8], [10, 8, 9], [6, 3, 4], [6, 4, 5]];
  const mesh = { vertices: [], faces: [], colors: [] };
  const layer = outline.length;
  for (const height of [0, 2, 5]) {
    for (const [x, y] of outline) mesh.vertices.push(orient(x, y, height));
  }
  for (const [a, b, c] of cap) {
    mesh.faces.push([a, c, b], [a + 2 * layer, b + 2 * layer, c + 2 * layer]);
    mesh.colors.push('jade', 'copper');
  }
  for (const [ring, color] of ['jade', 'copper'].entries()) {
    for (let side = 0; side < layer; side++) {
      const a = ring * layer + side;
      const b = ring * layer + (side + 1) % layer;
      mesh.faces.push([a, b, b + layer], [a, b + layer, a + layer]);
      mesh.colors.push(color, color);
    }
  }
  return { meshes: [mesh], palette: makeDemo().palette };
}

test('a planar paint seam closes a concave prism while preserving its contour and volume', () => {
  const parts = verifyPartition(makeConcavePrism((x, y, z) => [x, y, z]), 2);
  for (const part of parts) {
    const z = part.key === 'jade' ? 0 : 5;
    const cap = part.faces.filter((face) => face.every((id) => part.vertices[id][2] === 2));
    assert.ok(cap.length > 0);
    assert.ok(part.vertices.every((point) => point[2] === 2 || point[2] === z));
    const volume = part.key === 'jade' ? 20 : 30;
    assert.ok(Math.abs(signedVolume(part.vertices, part.faces) - volume) < 1e-10);
  }
});

test('a rotated and translated seam retains the original print coordinates', () => {
  const factor = Math.SQRT1_2;
  const orient = (x, y, z) => [1200 + (x + z) * factor, 4200 + y, -7200 + (z - x) * factor];
  const parts = verifyPartition(makeConcavePrism(orient), 2);
  const axis = [factor, 0, factor];
  const origin = orient(0, 0, 0);
  for (const part of parts) {
    const height = part.key === 'jade' ? 0 : 5;
    assert.ok(part.vertices.every((point) => {
      const distance = dot(subtract(point, origin), axis);
      return Math.min(Math.abs(distance - 2), Math.abs(distance - height)) < 1e-9;
    }));
  }
});

test('invalid and unpainted input is rejected before export', () => {
  const unpainted = makeDemo();
  unpainted.meshes[0].colors.fill('jade');
  assert.throws(() => splitModel(unpainted), /Only one color/);

  const openMesh = makeDemo();
  openMesh.meshes[0].faces.pop();
  openMesh.meshes[0].colors.pop();
  assert.throws(() => splitModel(openMesh), /open edges/);
});
