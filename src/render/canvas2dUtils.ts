import {
  add2,
  clamp,
  dot2,
  isFiniteNumber,
  mul2,
  pointToSegmentDistance2D,
  sub2,
  TAU,
} from '../core/math';
import type { Vec2 } from '../types/domain';
import type { HitTarget3D, VertexHit2D } from '../types/ui';

export function resizeCanvas2D(canvas: HTMLCanvasElement): {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
} {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const pixelW = Math.round(w * dpr);
  const pixelH = Math.round(h * dpr);
  if (canvas.width !== pixelW || canvas.height !== pixelH) {
    canvas.width = pixelW;
    canvas.height = pixelH;
  }
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

export function drawLine(
  ctx: CanvasRenderingContext2D,
  a: readonly number[] | null | undefined,
  b: readonly number[] | null | undefined,
  color: string,
  width = 1,
  dash: number[] = [],
): void {
  if (!a || !b || !isFiniteNumber(a[0] + a[1] + b[0] + b[1])) return;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(a[0], a[1]);
  ctx.lineTo(b[0], b[1]);
  ctx.stroke();
  ctx.setLineDash([]);
}

export function drawCircle(
  ctx: CanvasRenderingContext2D,
  p: readonly number[],
  radius: number,
  fill: string | null,
  stroke: string | null = null,
  width = 1,
): void {
  ctx.beginPath();
  ctx.arc(p[0], p[1], radius, 0, TAU);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

export function drawPolygon(
  ctx: CanvasRenderingContext2D,
  pts: readonly (readonly number[] | null | undefined)[],
  fill: string | null,
  stroke: string | null = null,
): void {
  if (pts.some((p) => !p)) return;
  const validPts = pts as readonly (readonly number[])[];
  ctx.beginPath();
  ctx.moveTo(validPts[0][0], validPts[0][1]);
  for (let i = 1; i < validPts.length; i++) {
    ctx.lineTo(validPts[i][0], validPts[i][1]);
  }
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

export function drawLabel(
  ctx: CanvasRenderingContext2D,
  text: string,
  p: readonly number[],
  color: string,
  align: CanvasTextAlign = 'left',
): void {
  ctx.font = '11px "Segoe UI",sans-serif';
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, p[0], p[1]);
}

export function drawBoxSelectionOverlay(
  canvas: HTMLCanvasElement,
  start: Vec2,
  end: Vec2,
  strokeColor: string,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const [x, y] = start;
  const [u, v] = end;
  ctx.fillStyle = 'rgba(122,170,255,.15)';
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.fillRect(x, y, u - x, v - y);
  ctx.strokeRect(x, y, u - x, v - y);
  ctx.setLineDash([]);
}

export function rescuePointInsideBounds(
  p: readonly number[],
  bounds: readonly [number, number, number, number],
): Vec2 {
  const [x0, y0, x1, y1] = bounds;
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const dx = p[0] - cx;
  const dy = p[1] - cy;
  const scale = Math.min(
    1,
    dx > 0 ? (x1 - cx) / dx : dx < 0 ? (x0 - cx) / dx : 1,
    dy > 0 ? (y1 - cy) / dy : dy < 0 ? (y0 - cy) / dy : 1,
  );
  return [cx + dx * scale, cy + dy * scale];
}

export function getPointerPosition(el: HTMLElement, e: MouseEvent | PointerEvent | WheelEvent): Vec2 {
  const rect = el.getBoundingClientRect();
  return [e.clientX - rect.left, e.clientY - rect.top];
}

export function computeWheelScale(e: WheelEvent, el: HTMLElement): number {
  const delta =
    e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? el.clientHeight : 1);
  return Math.exp(-delta * 0.002);
}

export function pickClosestTarget<T extends VertexHit2D | HitTarget3D>(
  list: readonly T[],
  p: Vec2,
  radius = 10,
): T | null {
  let best: T | null = null;
  let bestDist = radius;

  for (const hit of list) {
    let dist = Math.hypot(hit.p[0] - p[0], hit.p[1] - p[1]);
    if (hit.kind === 'ray') {
      const a: Vec2 = [hit.a[0], hit.a[1]];
      const b: Vec2 = [hit.b[0], hit.b[1]];
      const ab = sub2(b, a);
      const t = clamp(dot2(sub2(p, a), ab) / (dot2(ab, ab) || 1), 0, 1);
      const closest = add2(a, mul2(ab, t));
      dist = Math.hypot(p[0] - closest[0], p[1] - closest[1]);
    }
    if (dist < bestDist) {
      best = hit;
      bestDist = dist;
    }
  }
  return best;
}

export { pointToSegmentDistance2D };
