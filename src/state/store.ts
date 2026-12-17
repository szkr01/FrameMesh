import {
  computeFrameReprojectionErrors,
  solveCameraAngles,
} from '../core/cameraSolver';
import {
  add3,
  cross3,
  dot3,
  elementKey,
  isFiniteNumber,
  mirrorVec3,
  mul3,
  norm3,
  sub3,
  wrapAngle,
} from '../core/math';
import { trackVertexAcrossFrames } from '../core/opticalFlow';
import {
  deriveCameraImageY,
  fitPoint,
  frameFaceCamera,
  observationRay,
  projectPoint,
  type ObservationEntry,
} from '../core/optics';
import type {
  Face,
  FaceFacing,
  Frame,
  HistorySnapshot,
  MeshGroup,
  OpticsKey,
  OpticsParams,
  ProjectFileData,
  ProjectState,
  Vec2,
  Vec3,
  Vertex,
} from '../types/domain';
import type {
  BatchSelection,
  BoxDragPreview,
  ReferenceOverlay3D,
  SelectionKind,
  ViewState,
  ViewportId,
} from '../types/ui';

export interface StoreHooks {
  onRefresh: () => void;
  onRequestDraw: () => void;
  onNotify: (message: string) => void;
  onRebuildStrip: () => void;
  onCloseVertexContext: () => void;
  onResetView3: () => void;
  onScrollFrameIntoView: (frameIndex: number) => void;
  getFaceCamera3D: () => FaceFacing | null;
}

const MAX_HISTORY = 60;

export class EditorStore {
  readonly state: ProjectState = {
    frames: [],
    groups: [],
    vertices: [],
    edges: [],
    faces: [],
    faceFacing: {},
    features: [],
    index: 0,
    active: null,
    selected: null,
    previous: null,
    nextId: 1,
    source: '',
    direction: 1,
    loop: false,
    imageOffset: 0,
    perspective: 0,
    cameraImageY: 0,
  };

  readonly view: ViewState = {
    zoom2: 1,
    pan2: [0, 0],
    projection: 'persp',
    overlay: true,
    grid: true,
    xray: false,
    xray3: false,
    renderMode: 'solid',
    wire: true,
    normalArrows: false,
    imageToolsOpen: false,
    cameraSettingsOpen: false,
  };

  readonly batch: BatchSelection = {
    vertex: new Set(),
    edge: new Set(),
    face: new Set(),
  };

  boxArmed: ViewportId | null = null;
  pendingMatch: number | null = null;
  pendingFiles: File[] | null = null;
  busy = false;
  frameGuide2: number | null = null;
  mouse2: Vec2 | null = null;
  ref3: ReferenceOverlay3D | null = null;
  activeBoxDrag: BoxDragPreview | null = null;

  history: string[] = [];
  future: string[] = [];

  projectId: string | null = null;
  projectName = '';

  private solveTimer: ReturnType<typeof setTimeout> | undefined;
  private hooks: StoreHooks;

  constructor(hooks: StoreHooks) {
    this.hooks = hooks;
  }

  // --- Queries ---

  getOptics(): OpticsParams {
    return {
      imageOffset: this.state.imageOffset,
      perspective: this.state.perspective,
      cameraImageY: this.state.cameraImageY,
    };
  }

  getCurrentFrame(): Frame | undefined {
    return this.state.frames[this.state.index];
  }

  getEditIndices(): number[] {
    const indices: number[] = [];
    for (let i = 0; i < this.state.frames.length; i++) {
      if (this.state.frames[i].edit !== false) indices.push(i);
    }
    return indices;
  }

  getEditNumber(frameIndex: number): number {
    return this.getEditIndices().indexOf(frameIndex) + 1;
  }

  getVertex(id: number | null | undefined): Vertex | undefined {
    if (id == null) return undefined;
    return this.state.vertices.find((v) => v.id === id);
  }

