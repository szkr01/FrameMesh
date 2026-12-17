import { elementKey, rectIntersectsShape } from '../core/math';
import type { EditorStore } from '../state/store';
import type { Vec2 } from '../types/domain';
import type {
  BoxDragPreview,
  HitTarget3D,
  PickResult2D,
  SelectionShape,
  View2Transform,
} from '../types/ui';

export function chooseHit(
  store: EditorStore,
  hit: HitTarget3D | PickResult2D | null,
  additive = false,
  connect = true,
  source: '2d' | '3d' = '3d',
): void {
  if (!hit) {
    store.deselect();
    return;
  }

  if (hit.kind === 'face' || hit.kind === 'edge') {
    if (!additive) store.clearBatch();
    store.state.selected = null;
    store.state.previous = null;
    store.pendingMatch = null;
    const set = store.batch[hit.kind];
    const key = elementKey(hit.ids);
    if (additive && set.has(key)) set.delete(key);
    else set.add(key);
    store.refresh();
    return;
  }

  if (hit.kind === 'camera') {
    store.setFrame(hit.i);
    return;
  }

  if ('id' in hit && hit.id != null) {
    store.selectVertex(hit.id, connect, source);
  }
}

export function finishBoxSelection(
  store: EditorStore,
  drag: BoxDragPreview,
  endPos: Vec2,
  shapes: readonly SelectionShape[],
  view2: View2Transform | null,
): void {
  const rect: [number, number, number, number] = [
    Math.min(drag.p[0], endPos[0]),
    Math.min(drag.p[1], endPos[1]),
    Math.max(drag.p[0], endPos[0]),
    Math.max(drag.p[1], endPos[1]),
  ];

  if (drag.id === 'c2' && view2) {
    const { cx, cy, scale, aspect } = view2;
    rect[0] = Math.max(rect[0], cx - aspect * scale);
    rect[1] = Math.max(rect[1], cy - scale);
    rect[2] = Math.min(rect[2], cx + aspect * scale);
    rect[3] = Math.min(rect[3], cy + scale);
  }

  store.clearBatch();
  store.state.selected = null;
  store.state.previous = null;
  store.pendingMatch = null;

  const targetKind = drag.target;
  if (rect[0] <= rect[2] && rect[1] <= rect[3]) {
    for (const shape of shapes) {
      if (
        shape.kind === targetKind &&
        shape.ids.every((id) => store.isVertexEditable(store.getVertex(id))) &&
        rectIntersectsShape(shape.pts, rect)
      ) {
        store.batch[targetKind].add(elementKey(shape.ids));
      }
    }
  }

  store.boxArmed = null;
  store.refresh();
}
