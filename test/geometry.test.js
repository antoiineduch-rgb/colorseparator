import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeDemo } from '../src/demo.js';
import { signedVolume, splitModel, topology } from '../src/geometry.js';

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

test('invalid and unpainted input is rejected before export', () => {
  const unpainted = makeDemo();
  unpainted.meshes[0].colors.fill('jade');
  assert.throws(() => splitModel(unpainted), /Only one color/);

  const openMesh = makeDemo();
  openMesh.meshes[0].faces.pop();
  openMesh.meshes[0].colors.pop();
  assert.throws(() => splitModel(openMesh), /open edges/);
});