  getGroup(id: number | null | undefined): MeshGroup | undefined {
    if (id == null) return undefined;
    return this.state.groups.find((g) => g.id === id);
  }

  isVertexShown(v: Vertex): boolean {
    return this.getGroup(v.group)?.visible !== false;
  }

  isVertexEditable(v: Vertex | undefined): v is Vertex {
    if (!v) return false;
    return v.group === this.state.active && this.isVertexShown(v) && !this.getGroup(v.group)?.locked;
  }

  getFrameAngle(frame: Frame | undefined): number | null {
    return frame && isFiniteNumber(frame.angle) ? frame.angle : null;
  }

  getObservation(v: Vertex, frameIndex: number): Vec2 | undefined {
    return v.obs[frameIndex] || v.auto[frameIndex];
  }

  getBatchSize(): number {
    return this.batch.vertex.size + this.batch.edge.size + this.batch.face.size;
  }

  clearBatch(): void {
    this.batch.vertex.clear();
    this.batch.edge.clear();
    this.batch.face.clear();
  }

  batchHas(kind: SelectionKind, ids: readonly number[]): boolean {
    return this.batch[kind].has(elementKey(ids));
  }

  isActiveFrameGuide2(): boolean {
    if (this.frameGuide2 === null || this.frameGuide2 !== this.state.selected) return false;
    const v = this.getVertex(this.frameGuide2);
    return this.isVertexEditable(v) && !v.xyz;
  }

  pruneInvalidBatch(): void {
    const kinds: SelectionKind[] = ['vertex', 'edge', 'face'];
    for (const kind of kinds) {
      const items: number[][] =
        kind === 'vertex'
          ? this.state.vertices.map((v) => [v.id])
          : kind === 'edge'
            ? this.state.edges
            : this.state.faces;
      const validKeys = new Set(
        items
          .filter((ids) => ids.every((id) => this.isVertexEditable(this.getVertex(id))))
          .map(elementKey),
      );
      for (const key of this.batch[kind]) {
        if (!validKeys.has(key)) this.batch[kind].delete(key);
      }
    }
  }

  getSelectedPoints3D(): Vec3[] {
    const ids = new Set<number>(this.state.selected == null ? [] : [this.state.selected]);
    for (const set of Object.values(this.batch)) {
      for (const key of set) {
        for (const idStr of key.split(':')) ids.add(Number(idStr));
      }
    }
    const pts: Vec3[] = [];
    for (const id of ids) {
      const v = this.getVertex(id);
      if (v && this.isVertexShown(v) && v.xyz) pts.push(v.xyz);
    }
    return pts;
  }

  // --- History ---

  snapshot(): string {
    const s = this.state;
    const data: HistorySnapshot = {
      groups: s.groups,
      vertices: s.vertices,
      edges: s.edges,
      faces: s.faces,
      faceFacing: s.faceFacing,
      active: s.active,
      selected: s.selected,
      previous: s.previous,
      nextId: s.nextId,
      direction: s.direction,
      imageOffset: s.imageOffset,
      perspective: s.perspective,
      cameraImageY: s.cameraImageY,
      cameras: s.frames.map((f) => [f.angle, f.locked, f.quality, f.error]),
    };
    return JSON.stringify(data);
  }

  checkpoint(): void {
    this.history.push(this.snapshot());
    if (this.history.length > MAX_HISTORY) this.history.shift();
    this.future = [];
  }

  pushHistoryEntry(serializedSnapshot: string): void {
    this.history.push(serializedSnapshot);
    if (this.history.length > MAX_HISTORY) this.history.shift();
    this.future = [];
  }

  popLastCheckpoint(): void {
    this.history.pop();
  }

