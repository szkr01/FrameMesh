import * as THREE from 'three';
import { add3, cross3, mul3, norm3, sub3, TAU, unit3 } from '../core/math';
import { computeCameraBasis, computeCameraHeight } from '../core/optics';
import type { EditorStore } from '../state/store';
import type { Face, Vec3, Vertex } from '../types/domain';
import type { ThemeColors } from '../types/ui';

export interface NormalArrow {
  center: THREE.Vector3;
  direction: THREE.Vector3;
}

export interface NormalGuideSet {
  arrows: NormalArrow[];
  positions: THREE.BufferAttribute;
}

export interface World3DBuildResult {
  surface: THREE.Mesh;
  triangleIds: Face[];
  normalGuides: NormalGuideSet[];
}

export function toThreeVec3(p: readonly number[]): THREE.Vector3 {
  return new THREE.Vector3(p[0], p[1], p[2]);
}

export function isPerspectiveCamera(
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
): camera is THREE.PerspectiveCamera {
  return (camera as THREE.PerspectiveCamera).isPerspectiveCamera === true;
}

function disposeWorldChildren(world: THREE.Group): void {
  for (const child of [...world.children]) {
    world.remove(child);
    const meshLike = child as THREE.Mesh | THREE.LineSegments | THREE.Points;
    meshLike.geometry?.dispose();
    const mat = meshLike.material;
    if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
    else mat?.dispose();
  }
}

