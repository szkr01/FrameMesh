import type { FaceFacing, OpticsParams, Ray3D, Vec2, Vec3 } from '../types/domain';
import { add3, clamp, isFiniteNumber, mul3, sub3, unit3 } from './math';

export interface DerivedOptics {
  /** Image vertical offset A (origin height in image coordinates). */
  A: number;
  /** Perspective strength k (= 1 / horizontal orbit radius). */
  k: number;
  /** cos(tilt) where tilt is pitch toward optical center height. */
  c: number;
  /** sin(tilt). */
  s: number;
  /** Inverse camera distance (k * c). */
  invD: number;
}

export interface CameraBasis {
  A: number;
  invD: number;
  right: Vec3;
  up: Vec3;
  forward: Vec3;
}

export type ObservationEntry = [angle: number, u: number, v: number, weight: number];

/**
 * Shared camera intrinsics/extrinsics. All measurements remain in raw image coordinates.
 */
export function computeCameraHeight(params: OpticsParams): number {
  const q = params.cameraImageY;
  const k = params.perspective;
  return params.imageOffset + q * Math.sqrt(2 / (1 + Math.sqrt(1 + 4 * k * k * q * q)));
}

export function deriveCameraImageY(
  cameraImageY: number | undefined,
  legacyCameraHeight: number | undefined,
  imageOffset: number,
  perspective: number,
): number {
  if (isFiniteNumber(cameraImageY)) {
    return clamp(cameraImageY, -1, 1);
  }
  if (isFiniteNumber(legacyCameraHeight)) {
    const dy = legacyCameraHeight - imageOffset;
    return clamp(dy * Math.hypot(1, perspective * dy), -1, 1);
  }
  return 0;
}

export function computeOptics(params: OpticsParams): DerivedOptics {
  const A = params.imageOffset;
  const k = params.perspective;
  const slope = k * (computeCameraHeight(params) - A);
  const c = 1 / Math.hypot(1, slope);
  return {
    A,
    k,
    c,
    s: slope * c,
    invD: k * c,
  };
}

export function computeCameraBasis(params: OpticsParams, angle: number): CameraBasis {
  const { A, c, s, invD } = computeOptics(params);
  const sn = Math.sin(angle);
  const cs = Math.cos(angle);
  return {
    A,
    invD,
    right: [cs, 0, -sn],
    up: [-sn * s, c, -cs * s],
    forward: [sn * c, s, cs * c],
  };
}

export function frameFaceCamera(params: OpticsParams, angle: number): FaceFacing {
  const basis = computeCameraBasis(params, angle);
  if (params.perspective) {
    return {
      position: [
        Math.sin(angle) / params.perspective,
        computeCameraHeight(params),
        Math.cos(angle) / params.perspective,
      ],
    };
  }
  return { direction: basis.forward };
}

export function projectPoint(params: OpticsParams, p: readonly number[], angle: number): Vec2 {
  const { A, c, s, invD } = computeOptics(params);
  const sn = Math.sin(angle);
  const cs = Math.cos(angle);
  const depth = p[0] * sn + p[2] * cs;
  const y = p[1] - A;
  const w = 1 - invD * (c * depth + s * y);
  if (w <= 0.0001) return [NaN, NaN];
  return [(p[0] * cs - p[2] * sn) / w, (c * y - s * depth) / w];
}

export function projectPointDerivative(
  params: OpticsParams,
  p: readonly number[],
  angle: number,
): Vec2 {
  const { A, c, s, invD } = computeOptics(params);
  const sn = Math.sin(angle);
  const cs = Math.cos(angle);
  const depth = p[0] * sn + p[2] * cs;
  const u = p[0] * cs - p[2] * sn;
  const y = p[1] - A;
  const v = c * y - s * depth;
  const w = 1 - invD * (c * depth + s * y);
  const dw = -invD * c * u;
  return [(-depth * w - u * dw) / (w * w), (-s * u * w - v * dw) / (w * w)];
}

