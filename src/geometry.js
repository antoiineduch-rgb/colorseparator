import earcut, { deviation } from 'earcut';

export const subtract = (a, b) => a.map((value, axis) => value - b[axis]);
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const average = (points) => points.reduce(
  (sum, point) => sum.map((value, axis) => value + point[axis] / points.length),
  [0, 0, 0],
);
export const edgeKey = (a, b) => a < b ? `${a}:${b}` : `${b}:${a}`;

export function bounds(vertices) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const point of vertices) {
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], point[axis]);
      max[axis] = Math.max(max[axis], point[axis]);
    }
  }
  return { min, max, center: average([min, max]), size: Math.hypot(...subtract(max, min)) };
}

export function topology(vertices, faces) {
  const firstFace = new Int32Array(vertices.length).fill(-1);
  const incidentCount = new Int32Array(vertices.length);
  const neighbors = new Int32Array(faces.length * 3).fill(-1);
  const edges = new Map();
  for (const [index, face] of faces.entries()) {
    const [a, b, c] = face.map((id) => vertices[id]);
    if (!a || !b || !c || Math.hypot(...cross(subtract(b, a), subtract(c, a))) === 0) {
      throw new Error('The model contains a degenerate triangle. Repair the mesh in your slicer and try again.');
    }
    for (let side = 0; side < 3; side++) {
      const from = face[side];
      const to = face[(side + 1) % 3];
      firstFace[from] = index;
      incidentCount[from]++;
      const key = Math.min(from, to) * vertices.length + Math.max(from, to);
      const entry = edges.get(key);
      const corner = index * 3 + side;
      if (entry === undefined) {
        edges.set(key, corner);
        continue;
      }
      if (neighbors[entry] !== -1 || faces[Math.floor(entry / 3)][entry % 3] === from) {
        throw new Error('A mesh edge is non-manifold or faces have inconsistent winding. Repair the mesh and try again.');
      }
      neighbors[entry] = index;
      neighbors[corner] = Math.floor(entry / 3);
    }
  }
  if (neighbors.includes(-1)) {
    throw new Error('The model has open edges. Repair the mesh in your slicer and try the repaired 3MF.');
  }

  for (let vertex = 0; vertex < vertices.length; vertex++) {
    const start = firstFace[vertex];
    if (start === -1) continue;
    let face = start;
    let visited = 0;
    do {
      const side = faces[face].indexOf(vertex);
      face = neighbors[face * 3 + side];
      visited++;
    } while (face !== start && visited < incidentCount[vertex]);
    if (visited !== incidentCount[vertex] || face !== start) {
      throw new Error('The model or a color boundary forms a pinch point that cannot produce a solid part.');
    }
  }
  return neighbors;
}

function connectedFaces(faces, neighbors, colors) {
  const visited = new Uint8Array(faces.length);
  const components = [];
  for (let index = 0; index < faces.length; index++) {
    if (visited[index]) continue;
    const component = [index];
    visited[index] = 1;
    for (let step = 0; step < component.length; step++) {
      for (let side = 0; side < 3; side++) {
        const other = neighbors[component[step] * 3 + side];
        if (visited[other] || (colors && colors[other] !== colors[index])) continue;
        visited[other] = 1;
        component.push(other);
      }
    }
    components.push(component);
  }
  return components;
}

function compact(vertices, faces) {
  const index = new Map();
  const points = [];
  const triangles = faces.map((face) => face.map((id) => {
    if (!index.has(id)) {
      index.set(id, points.length);
      points.push(vertices[id]);
    }
    return index.get(id);
  }));
  return { vertices: points, faces: triangles };
}

export function signedVolume(vertices, faces, origin = vertices[0]) {
  let volume = 0;
  for (const face of faces) {
    const [a, b, c] = face.map((id) => subtract(vertices[id], origin));
    volume += dot(a, cross(b, c));
  }
  return volume / 6;
}

function interiorPoint(vertices, faces, center, size) {
  const clearance = size * 1e-7;
  const planes = faces.map((face) => {
    const [a, b, c] = face.map((id) => vertices[id]);
    const normal = cross(subtract(b, a), subtract(c, a));
    const unit = normal.map((coordinate) => coordinate / Math.hypot(...normal));
    return [unit, dot(unit, subtract(a, center)) - clearance];
  });
  const mean = subtract(average(vertices), center);
  for (const candidate of [[0, 0, 0], mean]) {
    if (planes.every(([normal, limit]) => dot(normal, candidate) <= limit)) {
      return candidate.map((value, axis) => value + center[axis]);
    }
  }
  // Project into the inward half-space of every face. A final pass checks visibility.
  const point = [...mean];
  for (let iteration = 0; iteration < 72; iteration++) {
    for (const [normal, limit] of planes) {
      const excess = dot(normal, point) - limit;
      if (excess <= 0) continue;
      for (let axis = 0; axis < 3; axis++) point[axis] -= normal[axis] * excess;
    }
    if (planes.every(([normal, limit]) => dot(normal, point) <= limit + clearance / 2)) {
      return point.map((value, axis) => value + center[axis]);
    }
  }
  throw new Error('This shape has no common interior point for the split. Deep recesses and internal holes can prevent separation in this beta.');
}

