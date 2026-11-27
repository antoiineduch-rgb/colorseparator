export const demoPalette = {
  copper: { name: 'Terracotta', color: '#F46C51' },
  jade: { name: 'Jade', color: '#317E6B' },
  amber: { name: 'Honey', color: '#F4C358' },
};

export function makeDemo() {
  const sides = 60;
  const profile = [
    [0.37, -0.74], [0.72, -0.69], [0.93, -0.54], [1.05, -0.26],
    [1.07, 0.05], [1.01, 0.35], [0.87, 0.58], [0.65, 0.72], [0.33, 0.77],
  ];
  const vertices = [];
  const faces = [];
  const colors = [];
  for (const [radius, z] of profile) {
    for (let side = 0; side < sides; side++) {
      const angle = side * Math.PI * 2 / sides;
      const shape = radius * (1 + 0.075 * Math.cos(angle * 3 + 0.3));
      vertices.push([33 * shape * Math.cos(angle), 30 * shape * Math.sin(angle), 30 * z]);
    }
  }
  const bottom = vertices.push([0, 0, -22.6]) - 1;
  const top = vertices.push([0, 0, 23.3]) - 1;
  const colorAt = (side) => side < 13 || side >= 51 ? 'jade' : side < 31 ? 'amber' : 'copper';
  for (let side = 0; side < sides; side++) {
    const next = (side + 1) % sides;
    const color = colorAt(side);
    faces.push([bottom, next, side]);
    colors.push(color);
    for (let ring = 0; ring < profile.length - 1; ring++) {
      const current = ring * sides;
      faces.push([current + side, current + next, current + sides + next],
        [current + side, current + sides + next, current + sides + side]);
      colors.push(color, color);
    }
    const last = (profile.length - 1) * sides;
    faces.push([top, last + side, last + next]);
    colors.push(color);
  }
  return { name: 'Color study', meshes: [{ vertices, faces, colors }], palette: demoPalette };
}
