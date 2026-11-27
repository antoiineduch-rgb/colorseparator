import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { cross, dot, edgeKey, subtract } from './geometry.js';

const MEBIBYTE = 1024 * 1024;
export const MAX_3MF_MIB = 100;
export const MAX_3MF_TRIANGLES = 500_000;
const MAX_XML = 240 * MEBIBYTE;
const triangleLimitMessage = `This 3MF exceeds the ${MAX_3MF_TRIANGLES.toLocaleString('en-US')} triangle limit after paint subdivision.`;
const fallback = ['#C5C9C2', '#EE7359', '#378676', '#E7B84B', '#7386D0', '#D778AE', '#7D6957', '#4A94B8'];
const unitScale = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

const children = (node, name) => Array.from(node?.children ?? []).filter((child) => child.localName === name);
const first = (node, name) => children(node, name)[0];
const attr = (node, name) => Array.from(node.attributes).find((entry) => entry.localName === name)?.value;
const id = (node) => node.getAttribute('id');
const hexColor = (value) => /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value ?? '') ? value.slice(0, 7).toUpperCase() : null;

export function check3mfSize(bytes) {
  if (bytes > MAX_3MF_MIB * MEBIBYTE) throw new Error(`This 3MF exceeds the ${MAX_3MF_MIB} MiB file limit.`);
}

function* meshElements(node, name) {
  for (let element = node?.firstElementChild; element; element = element.nextElementSibling) {
    if (element.localName === name) yield element;
  }
}

function xml(value) {
  const parsed = new DOMParser().parseFromString(strFromU8(value), 'application/xml');
  if (parsed.querySelector('parsererror') || parsed.doctype) throw new Error('The 3MF contains invalid XML.');
  return parsed.documentElement;
}

function transform(text) {
  if (!text) return identity;
  const matrix = text.trim().split(/\s+/).map(Number);
  if (matrix.length !== 12 || matrix.some((value) => !Number.isFinite(value))) {
    throw new Error('The 3MF contains an invalid placement transform.');
  }
  return matrix;
}

function place(point, matrix) {
  return [0, 1, 2].map((axis) =>
    point[0] * matrix[axis] + point[1] * matrix[axis + 3] + point[2] * matrix[axis + 6] + matrix[axis + 9]);
}

function placement(matrix, parent) {
  if (parent === identity) return matrix;
  const offset = place(matrix.slice(9), parent);
  return [0, 3, 6].flatMap((index) =>
    place(matrix.slice(index, index + 3), parent).map((value, axis) => value - parent[9 + axis])).concat(offset);
}

function resolvePath(current, value) {
  const path = decodeURIComponent(value).replaceAll('\\', '/');
  const items = path.startsWith('/') ? [] : current.split('/').slice(0, -1);
  for (const item of path.split('/')) {
    if (item === '..') items.pop();
    else if (item && item !== '.') items.push(item);
  }
  return items.join('/').toLowerCase();
}

function readPaint(code, root, midpoint, emit) {
  if (!/^[0-9a-f]+$/i.test(code)) throw new Error('A triangle contains unreadable slicer paint data.');
  let index = code.length;
  const next = () => {
    if (!index) throw new Error('A triangle contains incomplete slicer paint data.');
    return Number.parseInt(code[--index], 16);
  };
  function read(face, depth) {
    if (depth > 18) throw new Error('A triangle contains too many levels of paint subdivision.');
    const nibble = next();
    const count = nibble & 3;
    const side = nibble >> 2;
    if (!count) {
      let slot = side;
      if (side === 3) {
        let extra;
        do {
          extra = next();
          slot += extra;
        } while (extra === 15);
      }
      emit(face, slot);
      return;
    }
    if (side === 3 || (count === 3 && side !== 0)) throw new Error('A triangle contains an invalid paint subdivision.');
    const [a, b, c] = [face[side], face[(side + 1) % 3], face[(side + 2) % 3]];
    if (count === 1) {
      const bc = midpoint(b, c);
      read([bc, c, a], depth + 1);
      read([a, b, bc], depth + 1);
    } else if (count === 2) {
      const ab = midpoint(a, b);
      const ca = midpoint(c, a);
      read([b, c, ca], depth + 1);
      read([ab, b, ca], depth + 1);
      read([a, ab, ca], depth + 1);
    } else {
      const ab = midpoint(a, b);
      const bc = midpoint(b, c);
      const ca = midpoint(c, a);
      read([ab, bc, ca], depth + 1);
      read([c, ca, bc], depth + 1);
      read([b, bc, ab], depth + 1);
      read([a, ab, ca], depth + 1);
    }
  }
  read(root, 0);
  if (index) throw new Error('A triangle contains extra slicer paint data.');
}