function seamLoop(faces, neighbors, colors, patch) {
  const boundary = new Map();
  for (const index of patch) {
    const face = faces[index];
    for (let side = 0; side < 3; side++) {
      if (colors[neighbors[index * 3 + side]] === colors[index]) continue;
      const from = face[side];
      if (boundary.has(from)) return null;
      boundary.set(from, face[(side + 1) % 3]);
    }
  }
  if (boundary.size < 3) return null;
  const start = boundary.keys().next().value;
  const loop = [start];
  let next = boundary.get(start);
  while (next !== start && next !== undefined && loop.length < boundary.size) {
    loop.push(next);
    next = boundary.get(next);
  }
  return next === start && loop.length === boundary.size ? loop : null;
}

function triangulateSeam(vertices, loop, origin, normal) {
  const magnitudes = normal.map(Math.abs);
  const drop = magnitudes.indexOf(Math.max(...magnitudes));
  const projected = loop.flatMap((id) => subtract(vertices[id], origin).filter((_, axis) => axis !== drop));
  const triangles = earcut(projected);
  if (!triangles.length || !(deviation(projected, [], 2, triangles) < 1e-8)) return null;

  // Earcut can omit collinear boundary points. Keep those vertices in the
  // cap so it mates with every original edge without T-junctions.
  const used = new Set(triangles);
  const retained = loop.map((_, index) => index).filter((index) => used.has(index));
  const chains = new Map();
  for (const [index, from] of retained.entries()) {
    const to = retained[(index + 1) % retained.length];
    const chain = [];
    for (let next = (from + 1) % loop.length; next !== to; next = (next + 1) % loop.length) chain.push(loop[next]);
    if (chain.length) chains.set(edgeKey(from, to), { from, chain });
  }

  const points = vertices.slice();
  const cap = [];
  for (let index = 0; index < triangles.length; index += 3) {
    const triangle = triangles.slice(index, index + 3);
    const [a, b, c] = triangle.map((id) => vertices[loop[id]]);
    if (dot(cross(subtract(b, a), subtract(c, a)), normal) > 0) triangle.reverse();
    const rim = [];
    for (let side = 0; side < 3; side++) {
      const from = triangle[side];
      const to = triangle[(side + 1) % 3];
      rim.push(loop[from]);
      const edge = chains.get(edgeKey(from, to));
      if (!edge) continue;
      const chain = edge.from === from ? edge.chain : edge.chain.slice().reverse();
      for (const id of chain) rim.push(id);
    }
    if (rim.length === 3) {
      cap.push(rim);
      continue;
    }
    const center = points.push(average([a, b, c])) - 1;
    rim.forEach((id, position) => cap.push([id, rim[(position + 1) % rim.length], center]));
  }
  return { points, cap };
}

function validateParts(parts, center, originalVolume) {
  let total = 0;
  for (const mesh of parts) {
    topology(mesh.vertices, mesh.faces);
    const volume = signedVolume(mesh.vertices, mesh.faces, center);
    if (!Number.isFinite(volume) || volume <= 0) throw new Error('A color region could not form a solid part.');
    total += volume;
  }
  if (Math.abs(total - originalVolume) > originalVolume * 1e-6) {
    throw new Error('The split did not preserve the enclosed volume. No parts were exported.');
  }
  return parts;
}

