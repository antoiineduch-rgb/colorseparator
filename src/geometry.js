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

function divideShell(vertices, faces, colors) {
  const { center, size } = bounds(vertices);
  const originalVolume = Math.abs(signedVolume(vertices, faces, center));
  if (!Number.isFinite(originalVolume) || originalVolume <= size ** 3 * 1e-14) {
    throw new Error('The model contains a shell without a usable enclosed volume.');
  }
  if (signedVolume(vertices, faces, center) < 0) faces = faces.map(([a, b, c]) => [a, c, b]);
  const areas = new Map();
  for (const [index, face] of faces.entries()) {
    const [a, b, c] = face.map((id) => vertices[id]);
    const area = Math.hypot(...cross(subtract(b, a), subtract(c, a)));
    const key = colors[index];
    areas.set(key, (areas.get(key) ?? 0) + area);
  }
  if (areas.size === 1) return [{ vertices, faces, key: colors[0], direction: [0, 0, 0] }];

  const anchor = interiorPoint(vertices, faces, center, size);
  const coreColor = [...areas].sort((a, b) => b[1] - a[1])[0][0];
  const neighbors = topology(vertices, faces);
  const patches = connectedFaces(faces, neighbors, colors);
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

  let total = 0;
  const parts = groups.map((group) => {
    const mesh = compact(points, group.faces);
    topology(mesh.vertices, mesh.faces);
    const volume = signedVolume(mesh.vertices, mesh.faces, center);
    if (!Number.isFinite(volume) || volume <= 0) throw new Error('A color region could not form a solid part.');
    total += volume;
    const exterior = average([...new Set(group.surface)].map((id) => vertices[id]));
    return { ...mesh, key: group.key, direction: subtract(exterior, anchor) };
  });
  if (Math.abs(total - originalVolume) > originalVolume * 1e-6) {
    throw new Error('The split did not preserve the enclosed volume. No parts were exported.');
  }
  return parts;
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
