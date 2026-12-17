import { add2, clamp } from '../core/math';
import { trackVertexAcrossFrames } from '../core/opticalFlow';
import { computeWheelScale, getPointerPosition } from '../render/canvas2dUtils';
import type { Viewport2D } from '../render/viewport2d';
import type { DomElements } from '../state/dom';
import type { EditorStore } from '../state/store';
import type { Vec2 } from '../types/domain';
import type { PickResult2D, SelectionKind } from '../types/ui';
import { chooseHit, finishBoxSelection } from './selection';

interface Drag2DState {
  id: 'c2';
  button: number;
  p: Vec2;
  last: Vec2;
  hit: PickResult2D | null;
  moved: boolean;
  shift: boolean;
  pan: boolean;
  box: boolean;
  armed: boolean;
  target: SelectionKind;
  before?: string;
}

export interface Viewport2DInputHandle {
  isDragging(): boolean;
  isPanOrBoxDragging(): boolean;
}

export function bindViewport2DInput(
  store: EditorStore,
  dom: DomElements,
  viewport: Viewport2D,
): Viewport2DInputHandle {
  const canvas = dom.c2;
  let drag: Drag2DState | null = null;

  canvas.addEventListener('pointerleave', () => {
    store.mouse2 = null;
    viewport.requestGuideDraw();
  });

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!store.busy) store.deselect();
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (store.busy || e.button === 2) return;
    const p = getPointerPosition(canvas, e);
    const hit = viewport.pick(p);
    store.mouse2 = p;
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);

    const box = e.button === 0 && !e.altKey && (store.boxArmed === 'c2' || e.shiftKey);
    drag = {
      id: 'c2',
      button: e.button,
      p,
      last: p,
      hit,
      moved: false,
      shift: e.shiftKey,
      pan: e.button === 1 || e.altKey,
      box,
      armed: store.boxArmed === 'c2',
      target: dom.boxTarget2.value as SelectionKind,
    };
    store.activeBoxDrag = drag;

    if (e.button === 1) e.preventDefault();
  });

  canvas.addEventListener('pointermove', (e) => {
    const p = getPointerPosition(canvas, e);
    store.mouse2 = p;

    if (!drag) {
      if (store.isActiveFrameGuide2()) viewport.requestGuideDraw();
      const hover = viewport.pick(p);
      canvas.style.cursor =
        store.boxArmed === 'c2' || e.shiftKey ? 'crosshair' : hover ? 'pointer' : 'crosshair';
      return;
    }

    const dx = p[0] - drag.last[0];
    const dy = p[1] - drag.last[1];
    if (Math.hypot(p[0] - drag.p[0], p[1] - drag.p[1]) > 3) drag.moved = true;
    if (!drag.moved) return;

    if (drag.box) {
      drag.last = p;
      store.requestDraw();
      return;
    }

    const hit = drag.hit;
    const vertex = hit?.kind === 'vertex' && 'id' in hit ? store.getVertex(hit.id) : undefined;
    if (drag.pan) {
      store.view.pan2 = add2(store.view.pan2, [dx, dy]);
      store.requestDraw();
    } else if (store.isVertexEditable(vertex) && viewport.transform) {
      if (!drag.before) {
        store.frameGuide2 = null;
        drag.before = store.snapshot();
        store.checkpoint();
        store.clearBatch();
        store.state.selected = vertex.id;
        store.state.previous = null;
      }
      const uv = viewport.transform.from(p);
      vertex.obs[store.state.index] = [
        clamp(uv[0], -viewport.transform.aspect, viewport.transform.aspect),
        clamp(uv[1], -1, 1),
      ];
      delete vertex.hidden[store.state.index];
      delete vertex.override;
      store.reconstructVertices();
      store.requestDraw();
    }

    drag.last = p;
  });

  canvas.addEventListener('pointerup', (e) => {
    if (!drag) return;
    const finished = drag;
    drag = null;
    if (store.activeBoxDrag === finished) store.activeBoxDrag = null;

    const p = getPointerPosition(canvas, e);
    const hit = finished.hit;
    const vertex = hit?.kind === 'vertex' && 'id' in hit ? store.getVertex(hit.id) : undefined;
    store.mouse2 = p;

    if (finished.box && (finished.moved || finished.armed)) {
      finishBoxSelection(store, finished, p, viewport.selectionShapes, viewport.transform);
      return;
    }

    if (finished.moved) {
      if (vertex && finished.before) {
        delete vertex.override;
        trackVertexAcrossFrames(vertex, store.state.frames, store.state.perspective);
        store.scheduleSolve();
        store.refresh();
      }
      return;
    }

    if (finished.button !== 0 || finished.pan) return;
    if (!store.getCurrentFrame() || !viewport.transform) return;

    const matching = store.getVertex(store.pendingMatch);
    if (store.isVertexEditable(matching)) {
      const pos = viewport.transform.from(p);
      if (Math.abs(pos[0]) <= viewport.transform.aspect && Math.abs(pos[1]) <= 1) {
        store.setObservation(matching, store.state.index, pos);
      }
      return;
    }

    if (finished.target !== 'vertex') {
      chooseHit(store, hit, e.ctrlKey || e.metaKey, true, '2d');
      return;
    }

    if (hit && 'id' in hit) {
      store.selectVertex(hit.id, !finished.shift, '2d');
      return;
    }

    const pos = viewport.transform.from(p);
    if (Math.abs(pos[0]) > viewport.transform.aspect || Math.abs(pos[1]) > 1) return;
    store.addVertex(store.state.index, pos[0], pos[1]);
  });

  canvas.addEventListener('pointercancel', () => {
    store.mouse2 = null;
    if (drag?.before) {
      store.restore(drag.before);
      store.popLastCheckpoint();
    }
    if (store.activeBoxDrag === drag) store.activeBoxDrag = null;
    drag = null;
    store.requestDraw();
  });

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      if (viewport.transform && e.deltaY) {
        const scale = computeWheelScale(e, canvas);
        const p = getPointerPosition(canvas, e);
        const oldZoom = store.view.zoom2;
        const cx = canvas.clientWidth / 2 + store.view.pan2[0];
        const cy = canvas.clientHeight / 2 + store.view.pan2[1];
        store.view.zoom2 = clamp(oldZoom * scale, 0.25, 12);
        const factor = store.view.zoom2 / oldZoom;
        // Keep cursor anchored even for wheel events before the next draw.
        store.view.pan2 = add2(store.view.pan2, [
          (1 - factor) * (p[0] - cx),
          (1 - factor) * (p[1] - cy),
        ]);
      }
      store.requestDraw();
    },
    { passive: false },
  );

  return {
    isDragging: () => drag !== null,
    isPanOrBoxDragging: () => !!(drag?.pan || drag?.box),
  };
}
