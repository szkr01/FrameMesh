import { add3, mul3 } from '../core/math';
import { getPointerPosition } from '../render/canvas2dUtils';
import type { Viewport3D } from '../render/viewport3d';
import type { DomElements } from '../state/dom';
import type { EditorStore } from '../state/store';
import type { Vec2, Vec3 } from '../types/domain';
import type { HitTarget3D, InteractiveHit3D, SelectionKind } from '../types/ui';
import { chooseHit, finishBoxSelection } from './selection';
import { closeVertexContextMenu, openVertexContextMenu } from './vertexContextMenu';

interface Drag3DState {
  id: 'c3';
  pointerId: number;
  button: number;
  p: Vec2;
  last: Vec2;
  hit: InteractiveHit3D | null;
  box: boolean;
  armed: boolean;
  target: SelectionKind;
  moved: boolean;
  shift: boolean;
  orig: Vec3 | null;
  axisStart: number | null;
  before?: string;
}

interface Nav3DState {
  p: Vec2;
  id: number;
  button: number;
  pan: boolean;
  moved: boolean;
  hit: HitTarget3D | null;
  additive: boolean;
}

/**
 * OrbitControls receives only navigation gestures; editing gestures are captured separately.
 */
export function bindViewport3DInput(
  store: EditorStore,
  dom: DomElements,
  viewport: Viewport3D,
): void {
  const canvas = dom.c3;
  let drag: Drag3DState | null = null;
  let nav: Nav3DState | null = null;

  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (store.busy) return;
    const p = getPointerPosition(canvas, e);
    const hit = viewport.pickVertexOrRay(p);
    if (hit) {
      openVertexContextMenu(store, dom, hit.id, p);
    } else {
      closeVertexContextMenu(dom);
      store.deselect();
    }
  });

  canvas.addEventListener(
    'pointerdown',
    (e) => {
      if (!viewport.isReady || store.busy || e.button === 2) {
        e.stopImmediatePropagation();
        return;
      }
      if (drag) {
        e.stopImmediatePropagation();
        return;
      }

      const p = getPointerPosition(canvas, e);
      const box = e.button === 0 && !e.altKey && (store.boxArmed === 'c3' || e.shiftKey);
      const pan = e.button === 1 || e.altKey;
      const gizmoHit = !box && !pan && e.button === 0 ? viewport.pickGizmo(p) : null;
      const hit: InteractiveHit3D | null = gizmoHit || viewport.pick(p);
      canvas.focus({ preventScroll: true });

      if (pan || (!box && (!hit || hit.kind === 'edge' || hit.kind === 'face'))) {
        viewport.setLeftNavigationMode(e.altKey);
        nav = {
          p,
          id: e.pointerId,
          button: e.button,
          pan,
          moved: false,
          hit: hit && hit.kind !== 'axis' ? hit : null,
          additive: e.ctrlKey || e.metaKey,
        };
        return;
      }

      e.stopImmediatePropagation();
      canvas.setPointerCapture(e.pointerId);

      const origVertex =
        hit && (hit.kind === 'vertex' || hit.kind === 'axis')
          ? store.getVertex(hit.id)?.xyz ?? null
          : null;

      drag = {
        id: 'c3',
        pointerId: e.pointerId,
        button: e.button,
        p,
        last: p,
        hit,
        box,
        armed: store.boxArmed === 'c3',
        target: dom.boxTarget.value as SelectionKind,
        moved: false,
        shift: e.shiftKey,
        orig: origVertex ? ([...origVertex] as Vec3) : null,
        axisStart:
          hit?.kind === 'axis' && origVertex && viewport.transform
            ? viewport.transform.axisParameter(origVertex, hit.axis, p)
            : null,
      };
      store.activeBoxDrag = drag;
    },
    true,
  );

  canvas.addEventListener(
    'pointermove',
    (e) => {
      const p = getPointerPosition(canvas, e);
      if (nav && nav.id === e.pointerId && Math.hypot(p[0] - nav.p[0], p[1] - nav.p[1]) > 3) {
        nav.moved = true;
      }

      if (!drag) {
        if (!nav) {
          const hover = viewport.pickGizmo(p) || viewport.pick(p);
          canvas.style.cursor =
            store.boxArmed === 'c3' || e.shiftKey
              ? 'crosshair'
              : hover?.kind === 'axis'
                ? 'move'
                : hover
                  ? 'pointer'
                  : 'grab';
        }
        return;
      }

      if (drag.pointerId !== e.pointerId) return;
      e.stopImmediatePropagation();

      if (Math.hypot(p[0] - drag.p[0], p[1] - drag.p[1]) > 3) drag.moved = true;
      if (!drag.moved) return;

      drag.last = p;
      if (drag.box) {
        store.requestDraw();
        return;
      }

      const hit = drag.hit;
      const vertex =
        hit && (hit.kind === 'vertex' || hit.kind === 'axis')
          ? store.getVertex(hit.id)
          : undefined;

      if (hit?.kind === 'camera') {
        const frame = store.state.frames[hit.i];
        if (hit.i !== 0 && frame && !frame.locked && frame.angle != null) {
          if (!drag.before) {
            store.clearScheduledSolve();
            drag.before = store.snapshot();
            store.checkpoint();
            store.setFrame(hit.i);
          }
          const targetScreenPos: Vec2 = [
            hit.p[0] + p[0] - drag.p[0],
            hit.p[1] + p[1] - drag.p[1],
          ];
          store.setCameraAngle(hit.i, viewport.orbitDragAngle(targetScreenPos, frame.angle));
          store.refresh();
        }
      } else if (store.isVertexEditable(vertex) && drag.orig && viewport.transform) {
        if (!drag.before) {
          drag.before = store.snapshot();
          store.checkpoint();
          store.clearBatch();
          store.state.selected = vertex.id;
          store.state.previous = null;
        }

        if (hit?.kind === 'axis') {
          const t = viewport.transform.axisParameter(drag.orig, hit.axis, p);
          if (t == null || drag.axisStart == null) return;
          vertex.xyz = add3(drag.orig, mul3(hit.axis, t - drag.axisStart));
        } else {
          vertex.xyz = viewport.transform.move(drag.orig, p[0] - drag.p[0], p[1] - drag.p[1]);
        }

        vertex.override = [...vertex.xyz] as Vec3;
        store.resolveFaceFacing();
        store.requestDraw();
      }
    },
    true,
  );

  canvas.addEventListener(
    'pointerup',
    (e) => {
      if (nav?.id === e.pointerId) {
        const finishedNav = nav;
        nav = null;
        if (!finishedNav.moved && !finishedNav.pan && finishedNav.button === 0) {
          chooseHit(store, finishedNav.hit, finishedNav.additive, true, '3d');
        }
      }

      if (!drag || drag.pointerId !== e.pointerId) return;
      e.stopImmediatePropagation();

      const finished = drag;
      drag = null;
      if (store.activeBoxDrag === finished) store.activeBoxDrag = null;

      const p = getPointerPosition(canvas, e);
      const hit = finished.hit;

      if (finished.box && (finished.moved || finished.armed)) {
        finishBoxSelection(store, finished, p, viewport.selectionShapes, null);
        return;
      }

      if (finished.moved) {
        if (finished.before) store.refresh();
        return;
      }

      if (finished.button !== 0 || hit?.kind === 'axis') return;
      chooseHit(store, hit, e.ctrlKey || e.metaKey, !finished.shift, '3d');
    },
    true,
  );

  canvas.addEventListener(
    'pointercancel',
    (e) => {
      if (nav?.id === e.pointerId) nav = null;
      if (drag && drag.pointerId === e.pointerId) {
        e.stopImmediatePropagation();
        if (drag.before) {
          store.restore(drag.before);
          store.popLastCheckpoint();
        }
        if (store.activeBoxDrag === drag) store.activeBoxDrag = null;
        drag = null;
        store.requestDraw();
      }
    },
    true,
  );

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!viewport.isReady || store.busy || drag || !e.deltaY) return;
      viewport.zoomByWheel(e);
    },
    { capture: true, passive: false },
  );
}
