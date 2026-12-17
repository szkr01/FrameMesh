import type { AxisIndex, Edge, Face, Vec2, Vec3 } from './domain';

export type ProjectionMode = 'persp' | 'ortho';
export type RenderMode = 'solid' | 'wire' | 'normal' | 'normalWorld';
export type SelectionKind = 'vertex' | 'edge' | 'face';
export type ViewportId = 'c2' | 'c3';

export interface ViewState {
  zoom2: number;
  pan2: Vec2;
  projection: ProjectionMode;
  overlay: boolean;
  grid: boolean;
  xray: boolean;
  xray3: boolean;
  renderMode: RenderMode;
  wire: boolean;
  normalArrows: boolean;
  imageToolsOpen: boolean;
  cameraSettingsOpen: boolean;
}

export type BatchSelection = Record<SelectionKind, Set<string>>;

export interface SelectionShape {
  kind: SelectionKind;
  ids: number[];
  pts: (Vec2 | Vec3)[];
}

export interface VertexHit2D {
  kind: 'vertex';
  id: number;
  p: Vec2 | Vec3;
}

export type PickResult2D = VertexHit2D | SelectionShape;

export type HitTarget3D =
  | { kind: 'vertex'; id: number; p: Vec3 }
  | { kind: 'ray'; id: number; a: Vec3; b: Vec3; p: Vec2 }
  | { kind: 'camera'; i: number; p: Vec3 }
  | { kind: 'edge'; ids: Edge; p: Vec3 }
  | { kind: 'face'; ids: Face; p: Vec2 };

export interface GizmoHandle3D {
  kind: 'axis';
  id: number;
  axis: Vec3;
  a: Vec2;
  b: Vec2;
}

export type InteractiveHit3D = HitTarget3D | GizmoHandle3D;

export interface ReferenceOverlay3D {
  id: number;
  axes: [boolean, boolean, boolean];
  mirror: AxisIndex | null;
}

export interface ThemeColors {
  fg: string;
  sub: string;
  muted: string;
  dim: string;
  line: string;
  blue: string;
  green: string;
  amber: string;
  red: string;
  view: string;
  surface: string;
  'ref-face': string;
  'ref-edge': string;
}

export interface View2Transform {
  scale: number;
  cx: number;
  cy: number;
  aspect: number;
  to: (p: Vec2) => Vec2;
  from: (p: Vec2) => Vec2;
}

export interface View3Transform {
  right: Vec3;
  up: Vec3;
  forward: Vec3;
  project: (p: Vec3) => Vec3 | null;
  pickElement: (p: Vec2, kind: 'edge' | 'face') => HitTarget3D | null;
  axisParameter: (origin: Vec3, axis: Vec3, p: Vec2) => number | null;
  move: (p: Vec3, dx: number, dy: number) => Vec3;
}

export interface BoxDragPreview {
  id: ViewportId;
  p: Vec2;
  last: Vec2;
  box: boolean;
  moved: boolean;
  target: SelectionKind;
  armed: boolean;
}