export function rebuildWorld3D(
  world: THREE.Group,
  dotTexture: THREE.CanvasTexture,
  store: EditorStore,
  boxTarget: string,
  colors: ThemeColors,
): World3DBuildResult {
  disposeWorldChildren(world);

  const s = store.state;
  const vState = store.view;

  const positions: number[] = [];
  const faceColors: number[] = [];
  const selectedFaces: number[] = [];
  const normals: NormalArrow[] = [];
  const selectedNormals: NormalArrow[] = [];
  const edgePositions: number[] = [];
  const referenceEdges: number[] = [];
  const chosenEdges: number[] = [];
  const points: number[] = [];
  const referencePoints: number[] = [];
  const chosenReferencePoints: number[] = [];
  const chosenPoints: number[] = [];
  const grid: number[] = [];
  const axes: [number[], number[], number[]] = [[], [], []];
  const orbit: number[] = [];
  const cameraPoints: number[] = [];
  const lockedPoints: number[] = [];
  const currentPoints: number[] = [];
  const rays: number[] = [];
  const chosenRays: number[] = [];

  const visibleVertices = new Map<number, Vertex>(
    s.vertices.filter((v) => store.isVertexShown(v)).map((v) => [v.id, v]),
  );

  const append = (target: number[], ...pts: readonly (readonly number[])[]): void => {
    for (const pt of pts) target.push(pt[0], pt[1], pt[2]);
  };

  const makeGeometry = (coords: number[]): THREE.BufferGeometry => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
    return geometry;
  };

  const addSegments = (
    coords: number[],
    color: string,
    opacity = 1,
    depthTest = true,
  ): THREE.LineSegments | undefined => {
    if (!coords.length) return undefined;
    const obj = new THREE.LineSegments(
      makeGeometry(coords),
      new THREE.LineBasicMaterial({
        color,
        transparent: opacity < 1,
        opacity,
        depthTest,
        depthWrite: false,
      }),
    );
    world.add(obj);
    return obj;
  };

  const addDots = (coords: number[], color: string, size: number, depthTest = true): void => {
    if (!coords.length) return;
    const obj = new THREE.Points(
      makeGeometry(coords),
      new THREE.PointsMaterial({
        color,
        size,
        sizeAttenuation: false,
        map: dotTexture,
        alphaTest: 0.5,
        depthTest,
        depthWrite: false,
      }),
    );
    obj.renderOrder = 3;
    world.add(obj);
  };

  // Ground grid and RGB world axes
  for (let i = -8; i <= 8; i++) {
    const q = i * 0.25;
    append(grid, [q, 0, -2], [q, 0, 2], [-2, 0, q], [2, 0, q]);
  }
  append(axes[0], [-2, 0, 0], [2, 0, 0]);
  append(axes[1], [0, -1.25, 0], [0, 1.25, 0]);
  append(axes[2], [0, 0, -2], [0, 0, 2]);
  addSegments(grid, colors.dim, 0.23);
  const axisColors = [colors.red, colors.green, colors.blue];
  axes.forEach((coords, axisIdx) => addSegments(coords, axisColors[axisIdx], 0.85));

  // Mesh faces & normal guide descriptors
  const triangleIds: Face[] = [];
  for (const face of s.faces) {
    const p0 = visibleVertices.get(face[0])?.xyz;
    const p1 = visibleVertices.get(face[1])?.xyz;
    const p2 = visibleVertices.get(face[2])?.xyz;
    if (!p0 || !p1 || !p2) continue;

    append(positions, p0, p1, p2);
    triangleIds.push(face);

    const chosen = store.batchHas('face', face);
    const isReference = visibleVertices.get(face[0])?.group !== s.active;
    const faceColor = new THREE.Color(
      isReference ? colors['ref-face'] : chosen ? colors.blue : '#92949a',
    );
    for (let i = 0; i < 3; i++) faceColors.push(faceColor.r, faceColor.g, faceColor.b);
    if (chosen) append(selectedFaces, p0, p1, p2);

    if (vState.normalArrows) {
      const rawNormal = cross3(sub3(p1, p0), sub3(p2, p0));
      if (norm3(rawNormal) > 1e-12) {
        const entry: NormalArrow = {
          center: toThreeVec3(mul3(add3(add3(p0, p1), p2), 1 / 3)),
          direction: toThreeVec3(unit3(rawNormal)),
        };
        (chosen ? selectedNormals : normals).push(entry);
      }
    }
  }

  // Viewport normal annotations: one-pixel lines with screen-space-sized open arrowhead.
  const normalGuides: NormalGuideSet[] = [];
  const arrowGroups: [NormalArrow[], string][] = [
    [normals, colors.green],
    [selectedNormals, colors.amber],
  ];
  for (const [arrows, color] of arrowGroups) {
    if (!arrows.length) continue;
    const geometry = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(new Float32Array(arrows.length * 18), 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position', posAttr);
    const lines = new THREE.LineSegments(
      geometry,
      new THREE.LineBasicMaterial({
        color,
        depthTest: !vState.xray3,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    lines.frustumCulled = false;
    lines.renderOrder = 4;
    world.add(lines);
    normalGuides.push({ arrows, positions: posAttr });
  }

  const surfaceGeo = makeGeometry(positions);
  surfaceGeo.computeVertexNormals();
  surfaceGeo.setAttribute('color', new THREE.Float32BufferAttribute(faceColors, 3));
  const commonSurfaceOpts = {
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  };

  const surfaceMat =
    vState.renderMode === 'normal' || vState.renderMode === 'normalWorld'
      ? new THREE.ShaderMaterial({
          ...commonSurfaceOpts,
          vertexShader: `varying vec3 n; void main(){n=${
            vState.renderMode === 'normal' ? 'normalMatrix*normal' : 'normal'
          };gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
          fragmentShader:
            'varying vec3 n; void main(){gl_FragColor=vec4(normalize(n)*0.5+0.5,1.0);}',
        })
      : new THREE.MeshStandardMaterial({
          ...commonSurfaceOpts,
          vertexColors: true,
          roughness: 0.86,
          metalness: 0,
          flatShading: true,
        });

  const surface = new THREE.Mesh(surfaceGeo, surfaceMat);
  surface.visible = vState.renderMode !== 'wire';
  world.add(surface);

  if (selectedFaces.length && vState.renderMode !== 'solid') {
    const selGeo = makeGeometry(selectedFaces);
    const selMat = new THREE.MeshBasicMaterial({
      color: colors.blue,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const selMesh = new THREE.Mesh(selGeo, selMat);
    selMesh.renderOrder = 2;
    world.add(selMesh);
  }

  // Edges
  for (const edge of s.edges) {
    const a = visibleVertices.get(edge[0])?.xyz;
    const b = visibleVertices.get(edge[1])?.xyz;
    if (!a || !b) continue;
    if (store.batchHas('edge', edge)) {
      append(chosenEdges, a, b);
    } else if (vState.wire || vState.renderMode === 'wire' || boxTarget === 'edge') {
      const isActive = visibleVertices.get(edge[0])?.group === s.active;
      append(isActive ? edgePositions : referenceEdges, a, b);
    }
  }

  const depthTest = !vState.xray3;
  const edgeLines = addSegments(edgePositions, colors.blue, 1, depthTest);
  if (edgeLines) edgeLines.renderOrder = 2;
  const refLines = addSegments(referenceEdges, colors['ref-edge'], 0.85, depthTest);
  if (refLines) refLines.renderOrder = 2;
  const selLines = addSegments(chosenEdges, colors.fg, 1, depthTest);
  if (selLines) selLines.renderOrder = 3;

  // Vertices & unresolved rays
  for (const v of visibleVertices.values()) {
    const chosen = s.selected === v.id || store.batchHas('vertex', [v.id]);
    const isReference = v.group !== s.active;
    if (v.xyz) {
      if (isReference) {
        append(chosen ? chosenReferencePoints : referencePoints, v.xyz);
      } else {
        append(chosen ? chosenPoints : points, v.xyz);
      }
    } else if (v.ray && !isReference) {
      append(
        chosen ? chosenRays : rays,
        add3(v.ray.base, mul3(v.ray.dir, -1.6)),
        add3(v.ray.base, mul3(v.ray.dir, 1.6)),
      );
    }
  }

  addDots(points, colors.blue, 7, depthTest);
  addDots(chosenPoints, colors.fg, 11, depthTest);
  addDots(referencePoints, colors['ref-edge'], 7, depthTest);
  addDots(chosenReferencePoints, colors['ref-edge'], 11, depthTest);
  addSegments(rays, colors.amber, 0.65, depthTest);
  addSegments(chosenRays, colors.amber, 1, depthTest);

  // Reference axis guides from context menu
  const refVertex = store.getVertex(store.ref3?.id);
  if (refVertex?.xyz && store.isVertexShown(refVertex) && store.ref3) {
    store.ref3.axes.forEach((enabled, axisIdx) => {
      if (!enabled || !refVertex.xyz) return;
      const a: Vec3 = [...refVertex.xyz];
      const b: Vec3 = [...refVertex.xyz];
      a[axisIdx] -= 2;
      b[axisIdx] += 2;
      const guide = addSegments([...a, ...b], axisColors[axisIdx], 0.75, false);
      if (guide) guide.renderOrder = 4;
    });
  }

  // Camera orbit ring & registered cameras
  if (s.frames.length) {
    const optics = store.getOptics();
    const radius = 1.5;
    const height = computeCameraHeight(optics);
    for (let j = 0; j < 96; j++) {
      const a = (j * TAU) / 96;
      const b = ((j + 1) * TAU) / 96;
      append(
        orbit,
        [radius * Math.sin(a), height, radius * Math.cos(a)],
        [radius * Math.sin(b), height, radius * Math.cos(b)],
      );
    }
    addSegments(orbit, colors.dim, 0.5);

    for (const frameIdx of store.getEditIndices()) {
      const frame = s.frames[frameIdx];
      const angle = store.getFrameAngle(frame);
      if (angle == null) continue;
      const pos: Vec3 = [radius * Math.sin(angle), height, radius * Math.cos(angle)];
      const lookTip = sub3(pos, mul3(computeCameraBasis(optics, angle).forward, 0.22));
      const bucket =
        frameIdx === s.index ? currentPoints : frame.locked ? lockedPoints : cameraPoints;
      append(bucket, pos);
      const camColor =
        frameIdx === s.index ? colors.blue : frame.locked ? colors.green : colors.dim;
      addSegments([...pos, ...lookTip], camColor, 1, false);
    }

    addDots(cameraPoints, colors.dim, 7, false);
    addDots(lockedPoints, colors.green, 8, false);
    addDots(currentPoints, colors.blue, 12, false);
  }

  return { surface, triangleIds, normalGuides };
}

export function updateNormalGuides3D(
  normalGuides: readonly NormalGuideSet[],
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  w: number,
  h: number,
): void {
  const viewMatrix = camera.matrixWorldInverse;
  const scale = 2 / (h * camera.projectionMatrix.elements[5]);
  const cameraPoint = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const wing = new THREE.Vector3();

  for (const { arrows, positions } of normalGuides) {
    for (let i = 0; i < arrows.length; i++) {
      const { center, direction } = arrows[i];
      const base = i * 6;
      const depth = -cameraPoint.copy(center).applyMatrix4(viewMatrix).z;

      if (depth <= camera.near || depth >= camera.far) {
        for (let k = 0; k < 6; k++) positions.setXYZ(base + k, center.x, center.y, center.z);
        continue;
      }

      const length = 22 * scale * (isPerspectiveCamera(camera) ? depth : 1);
      a.copy(center).project(camera);
      tip.copy(center).addScaledVector(direction, length);
      b.copy(tip).project(camera);

      let dx = ((b.x - a.x) * w) / 2;
      let dy = ((b.y - a.y) * h) / 2;
      let d = Math.hypot(dx, dy);

      // Clamp off-axis perspective projection too; preserve actual 3D normal direction.
      if (d > 22) {
        const ratio = 22 / d;
        const tipDepth = -cameraPoint.copy(tip).applyMatrix4(viewMatrix).z;
        const t = isPerspectiveCamera(camera)
          ? (ratio * depth) / (tipDepth * (1 - ratio) + ratio * depth)
          : ratio;
        tip.copy(center).addScaledVector(direction, length * t);
        b.copy(tip).project(camera);
        dx = ((b.x - a.x) * w) / 2;
        dy = ((b.y - a.y) * h) / 2;
        d = Math.hypot(dx, dy);
      }

      positions.setXYZ(base, center.x, center.y, center.z);
      positions.setXYZ(base + 1, tip.x, tip.y, tip.z);

      const ux = d > 0 ? dx / d : 0;
      const uy = d > 0 ? dy / d : 0;
      const head = Math.min(5, d * 0.45);
      const wingWidth = head * 0.55;

      for (let j = 0; j < 2; j++) {
        const side = j ? 1 : -1;
        wing
          .set(
            b.x + (2 * (-ux * head - uy * wingWidth * side)) / w,
            b.y + (2 * (-uy * head + ux * wingWidth * side)) / h,
            b.z,
          )
          .unproject(camera);
        positions.setXYZ(base + 2 + j * 2, tip.x, tip.y, tip.z);
        positions.setXYZ(base + 3 + j * 2, wing.x, wing.y, wing.z);
      }
    }
    positions.needsUpdate = true;
  }
}
