import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  add2,
  clamp,
  DEG_TO_RAD,
  dot2,
  dot3,
  isFiniteNumber,
  mul2,
  norm2,
  sub2,
  sub3,
  TAU,
  wrapAngle,
} from '../core/math';
import { computeCameraHeight } from '../core/optics';
import type { DomElements } from '../state/dom';
import { readThemeColors } from '../state/dom';
import type { EditorStore } from '../state/store';
import type { Face, FaceFacing, Vec2, Vec3 } from '../types/domain';
import type { GizmoHandle3D, HitTarget3D, SelectionShape, View3Transform } from '../types/ui';
import {
  computeWheelScale,
  drawLabel,
  pickClosestTarget,
  resizeCanvas2D,
} from './canvas2dUtils';
import { drawViewport3DOverlay } from './overlay3d';
import {
  isPerspectiveCamera,
  rebuildWorld3D,
  toThreeVec3,
  updateNormalGuides3D,
  type NormalGuideSet,
} from './scene3dBuilder';

interface ThreeRuntime {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  world: THREE.Group;
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  controls: OrbitControls;
  dotTexture: THREE.CanvasTexture;
  raycaster: THREE.Raycaster;
  orthoHeight: number;
  signature: string | null;
  w: number;
  h: number;
  surface: THREE.Mesh | null;
  triangleIds: Face[];
  normalGuides: NormalGuideSet[];
}

/**
 * Three.js owns all world-space drawing on `#gl3`. The upper `#c3` canvas renders UI text/gizmos/selection.
 */
export class Viewport3D {
  hitTargets: HitTarget3D[] = [];
  gizmoHandles: GizmoHandle3D[] = [];
  selectionShapes: SelectionShape[] = [];
  transform: View3Transform | null = null;

  private runtime: ThreeRuntime | null = null;
  private initError = '';

  constructor(
    private readonly store: EditorStore,
    private readonly dom: DomElements,
    private readonly requestDraw: () => void,
    private readonly onInitialized: () => void,
  ) {}

  get isReady(): boolean {
    return this.runtime !== null;
  }

  init(): void {
    try {
      const renderer = new THREE.WebGLRenderer({
        canvas: this.dom.gl3,
        antialias: true,
        alpha: false,
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

      const scene = new THREE.Scene();
      const world = new THREE.Group();
      scene.add(world, new THREE.HemisphereLight(0xffffff, 0x68717d, 1.65));

      const keyLight = new THREE.DirectionalLight(0xffffff, 2);
      keyLight.position.set(3, 6, 4);
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0xffffff, 0.7);
      fillLight.position.set(-3, 2, -4);
      scene.add(fillLight);

      const camera =
        this.store.view.projection === 'persp'
          ? new THREE.PerspectiveCamera(50, 1, 0.01, 1000)
          : new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000);

      const dotCanvas = document.createElement('canvas');
      dotCanvas.width = 64;
      dotCanvas.height = 64;
      const dotCtx = dotCanvas.getContext('2d')!;
      dotCtx.fillStyle = '#fff';
      dotCtx.beginPath();
      dotCtx.arc(32, 32, 30, 0, TAU);
      dotCtx.fill();
      const dotTexture = new THREE.CanvasTexture(dotCanvas);

      camera.position.set(2, 1, 3);
      const controls = this.createOrbitControls(camera, new THREE.Vector3());

      this.runtime = {
        renderer,
        scene,
        world,
        camera,
        controls,
        dotTexture,
        raycaster: new THREE.Raycaster(),
        orthoHeight: 8 * Math.tan(25 * DEG_TO_RAD),
        signature: null,
        w: 0,
        h: 0,
        surface: null,
        triangleIds: [],
        normalGuides: [],
      };

      this.resetView();
      this.onInitialized();
    } catch (err) {
      this.initError = '3Dの初期化に失敗しました。WebGL 2の利用可否を確認してください。';
      console.error(err);
      this.requestDraw();
    }
  }

