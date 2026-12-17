import type { Edge, Face, MeshGroup, Vec3, Vertex } from '../types/domain';

export interface ExportableGroup {
  name: string;
  faces: Face[];
  edges: Edge[];
  points: number[];
}

export interface ExportableMesh {
  vertices: (Vertex & { xyz: Vec3 })[];
  groups: ExportableGroup[];
  totalVertexCount: number;
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_VERSION = 2;
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"
const TARGET_ARRAY_BUFFER = 34962;
const TARGET_ELEMENT_ARRAY_BUFFER = 34963;
const COMPONENT_FLOAT = 5126;
const COMPONENT_UINT32 = 5125;

export function collectExportableMesh(
  groups: readonly MeshGroup[],
  vertices: readonly Vertex[],
  edges: readonly Edge[],
  faces: readonly Face[],
): ExportableMesh {
  const resolved = vertices.filter((v): v is Vertex & { xyz: Vec3 } => v.xyz !== null);
  const indexById = new Map(resolved.map((v, i) => [v.id, i]));
  const vertexById = new Map(vertices.map((v) => [v.id, v]));

  const exportGroups: ExportableGroup[] = groups.map((group) => ({
    name: group.name,
    faces: faces
      .filter((face) =>
        face.every((id) => indexById.has(id) && vertexById.get(id)?.group === group.id),
      )
      .map((face) => [indexById.get(face[0])!, indexById.get(face[1])!, indexById.get(face[2])!]),
    edges: edges
      .filter((edge) =>
        edge.every((id) => indexById.has(id) && vertexById.get(id)?.group === group.id),
      )
      .map((edge) => [indexById.get(edge[0])!, indexById.get(edge[1])!]),
    points: resolved
      .map((v, index) => (v.group === group.id ? index : -1))
      .filter((index) => index >= 0),
  }));

  return {
    vertices: resolved,
    groups: exportGroups,
    totalVertexCount: vertices.length,
  };
}

export function buildObjText(mesh: ExportableMesh): string {
  const lines: string[] = ['# FrameMesh — coordinates in normalized image-height units'];

  for (const v of mesh.vertices) {
    lines.push('v ' + v.xyz.map((x) => x.toFixed(7)).join(' '));
  }

  for (const group of mesh.groups) {
    lines.push('g ' + group.name.replace(/\s+/g, '_'));
    for (const face of group.faces) {
      lines.push('f ' + face.map((i) => i + 1).join(' '));
    }
    for (const edge of group.edges) {
      if (!group.faces.some((face) => edge.every((i) => face.includes(i)))) {
        lines.push('l ' + edge.map((i) => i + 1).join(' '));
      }
    }
    for (const pointIndex of group.points) {
      const inEdge = group.edges.some((edge) => edge.includes(pointIndex));
      const inFace = group.faces.some((face) => face.includes(pointIndex));
      if (!inEdge && !inFace) {
        lines.push('p ' + (pointIndex + 1));
      }
    }
  }

  return lines.join('\n') + '\n';
}

interface GltfBufferView {
  buffer: number;
  byteOffset: number;
  byteLength: number;
  target: number;
}

interface GltfAccessor {
  bufferView: number;
  componentType: number;
  count: number;
  type: 'VEC3' | 'SCALAR';
  min?: number[];
  max?: number[];
}

interface GltfPrimitive {
  attributes: { POSITION: number };
  indices: number;
  mode: number;
}

export function buildGlbBinary(mesh: ExportableMesh): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = [];
  const bufferViews: GltfBufferView[] = [];
  const accessors: GltfAccessor[] = [];
  const meshes: { name: string; primitives: GltfPrimitive[] }[] = [];
  const nodes: { mesh: number; name: string }[] = [];
  let byteOffset = 0;

  const appendBuffer = (
    typedArray: ArrayBufferView,
    target: number,
    componentType: number,
    type: 'VEC3' | 'SCALAR',
    count: number,
    min?: number[],
    max?: number[],
  ): number => {
    const bytes = new Uint8Array(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const paddedSize = (bytes.length + 3) & ~3;
    const padded = new Uint8Array(paddedSize);
    padded.set(bytes);
    chunks.push(padded);

    const viewIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: bytes.length,
      target,
    });
    byteOffset += paddedSize;

    const accessorIndex = accessors.length;
    const accessor: GltfAccessor = {
      bufferView: viewIndex,
      componentType,
      count,
      type,
    };
    if (min) accessor.min = min;
    if (max) accessor.max = max;
    accessors.push(accessor);
    return accessorIndex;
  };

  const coords = mesh.vertices.flatMap((v) => v.xyz);
  const mins = [0, 1, 2].map((axis) => Math.min(...mesh.vertices.map((v) => v.xyz[axis])));
  const maxs = [0, 1, 2].map((axis) => Math.max(...mesh.vertices.map((v) => v.xyz[axis])));
  const positionAccessor = appendBuffer(
    new Float32Array(coords),
    TARGET_ARRAY_BUFFER,
    COMPONENT_FLOAT,
    'VEC3',
    mesh.vertices.length,
    mins,
    maxs,
  );

  for (const group of mesh.groups) {
    const primitives: GltfPrimitive[] = [];
    const appendPrimitive = (indices: number[], mode: number): void => {
      if (!indices.length) return;
      const indexAccessor = appendBuffer(
        new Uint32Array(indices),
        TARGET_ELEMENT_ARRAY_BUFFER,
        COMPONENT_UINT32,
        'SCALAR',
        indices.length,
      );
      primitives.push({
        attributes: { POSITION: positionAccessor },
        indices: indexAccessor,
        mode,
      });
    };

    appendPrimitive(group.faces.flat(), 4);
    appendPrimitive(
      group.edges
        .filter((edge) => !group.faces.some((face) => edge.every((i) => face.includes(i))))
        .flat(),
      1,
    );
    appendPrimitive(
      group.points.filter(
        (i) =>
          !group.edges.some((edge) => edge.includes(i)) &&
          !group.faces.some((face) => face.includes(i)),
      ),
      0,
    );

    if (primitives.length) {
      nodes.push({ mesh: meshes.length, name: group.name });
      meshes.push({ name: group.name, primitives });
    }
  }

  const document = {
    asset: { version: '2.0', generator: 'FrameMesh' },
    scene: 0,
    scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes,
    meshes,
    accessors,
    bufferViews,
    buffers: [{ byteLength: byteOffset }],
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(document));
  const jsonLength = (jsonBytes.length + 3) & ~3;
  const output = new Uint8Array(12 + 8 + jsonLength + 8 + byteOffset);
  const view = new DataView(output.buffer);

  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, output.length, true);
  view.setUint32(12, jsonLength, true);
  view.setUint32(16, CHUNK_JSON, true);
  output.fill(0x20, 20, 20 + jsonLength);
  output.set(jsonBytes, 20);

  let cursor = 20 + jsonLength;
  view.setUint32(cursor, byteOffset, true);
  view.setUint32(cursor + 4, CHUNK_BIN, true);
  cursor += 8;
  for (const chunk of chunks) {
    output.set(chunk, cursor);
    cursor += chunk.length;
  }

  return output;
}