function refinements(vertices) {
  const splits = new Map();
  const midpoint = (a, b) => {
    const key = edgeKey(a, b);
    if (!splits.has(key)) {
      splits.set(key, vertices.push(vertices[a].map((value, axis) => (value + vertices[b][axis]) / 2)) - 1);
    }
    return splits.get(key);
  };
  function addSide(loop, a, b) {
    const point = splits.get(edgeKey(a, b));
    if (point === undefined) {
      loop.push(a);
      return;
    }
    addSide(loop, a, point);
    addSide(loop, point, b);
  }
  function conform(face, emit) {
    const loop = [];
    for (let side = 0; side < 3; side++) addSide(loop, face[side], face[(side + 1) % 3]);
    if (loop.length === 3) {
      emit(face);
      return;
    }
    const center = vertices.push(vertices[face[0]].map((value, axis) =>
      (value + vertices[face[1]][axis] + vertices[face[2]][axis]) / 3)) - 1;
    loop.forEach((point, index) => emit([point, loop[(index + 1) % loop.length], center]));
  }
  return { midpoint, conform, hasSplits: () => splits.size > 0 };
}

export function read3mf(data, filename) {
  check3mfSize(data.byteLength);
  let files;
  let size = 0;
  let tooLarge = false;
  try {
    files = unzipSync(data, { filter: (entry) => {
      if (!/(\.model|^metadata\/(project_settings|model_settings)\.config|^_rels\/\.rels)$/i.test(entry.name)) return false;
      size += entry.originalSize;
      if (size > MAX_XML) tooLarge = true;
      return !tooLarge;
    } });
  } catch {
    throw new Error('The file could not be opened as a 3MF archive.');
  }
  if (tooLarge) throw new Error('This 3MF contains too much unpacked model data.');
  const unpacked = new Map(Object.entries(files).map(([name, value]) => [name.toLowerCase(), value]));
  const mainLink = children(unpacked.has('_rels/.rels') ? xml(unpacked.get('_rels/.rels')) : null, 'Relationship')
    .find((link) => /\/3dmodel$/i.test(link.getAttribute('Type') ?? ''));
  const mainPath = mainLink ? resolvePath('', mainLink.getAttribute('Target') ?? '') : '3d/3dmodel.model';
  if (!unpacked.has(mainPath)) throw new Error('No main 3D model was found in the 3MF.');

  let filaments = [];
  const project = unpacked.get('metadata/project_settings.config');
  if (project) {
    try {
      const info = JSON.parse(strFromU8(project));
      if (Array.isArray(info.filament_colour)) filaments = info.filament_colour;
    } catch { /* A project palette is optional. */ }
  }
  const objectSlots = new Map();
  const settings = unpacked.get('metadata/model_settings.config');
  if (settings) {
    const slot = (node) => {
      const value = Number(children(node, 'metadata').find((item) =>
        item.getAttribute('key') === 'extruder')?.getAttribute('value'));
      return Number.isInteger(value) && value > 0 && value <= 255 ? value : null;
    };
    for (const object of children(xml(settings), 'object')) {
      const fallbackSlot = slot(object) || 1;
      objectSlots.set(id(object), fallbackSlot);
      for (const part of children(object, 'part')) {
        objectSlots.set(`${id(object)}:${id(part)}`, slot(part) || fallbackSlot);
      }
    }
  }
  const palette = Object.create(null);
  function filament(slot) {
    const key = `filament-${slot}`;
    palette[key] ??= { name: `Filament ${slot}`, color: hexColor(filaments[slot - 1]) ?? fallback[(slot - 1) % fallback.length] };
    return key;
  }
  function material(group, index) {
    const item = group?.[index];
    if (!item) throw new Error('This 3MF uses an unsupported material, texture, or color reference.');
    const key = `color-${item.color}`;
    palette[key] ??= item;
    return key;
  }

  const documents = new Map();
  function load(path) {
    if (documents.has(path)) return documents.get(path);
    if (!unpacked.has(path)) throw new Error('A model component is missing from the 3MF.');
    const model = xml(unpacked.get(path));
    unpacked.delete(path);
    if (model.localName !== 'model') throw new Error('The 3MF is missing its model element.');
    const unit = unitScale[model.getAttribute('unit') ?? 'millimeter'];
    if (!unit) throw new Error('This 3MF uses an unsupported unit.');
    const resources = first(model, 'resources');
    const materials = new Map();
    for (const group of [...children(resources, 'basematerials'), ...children(resources, 'colorgroup')]) {
      materials.set(id(group), Array.from(group.children, (item) => {
        const color = hexColor(item.getAttribute('displaycolor') ?? item.getAttribute('color'));
        return color ? { color, name: item.getAttribute('name') || color } : null;
      }));
    }
    const result = { build: first(model, 'build'), unit, materials, objects: new Map(children(resources, 'object').map((object) => [id(object), object])) };
    documents.set(path, result);
    return result;
  }

  const meshes = [];
  let budget = MAX_3MF_TRIANGLES;
  let objects = 0;
  function visit(path, objectId, matrix, rootId, depth = 0) {
    if (depth > 24 || ++objects > 500) throw new Error('The 3MF has too many nested or repeated objects.');
    const { objects: resources, unit, materials } = load(path);
    const object = resources.get(objectId);
    if (!object) throw new Error('The 3MF references an object that is missing.');
    const components = first(object, 'components');
    if (components) {
      for (const part of children(components, 'component')) {
        const target = attr(part, 'path');
        visit(target ? resolvePath(path, target) : path, part.getAttribute('objectid'),
          placement(transform(part.getAttribute('transform')), matrix), rootId, depth + 1);
      }
      return;
    }
    const mesh = first(object, 'mesh');
    if (!mesh) throw new Error('A build object in the 3MF has no model mesh.');
    const { unit: baseUnit } = load(mainPath);
    const vertices = [];
    const vertexIndex = new Map();
    const modelVertices = [];
    for (const vertex of meshElements(first(mesh, 'vertices'), 'vertex')) {
      const coords = ['x', 'y', 'z'].map((axis) => Number(vertex.getAttribute(axis) ?? NaN) * unit / baseUnit);
      const point = place(coords, matrix).map((value) => value * baseUnit);
      if (point.some((value) => !Number.isFinite(value) || Math.abs(value) > 1e7)) {
        throw new Error('The mesh contains a missing or out-of-range vertex coordinate.');
      }
      const key = point.join(',');
      if (!vertexIndex.has(key)) vertexIndex.set(key, vertices.push(point) - 1);
      modelVertices.push(vertexIndex.get(key));
    }
    const faces = [];
    const colors = [];
    const { midpoint, conform, hasSplits } = refinements(vertices);
    const objectSlot = objectSlots.get(`${rootId}:${objectId}`) ?? objectSlots.get(rootId) ?? 1;
    const mirrored = dot(matrix.slice(0, 3), cross(matrix.slice(3, 6), matrix.slice(6, 9))) < 0;
    const keep = (face, key) => {
      if (faces.length >= budget) throw new Error(triangleLimitMessage);
      faces.push(mirrored ? [face[0], face[2], face[1]] : face);
      colors.push(key);
    };
    for (const triangle of meshElements(first(mesh, 'triangles'), 'triangle')) {
      const face = ['v1', 'v2', 'v3'].map((property) => modelVertices[Number(triangle.getAttribute(property) ?? NaN)]);
      if (face.includes(undefined) || new Set(face).size !== 3) throw new Error('The mesh contains an invalid triangle.');
      const paint = attr(triangle, 'paint_color') ?? attr(triangle, 'mmu_segmentation');
      if (paint) {
        readPaint(paint, face, midpoint, (subface, slot) => keep(subface, filament(slot || objectSlot)));
        continue;
      }
      const resource = triangle.getAttribute('pid') ?? object.getAttribute('pid');
      if (resource === null) {
        keep(face, filament(objectSlot));
        continue;
      }
      const p1 = triangle.getAttribute('p1') ?? object.getAttribute('pindex') ?? '0';
      const p2 = triangle.getAttribute('p2') ?? p1;
      const p3 = triangle.getAttribute('p3') ?? p1;
      if (p1 !== p2 || p1 !== p3) throw new Error('Gradient-painted triangles are unsupported. Use solid paint or filament assignments.');
      keep(face, material(materials.get(resource), Number(p1)));
    }
    if (hasSplits()) {
      const refinedFaces = [];
      const refinedColors = [];
      for (const [index, face] of faces.entries()) {
        conform(face, (resolved) => {
          if (--budget < 0) throw new Error(triangleLimitMessage);
          refinedFaces.push(resolved);
          refinedColors.push(colors[index]);
        });
      }
      meshes.push({ vertices, faces: refinedFaces, colors: refinedColors });
    } else if (faces.length) {
      budget -= faces.length;
      meshes.push({ vertices, faces, colors });
    }
  }

  for (const item of children(load(mainPath).build, 'item')) {
    const target = attr(item, 'path');
    const objectId = item.getAttribute('objectid');
    visit(target ? resolvePath(mainPath, target) : mainPath, objectId, transform(item.getAttribute('transform')), objectId);
  }
  if (!meshes.length) throw new Error('No printable model meshes were found in the 3MF build.');
  return { name: filename.replace(/\.3mf$/i, ''), meshes, palette };
}