  private createOrbitControls(
    camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
    target: THREE.Vector3,
  ): OrbitControls {
    const controls = new OrbitControls(camera, this.dom.c3);
    controls.target.copy(target);
    controls.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
    controls.mouseButtons.MIDDLE = THREE.MOUSE.PAN;
    controls.mouseButtons.RIGHT = null as unknown as THREE.MOUSE;
    controls.minDistance = 0.12;
    controls.maxDistance = 200;
    controls.minZoom = 0.05;
    controls.maxZoom = 40;
    controls.enableDamping = false;
    controls.screenSpacePanning = true;
    controls.addEventListener('change', this.requestDraw);
    controls.update();
    return controls;
  }

  setLeftNavigationMode(pan: boolean): void {
    if (!this.runtime) return;
    this.runtime.controls.mouseButtons.LEFT = pan ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE;
  }

  resetView(): void {
    const rt = this.runtime;
    if (!rt) return;
    const { camera, controls } = rt;
    controls.target.set(0, 0, 0);
    camera.position.set(
      4 * Math.sin(0.55) * Math.cos(0.28),
      4 * Math.sin(0.28),
      4 * Math.cos(0.55) * Math.cos(0.28),
    );
    camera.zoom = 1;
    rt.orthoHeight = 8 * Math.tan(25 * DEG_TO_RAD);
    camera.updateProjectionMatrix();
    controls.update();
    this.requestDraw();
  }

  focusSelection(): void {
    const rt = this.runtime;
    if (!rt || this.store.busy) return;
    const pts = this.store.getSelectedPoints3D();
    if (!pts.length) return;

    const { camera, controls } = rt;
    const center = new THREE.Box3()
      .setFromPoints(pts.map(toThreeVec3))
      .getCenter(new THREE.Vector3());
    camera.position.add(center.clone().sub(controls.target));
    controls.target.copy(center);
    controls.update();
    this.requestDraw();
  }

  switchProjection(): void {
    const rt = this.runtime;
    if (!rt) return;
    const { controls, camera: oldCam } = rt;
    const wantPersp = this.store.view.projection === 'persp';
    if (wantPersp === isPerspectiveCamera(oldCam)) return;

    const target = controls.target.clone();
    const direction = oldCam.position.clone().sub(target).normalize();
    const distance = oldCam.position.distanceTo(target);
    const height = isPerspectiveCamera(oldCam)
      ? (2 * distance * Math.tan((oldCam.fov * DEG_TO_RAD) / 2)) / oldCam.zoom
      : rt.orthoHeight / oldCam.zoom;

    controls.dispose();
    const nextCamera = wantPersp
      ? new THREE.PerspectiveCamera(50, 1, 0.01, 1000)
      : new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 1000);

