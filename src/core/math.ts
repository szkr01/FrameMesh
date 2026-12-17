import type { AxisIndex, Vec2, Vec3 } from '../types/domain';

export const TAU = Math.PI * 2;
export const DEG_TO_RAD = Math.PI / 180;

export function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export function nextFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

export function elementKey(ids: readonly number[]): string {
  return ids
    .slice()
    .sort((a, b) => a - b)
    .join(':');
}

export function add2(a: readonly number[], b: readonly number[]): Vec2 {
  return [a[0] + b[0], a[1] + b[1]];
}

export function sub2(a: readonly number[], b: readonly number[]): Vec2 {
  return [a[0] - b[0], a[1] - b[1]];
}

export function mul2(a: readonly number[], scalar: number): Vec2 {
  return [a[0] * scalar, a[1] * scalar];
}

export function dot2(a: readonly number[], b: readonly number[]): number {
  return a[0] * b[0] + a[1] * b[1];
}

export function norm2(a: readonly number[]): number {
  return Math.hypot(a[0], a[1]);
}

export function add3(a: readonly number[], b: readonly number[]): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function sub3(a: readonly number[], b: readonly number[]): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function mul3(a: readonly number[], scalar: number): Vec3 {
  return [a[0] * scalar, a[1] * scalar, a[2] * scalar];
}

export function dot3(a: readonly number[], b: readonly number[]): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(a: readonly number[], b: readonly number[]): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function norm3(a: readonly number[]): number {
  return Math.hypot(a[0], a[1], a[2]);
}

export function unit3(a: readonly number[]): Vec3 {
  const length = norm3(a) || 1;
  return mul3(a, 1 / length);
}

export function mirrorVec3(p: readonly number[], axis: AxisIndex): Vec3 {
  return [
    axis === 0 ? -p[0] : p[0],
    axis === 1 ? -p[1] : p[1],
    axis === 2 ? -p[2] : p[2],
  ];
}

export function barycentric2D(
  p: readonly number[],
  a: readonly number[],
  b: readonly number[],
  c: readonly number[],
): Vec3 | null {
  const v0: Vec2 = [b[0] - a[0], b[1] - a[1]];
  const v1: Vec2 = [c[0] - a[0], c[1] - a[1]];
  const v2: Vec2 = [p[0] - a[0], p[1] - a[1]];
  const det = v0[0] * v1[1] - v0[1] * v1[0];
  if (Math.abs(det) < 0.01) return null;

  const u = (v2[0] * v1[1] - v2[1] * v1[0]) / det;
  const v = (v0[0] * v2[1] - v0[1] * v2[0]) / det;
  return u >= 0 && v >= 0 && u + v <= 1 ? [1 - u - v, u, v] : null;
}

export function pointToSegmentDistance2D(
  p: readonly number[],
  a: readonly number[],
  b: readonly number[],
): number {
  const ab = sub2(b, a);
  const ap = sub2(p, a);
  const t = clamp(dot2(ap, ab) / (dot2(ab, ab) || 1), 0, 1);
  return norm2(sub2(ap, mul2(ab, t)));
}

export function rectIntersectsShape(
  pts: readonly (readonly number[])[],
  rect: readonly [number, number, number, number],
): boolean {
  const isInside = (p: readonly number[]) =>
    p[0] >= rect[0] && p[0] <= rect[2] && p[1] >= rect[1] && p[1] <= rect[3];

  if (pts.some(isInside)) return true;
  if (pts.length === 1) return false;

  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    let lo = 0;
    let hi = 1;
    for (let axis = 0; axis < 2; axis++) {
      const delta = b[axis] - a[axis];
      if (!delta) {
        if (a[axis] < rect[axis] || a[axis] > rect[axis + 2]) {
          lo = 2;
          break;
        }
      } else {
        const t0 = (rect[axis] - a[axis]) / delta;
        const t1 = (rect[axis + 2] - a[axis]) / delta;
        lo = Math.max(lo, Math.min(t0, t1));
        hi = Math.min(hi, Math.max(t0, t1));
      }
    }
    if (lo <= hi) return true;
  }

  if (pts.length !== 3) return false;
  const corners: Vec2[] = [
    [rect[0], rect[1]],
    [rect[2], rect[1]],
    [rect[2], rect[3]],
    [rect[0], rect[3]],
  ];
  return corners.some((corner) => barycentric2D(corner, pts[0], pts[1], pts[2]) !== null);
}
