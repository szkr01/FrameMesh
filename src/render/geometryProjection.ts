import { barycentric2D } from '../core/math';
import type { Face, Vec3, Vertex } from '../types/domain';

export interface ProjectedFace {
  ids: Face;
  p: [Vec3, Vec3, Vec3];
  depth: number;
}

export interface ProjectedGeometry {
  map: Map<number, Vec3>;
  faces: ProjectedFace[];
}

export function isPointOccludedByFaces(
  point: Vec3,
  faces: readonly ProjectedFace[],
  vertexId: number,
): boolean {
  for (const face of faces) {
    if (face.ids.includes(vertexId)) continue;
    const weights = barycentric2D(point, face.p[0], face.p[1], face.p[2]);
    if (
      weights &&
      weights[0] * face.p[0][2] + weights[1] * face.p[1][2] + weights[2] * face.p[2][2] >
        point[2] + 0.007
    ) {
      return true;
    }
  }
  return false;
}

export function projectMeshGeometry(
  vertices: readonly Vertex[],
  faces: readonly Face[],
  isShown: (v: Vertex) => boolean,
  projector: (xyz: Vec3) => Vec3 | null,
): ProjectedGeometry {
  const map = new Map<number, Vec3>();
  for (const v of vertices) {
    if (v.xyz && isShown(v)) {
      const projected = projector(v.xyz);
      if (projected) map.set(v.id, projected);
    }
  }

  const projectedFaces: ProjectedFace[] = [];
  for (const ids of faces) {
    const p0 = map.get(ids[0]);
    const p1 = map.get(ids[1]);
    const p2 = map.get(ids[2]);
    if (p0 && p1 && p2) {
      projectedFaces.push({
        ids,
        p: [p0, p1, p2],
        depth: (p0[2] + p1[2] + p2[2]) / 3,
      });
    }
  }

  projectedFaces.sort((a, b) => a.depth - b.depth);
  return { map, faces: projectedFaces };
}