  restore(serialized: string): void {
    this.ref3 = null;
    this.hooks.onCloseVertexContext();
    this.frameGuide2 = null;
    this.clearBatch();
    this.clearScheduledSolve();

    const d = JSON.parse(serialized) as HistorySnapshot;
    const s = this.state;
    s.groups = d.groups;
    s.vertices = d.vertices;
    s.edges = d.edges;
    s.faces = d.faces;
    s.active = d.active;
    s.selected = d.selected;
    s.previous = d.previous;
    s.nextId = d.nextId;
    s.direction = d.direction;
    s.faceFacing = d.faceFacing || {};
    s.imageOffset = isFiniteNumber(d.imageOffset) ? d.imageOffset! : 0;
    s.perspective = isFiniteNumber(d.perspective) ? d.perspective! : 0;
    s.cameraImageY = deriveCameraImageY(
      d.cameraImageY,
      d.cameraHeight,
      s.imageOffset,
      s.perspective,
    );

    d.cameras.forEach((cam, i) => {
      const frame = s.frames[i];
      if (!frame) return;
      [frame.angle, frame.locked, frame.quality, frame.error] = cam;
    });

    this.hooks.onRefresh();
  }

  undo(): void {
    if (!this.history.length || this.busy) return;
    this.future.push(this.snapshot());
    this.restore(this.history.pop()!);
  }

  redo(): void {
    if (!this.future.length || this.busy) return;
    this.history.push(this.snapshot());
    this.restore(this.future.pop()!);
  }

  // --- Face orientation & reconstruction ---

  private computeFaceCamera(source: '2d' | '3d'): FaceFacing {
    if (source === '3d') {
      const cam3d = this.hooks.getFaceCamera3D();
      if (cam3d) return cam3d;
    }
    const angle = this.getFrameAngle(this.getCurrentFrame());
    return angle == null ? { frame: this.state.index } : frameFaceCamera(this.getOptics(), angle);
  }

  orientFace(face: Face, facing: FaceFacing): boolean {
    const pts = face.map((id) => this.getVertex(id)?.xyz);
    if (!pts[0] || !pts[1] || !pts[2]) return false;

    let camera = facing;
    if (facing.frame != null) {
      const angle = this.getFrameAngle(this.state.frames[facing.frame]);
      if (angle == null) return false;
      camera = frameFaceCamera(this.getOptics(), angle);
    }

    const normal = cross3(sub3(pts[1], pts[0]), sub3(pts[2], pts[0]));
    if (norm3(normal) < 1e-12) return false;

    const center = mul3(add3(add3(pts[0], pts[1]), pts[2]), 1 / 3);
    const toward = camera.position ? sub3(camera.position, center) : camera.direction;
    if (!toward) return false;

    const alignment = dot3(normal, toward);
    if (facing.flipped ? alignment > 0 : alignment < 0) {
      [face[1], face[2]] = [face[2], face[1]];
    }
    return true;
  }

  resolveFaceFacing(): void {
    const pending: Record<string, FaceFacing> = {};
    for (const face of this.state.faces) {
      const key = elementKey(face);
      const facing = this.state.faceFacing[key];
      if (facing && !this.orientFace(face, facing)) {
        pending[key] = facing;
      }
    }
    this.state.faceFacing = pending;
  }

  reconstructVertices(): void {
    const optics = this.getOptics();
    for (const v of this.state.vertices) {
      const entries: ObservationEntry[] = [];
      for (let i = 0; i < this.state.frames.length; i++) {
        const obs = this.getObservation(v, i);
        const angle = this.getFrameAngle(this.state.frames[i]);
        if (!obs || angle == null || v.hidden[i]) continue;
        entries.push([angle, obs[0], obs[1], v.obs[i] ? 8 : 1]);
      }

      v.xyz = v.override ? ([...v.override] as Vec3) : fitPoint(optics, entries);
      v.ray = null;
      v.error = null;

      if (v.xyz) {
        let evalEntries = entries.filter((entry) => entry[3] > 1);
        if (!evalEntries.length) evalEntries = entries;
        if (evalEntries.length) {
          const sumSq = evalEntries.reduce((sum, entry) => {
            const pred = projectPoint(optics, v.xyz!, entry[0]);
            return sum + (pred[0] - entry[1]) ** 2 + (pred[1] - entry[2]) ** 2;
          }, 0);
          v.error = Math.sqrt(sumSq / evalEntries.length);
        }
      } else if (entries.length) {
        const [angle, u, y] = entries[0];
        v.ray = observationRay(optics, angle, u, y);
      }
    }
    this.resolveFaceFacing();
  }

