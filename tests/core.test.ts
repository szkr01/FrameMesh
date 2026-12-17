import { describe, expect, it } from 'vitest';
import { solveCameraAngles } from '../src/core/cameraSolver';
import {
  barycentric2D,
  DEG_TO_RAD,
  elementKey,
  mirrorVec3,
  rectIntersectsShape,
  wrapAngle,
} from '../src/core/math';
import { buildGlbBinary, buildObjText, collectExportableMesh } from '../src/core/meshExport';
import {
  computeCameraHeight,
  deriveCameraImageY,
  fitPoint,
  projectPoint,
  projectPointDerivative,
  triangulatePoint,
  type ObservationEntry,
} from '../src/core/optics';
import type { FeatureTrack, MeshGroup, OpticsParams, Vec3, Vertex } from '../src/types/domain';

describe('core/math', () => {
  it('computes canonical element keys regardless of vertex order', () => {
    expect(elementKey([7, 2, 5])).toBe('2:5:7');
    expect(elementKey([5, 7, 2])).toBe('2:5:7');
  });

  it('mirrors a 3D point across each coordinate axis', () => {
    expect(mirrorVec3([1, 2, 3], 0)).toEqual([-1, 2, 3]);
    expect(mirrorVec3([1, 2, 3], 1)).toEqual([1, -2, 3]);
    expect(mirrorVec3([1, 2, 3], 2)).toEqual([1, 2, -3]);
  });

  it('computes barycentric weights inside a triangle and returns null outside', () => {
    const inside = barycentric2D([2, 2], [0, 0], [10, 0], [0, 10]);
    expect(inside).not.toBeNull();
    expect(inside![0] + inside![1] + inside![2]).toBeCloseTo(1, 6);
    expect(barycentric2D([10, 10], [0, 0], [10, 0], [0, 10])).toBeNull();
  });

  it('detects rectangle intersection with points, edges, and triangles', () => {
    const rect: [number, number, number, number] = [10, 10, 20, 20];
    expect(rectIntersectsShape([[15, 15]], rect)).toBe(true);
    expect(rectIntersectsShape([[5, 5]], rect)).toBe(false);
    // Edge passing straight through rect without endpoints inside
    expect(
      rectIntersectsShape(
        [
          [0, 15],
          [30, 15],
        ],
        rect,
      ),
    ).toBe(true);
    // Large triangle enclosing rect completely
    expect(
      rectIntersectsShape(
        [
          [0, 0],
          [100, 0],
          [0, 100],
        ],
        rect,
      ),
    ).toBe(true);
  });
});

describe('core/optics', () => {
  it('matches finite-difference derivative for both orthographic and perspective cameras', () => {
    const configs: OpticsParams[] = [
      { imageOffset: 0.1, perspective: 0, cameraImageY: 0 },
      { imageOffset: -0.15, perspective: 0.22, cameraImageY: 0.35 },
    ];
    const point: Vec3 = [0.35, 0.42, -0.28];
    const angle = 0.7;
    const eps = 1e-6;

    for (const optics of configs) {
      const [du, dv] = projectPointDerivative(optics, point, angle);
      const pPlus = projectPoint(optics, point, angle + eps);
      const pMinus = projectPoint(optics, point, angle - eps);
      expect(du).toBeCloseTo((pPlus[0] - pMinus[0]) / (2 * eps), 4);
      expect(dv).toBeCloseTo((pPlus[1] - pMinus[1]) / (2 * eps), 4);
    }
  });

  it('recovers 3D points accurately via triangulation (orthographic and perspective)', () => {
    const target: Vec3 = [0.27, 0.55, -0.41];
    const angles = [0, 0.5, 1.1, 1.9, 2.7];
    const configs: OpticsParams[] = [
      { imageOffset: 0.05, perspective: 0, cameraImageY: 0 },
      { imageOffset: -0.1, perspective: 0.18, cameraImageY: 0.25 },
    ];

    for (const optics of configs) {
      const entries: ObservationEntry[] = angles.map((t) => {
        const [u, v] = projectPoint(optics, target, t);
        return [t, u, v, 1];
      });
      const tri = triangulatePoint(optics, entries);
      const fitted = fitPoint(optics, entries);
      expect(tri).not.toBeNull();
      expect(fitted).not.toBeNull();
      for (let i = 0; i < 3; i++) {
        expect(tri![i]).toBeCloseTo(target[i], 5);
        expect(fitted![i]).toBeCloseTo(target[i], 5);
      }
    }
  });

  it('round-trips legacy cameraHeight conversion into cameraImageY', () => {
    const optics: OpticsParams = { imageOffset: 0.12, perspective: 0.2, cameraImageY: 0.4 };
    const height = computeCameraHeight(optics);
    const recovered = deriveCameraImageY(undefined, height, optics.imageOffset, optics.perspective);
    expect(recovered).toBeCloseTo(optics.cameraImageY, 5);
  });
});

