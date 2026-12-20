import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';

export function buildVisualOverhaul(scene, shadows) {
  // A denser Baku-inspired district built from low-cost modular geometry.
  const material = (name, color, roughness = 0.8, emissive = null) => {
    const m = new StandardMaterial(name, scene);
    m.diffuseColor = new Color3(...color);
    m.specularColor = new Color3(0.22, 0.24, 0.26);
    m.roughness = roughness;
    if (emissive) m.emissiveColor = new Color3(...emissive);
    return m;
  };
  const stone = material('Baku limestone', [0.48, 0.46, 0.41]);
  const pale = material('Warm limestone facade', [0.68, 0.62, 0.51]);
  const concrete = material('Modern concrete', [0.28, 0.33, 0.36]);
  const dark = material('Facade shadow trim', [0.075, 0.10, 0.12]);
  const glass = material('Blue reflective windows', [0.055, 0.16, 0.22], 0.18, [0.018, 0.045, 0.065]);
  const litGlass = material('Warm apartment windows', [0.55, 0.39, 0.20], 0.28, [0.42, 0.22, 0.075]);
  const metal = material('Street metal', [0.10, 0.14, 0.16], 0.32);
  const gold = material('Warm street lamps', [1, 0.69, 0.32], 0.3, [1, 0.48, 0.12]);
  const green = material('Landscape greenery', [0.075, 0.20, 0.12]);
  const planter = material('Granite planters', [0.25, 0.29, 0.29]);
  const road = material('Fresh asphalt', [0.065, 0.078, 0.09]);
  const line = material('Road paint', [0.76, 0.75, 0.68]);
  const meshes = [];
  const addBox = (name, x, y, z, w, h, d, mat, parent = null) => {
    const m = MeshBuilder.CreateBox(name, { width: w, height: h, depth: d }, scene);
    m.position.set(x, y, z); m.material = mat;
    if (parent) m.parent = parent;
    meshes.push(m);
    return m;
  };
  const addCylinder = (name, x, y, z, diameter, height, mat) => {
    const m = MeshBuilder.CreateCylinder(name, { diameter, height, tessellation: 12 }, scene);
    m.position.set(x, y, z); m.material = mat; meshes.push(m); return m;
  };
  const addSphere = (name, x, y, z, diameter, mat) => {
    const m = MeshBuilder.CreateSphere(name, { diameter, segments: 10 }, scene);
    m.position.set(x, y, z); m.material = mat; meshes.push(m); return m;
  };

  // Multi-storey residential blocks with visible floor slabs, window frames and balconies.
  const block = (x, z, width, depth, floors, facade, style = 'classic') => {
    const height = floors * 3.15;
    addBox('Residential block', x, height / 2, z, width, height, depth, facade);
    addBox('Building podium', x, 1.0, z, width + 0.35, 2, depth + 0.35, dark);
    addBox('Roof parapet', x, height + 0.48, z, width + 0.35, 0.9, depth + 0.35, concrete);
    for (let floor = 0; floor < floors; floor++) {
      const y = 1.85 + floor * 3.15;
      addBox('Floor belt', x, y - 1.45, z - depth / 2 - 0.08, width + 0.12, 0.16, 0.16, stone);
      const columns = Math.max(3, Math.floor(width / 3.4));
      for (let c = 0; c < columns; c++) {
        const wx = x - width / 2 + (c + 0.5) * width / columns;
        const windowMat = ((c * 7 + floor * 3 + Math.round(x + z)) % 5 === 0) ? litGlass : glass;
        const ww = Math.min(1.65, width / columns * 0.55);
        addBox('Window recess', wx, y, z - depth / 2 - 0.095, ww + 0.2, 1.9, 0.12, dark);
        addBox('Window glass', wx, y, z - depth / 2 - 0.17, ww, 1.62, 0.055, windowMat);
        addBox('Window mullion', wx, y, z - depth / 2 - 0.21, 0.055, 1.7, 0.05, metal);
        if (style === 'classic' && c % 2 === 0) {
          addBox('Balcony floor', wx, y - 0.95, z - depth / 2 - 0.75, 1.8, 0.12, 1.25, stone);
          addBox('Balcony rail', wx, y - 0.48, z - depth / 2 - 1.32, 1.8, 0.08, 0.08, metal);
          for (let k = -1; k <= 1; k++) addBox('Balcony baluster', wx + k * 0.55, y - 0.72, z - depth / 2 - 1.32, 0.045, 0.52, 0.045, metal);
        }
      }
    }
    // Ground-floor storefront and canopy.
    addBox('Shopfront glazing', x, 1.55, z - depth / 2 - 0.12, width * 0.68, 2.45, 0.12, glass);
    addBox('Shop canopy', x, 3.0, z - depth / 2 - 0.72, width * 0.78, 0.22, 1.25, style === 'modern' ? dark : stone);
    addBox('Shop sign', x, 3.45, z - depth / 2 - 0.18, width * 0.52, 0.48, 0.1, gold);
  };

  const blocks = [
    [-72, -48, 25, 19, 6, pale, 'classic'], [-42, -72, 22, 18, 5, stone, 'classic'],
    [2, -73, 27, 20, 8, concrete, 'modern'], [48, -68, 25, 19, 6, pale, 'classic'],
    [76, -35, 21, 22, 5, stone, 'classic'], [73, 22, 24, 20, 7, concrete, 'modern'],
    [45, 67, 27, 20, 6, pale, 'classic'], [-2, 73, 25, 18, 5, stone, 'classic'],
    [-48, 68, 24, 20, 7, concrete, 'modern'], [-76, 25, 20, 22, 5, pale, 'classic'],
    [-74, -10, 19, 18, 4, stone, 'classic'], [75, -5, 20, 18, 4, pale, 'classic']
  ];
  for (const [x, z, w, d, floors, facade, style] of blocks) block(x, z, w, d, floors, facade, style);

  // Raised sidewalks, zebra crossings and lane markings make the street read as a real city.
  for (const z of [-9.1, 9.1]) addBox('Stone sidewalk', 0, 0.16, z, 184, 0.32, 2.7, stone);
  for (const x of [-9.1, 9.1]) addBox('Stone sidewalk', x, 0.16, 0, 2.7, 0.32, 184, stone);
  for (let i = -7; i <= 7; i++) {
    addBox('Avenue dashed lane', i * 12, 0.09, 0, 5.2, 0.035, 0.13, line);
    addBox('Cross avenue dashed lane', 0, 0.09, i * 12, 0.13, 0.035, 5.2, line);
  }
  for (let i = -5; i <= 5; i++) {
    addBox('Crosswalk stripe north', i * 1.35, 0.11, -6.3, 0.72, 0.04, 2.5, line);
    addBox('Crosswalk stripe south', i * 1.35, 0.11, 6.3, 0.72, 0.04, 2.5, line);
    addBox('Crosswalk stripe east', 6.3, 0.11, i * 1.35, 2.5, 0.04, 0.72, line);
    addBox('Crosswalk stripe west', -6.3, 0.11, i * 1.35, 2.5, 0.04, 0.72, line);
  }

  // Repeated street furniture and planted islands, kept low-poly for mobile performance.
  for (let i = -4; i <= 4; i++) {
    const x = i * 19;
    addCylinder('Streetlight pole', x, 3.2, -13.5, 0.13, 6.4, metal);
    addBox('Streetlight arm', x + 0.55, 6.25, -13.5, 1.15, 0.11, 0.11, metal);
    addSphere('Streetlight LED', x + 1.05, 6.12, -13.5, 0.38, gold);
    addCylinder('Tree planter', x, 0.42, 15.5, 2.8, 0.75, planter);
    addCylinder('Tree trunk', x, 1.9, 15.5, 0.32, 2.8, stone);
    const crown = addSphere('Tree canopy', x, 3.45, 15.5, 3.5, green);
    crown.scaling.y = 1.25;
    addBox('Bench seat', x + 3.3, 0.58, 14.0, 3.1, 0.18, 0.85, stone);
    addBox('Bench back', x + 3.3, 1.02, 14.4, 3.1, 0.8, 0.15, metal);
  }

  // Distant skyline silhouettes add depth beyond the playable neighbourhood.
  const skyline = material('Distant skyline', [0.20, 0.26, 0.30]);
  for (let i = 0; i < 18; i++) {
    const angle = i * Math.PI * 2 / 18;
    const radius = 112;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const h = 18 + (i % 5) * 8;
    addBox('Distant Baku skyline', x, h / 2, z, 9 + (i % 3) * 3, h, 8 + (i % 2) * 4, skyline);
  }
  for (const mesh of meshes) {
    mesh.receiveShadows = true;
    if (mesh.name === 'Residential block' || mesh.name === 'Building podium' || mesh.name === 'Distant Baku skyline') shadows.addShadowCaster(mesh);
  }
  return meshes.length;
}