  // --- Camera solving & optics ---

  clearScheduledSolve(): void {
    clearTimeout(this.solveTimer);
    this.solveTimer = undefined;
  }

  scheduleSolve(): void {
    this.clearScheduledSolve();
    this.reconstructVertices();
    if (!this.state.frames.some((frame, i) => i > 0 && !frame.locked)) {
      this.hooks.onRefresh();
      return;
    }
    this.solveTimer = setTimeout(() => {
      if (!this.busy) this.solveCameras();
    }, 120);
  }

  solveCameras(): void {
    const s = this.state;
    if (!s.frames.length) return;

    const result = solveCameraAngles({
      frames: s.frames,
      features: s.features,
      vertices: s.vertices,
      direction: s.direction,
      loop: s.loop,
      optics: this.getOptics(),
    });

    for (let i = 0; i < s.frames.length; i++) {
      const frame = s.frames[i];
      frame.angle = result.angles[i];
      frame.quality = result.qualities[i];
      frame.error = result.errors[i];
      if (i === 0) {
        frame.angle = 0;
        frame.locked = true;
      }
    }

    this.reconstructVertices();
    this.hooks.onRefresh();
  }

  setCameraAngle(frameIndex: number, angle: number): void {
    const frame = this.state.frames[frameIndex];
    if (!frame) return;
    frame.angle = wrapAngle(angle);
    frame.quality = 0;
    frame.error = null;
    this.reconstructVertices();
  }

  flipRotationDirection(): void {
    if (this.busy || this.state.frames.some((frame, i) => i > 0 && frame.locked)) return;
    this.clearScheduledSolve();
    this.checkpoint();
    this.state.direction = this.state.direction === 1 ? -1 : 1;
    for (const frame of this.state.frames) {
      if (frame.angle != null) frame.angle = -frame.angle;
    }
    for (const v of this.state.vertices) {
      if (v.override) v.override[2] *= -1;
    }
    this.reconstructVertices();
    this.hooks.onRefresh();
  }

  changeOptics(key: OpticsKey, value: number): void {
    if (!isFiniteNumber(value) || this.state[key] === value) return;
    this.clearScheduledSolve();
    if (key === 'imageOffset') {
      const dy = value - this.state.imageOffset;
      for (const v of this.state.vertices) {
        if (v.override) v.override[1] += dy;
      }
    }
    this.state[key] = value;
    this.reconstructVertices();
    this.hooks.onRefresh();
  }

  updateOpticsErrors(): void {
    const errors = computeFrameReprojectionErrors(
      this.getOptics(),
      this.state.frames,
      this.state.features,
      this.state.vertices,
    );
    errors.forEach((err, i) => {
      if (this.state.frames[i]) this.state.frames[i].error = err;
    });
  }

  // --- Group & mesh editing ---

  ensureGroup(): number {
    if (this.state.active != null && this.getGroup(this.state.active)) {
      return this.state.active;
    }
    const id = this.state.nextId++;
    this.state.groups.push({
      id,
      name: `Mesh ${this.state.groups.length + 1}`,
      visible: true,
      locked: false,
    });
    this.state.active = id;
    return id;
  }

  addGroup(): void {
    this.checkpoint();
    const id = this.state.nextId++;
    this.state.groups.push({
      id,
      name: `Mesh ${this.state.groups.length + 1}`,
      visible: true,
      locked: false,
    });
    this.state.active = id;
    this.deselect();
  }

