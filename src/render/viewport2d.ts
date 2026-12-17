import {
  add2,
  barycentric2D,
  clamp,
  dot3,
  isFiniteNumber,
  mul3,
  pointToSegmentDistance2D,
} from '../core/math';
import { computeCameraBasis, projectPoint } from '../core/optics';
import type { DomElements } from '../state/dom';
import { readThemeColors } from '../state/dom';
import type { EditorStore } from '../state/store';
import type { Vec2, Vec3 } from '../types/domain';
import type { PickResult2D, SelectionShape, VertexHit2D, View2Transform } from '../types/ui';
import {
  drawCircle,
  drawLabel,
  drawLine,
  drawPolygon,
  pickClosestTarget,
  rescuePointInsideBounds,
  resizeCanvas2D,
} from './canvas2dUtils';
import { isPointOccludedByFaces, projectMeshGeometry } from './geometryProjection';

interface PlottedVertex2D {
  p: Vec2 | Vec3;
  observed?: Vec2 | null;
  manual?: boolean;
  auto?: boolean;
  q?: Vec3;
  occluded: boolean;
}

interface RescueMarker {
  id: number;
  p: Vec2;
  selected: boolean;
  fallback: boolean;
}

type BoundsRect = [number, number, number, number];

function isInBounds(p: readonly number[] | null | undefined, b: BoundsRect): boolean {
  return !!p && p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
}

export class Viewport2D {
  hitTargets: VertexHit2D[] = [];
  selectionShapes: SelectionShape[] = [];
  transform: View2Transform | null = null;

  private guideFrameId = 0;

  constructor(
    private readonly store: EditorStore,
    private readonly dom: DomElements,
    private readonly isRenderPending: () => boolean,
    private readonly hasActiveDrag: () => boolean,
    private readonly isPanOrBoxDragging: () => boolean,
  ) {}

  requestGuideDraw(): void {
    if (!this.guideFrameId && !this.isRenderPending()) {
      this.guideFrameId = requestAnimationFrame(() => {
        this.guideFrameId = 0;
        if (!this.isRenderPending() && !this.hasActiveDrag()) {
          this.draw();
        }
      });
    }
  }

  pick(p: Vec2): PickResult2D | null {
    const kind = this.dom.boxTarget2.value;
    if (kind === 'vertex' || this.store.pendingMatch != null) {
      return pickClosestTarget(this.hitTargets, p);
    }
    if (!this.transform) return null;

    const uv = this.transform.from(p);
    if (Math.abs(uv[0]) > this.transform.aspect || Math.abs(uv[1]) > 1) return null;

    let best: SelectionShape | null = null;
    let bestScore = -Infinity;

    for (const item of this.selectionShapes) {
      if (
        item.kind !== kind ||
        !item.ids.every((id) => this.store.isVertexEditable(this.store.getVertex(id)))
      ) {
        continue;
      }

      const pts = item.pts;
      if (kind === 'face') {
        const weights = barycentric2D(p, pts[0], pts[1], pts[2]);
        if (!weights) continue;
        const depth = pts.every((v) => isFiniteNumber(v[2]))
          ? weights[0] * (pts[0][2] as number) +
            weights[1] * (pts[1][2] as number) +
            weights[2] * (pts[2][2] as number)
          : -1e6;
        if (depth >= bestScore) {
          bestScore = depth;
          best = item;
        }
      } else {
        const distance = pointToSegmentDistance2D(p, pts[0], pts[1]);
        if (distance <= 8 && -distance > bestScore) {
          bestScore = -distance;
          best = item;
        }
      }
    }

    return best;
  }

