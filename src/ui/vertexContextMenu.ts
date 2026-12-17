import { clamp } from '../core/math';
import type { DomElements } from '../state/dom';
import type { EditorStore } from '../state/store';
import type { AxisIndex, Vec2 } from '../types/domain';

export function closeVertexContextMenu(dom: DomElements): void {
  dom.vertexContext3.hidden = true;
}

export function updateVertexContextMenu(store: EditorStore, dom: DomElements): void {
  const ref = store.ref3;
  const v = store.getVertex(ref?.id);
  const dest = store.getGroup(store.state.active);
  const valid = !!v?.xyz;
  const canCopy = valid && !!dest && dest.visible !== false && !dest.locked && !store.busy;

  dom.refTitle3.textContent = v ? `V${v.id} · ${store.getGroup(v.group)?.name || ''}` : '頂点';
  dom.refDest3.textContent = !valid
    ? '3D位置が未確定です'
    : dest
      ? `複製先：${dest.name}${
          dest.locked ? '（ロック中）' : dest.visible === false ? '（非表示）' : ''
        }`
      : '編集グループを選択してください';

  const toggleButtons = dom.vertexContext3.querySelectorAll<HTMLButtonElement>(
    '[data-guide],[data-mirror]',
  );
  for (const button of toggleButtons) {
    button.disabled = !valid;
    const pressed =
      button.dataset.guide != null
        ? !!ref?.axes[Number(button.dataset.guide)]
        : ref?.mirror === Number(button.dataset.mirror);
    button.setAttribute('aria-pressed', String(pressed));
  }

  dom.copyRef3.disabled = !canCopy;
  dom.copyMirror3.disabled = !canCopy || ref?.mirror == null;
  dom.clearRef3.disabled = !ref || (!ref.axes.some(Boolean) && ref.mirror == null);
}

export function openVertexContextMenu(
  store: EditorStore,
  dom: DomElements,
  vertexId: number,
  pos: Vec2,
): void {
  if (store.ref3?.id !== vertexId) {
    store.ref3 = { id: vertexId, axes: [false, false, false], mirror: null };
  }

  const menu = dom.vertexContext3;
  const stage = menu.parentElement;
  updateVertexContextMenu(store, dom);
  menu.hidden = false;

  const maxLeft = stage ? Math.max(6, stage.clientWidth - menu.offsetWidth - 6) : 6;
  const maxTop = stage ? Math.max(6, stage.clientHeight - menu.offsetHeight - 6) : 6;
  const left = clamp(pos[0], 6, maxLeft);
  const top = clamp(pos[1], 6, maxTop);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  menu.style.setProperty(
    '--menu-origin',
    `${top < pos[1] ? 'bottom' : 'top'} ${left < pos[0] ? 'right' : 'left'}`,
  );
  store.requestDraw();
}

export function bindVertexContextMenu(store: EditorStore, dom: DomElements): void {
  dom.vertexContext3.addEventListener('click', (e) => {
    const button = (e.target as HTMLElement | null)?.closest('button');
    if (!button || !store.ref3) return;

    if (button.dataset.guide != null) {
      const axis = Number(button.dataset.guide) as AxisIndex;
      store.ref3.axes[axis] = !store.ref3.axes[axis];
    } else if (button.dataset.mirror != null) {
      const axis = Number(button.dataset.mirror) as AxisIndex;
      store.ref3.mirror = store.ref3.mirror === axis ? null : axis;
    } else {
      return;
    }

    updateVertexContextMenu(store, dom);
    store.requestDraw();
  });

  dom.copyRef3.onclick = () => store.duplicateReferenceVertex(false);
  dom.copyMirror3.onclick = () => store.duplicateReferenceVertex(true);
  dom.clearRef3.onclick = () => {
    store.ref3 = null;
    closeVertexContextMenu(dom);
    store.requestDraw();
  };

  document.addEventListener(
    'pointerdown',
    (e) => {
      if (!dom.vertexContext3.contains(e.target as Node | null)) {
        closeVertexContextMenu(dom);
      }
    },
    true,
  );
}