  deleteActiveGroup(): void {
    const activeGroup = this.getGroup(this.state.active);
    if (!activeGroup || activeGroup.locked) return;
    this.checkpoint();
    const removedIds = new Set(
      this.state.vertices.filter((v) => v.group === activeGroup.id).map((v) => v.id),
    );
    this.state.vertices = this.state.vertices.filter((v) => !removedIds.has(v.id));
    this.state.edges = this.state.edges.filter((edge) => !edge.some((id) => removedIds.has(id)));
    this.state.faces = this.state.faces.filter((face) => !face.some((id) => removedIds.has(id)));
    this.state.groups = this.state.groups.filter((g) => g !== activeGroup);
    this.state.active = this.state.groups[0]?.id ?? null;
    this.state.selected = null;
    this.state.previous = null;
    this.scheduleSolve();
    this.hooks.onRefresh();
  }

  addVertex(frameIndex: number, u: number, y: number): void {
    this.frameGuide2 = null;
    this.clearBatch();
    this.pendingMatch = null;
    this.checkpoint();

    const groupId = this.ensureGroup();
    if (this.getGroup(groupId)?.locked) {
      this.history.pop();
      this.hooks.onNotify('グループはロックされています');
      return;
    }

    const v: Vertex = {
      id: this.state.nextId++,
      group: groupId,
      obs: { [frameIndex]: [u, y] },
      auto: {},
      hidden: {},
      xyz: null,
      ray: null,
      error: null,
    };
    this.state.vertices.push(v);
    this.state.previous = null;
    this.state.selected = v.id;
    trackVertexAcrossFrames(v, this.state.frames, this.state.perspective);
    this.scheduleSolve();
    this.hooks.onRefresh();
  }

  selectVertex(id: number, connect = true, source: '2d' | '3d' = '2d'): void {
    if (this.busy) return;
    this.frameGuide2 = null;
    this.clearBatch();
    this.pendingMatch = null;

    const target = this.getVertex(id);
    if (!target) return;

    if (connect && this.state.selected != null && this.state.selected !== id) {
      const prev = this.getVertex(this.state.selected);
      if (
        prev &&
        prev.group === target.group &&
        this.isVertexEditable(prev) &&
        this.isVertexEditable(target)
      ) {
        this.checkpoint();
        const edgeExists = this.state.edges.some(
          (edge) => edge.includes(prev.id) && edge.includes(id),
        );
        if (!edgeExists) {
          this.state.edges.push([prev.id, id]);
          for (const candidate of this.state.vertices) {
            if (
              candidate.id === prev.id ||
              candidate.id === id ||
              candidate.group !== target.group
            ) {
              continue;
            }
            const connectedToPrev = this.state.edges.some(
              (edge) => edge.includes(prev.id) && edge.includes(candidate.id),
            );
            const connectedToTarget = this.state.edges.some(
              (edge) => edge.includes(id) && edge.includes(candidate.id),
            );
            const faceExists = this.state.faces.some(
              (face) =>
                face.includes(prev.id) && face.includes(id) && face.includes(candidate.id),
            );
            if (connectedToPrev && connectedToTarget && !faceExists) {
              const face: Face = [prev.id, id, candidate.id];
              const facing = this.computeFaceCamera(source);
              const key = elementKey(face);
              delete this.state.faceFacing[key];
              if (!this.orientFace(face, facing)) {
                this.state.faceFacing[key] = facing;
              }
              this.state.faces.push(face);
            }
          }
        }
        this.state.previous = prev.id;
      } else {
        this.state.previous = null;
      }
    } else {
      this.state.previous = null;
    }

    this.state.selected = id;
    this.hooks.onRefresh();
  }

  deselect(): void {
    this.frameGuide2 = null;
    this.clearBatch();
    this.boxArmed = null;
    this.pendingMatch = null;
    this.state.selected = null;
    this.state.previous = null;
    this.hooks.onRefresh();
  }