  draw(): void {
    const { ctx, w, h } = resizeCanvas2D(this.dom.c2);
    const colors = readThemeColors();
    const s = this.store.state;
    const vState = this.store.view;
    const frame = this.store.getCurrentFrame();

    ctx.fillStyle = colors.view;
    ctx.fillRect(0, 0, w, h);
    this.hitTargets = [];
    this.selectionShapes = [];

    if (!frame || !frame.img) return;

    const aspect = frame.img.naturalWidth / frame.img.naturalHeight;
    const scale = Math.min(w / (2 * aspect), h / 2) * vState.zoom2 * 0.97;
    const cx = w / 2 + vState.pan2[0];
    const cy = h / 2 + vState.pan2[1];
    const to = (p: Vec2): Vec2 => [cx + p[0] * scale, cy - p[1] * scale];
    const from = (p: Vec2): Vec2 => [(p[0] - cx) / scale, (cy - p[1]) / scale];
    this.transform = { scale, cx, cy, aspect, to, from };

    const imageBounds: BoundsRect = [
      cx - aspect * scale,
      cy - scale,
      cx + aspect * scale,
      cy + scale,
    ];
    const vx0 = Math.max(0, imageBounds[0]);
    const vy0 = Math.max(0, imageBounds[1]);
    const vx1 = Math.min(w, imageBounds[2]);
    const vy1 = Math.min(h, imageBounds[3]);
    const visibleBounds: BoundsRect =
      vx1 > vx0 && vy1 > vy0 ? [vx0, vy0, vx1, vy1] : [0, 0, w, h];
    const inset = Math.min(
      13,
      (visibleBounds[2] - visibleBounds[0]) / 2,
      (visibleBounds[3] - visibleBounds[1]) / 2,
    );
    const safeBounds: BoundsRect = [
      visibleBounds[0] + inset,
      visibleBounds[1] + inset,
      visibleBounds[2] - inset,
      visibleBounds[3] - inset,
    ];

    const rescue: RescueMarker[] = [];
    let selectedAnchor: Vec2 | Vec3 | null = null;
    const optics = this.store.getOptics();

    ctx.drawImage(frame.img, imageBounds[0], imageBounds[1], aspect * scale * 2, scale * 2);
    ctx.save();
    ctx.beginPath();
    ctx.rect(imageBounds[0], imageBounds[1], aspect * scale * 2, scale * 2);
    ctx.clip();

    const frameAngle = this.store.getFrameAngle(frame);

    if (vState.grid) {
      const angle = frameAngle ?? 0;
      const basis = computeCameraBasis(optics, angle);
      const projectToCanvas = (p: Vec3): Vec2 => to(projectPoint(optics, p, angle));

      for (let i = -6; i <= 6; i++) {
        const q = i * 0.25;
        drawLine(
          ctx,
          projectToCanvas([q, 0, -1.5]),
          projectToCanvas([q, 0, 1.5]),
          'rgba(128,128,128,.24)',
          0.7,
          [2, 4],
        );
        drawLine(
          ctx,
          projectToCanvas([-1.5, 0, q]),
          projectToCanvas([1.5, 0, q]),
          'rgba(128,128,128,.24)',
          0.7,
          [2, 4],
        );
      }

      drawLine(
        ctx,
        projectToCanvas(mul3(basis.right, -2)),
        projectToCanvas(mul3(basis.right, 2)),
        'rgba(242,90,90,.90)',
        1.2,
        [5, 3],
      );
      drawLine(
        ctx,
        projectToCanvas([0, -0.5, 0]),
        projectToCanvas([0, 2.5, 0]),
        'rgba(34,197,94,.8)',
        1,
        [5, 3],
      );

      const origin = projectToCanvas([0, 0, 0]);
      if (origin.every(isFiniteNumber)) {
        drawCircle(ctx, origin, 4, null, '#fff', 1);
        drawLabel(ctx, '0', add2(origin, [7, 10]), '#fff');
        drawLabel(ctx, 'XZ 原点平面', [imageBounds[0] + 8, origin[1] - 9], '#F25A5A');
      }
    }

    if (vState.overlay) {
      const geom =
        frameAngle == null
          ? { map: new Map<number, Vec3>(), faces: [] }
          : projectMeshGeometry(
              s.vertices,
              s.faces,
              (v) => this.store.isVertexShown(v),
              (p) => {
                const projected = projectPoint(optics, p, frameAngle);
                const basis = computeCameraBasis(optics, frameAngle);
                if (!projected.every(isFiniteNumber)) return null;
                const canvasPos = to(projected);
                return [canvasPos[0], canvasPos[1], dot3(p, basis.forward)];
              },
            );

      const positions = new Map<number, PlottedVertex2D>();
      for (const v of s.vertices) {
        if (!this.store.isVertexShown(v) || (v.hidden[s.index] && !vState.xray)) continue;
        const projected = geom.map.get(v.id);
        const occluded = !!(projected && isPointOccludedByFaces(projected, geom.faces, v.id));

        if (v.group !== s.active) {
          if (projected && (!occluded || vState.xray)) {
            positions.set(v.id, { p: projected, occluded });
          }
          continue;
        }

        const obs = this.store.getObservation(v, s.index);
        const manual = !!v.obs[s.index];
        if (occluded && !vState.xray && !manual) continue;

        const pos = projected || (obs ? to(obs) : null);
        if (!pos) continue;

        positions.set(v.id, {
          p: pos,
          observed: obs ? to(obs) : null,
          manual,
          auto: !manual && !!v.auto[s.index],
          q: projected,
          occluded,
        });
      }

      for (const face of s.faces) {
        const p0 = positions.get(face[0])?.p;
        const p1 = positions.get(face[1])?.p;
        const p2 = positions.get(face[2])?.p;
        if (p0 && p1 && p2) {
          const pts: (Vec2 | Vec3)[] = [p0, p1, p2];
          this.selectionShapes.push({ kind: 'face', ids: face, pts });
          const reference = this.store.getVertex(face[0])?.group !== s.active;
          const isBatchFace = this.store.batchHas('face', face);
          drawPolygon(
            ctx,
            pts,
            reference
              ? colors['ref-face'] + '33'
              : isBatchFace
                ? 'rgba(122,170,255,.42)'
                : 'rgba(65,118,230,.10)',
            !reference && isBatchFace ? colors.blue : null,
          );
        }
      }

      for (const [a, b] of s.edges) {
        const posA = positions.get(a);
        const posB = positions.get(b);
        if (!posA || !posB) continue;

        const chosen = this.store.batchHas('edge', [a, b]);
        this.selectionShapes.push({ kind: 'edge', ids: [a, b], pts: [posA.p, posB.p] });
        const isReference = this.store.getVertex(a)?.group !== s.active;
        const isSelectedPair =
          (s.selected === a && s.previous === b) || (s.selected === b && s.previous === a);
        const color = isReference
          ? colors['ref-edge'] + 'cc'
          : chosen || isSelectedPair
            ? colors.blue
            : 'rgba(122,170,255,.80)';
        drawLine(
          ctx,
          posA.p,
          posB.p,
          color,
          chosen ? 3 : 1.25,
          posA.occluded || posB.occluded ? [3, 4] : [],
        );
      }

      for (const [id, plotted] of positions) {
        const v = this.store.getVertex(id);
        if (!v) continue;
        const selected = s.selected === id || this.store.batchHas('vertex', [id]);

        if (v.group !== s.active) {
          if (isInBounds(plotted.p, imageBounds) && isInBounds(plotted.p, visibleBounds)) {
            ctx.globalAlpha = plotted.occluded ? 0.45 : 1;
            drawCircle(ctx, plotted.p, selected ? 6 : 3.5, colors['ref-edge']);
            ctx.globalAlpha = 1;
            this.hitTargets.push({ id, p: plotted.p, kind: 'vertex' });
            this.selectionShapes.push({ kind: 'vertex', ids: [id], pts: [plotted.p] });
          }
          continue;
        }

        const color = plotted.manual
          ? colors.blue
          : plotted.auto
            ? colors.green
            : v.xyz
              ? colors.sub
              : colors.amber;
        const outline = selected ? '#fff' : color;

        // An explicit observation is the editable handle even when the current 3D estimate is wrong.
        const actual = plotted.manual && plotted.observed ? plotted.observed : plotted.p;
        const outside =
          !isInBounds(actual, imageBounds) || (selected && !isInBounds(actual, visibleBounds));

        if (outside) {
          const marker = rescuePointInsideBounds(actual, safeBounds);
          rescue.push({ id, p: marker, selected, fallback: false });
          if (s.selected === id) selectedAnchor = marker;
          continue;
        }

        if (s.selected === id) selectedAnchor = actual;

        const hasResidual =
          !!plotted.q &&
          !!plotted.observed &&
          isInBounds(plotted.q, imageBounds) &&
          Math.hypot(plotted.q[0] - plotted.observed[0], plotted.q[1] - plotted.observed[1]) > 2;

        ctx.globalAlpha = plotted.occluded ? 0.45 : 1;
        if (hasResidual && plotted.q && plotted.observed) {
          drawLine(ctx, plotted.q, plotted.observed, colors.amber, 1, [2, 3]);
          if (plotted.manual) {
            drawCircle(ctx, plotted.q, 3.5, colors.view, colors.amber, 0.8);
          } else {
            drawCircle(ctx, plotted.observed, 3.5, color, '#fff', 0.8);
            this.hitTargets.push({ id, p: plotted.observed, kind: 'vertex' });
          }
        }

        drawCircle(
          ctx,
          actual,
          selected ? 7 : 4.5,
          (plotted.manual || plotted.auto) && !hasResidual ? color : colors.view,
          outline,
          selected ? 2 : 1.5,
        );
        if (selected || !v.xyz) {
          drawLabel(ctx, `V${id}`, [actual[0] + 9, actual[1] - 8], outline);
        }
        ctx.globalAlpha = 1;
        this.hitTargets.push({ id, p: actual, kind: 'vertex' });
        this.selectionShapes.push({ kind: 'vertex', ids: [id], pts: [actual] });
      }

      // A selected point may have no finite projection (e.g. behind the camera), or be occluded.
      // Keep an editable guide at its observation / last known 2D location in that case.
      const selectedVertex = this.store.getVertex(s.selected);
      if (
        !selectedAnchor &&
        selectedVertex &&
        selectedVertex.group === s.active &&
        this.store.isVertexShown(selectedVertex)
      ) {
        const projected = geom.map.get(selectedVertex.id);
        let obs = this.store.getObservation(selectedVertex, s.index);
        if (!projected && !obs) {
          const keys = Object.keys({ ...selectedVertex.auto, ...selectedVertex.obs })
            .map(Number)
            .sort((a, b) => Math.abs(a - s.index) - Math.abs(b - s.index));
          obs = keys.length ? this.store.getObservation(selectedVertex, keys[0]) : [0, 0];
        }
        const target =
          selectedVertex.obs[s.index] && obs ? to(obs) : projected || to(obs || [0, 0]);
        const marker = rescuePointInsideBounds(target, safeBounds);
        rescue.push({
          id: selectedVertex.id,
          p: marker,
          selected: true,
          fallback: !projected && !this.store.getObservation(selectedVertex, s.index),
        });
        selectedAnchor = marker;
      }
    }

    ctx.restore();

    // The horizontal plane through the optical center projects to the horizon.
    const heightGuide = to([0, s.cameraImageY])[1];
    if (heightGuide >= 0 && heightGuide <= h) {
      drawLine(ctx, [imageBounds[0], heightGuide], [imageBounds[2], heightGuide], colors.blue, 1, [
        6, 5,
      ]);
      drawLabel(
        ctx,
        `カメラ高 ${s.cameraImageY.toFixed(2)}`,
        [Math.max(10, imageBounds[0] + 8), clamp(heightGuide - 9, 10, h - 10)],
        colors.blue,
      );
    }

    if (vState.overlay) {
      const orange = '#F59E0B';
      const showGuide =
        this.store.isActiveFrameGuide2() &&
        !!this.store.mouse2 &&
        !!selectedAnchor &&
        this.dom.boxTarget2.value === 'vertex' &&
        this.store.boxArmed !== 'c2' &&
        !this.isPanOrBoxDragging();

      if (showGuide && this.store.mouse2 && selectedAnchor) {
        drawLine(ctx, this.store.mouse2, selectedAnchor, orange, 1.5);
      }

      for (const { id, p, selected, fallback } of rescue) {
        drawCircle(ctx, p, selected ? 7 : 5, colors.view, orange, selected ? 2 : 1.5);
        drawCircle(ctx, p, 2.3, orange);
        const alignRight = p[0] > w - 95;
        drawLabel(
          ctx,
          `V${id}${fallback ? ' · 予測なし' : ' · 要調整'}`,
          [p[0] + (alignRight ? -10 : 10), p[1] - 8],
          orange,
          alignRight ? 'right' : 'left',
        );
        this.hitTargets.push({ id, p, kind: 'vertex' });
        this.selectionShapes.push({ kind: 'vertex', ids: [id], pts: [p] });
      }

      if (showGuide && selectedAnchor) {
        drawCircle(ctx, selectedAnchor, 7, null, orange, 1.5);
      }
    }
  }
}
