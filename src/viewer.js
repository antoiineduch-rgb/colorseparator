import {
  ACESFilmicToneMapping, AmbientLight, BufferAttribute, BufferGeometry, Color,
  DirectionalLight, Group, Mesh, MeshStandardMaterial, OrthographicCamera,
  PCFShadowMap, PlaneGeometry, Scene, ShadowMaterial, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { bounds } from './geometry.js';

function meshGeometry(vertices, faces, center, scale) {
  const positions = new Float32Array(faces.length * 9);
  let offset = 0;
  for (const face of faces) {
    for (const id of face) {
      const [x, y, z] = vertices[id];
      positions.set([(x - center[0]) * scale, (z - center[2]) * scale, -(y - center[1]) * scale], offset);
      offset += 3;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function createViewer(mount) {
  let renderer;
  try {
    renderer = new WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    mount.classList.add('preview-unavailable');
    mount.textContent = '3D preview requires WebGL. You can still split and download your model.';
    return { display() {}, explode() {}, select() {}, reset() {} };
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.7));
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.18;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.domElement.setAttribute('aria-label', 'Interactive 3D model. Drag to rotate and scroll to zoom.');
  mount.append(renderer.domElement);

  const scene = new Scene();
  const camera = new OrthographicCamera();
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.minZoom = 0.6;
  controls.maxZoom = 3;
  controls.maxPolarAngle = Math.PI / 2 + 0.28;
  const main = new DirectionalLight(0xfff7e7, 3);
  main.position.set(-2.5, 9, 4);
  main.castShadow = true;
  main.shadow.mapSize.set(1024, 1024);
  main.shadow.camera.left = main.shadow.camera.bottom = -6;
  main.shadow.camera.right = main.shadow.camera.top = 6;
  main.shadow.normalBias = 0.035;
  main.shadow.bias = -0.00025;
  const fill = new DirectionalLight(0xdcebe8, 1.05);
  fill.position.set(5, 3, -5);
  const group = new Group();
  const floor = new Mesh(new PlaneGeometry(40, 40), new ShadowMaterial({ color: 0x253d36, opacity: 0.17 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(group, floor, main, fill, new AmbientLight(0xffffff, 1.2));

  let objects = [];
  let exploded = true;
  let highlighted = null;
  let frame;
  let visible = true;
  let currentSize = 5.7;
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

  function reset() {
    camera.position.set(5.6, 4.6, 7.4);
    camera.zoom = 1;
    controls.target.set(0, -0.02, 0);
    camera.updateProjectionMatrix();
    controls.update();
    draw();
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = mount;
    if (!width || !height) return;
    const ratio = width / height;
    const vertical = Math.max(currentSize, currentSize * 1.04 / ratio);
    camera.left = -vertical * ratio / 2;
    camera.right = vertical * ratio / 2;
    camera.top = vertical / 2;
    camera.bottom = -vertical / 2;
    camera.near = 0.1;
    camera.far = 80;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    draw();
  }

  function draw() {
    cancelAnimationFrame(frame);
    if (visible) frame = requestAnimationFrame(render);
  }

  function render() {
    let moving = controls.update();
    const time = reduceMotion.matches ? 1 : 0.17;
    for (const object of objects) {
      const target = exploded ? object.direction : object.rest;
      if (object.mesh.position.distanceToSquared(target) > 0.00001) {
        object.mesh.position.lerp(target, time);
        moving = true;
      } else {
        object.mesh.position.copy(target);
      }
    }
    renderer.render(scene, camera);
    if (moving) draw();
  }

  controls.addEventListener('change', draw);
  new ResizeObserver(resize).observe(mount);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) draw();
  }).observe(mount);

  function select(number) {
    highlighted = number;
    for (const { mesh, id } of objects) {
      const dim = highlighted !== null && id !== highlighted;
      const material = mesh.material;
      material.color.copy(mesh.userData.color);
      if (dim) material.color.lerp(new Color(0xa8aca3), 0.74);
      material.opacity = dim ? 0.31 : 1;
      material.transparent = dim;
      material.depthWrite = !dim;
    }
    draw();
  }

  function display(parts, smooth = false) {
    for (const { mesh } of objects) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
    objects = [];
    group.clear();
    const { center, min, size } = bounds(parts.flatMap((part) => part.vertices));
    const scale = 4.15 / size;
    floor.position.y = (min[2] - center[2]) * scale - 0.38;
    currentSize = parts.length > 1 ? 5.15 : 4.85;
    exploded = true;
    for (const [index, part] of parts.entries()) {
      const geometry = meshGeometry(part.vertices, part.faces, center, scale);
      if (smooth) toCreasedNormals(geometry, Math.PI / 5);
      const color = new Color(part.color);
      const mesh = new Mesh(geometry, new MeshStandardMaterial({ color, roughness: 0.68, metalness: 0.02 }));
      mesh.userData.color = color;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const [x, y, z] = part.direction ?? [0, 0, 0];
      const direction = new Vector3(x, z, -y);
      if (direction.length() < size * 0.01 && parts.length > 1) {
        const angle = index * Math.PI * 2 / parts.length;
        direction.set(Math.cos(angle), 0, Math.sin(angle));
      }
      direction.normalize().multiplyScalar(0.69);
      if (exploded) mesh.position.copy(direction);
      group.add(mesh);
      objects.push({ mesh, id: part.number, direction, rest: new Vector3() });
    }
    select(null);
    resize();
    reset();
  }

  return {
    display,
    select,
    reset,
    explode(value) {
      exploded = value;
      draw();
    },
  };
}
