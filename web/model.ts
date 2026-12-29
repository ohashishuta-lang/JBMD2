import * as T from "three";

// Display only. Use CSS pixels at the object's view-space depth, independent
// of render resolution. Keep foreshortening even when seen head-on.
const eye = new T.Vector3();
export function worldPerPixel(
  at: T.Vector3,
  camera: T.PerspectiveCamera,
  height: number,
) {
  const depth = -eye.copy(at).applyMatrix4(camera.matrixWorldInverse).z;
  return (
    (2 * Math.max(camera.near, depth)) /
    (Math.max(1, height) * camera.projectionMatrix.elements[5])
  );
}

export function sizeCraft(
  model: T.Group,
  camera: T.PerspectiveCamera,
  height: number,
  active: boolean,
  following: boolean,
  maxScale: number,
) {
  const shortSide = Math.min(1, camera.aspect) * height;
  const pixels =
    active && following
      ? T.MathUtils.clamp(shortSide * 0.14, 40, 84)
      : T.MathUtils.clamp(shortSide * 0.03, 14, 18) + (active ? 3 : 0);
  // Nose +0.85 to exhaust -1.24. Limit world size on distant views.
  const scale = Math.min(
    maxScale,
    (pixels * worldPerPixel(model.position, camera, height)) / 2.09,
  );
  // Keep the overview silhouette distinguishable from a 2px trail.
  const width = active && following ? scale : scale * 1.65;
  model.scale.set(width, scale, width);
}

// Fictional display model. Local +Y is the nose.
export function craft(tint: string) {
  const model = new T.Group();
  const body = new T.MeshStandardMaterial({
    color: 0xeeeff2,
    metalness: 0.22,
    roughness: 0.4,
  });
  const hardware = new T.MeshStandardMaterial({
    color: 0x657788,
    metalness: 0.48,
    roughness: 0.52,
  });
  const stripe = new T.MeshStandardMaterial({
    color: tint,
    emissive: tint,
    emissiveIntensity: 0.35,
  });
  function part(mesh: T.BufferGeometry, mat: T.Material, y: number) {
    const m = new T.Mesh(mesh, mat);
    m.position.y = y;
    model.add(m);
    return m;
  }
  part(new T.CylinderGeometry(0.075, 0.085, 1.09, 24), body, -0.035);
  part(new T.ConeGeometry(0.075, 0.34, 24), body, 0.68);
  part(new T.CylinderGeometry(0.073, 0.077, 0.08, 24), stripe, 0.481);
  part(new T.CylinderGeometry(0.085, 0.085, 0.062, 24), hardware, -0.32);
  part(new T.CylinderGeometry(0.087, 0.087, 0.053, 24), stripe, -0.523);
  part(new T.CylinderGeometry(0.052, 0.072, 0.11, 24), hardware, -0.635);
  const outline = new T.Shape();
  outline.moveTo(0.05, -0.24);
  outline.lineTo(0.211, -0.55);
  outline.lineTo(0.211, -0.65);
  outline.lineTo(0.05, -0.545);
  outline.closePath();
  const fin = new T.ExtrudeGeometry(outline, {
    depth: 0.012,
    bevelEnabled: false,
  });
  for (let i = 0; i < 4; i++)
    part(fin, hardware, 0).rotation.y = (i * Math.PI) / 2 + Math.PI / 4;
  const glow = part(
    new T.ConeGeometry(0.063, 0.56, 16),
    new T.MeshBasicMaterial({
      color: tint,
      opacity: 0.62,
      transparent: true,
      blending: T.AdditiveBlending,
      depthWrite: false,
    }),
    -0.96,
  );
  glow.rotation.z = Math.PI;
  part(
    new T.ConeGeometry(0.04, 0.33, 12),
    new T.MeshBasicMaterial({ color: 0xfff9d5 }),
    -0.85,
  ).rotation.z = Math.PI;
  return model;
}