  setObservation(v: Vertex, frameIndex: number, pos: Vec2): void {
    this.pendingMatch = null;
    if (!this.isVertexEditable(v)) return;
    this.frameGuide2 = null;
    this.checkpoint();
    v.obs[frameIndex] = pos;
    delete v.override;
    delete v.hidden[frameIndex];
    trackVertexAcrossFrames(v, this.state.frames, this.state.perspective);
    this.scheduleSolve();
    this.hooks.onRefresh();
  }

  removeSelected(): void {
    if (this.getBatchSize()) {
      this.checkpoint();
      const removedVertices = new Set(
        [...this.batch.vertex]
          .map(Number)
          .filter((id) => this.isVertexEditable(this.getVertex(id))),
      );
      const removedEdges = new Set(
        this.state.edges
          .filter(
            (edge) =>
              this.batchHas('edge', edge) &&
              edge.every((id) => this.isVertexEditable(this.getVertex(id))),
          )
          .map(elementKey),
      );
      const removedFaces = new Set(
        this.state.faces
          .filter(
            (face) =>
              this.batchHas('face', face) &&
              face.every((id) => this.isVertexEditable(this.getVertex(id))),
          )
          .map(elementKey),
      );

      this.state.vertices = this.state.vertices.filter((v) => !removedVertices.has(v.id));
      this.state.edges = this.state.edges.filter(
        (edge) =>
          !edge.some((id) => removedVertices.has(id)) && !removedEdges.has(elementKey(edge)),
      );
      this.state.faces = this.state.faces.filter((face) => {
        if (face.some((id) => removedVertices.has(id))) return false;
        if (removedFaces.has(elementKey(face))) return false;
        const faceEdges: [number, number][] = [
          [face[0], face[1]],
          [face[1], face[2]],
          [face[2], face[0]],
        ];
        return !faceEdges.some((edge) => removedEdges.has(elementKey(edge)));
      });

      this.clearBatch();
      this.state.selected = null;
      this.state.previous = null;
      this.scheduleSolve();
      this.hooks.onRefresh();
      return;
    }

    const v = this.getVertex(this.state.selected);
    if (!this.isVertexEditable(v)) return;
    this.checkpoint();
    this.state.vertices = this.state.vertices.filter((item) => item !== v);
    this.state.edges = this.state.edges.filter((edge) => !edge.includes(v.id));
    this.state.faces = this.state.faces.filter((face) => !face.includes(v.id));
    this.state.selected = null;
    this.state.previous = null;
    this.scheduleSolve();
    this.hooks.onRefresh();
  }

  unlink(): void {
    const a = this.state.previous;
    const b = this.state.selected;
    if (
      a == null ||
      b == null ||
      !this.isVertexEditable(this.getVertex(a)) ||
      !this.isVertexEditable(this.getVertex(b))
    ) {
      return;
    }
    this.checkpoint();
    this.state.edges = this.state.edges.filter((edge) => !(edge.includes(a) && edge.includes(b)));
    this.state.faces = this.state.faces.filter((face) => !(face.includes(a) && face.includes(b)));
    this.hooks.onRefresh();
  }

  flipSelectedFaces(): void {
    const selectedFaces = this.state.faces.filter(
      (face) =>
        this.batchHas('face', face) &&
        face.every((id) => this.isVertexEditable(this.getVertex(id))),
    );
    if (this.busy || !selectedFaces.length) return;
    this.checkpoint();
    for (const face of selectedFaces) {
      [face[1], face[2]] = [face[2], face[1]];
      const facing = this.state.faceFacing[elementKey(face)];
      if (facing) facing.flipped = !facing.flipped;
    }
    this.hooks.onRefresh();
    this.hooks.onNotify(`${selectedFaces.length} 面の法線を反転しました`);
  }