export function observationRay(
  params: OpticsParams,
  angle: number,
  u: number,
  v: number,
): Ray3D {
  const basis = computeCameraBasis(params, angle);
  const offset = add3(mul3(basis.right, u), mul3(basis.up, v));
  const base = add3([0, basis.A, 0], offset);
  const dir = unit3(sub3(basis.forward, mul3(sub3(base, [0, basis.A, 0]), basis.invD)));
  return { base, dir };
}

export function triangulatePoint(
  params: OpticsParams,
  entries: readonly ObservationEntry[],
): Vec3 | null {
  if (!entries.length) return null;
  const A = params.imageOffset;

  if (!params.perspective) {
    let xx = 0;
    let xz = 0;
    let zz = 0;
    let xu = 0;
    let zu = 0;
    let yy = 0;
    let weightSum = 0;

    for (const [angle, u, y, weight] of entries) {
      const cos = Math.cos(angle);
      const negSin = -Math.sin(angle);
      xx += weight * cos * cos;
      xz += weight * cos * negSin;
      zz += weight * negSin * negSin;
      xu += weight * cos * u;
      zu += weight * negSin * u;
      yy += weight * (y + A);
      weightSum += weight;
    }

    const det = xx * zz - xz * xz;
    if (det / (weightSum * weightSum) < 0.0008) return null;
    return [(xu * zz - zu * xz) / det, yy / weightSum, (zu * xx - xu * xz) / det];
  }

  // Cross-multiplied pinhole equations, weighted linear least squares in X, Y, Z.
  const matrix: number[][] = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  let weightSum = 0;

  for (const [angle, u, v, weight] of entries) {
    const basis = computeCameraBasis(params, angle);
    const constraints: [number, Vec3][] = [
      [u, basis.right],
      [v, basis.up],
    ];
    for (const [coord, axis] of constraints) {
      const row = add3(axis, mul3(basis.forward, coord * basis.invD));
      const rhs = coord + row[1] * A;
      for (let i = 0; i < 3; i++) {
        for (let j = 0; j < 3; j++) {
          matrix[i][j] += weight * row[i] * row[j];
        }
        matrix[i][3] += weight * row[i] * rhs;
      }
    }
    weightSum += weight;
  }

  for (let i = 0; i < 3; i++) {
    let pivotRow = i;
    for (let k = i + 1; k < 3; k++) {
      if (Math.abs(matrix[k][i]) > Math.abs(matrix[pivotRow][i])) pivotRow = k;
    }
    [matrix[i], matrix[pivotRow]] = [matrix[pivotRow], matrix[i]];

    const diag = matrix[i][i];
    if (Math.abs(diag) < weightSum * 0.0008) return null;
    for (let k = i; k < 4; k++) matrix[i][k] /= diag;

    for (let j = 0; j < 3; j++) {
      if (j === i) continue;
      const factor = matrix[j][i];
      for (let k = i; k < 4; k++) matrix[j][k] -= factor * matrix[i][k];
    }
  }

  const point: Vec3 = [matrix[0][3], matrix[1][3], matrix[2][3]];
  return entries.every((entry) => projectPoint(params, point, entry[0]).every(isFiniteNumber))
    ? point
    : null;
}

export function fitPoint(
  params: OpticsParams,
  entries: readonly ObservationEntry[],
): Vec3 | null {
  let point = triangulatePoint(params, entries);
  if (!point) return null;

  for (let iter = 0; iter < 3; iter++) {
    const adjusted: ObservationEntry[] = entries.map((entry) => {
      const projected = projectPoint(params, point!, entry[0]);
      const residual = Math.hypot(projected[0] - entry[1], projected[1] - entry[2]);
      const robustWeight = entry[3] * Math.min(1, 0.018 / Math.max(residual, 1e-8));
      return [entry[0], entry[1], entry[2], robustWeight];
    });
    point = triangulatePoint(params, adjusted) || point;
  }
  return point;
}
