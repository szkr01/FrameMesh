import type * as THREE from 'three';
import { add2, add3, dot3, mirrorVec3, mul2, mul3, norm2, sub2 } from '../core/math';
import { computeCameraHeight } from '../core/optics';
import type { EditorStore } from '../state/store';
import type { Vec2, Vec3 } from '../types/domain';
import type {
  GizmoHandle3D,
  HitTarget3D,
  SelectionShape,
  ThemeColors,
} from '../types/ui';
import { drawCircle, drawLabel, drawLine } from './canvas2dUtils';
import { isPerspectiveCamera, toThreeVec3 } from './scene3dBuilder';

export interface Overlay3DContext {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  right: Vec3;
  up: Vec3;
  colors: ThemeColors;
  project: (p: Vec3) => Vec3 | null;
  isSurfaceVisible: (worldPt: Vec3, screenPt: Vec3) => boolean;
}

export interface Overlay3DResult {
  hitTargets: HitTarget3D[];
  gizmoHandles: GizmoHandle3D[];
  selectionShapes: SelectionShape[];
}

export function drawViewport3DOverlay(
  store: EditorStore,
  overlay: Overlay3DContext,
): Overlay3DResult {
  const { ctx, w, h, camera, right, up, colors, project, isSurfaceVisible } = overlay;
  const s = store.state;
  const hitTargets: HitTarget3D[] = [];
  const gizmoHandles: GizmoHandle3D[] = [];
  const selectionShapes: SelectionShape[] = [];

  // Vertex labels, hit targets & selection shapes
  const screenMap = new Map<number, Vec3>();
  for (const v of s.vertices) {
    if (!store.isVertexShown(v)) continue;
    const chosen = s.selected === v.id || store.batchHas('vertex', [v.id]);
    if (v.xyz) {
      const projected = project(v.xyz);
      if (!projected) continue;
      screenMap.set(v.id, projected);
      selectionShapes.push({ kind: 'vertex', ids: [v.id], pts: [projected] });
      if (isSurfaceVisible(v.xyz, projected)) {
        hitTargets.push({ kind: 'vertex', id: v.id, p: projected });
        if (chosen && s.selected === v.id && v.group === s.active) {
          drawLabel(ctx, `V${v.id}`, [projected[0] + 9, projected[1] - 8], colors.fg);
        }
      }
    } else if (v.ray && v.group === s.active) {
      const a = project(add3(v.ray.base, mul3(v.ray.dir, -1.6)));
      const b = project(add3(v.ray.base, mul3(v.ray.dir, 1.6)));
      if (a && b) {
        const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        hitTargets.push({ kind: 'ray', id: v.id, a, b, p: mid });
        selectionShapes.push({ kind: 'vertex', ids: [v.id], pts: [a, b] });
        if (chosen) {
          drawLabel(ctx, `V${v.id} · 奥行き未確定`, add2(mid, [6, -9]), colors.amber);
        }
      }
    }
  }

  for (const ids of s.edges) {
    const p0 = screenMap.get(ids[0]);
    const p1 = screenMap.get(ids[1]);
    if (p0 && p1) selectionShapes.push({ kind: 'edge', ids, pts: [p0, p1] });
  }
  for (const ids of s.faces) {
    const p0 = screenMap.get(ids[0]);
    const p1 = screenMap.get(ids[1]);
    const p2 = screenMap.get(ids[2]);
    if (p0 && p1 && p2) selectionShapes.push({ kind: 'face', ids, pts: [p0, p1, p2] });
  }

  // Camera markers & frame index labels
  if (s.frames.length) {
    const camHeight = computeCameraHeight(store.getOptics());
    const editIndices = store.getEditIndices();
    for (const frameIdx of editIndices) {
      const frame = s.frames[frameIdx];
      const angle = store.getFrameAngle(frame);
      if (angle == null) continue;
      const projected = project([1.5 * Math.sin(angle), camHeight, 1.5 * Math.cos(angle)]);
      if (!projected) continue;
      hitTargets.push({ kind: 'camera', i: frameIdx, p: projected });
      if (frameIdx === s.index || frameIdx === 0 || editIndices.length <= 12) {
        drawLabel(
          ctx,
          String(store.getEditNumber(frameIdx)),
          [projected[0] + 8, projected[1] - 5],
          frameIdx === s.index ? colors.blue : frame.locked ? colors.green : colors.dim,
        );
      }
    }
  }

  // Origin mirror ghost marker
  const refVertex = store.getVertex(store.ref3?.id);
  if (refVertex?.xyz && store.isVertexShown(refVertex) && store.ref3?.mirror != null) {
    const mirrorAxis = store.ref3.mirror;
    const projected = project(mirrorVec3(refVertex.xyz, mirrorAxis));
    if (projected) {
      ctx.save();
      ctx.globalAlpha = 0.75;
      drawCircle(ctx, projected, 7, null, colors['ref-edge'], 1.5);
      drawLine(ctx, [projected[0] - 4, projected[1]], [projected[0] + 4, projected[1]], colors['ref-edge']);
      drawLine(ctx, [projected[0], projected[1] - 4], [projected[0], projected[1] + 4], colors['ref-edge']);
      drawLabel(
        ctx,
        `${'XYZ'[mirrorAxis]} ミラー`,
        [projected[0] + 10, projected[1] - 8],
        colors['ref-edge'],
      );
      ctx.restore();
    }
  }

  // Selected vertex XYZ translation gizmo
  const selected = store.getVertex(s.selected);
  if (store.isVertexEditable(selected) && selected.xyz) {
    const origin2D = project(selected.xyz);
    if (origin2D) {
      const depth = -toThreeVec3(selected.xyz).applyMatrix4(camera.matrixWorldInverse).z;
      const scale = 2 / (h * camera.projectionMatrix.elements[5]);
      const length = 65 * scale * (isPerspectiveCamera(camera) ? depth : 1);
      const axisColors = [colors.red, colors.green, colors.blue];

      for (let axisIdx = 0; axisIdx < 3; axisIdx++) {
        const axis: Vec3 = [0, 0, 0];
        axis[axisIdx] = 1;
        const tip3D = project(add3(selected.xyz, mul3(axis, length)));
        if (!tip3D) continue;

        const start2D: Vec2 = [origin2D[0], origin2D[1]];
        const delta = sub2(tip3D, start2D);
        const screenLen = norm2(delta);
        if (screenLen < 11) continue;

        const dir = mul2(delta, 1 / screenLen);
        const tip = add2(start2D, mul2(dir, Math.min(screenLen, 78)));
        const color = axisColors[axisIdx];
        const perp: Vec2 = [-dir[1], dir[0]];
        const arrowBase = sub2(tip, mul2(dir, 8));

        drawLine(ctx, start2D, tip, color, 2);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(tip[0], tip[1]);
        const leftWing = add2(arrowBase, mul2(perp, 3.6));
        const rightWing = sub2(arrowBase, mul2(perp, 3.6));
        ctx.lineTo(leftWing[0], leftWing[1]);
        ctx.lineTo(rightWing[0], rightWing[1]);
        ctx.closePath();
        ctx.fill();

        drawLabel(ctx, 'XYZ'[axisIdx], add2(tip, mul2(dir, 9)), color, 'center');
        gizmoHandles.push({
          kind: 'axis',
          id: selected.id,
          axis,
          a: start2D,
          b: tip,
        });
      }
    }
  }

  // World axis end labels
  const axisLabels: [Vec3, string, string][] = [
    [[2, 0, 0], 'X', colors.red],
    [[0, 1.25, 0], 'Y', colors.green],
    [[0, 0, 2], 'Z', colors.blue],
  ];
  for (const [pos, text, color] of axisLabels) {
    const projected = project(pos);
    if (projected) drawLabel(ctx, text, [projected[0] + 5, projected[1] - 6], color);
  }

  // Top-right orientation compass
  const compassOrigin: Vec2 = [w - 44, 43];
  const compassAxes: [Vec3, string, string][] = [
    [[1, 0, 0], 'X', colors.red],
    [[0, 1, 0], 'Y', colors.green],
    [[0, 0, 1], 'Z', colors.blue],
  ];
  for (const [axis, text, color] of compassAxes) {
    const end: Vec2 = [
      compassOrigin[0] + dot3(axis, right) * 23,
      compassOrigin[1] - dot3(axis, up) * 23,
    ];
    drawLine(ctx, compassOrigin, end, color, 1.7);
    drawLabel(ctx, text, add2(end, [3, -3]), color);
  }

  return { hitTargets, gizmoHandles, selectionShapes };
}