  duplicateReferenceVertex(mirror: boolean): void {
    const ref = this.ref3;
    const source = this.getVertex(ref?.id);
    const dest = this.getGroup(this.state.active);
    if (
      !ref ||
      !source?.xyz ||
      !dest ||
      dest.locked ||
      dest.visible === false ||
      this.busy ||
      (mirror && ref.mirror == null)
    ) {
      return;
    }

    this.checkpoint();
    const pos: Vec3 = mirror ? mirrorVec3(source.xyz, ref.mirror!) : ([...source.xyz] as Vec3);
    const copy: Vertex = {
      id: this.state.nextId++,
      group: dest.id,
      obs: {},
      auto: {},
      hidden: {},
      xyz: pos,
      override: [...pos] as Vec3,
      ray: null,
      error: null,
    };
    this.state.vertices.push(copy);
    this.clearBatch();
    this.state.selected = copy.id;
    this.state.previous = null;
    this.pendingMatch = null;
    this.frameGuide2 = null;
    this.hooks.onCloseVertexContext();
    this.hooks.onRefresh();
    this.hooks.onNotify(`V${copy.id} を ${dest.name} に複製しました`);
  }

  // --- Frame navigation & reset ---

  setFrame(frameIndex: number): void {
    const target = this.state.frames[frameIndex];
    if (this.busy || !target || target.edit === false) return;
    this.pendingMatch = null;
    if (frameIndex !== this.state.index) {
      const selected = this.getVertex(this.state.selected);
      this.frameGuide2 = selected && !selected.xyz ? selected.id : null;
    }
    this.state.index = frameIndex;
    this.hooks.onRefresh();
    this.hooks.onScrollFrameIntoView(frameIndex);
  }

  stepFrame(delta: number): void {
    const indices = this.getEditIndices();
    const currentPos = indices.indexOf(this.state.index);
    const targetIndex = indices[currentPos + delta];
    if (targetIndex != null) this.setFrame(targetIndex);
  }

  resetData(frames: Frame[], sourceName: string): void {
    this.ref3 = null;
    this.hooks.onCloseVertexContext();
    this.frameGuide2 = null;
    this.mouse2 = null;
    this.clearBatch();
    this.boxArmed = null;
    this.pendingMatch = null;

    Object.assign(this.state, {
      frames,
      groups: [],
      vertices: [],
      edges: [],
      faces: [],
      faceFacing: {},
      features: [],
      index: 0,
      active: null,
      selected: null,
      previous: null,
      nextId: 1,
      source: sourceName,
      direction: 1 as const,
      loop: false,
      imageOffset: 0,
      perspective: 0,
      cameraImageY: 0,
    });

    if (frames[0]) {
      Object.assign(frames[0], { angle: 0, locked: true, quality: Infinity });
    }

    this.history = [];
    this.future = [];
    this.view.zoom2 = 1;
    this.view.pan2 = [0, 0];
    this.hooks.onResetView3();
    this.view.imageToolsOpen = false;
    this.view.cameraSettingsOpen = false;
    this.hooks.onRebuildStrip();
    this.hooks.onRefresh();
  }

  applyRestoredProject(frames: Frame[], data: ProjectFileData): void {
    this.resetData(frames, data.source);
    const s = this.state;
    s.groups = data.groups;
    s.vertices = data.vertices;
    s.edges = data.edges;
    s.faces = data.faces;
    s.features = data.features;
    s.active = data.active;
    s.nextId = data.nextId;
    s.direction = data.direction;
    s.index = data.index;
    s.faceFacing = data.faceFacing || {};
    s.loop = !!data.loop;
    s.imageOffset = isFiniteNumber(data.imageOffset) ? data.imageOffset! : 0;
    s.perspective = isFiniteNumber(data.perspective) ? data.perspective! : 0;
    s.cameraImageY = deriveCameraImageY(
      data.cameraImageY,
      data.cameraHeight,
      s.imageOffset,
      s.perspective,
    );
    this.reconstructVertices();
  }

  requestDraw(): void {
    this.hooks.onRequestDraw();
  }

  refresh(): void {
    this.hooks.onRefresh();
  }
}