    rt.camera = nextCamera;
    rt.orthoHeight = height;
    const nextDistance = isPerspectiveCamera(nextCamera)
      ? height / (2 * Math.tan(25 * DEG_TO_RAD))
      : Math.max(distance, 4);
    nextCamera.position.copy(target).addScaledVector(direction, nextDistance);
    rt.controls = this.createOrbitControls(nextCamera, target);
    this.requestDraw();
  }

  zoomByWheel(e: WheelEvent): void {
    const rt = this.runtime;
    if (!rt || !e.deltaY) return;
    const { camera, controls } = rt;
    const scale = computeWheelScale(e, this.dom.c3);
    if (isPerspectiveCamera(camera)) {
      const offset = camera.position.clone().sub(controls.target);
      const distance = offset.length();
      const nextDist = clamp(distance / scale, controls.minDistance, controls.maxDistance);
      camera.position.copy(controls.target).addScaledVector(offset, nextDist / distance);
    } else {
      camera.zoom = clamp(camera.zoom * scale, controls.minZoom, controls.maxZoom);
      camera.updateProjectionMatrix();
    }
    controls.update();
    this.requestDraw();
  }

  getFaceCamera(): FaceFacing | null {
    const rt = this.runtime;
    if (!rt) return null;
    const { camera } = rt;
    if (isPerspectiveCamera(camera)) {
      return { position: camera.position.toArray() as Vec3 };
    }
    return {
      direction: camera.getWorldDirection(new THREE.Vector3()).negate().toArray() as Vec3,
    };
  }

  orbitDragAngle(p: Vec2, currentAngle: number): number {
    if (!this.transform) return currentAngle;
    const camHeight = computeCameraHeight(this.store.getOptics());
    let best = currentAngle;
    let bestCost = Infinity;

    for (let j = 0; j < 720; j++) {
      const candidate = (j * TAU) / 720;
      const projected = this.transform.project([
        1.5 * Math.sin(candidate),
        camHeight,
        1.5 * Math.cos(candidate),
      ]);
      if (!projected) continue;
      const cost =
        (projected[0] - p[0]) ** 2 +
        (projected[1] - p[1]) ** 2 +
        16 * wrapAngle(candidate - currentAngle) ** 2;
      if (cost < bestCost) {
        bestCost = cost;
        best = candidate;
      }
    }
    return best;
  }

  pick(p: Vec2): HitTarget3D | null {
    const kind = this.dom.boxTarget.value;
    if (kind === 'vertex') {
      return pickClosestTarget(this.hitTargets, p);
    }
    if (kind === 'edge' || kind === 'face') {
      return (
        this.transform?.pickElement(p, kind) ||
        pickClosestTarget(
          this.hitTargets.filter((h) => h.kind === 'camera'),
          p,
        )
      );
    }
    return null;
  }

  pickVertexOrRay(p: Vec2): (HitTarget3D & { kind: 'vertex' | 'ray' }) | null {
    const candidates = this.hitTargets.filter(
      (h): h is HitTarget3D & { kind: 'vertex' | 'ray' } => h.kind === 'vertex' || h.kind === 'ray',
    );
    return pickClosestTarget(candidates, p);
  }

  pickGizmo(p: Vec2): GizmoHandle3D | null {
    let best: GizmoHandle3D | null = null;
    let bestDist = 7;

    for (const handle of this.gizmoHandles) {
      const ab = sub2(handle.b, handle.a);
      const abLenSq = dot2(ab, ab);
      if (!abLenSq) continue;
      const t = clamp(dot2(sub2(p, handle.a), ab) / abLenSq, 0, 1);
      const dist = norm2(sub2(p, add2(handle.a, mul2(ab, t))));
      if (t * norm2(ab) > 10 && dist < bestDist) {
        best = handle;
        bestDist = dist;
      }
    }
    return best;
  }

  draw(): void {
    const { ctx, w, h } = resizeCanvas2D(this.dom.c3);
    const colors = readThemeColors();
    ctx.clearRect(0, 0, w, h);
    this.hitTargets = [];
    this.gizmoHandles = [];
    this.selectionShapes = [];

    const rt = this.runtime;
    if (!rt) {
      drawLabel(ctx, this.initError || '3Dを初期化中…', [w / 2, h / 2], colors.muted, 'center');
      return;
    }
    if (!w || !h) return;

    const s = this.store.state;
    const vState = this.store.view;
    const { renderer, scene, camera, raycaster } = rt;

    if (rt.w !== w || rt.h !== h) {
      rt.w = w;
      rt.h = h;
      renderer.setSize(w, h, false);
    }

    if (isPerspectiveCamera(camera)) {
      camera.aspect = w / h;
    } else {
      const halfH = rt.orthoHeight / 2;
      camera.left = (-halfH * w) / h;
      camera.right = (halfH * w) / h;
      camera.top = halfH;
      camera.bottom = -halfH;
    }
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    const signature = JSON.stringify([
      colors.view,
      colors.fg,
      s.vertices.map((v) => [v.id, v.group, v.xyz, v.ray]),
      s.groups.map((g) => [g.id, g.visible]),
      s.active,
      this.store.ref3,
      s.edges,
      s.faces,
      s.selected,
      [...this.store.batch.vertex],
      [...this.store.batch.edge],
      [...this.store.batch.face],
      vState.wire,
      vState.xray3,
      vState.renderMode,
      vState.normalArrows,
      this.dom.boxTarget.value,
      s.frames.map((f) => [f.edit, f.angle, f.locked]),
      s.index,
      s.imageOffset,
      s.cameraImageY,
      s.perspective,
    ]);

    if (signature !== rt.signature) {
      const built = rebuildWorld3D(
        rt.world,
        rt.dotTexture,
        this.store,
        this.dom.boxTarget.value,
        colors,
      );
      rt.surface = built.surface;
      rt.triangleIds = built.triangleIds;
      rt.normalGuides = built.normalGuides;
      rt.signature = signature;
      scene.updateMatrixWorld(true);
    }

    if (vState.normalArrows) {
      updateNormalGuides3D(rt.normalGuides, camera, w, h);
    }

    scene.background = new THREE.Color(colors.view);
    renderer.render(scene, camera);

    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
    const forward = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 2);

    const project = (p: Vec3): Vec3 | null => {
      const ndc = toThreeVec3(p).project(camera);
      return isFiniteNumber(ndc.x + ndc.y + ndc.z) && ndc.z >= -1 && ndc.z <= 1
        ? [((ndc.x + 1) * w) / 2, ((1 - ndc.y) * h) / 2, -ndc.z]
        : null;
    };

    const rayAt = (p: Vec2): THREE.Ray => {
      raycaster.setFromCamera(new THREE.Vector2((p[0] / w) * 2 - 1, 1 - (p[1] / h) * 2), camera);
      return raycaster.ray;
    };

    const isSurfaceVisible = (worldPt: Vec3, screenPt: Vec3): boolean => {
      if (
        vState.xray3 ||
        vState.renderMode === 'wire' ||
        !rt.surface ||
        !rt.surface.geometry.attributes.position.count
      ) {
        return true;
      }
      const ray = rayAt([screenPt[0], screenPt[1]]);
      const dist = toThreeVec3(worldPt).sub(ray.origin).dot(ray.direction);
      const hit = raycaster.intersectObject(rt.surface, false)[0];
      return !hit || hit.distance >= dist - 1e-4;
    };

    const rightArr = right.toArray() as Vec3;
    const upArr = up.toArray() as Vec3;
    const forwardArr = forward.toArray() as Vec3;

    this.transform = {
      pickElement: (p, kind) => {
        if (kind === 'face') {
          if (!rt.surface) return null;
          rayAt(p);
          const hit = raycaster.intersectObject(rt.surface, false)[0];
          const ids = hit && hit.faceIndex != null ? rt.triangleIds[hit.faceIndex] : undefined;
          if (ids?.every((id) => this.store.isVertexEditable(this.store.getVertex(id)))) {
            return { kind: 'face', ids, p };
          }
          return null;
        }
        if (kind === 'edge') {
          let best: HitTarget3D | null = null;
          let bestDist = 9;
          for (const ids of s.edges) {
            const a = this.store.getVertex(ids[0]);
            const b = this.store.getVertex(ids[1]);
            if (
              !this.store.isVertexEditable(a) ||
              !this.store.isVertexEditable(b) ||
              !a.xyz ||
              !b.xyz
            ) {
              continue;
            }
            const segPoint = new THREE.Vector3();
            rayAt(p).distanceSqToSegment(
              toThreeVec3(a.xyz),
              toThreeVec3(b.xyz),
              new THREE.Vector3(),
              segPoint,
            );
            const segArr = segPoint.toArray() as Vec3;
            const projected = project(segArr);
            if (!projected) continue;
            const d = Math.hypot(projected[0] - p[0], projected[1] - p[1]);
            if (d < bestDist && isSurfaceVisible(segArr, projected)) {
              bestDist = d;
              best = { kind: 'edge', ids, p: projected };
            }
          }
          return best;
        }
        return null;
      },
      right: rightArr,
      up: upArr,
      forward: forwardArr,
      project,
      axisParameter: (origin, axis, p) => {
        const ray = rayAt(p);
        const d = ray.direction.toArray() as Vec3;
        const wVec = sub3(ray.origin.toArray() as Vec3, origin);
        const m = dot3(axis, d);
        const den = 1 - m * m;
        return den > 0.001 ? (dot3(axis, wVec) - m * dot3(d, wVec)) / den : null;
      },
      move: (p, dx, dy) => {
        const projected = project(p);
        if (!projected) return p;
        const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(forward, toThreeVec3(p));
        const hit = rayAt([projected[0] + dx, projected[1] + dy]).intersectPlane(
          plane,
          new THREE.Vector3(),
        );
        return hit ? (hit.toArray() as Vec3) : p;
      },
    };

    const overlayResult = drawViewport3DOverlay(this.store, {
      ctx,
      w,
      h,
      camera,
      right: rightArr,
      up: upArr,
      colors,
      project,
      isSurfaceVisible,
    });
    this.hitTargets = overlayResult.hitTargets;
    this.gizmoHandles = overlayResult.gizmoHandles;
    this.selectionShapes = overlayResult.selectionShapes;
  }
}
