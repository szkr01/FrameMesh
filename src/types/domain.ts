export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type AxisIndex = 0 | 1 | 2;

export interface PyramidLevel {
  w: number;
  h: number;
  g: Float32Array;
}

export type ImagePyramid = PyramidLevel[];

export interface Frame {
  src: string;
  img: HTMLImageElement;
  thumb: string;
  pyr: ImagePyramid;
  time: number | null;
  edit?: boolean;
  angle: number | null;
  locked: boolean;
  quality: number;
  error?: number | null;
}

export interface MeshGroup {
  id: number;
  name: string;
  visible: boolean;
  locked: boolean;
}

export interface Ray3D {
  base: Vec3;
  dir: Vec3;
}

export interface Vertex {
  id: number;
  group: number;
  obs: Record<number, Vec2>;
  auto: Record<number, Vec2>;
  hidden: Record<number, boolean>;
  xyz: Vec3 | null;
  override?: Vec3;
  ray: Ray3D | null;
  error: number | null;
}

export type Edge = [number, number];
export type Face = [number, number, number];

export interface FaceFacing {
  position?: Vec3;
  direction?: Vec3;
  frame?: number;
  flipped?: boolean;
}

export interface FeatureTrack {
  o: Record<number, Vec2>;
}

export interface OpticsParams {
  imageOffset: number;
  perspective: number;
  cameraImageY: number;
}

export type OpticsKey = keyof OpticsParams;

export interface ProjectState extends OpticsParams {
  frames: Frame[];
  groups: MeshGroup[];
  vertices: Vertex[];
  edges: Edge[];
  faces: Face[];
  faceFacing: Record<string, FaceFacing>;
  features: FeatureTrack[];
  index: number;
  active: number | null;
  selected: number | null;
  previous: number | null;
  nextId: number;
  source: string;
  direction: 1 | -1;
  loop: boolean;
}

export interface SerializedFrame {
  src: string;
  time: number | null;
  edit: boolean;
  angle: number | null;
  locked: boolean;
  quality: number;
  error?: number | null;
}

export interface ProjectFileData {
  format: 'framemesh';
  version: 1;
  name?: string;
  source: string;
  index: number;
  groups: MeshGroup[];
  vertices: Vertex[];
  edges: Edge[];
  faces: Face[];
  faceFacing?: Record<string, FaceFacing>;
  features: FeatureTrack[];
  active: number | null;
  nextId: number;
  direction: 1 | -1;
  loop?: boolean;
  imageOffset?: number;
  perspective?: number;
  cameraImageY?: number;
  cameraHeight?: number;
  camerasConfirmed?: boolean;
  frames: SerializedFrame[];
}

export interface ProjectMeta {
  id: string;
  name: string;
  source: string;
  updated: number;
  frames: number;
  vertices: number;
  thumb: string;
}

export interface ProjectRecord {
  id: string;
  data: ProjectFileData;
}

export type CameraSnapshot = [
  angle: number | null,
  locked: boolean,
  quality: number,
  error: number | null | undefined,
];

export interface HistorySnapshot {
  groups: MeshGroup[];
  vertices: Vertex[];
  edges: Edge[];
  faces: Face[];
  faceFacing?: Record<string, FaceFacing>;
  active: number | null;
  selected: number | null;
  previous: number | null;
  nextId: number;
  direction: 1 | -1;
  imageOffset?: number;
  perspective?: number;
  cameraImageY?: number;
  cameraHeight?: number;
  cameras: CameraSnapshot[];
}