export const cleanName = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'model';

export function makeStl({ vertices, faces }) {
  const bytes = new ArrayBuffer(84 + faces.length * 50);
  const view = new DataView(bytes);
  view.setUint32(80, faces.length, true);
  faces.forEach((face, index) => {
    const [a, b, c] = face.map((id) => vertices[id]);
    const normal = cross(subtract(b, a), subtract(c, a));
    const length = Math.hypot(...normal);
    normal.map((value) => value / length).concat(a, b, c).forEach((value, component) => {
      view.setFloat32(84 + index * 50 + component * 4, value, true);
    });
  });
  return new Uint8Array(bytes);
}

const escapeXml = (value) => value.replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[character]);

export function make3mf(parts) {
  const resources = parts.map((part, index) => {
    const vertices = part.vertices.map(([x, y, z]) => `<vertex x="${x}" y="${y}" z="${z}"/>`).join('');
    const faces = part.faces.map(([a, b, c]) => `<triangle v1="${a}" v2="${b}" v3="${c}"/>`).join('');
    return `<object id="${index + 2}" name="${escapeXml(part.name)}" type="model" pid="1" pindex="${index}"><mesh><vertices>${vertices}</vertices><triangles>${faces}</triangles></mesh></object>`;
  });
  const colors = parts.map((part) => `<base name="${escapeXml(part.name)}" displaycolor="${part.color}"/>`).join('');
  const build = parts.map((part, index) => `<item objectid="${index + 2}"/>`).join('');
  return zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(`<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><resources><basematerials id="1">${colors}</basematerials>${resources.join('')}</resources><build>${build}</build></model>`),
  });
}

export function partFilename(part) {
  return `part-${String(part.number).padStart(2, '0')}-${cleanName(part.name)}.stl`;
}