describe('core/cameraSolver', () => {
  it('recovers turntable camera angles from synthetic multi-view feature tracks', () => {
    const optics: OpticsParams = { imageOffset: 0, perspective: 0, cameraImageY: 0 };
    const trueAngles = [0, 20, 45, 70, 95, 120, 145, 170].map((deg) => deg * DEG_TO_RAD);
    const points3D: Vec3[] = [
      [0.4, 0.2, 0.1],
      [-0.35, 0.5, 0.25],
      [0.15, -0.3, -0.42],
      [-0.22, -0.1, -0.38],
      [0.45, 0.35, -0.2],
      [-0.4, -0.45, 0.3],
      [0.05, 0.6, 0.44],
      [-0.18, 0.12, 0.5],
    ];

    const features: FeatureTrack[] = points3D.map((p) => {
      const o: FeatureTrack['o'] = {};
      trueAngles.forEach((angle, frameIdx) => {
        o[frameIdx] = projectPoint(optics, p, angle);
      });
      return { o };
    });

    const frames = trueAngles.map((_, i) => ({
      angle: i === 0 ? 0 : null,
      locked: i === 0,
    }));

    const solved = solveCameraAngles({
      frames,
      features,
      vertices: [],
      direction: 1,
      loop: false,
      optics,
    });

    expect(solved.angles[0]).toBe(0);
    for (let i = 1; i < trueAngles.length; i++) {
      expect(solved.angles[i]).not.toBeNull();
      expect(Math.abs(wrapAngle(solved.angles[i]! - trueAngles[i]))).toBeLessThan(0.02);
    }
  });
});

describe('core/meshExport', () => {
  const groups: MeshGroup[] = [{ id: 1, name: 'Test Mesh', visible: true, locked: false }];
  const vertices: Vertex[] = [
    { id: 1, group: 1, obs: {}, auto: {}, hidden: {}, xyz: [0, 0, 0], ray: null, error: null },
    { id: 2, group: 1, obs: {}, auto: {}, hidden: {}, xyz: [1, 0, 0], ray: null, error: null },
    { id: 3, group: 1, obs: {}, auto: {}, hidden: {}, xyz: [0, 1, 0], ray: null, error: null },
    { id: 4, group: 1, obs: {}, auto: {}, hidden: {}, xyz: [0, 0, 1], ray: null, error: null },
    { id: 5, group: 1, obs: {}, auto: {}, hidden: {}, xyz: null, ray: null, error: null },
  ];

  it('builds valid OBJ output excluding unresolved vertices and deduplicating face edges', () => {
    const mesh = collectExportableMesh(
      groups,
      vertices,
      [
        [1, 2],
        [2, 3],
        [3, 1],
      ],
      [[1, 2, 3]],
    );
    const obj = buildObjText(mesh);

    expect(mesh.vertices).toHaveLength(4);
    expect(obj).toContain('g Test_Mesh');
    expect(obj).toContain('f 1 2 3');
    expect(obj).not.toContain('\nl ');
    expect(obj).toContain('\np 4\n');
  });

  it('builds valid glTF 2.0 binary (GLB) container with JSON and BIN chunks', () => {
    const mesh = collectExportableMesh(groups, vertices, [[1, 2]], [[1, 2, 3]]);
    const glb = buildGlbBinary(mesh);
    const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);

    expect(view.getUint32(0, true)).toBe(0x46546c67); // "glTF"
    expect(view.getUint32(4, true)).toBe(2); // version 2
    expect(view.getUint32(8, true)).toBe(glb.byteLength);

    const jsonLength = view.getUint32(12, true);
    expect(view.getUint32(16, true)).toBe(0x4e4f534a); // "JSON"
    const jsonText = new TextDecoder().decode(glb.subarray(20, 20 + jsonLength)).trim();
    const doc = JSON.parse(jsonText);

    expect(doc.asset).toEqual({ version: '2.0', generator: 'FrameMesh' });
    expect(doc.meshes).toHaveLength(1);
    expect(doc.meshes[0].name).toBe('Test Mesh');
    expect(view.getUint32(20 + jsonLength + 4, true)).toBe(0x004e4942); // "BIN\0"
  });
});