function planarParts(vertices, faces, neighbors, colors, patches, { center, size }, originalVolume) {
  if (patches.length !== 2) return null;
  const loop = seamLoop(faces, neighbors, colors, patches[0]);
  if (!loop) return null;
  const seam = new Set(loop);
  const origin = vertices[loop[0]];
  const outline = loop.map((id) => subtract(vertices[id], origin));
  const normal = [0, 0, 0];
  for (const [index, point] of outline.entries()) {
    const term = cross(point, outline[(index + 1) % outline.length]);
    for (let axis = 0; axis < 3; axis++) normal[axis] += term[axis];
  }
  const length = Math.hypot(...normal);
  const tolerance = Math.max(size * 1e-7, Math.hypot(...origin) * Number.EPSILON * 16);
  if (length <= tolerance ** 2) return null;
  const axis = normal.map((value) => value / length);
  const sides = new Int8Array(vertices.length);
  for (const [id, point] of vertices.entries()) {
    const distance = dot(subtract(point, origin), axis);
    const onPlane = Math.abs(distance) <= tolerance;
    if (onPlane !== seam.has(id)) return null;
    sides[id] = onPlane ? 0 : Math.sign(distance);
  }
  // The two patches must occupy opposite half-spaces. A flat-looking paint
  // loop alone is insufficient if either surface wraps around its plane.
  const checkSide = (patch) => {
    let side = 0;
    for (const index of patch) {
      let faceSide = 0;
      for (const id of faces[index]) {
        if (!sides[id]) continue;
        if (side && sides[id] !== side) return 0;
        side = faceSide = sides[id];
      }
      if (!faceSide) return 0;
    }
    return side;
  };
  const firstSide = checkSide(patches[0]);
  if (!firstSide || checkSide(patches[1]) !== -firstSide) return null;

  const seamMesh = triangulateSeam(vertices, loop, origin, axis);
  if (!seamMesh) return null;
  const { points, cap } = seamMesh;
  const parts = patches.map((patch, index) => {
    const closure = index === 0 ? cap : cap.map(([a, b, c]) => [a, c, b]);
    return {
      ...compact(points, patch.map((id) => faces[id]).concat(closure)),
      key: colors[patch[0]],
      direction: axis.map((value) => value * firstSide * (index === 0 ? 1 : -1)),
    };
  });
  try {
    return validateParts(parts, center, originalVolume);
  } catch {
    return null;
  }
}

function divideShell(vertices, faces, colors) {
  const dimensions = bounds(vertices);
  const { center, size } = dimensions;
  const volume = signedVolume(vertices, faces, center);
  const originalVolume = Math.abs(volume);
  if (!Number.isFinite(originalVolume) || originalVolume <= size ** 3 * 1e-14) {
    throw new Error('The model contains a shell without a usable enclosed volume.');
  }
  if (volume < 0) faces = faces.map(([a, b, c]) => [a, c, b]);
  const areas = new Map();
  for (const [index, face] of faces.entries()) {
    const [a, b, c] = face.map((id) => vertices[id]);
    const area = Math.hypot(...cross(subtract(b, a), subtract(c, a)));
    const key = colors[index];
    areas.set(key, (areas.get(key) ?? 0) + area);
  }
  if (areas.size === 1) return [{ vertices, faces, key: colors[0], direction: [0, 0, 0] }];

  const neighbors = topology(vertices, faces);
  const patches = connectedFaces(faces, neighbors, colors);
  const planar = planarParts(vertices, faces, neighbors, colors, patches, dimensions, originalVolume);
  if (planar) return planar;

  const anchor = interiorPoint(vertices, faces, center, size);
  const coreColor = [...areas].sort((a, b) => b[1] - a[1])[0][0];
  const count = vertices.length;
  const points = vertices.concat(vertices.map((point) =>
    point.map((value, axis) => anchor[axis] + (value - anchor[axis]) * 0.20)));
  const core = { key: coreColor, faces: [], surface: [] };
  const groups = [core];

  // Every outer triangle bounds a wedge with a shared inner shell. Emit only
  // faces between different parts, with identical triangulation on each side.
  for (const patch of patches) {
    const key = colors[patch[0]];
    const group = key === coreColor ? core : { key, faces: [], surface: [] };
    if (group !== core) groups.push(group);
    for (const index of patch) {
      const face = faces[index];
      group.faces.push(face);
      group.surface.push(...face);
      if (group !== core) {
        const [a, b, c] = face.map((id) => id + count);
        group.faces.push([c, b, a]);
        core.faces.push([a, b, c]);
      }
      for (let side = 0; side < 3; side++) {
        if (colors[neighbors[index * 3 + side]] === key) continue;
        const a = face[side];
        const b = face[(side + 1) % 3];
        const aInner = a + count;
        const bInner = b + count;
        if (a < b) group.faces.push([b, a, bInner], [a, aInner, bInner]);
        else group.faces.push([b, a, aInner], [b, aInner, bInner]);
      }
    }
  }

  const parts = groups.map((group) => {
    const mesh = compact(points, group.faces);
    const exterior = average([...new Set(group.surface)].map((id) => vertices[id]));
    return { ...mesh, key: group.key, direction: subtract(exterior, anchor) };
  });
  return validateParts(parts, center, originalVolume);
}

export function splitModel(model) {
  if (new Set(model.meshes.flatMap((mesh) => mesh.colors)).size < 2) {
    throw new Error('Only one color was found. Paint the model with at least two colors and save it as a 3MF project.');
  }
  const parts = [];
  for (const { vertices, faces, colors } of model.meshes) {
    const neighbors = topology(vertices, faces);
    for (const shell of connectedFaces(faces, neighbors)) {
      const mesh = compact(vertices, shell.map((index) => faces[index]));
      parts.push(...divideShell(mesh.vertices, mesh.faces, shell.map((index) => colors[index])));
    }
  }
  return parts.map((part, index) => ({ ...part, ...model.palette[part.key], number: index + 1 }));
}
