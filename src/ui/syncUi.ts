import { DEG_TO_RAD } from '../core/math';
import { computeCameraHeight } from '../core/optics';
import type { DomElements } from '../state/dom';
import type { EditorStore } from '../state/store';
import type { MeshGroup, OpticsKey } from '../types/domain';
import type { SelectionKind } from '../types/ui';

const SELECTION_LABELS: Record<SelectionKind, string> = {
  vertex: '頂点',
  edge: '辺',
  face: '面',
};

export function updateTimelineStrip(
  store: EditorStore,
  dom: DomElements,
  rebuild = false,
): void {
  const strip = dom.strip;
  const indices = store.getEditIndices();

  if (rebuild || strip.children.length !== indices.length) {
    strip.replaceChildren();
    for (const frameIdx of indices) {
      const frame = store.state.frames[frameIdx];
      const button = document.createElement('button');
      button.className = 'fm-frame';
      button.dataset.i = String(frameIdx);

      const img = document.createElement('img');
      img.src = frame.thumb || frame.src;

      const row = document.createElement('span');
      const num = document.createElement('span');
      const dot = document.createElement('i');
      num.textContent = `${store.getEditNumber(frameIdx)}${
        frame.time == null ? '' : ` · ${frame.time.toFixed(1)}s`
      }`;
      dot.className = 'fm-dot';

      row.append(num, dot);
      button.append(img, row);
      button.onclick = () => store.setFrame(frameIdx);
      strip.append(button);
    }
  }

  for (const child of Array.from(strip.children)) {
    const button = child as HTMLButtonElement;
    const frameIdx = Number(button.dataset.i);
    const frame = store.state.frames[frameIdx];
    const angle = store.getFrameAngle(frame);

    button.setAttribute('aria-current', frameIdx === store.state.index ? 'true' : 'false');
    const dot = button.querySelector<HTMLElement>('.fm-dot');
    if (dot) {
      dot.dataset.ok = String(angle != null);
      dot.dataset.confirmed = String(angle != null && frame.locked);
    }
    button.title =
      angle == null
        ? 'カメラ未登録'
        : `${(angle / DEG_TO_RAD).toFixed(1)}°${frame.locked ? '・確定' : '・推定'}`;
  }
}

export function renderGroupPopover(
  store: EditorStore,
  dom: DomElements,
  onOpenRename: (group: MeshGroup) => void,
): void {
  const root = dom.groupPop;
  root.replaceChildren();

  const heading = document.createElement('h3');
  heading.textContent = 'メッシュグループ';
  root.append(heading);

  for (const g of store.state.groups) {
    const row = document.createElement('div');
    row.className = 'fm-listrow';
    row.setAttribute('aria-selected', String(g.id === store.state.active));

    const selectBtn = document.createElement('button');
    selectBtn.className = 'fm-group-name';
    selectBtn.title = g.name;
    const nameSpan = document.createElement('span');
    nameSpan.textContent = g.name;
    selectBtn.append(nameSpan);
    selectBtn.onclick = () => {
      store.state.active = g.id;
      store.deselect();
    };

    const renameBtn = document.createElement('button');
    renameBtn.className = 'fm-rename';
    renameBtn.textContent = '名前変更';
    renameBtn.title = `${g.name} の名前を変更`;
    renameBtn.disabled = store.busy;
    renameBtn.onclick = () => {
      if (store.busy) return;
      onOpenRename(g);
    };

    const visBtn = document.createElement('button');
    visBtn.textContent = g.visible ? '表示' : '非表示';
    visBtn.onclick = () => {
      store.checkpoint();
      g.visible = !g.visible;
      store.refresh();
    };

    const lockBtn = document.createElement('button');
    lockBtn.textContent = g.locked ? '解除' : '固定';
    lockBtn.onclick = () => {
      store.checkpoint();
      g.locked = !g.locked;
      store.refresh();
    };

    row.append(selectBtn, renameBtn, visBtn, lockBtn);
    root.append(row);
  }

  const controls = document.createElement('div');
  controls.className = 'fm-listrow fm-section';

  const makeButton = (label: string, onClick: () => void): HTMLButtonElement => {
    const btn = document.createElement('button');
    btn.textContent = label;
    btn.onclick = onClick;
    return btn;
  };

  controls.append(
    makeButton('＋追加', () => store.addGroup()),
    makeButton('削除', () => store.deleteActiveGroup()),
  );
  root.append(controls);
}

export function renderVertexPopover(store: EditorStore, dom: DomElements): void {
  const root = dom.vertexPop;
  root.replaceChildren();

  const heading = document.createElement('h3');
  heading.textContent = '頂点 · 対応位置の指定';
  root.append(heading);

  const vertices = store.state.vertices.filter(
    (v) => v.group === store.state.active || store.state.active == null,
  );
  for (const v of vertices) {
    const row = document.createElement('div');
    row.className = 'fm-listrow';
    row.setAttribute('aria-selected', String(v.id === store.state.selected));

    const selectBtn = document.createElement('button');
    selectBtn.textContent = `V${v.id}　${v.xyz ? '3D推定済' : '未確定'} · ${
      Object.keys(v.obs).length
    } 手動指定`;
    selectBtn.onclick = () => {
      store.selectVertex(v.id, false);
      root.hidden = true;
      dom.vertexBtn.setAttribute('aria-expanded', 'false');
    };

    const hideBtn = document.createElement('button');
    hideBtn.textContent = v.hidden[store.state.index] ? '表示' : '隠す';
    hideBtn.onclick = () => {
      store.checkpoint();
      v.hidden[store.state.index] = !v.hidden[store.state.index];
      store.scheduleSolve();
      store.refresh();
    };

    row.append(selectBtn, hideBtn);
    root.append(row);
  }

  if (!store.state.vertices.length) {
    const empty = document.createElement('div');
    empty.className = 'fm-meta';
    empty.textContent = 'フレームをクリックして頂点を追加';
    root.append(empty);
  }
}

export function syncUiFromState(
  store: EditorStore,
  dom: DomElements,
  isViewport3DReady: boolean,
  onOpenRename: (group: MeshGroup) => void,
): void {
  if (!store.isActiveFrameGuide2()) store.frameGuide2 = null;

  const s = store.state;
  const vState = store.view;
  const frame = store.getCurrentFrame();
  const selectedVertex = store.getVertex(s.selected);
  const editIndices = store.getEditIndices();
  const registeredCount = editIndices.filter((i) => store.getFrameAngle(s.frames[i]) != null).length;
  const resolvedCount = s.vertices.filter((v) => v.xyz !== null).length;
  const lockedCount = editIndices.filter(
    (i) => s.frames[i].locked && store.getFrameAngle(s.frames[i]) != null,
  ).length;
  const optics = store.getOptics();
  const camHeight = computeCameraHeight(optics);

  dom.empty.hidden = !!frame;
  dom.imageToolsToggle.hidden = !frame;
  dom.imageToolsToggle.setAttribute('aria-pressed', String(vState.imageToolsOpen));
  dom.imageTools.hidden = !frame || !vState.imageToolsOpen;
  dom.leftInfo.hidden = !frame;

  const editNum = store.getEditNumber(s.index);
  dom.cameraFrame.textContent = frame ? `フレーム ${editNum} / ${editIndices.length}` : '未選択';
  dom.camLabel.hidden = !frame;
  dom.frameLabel.textContent = frame ? `${editNum} / ${editIndices.length}` : '—';
  dom.timeText.textContent = frame
    ? `${editNum} / ${editIndices.length}　${frame.time == null ? '' : `${frame.time.toFixed(2)} s`}`
    : 'フレームなし';

  dom.camLabel.textContent = frame
    ? frame.angle == null
      ? 'カメラ未登録'
      : `${(frame.angle / DEG_TO_RAD).toFixed(1)}°${frame.locked ? ' · 確定' : ' · 未確定'}${
          frame.error == null ? '' : ` · ${((frame.error * frame.img.naturalHeight) / 2).toFixed(1)} px`
        }`
    : '';
  dom.camLabel.dataset.state = frame?.angle == null ? 'warn' : 'ok';

  dom.selectionHint.hidden = true;
  dom.selectionHint.textContent = selectedVertex
    ? `V${selectedVertex.id} · ${
        selectedVertex.obs[s.index]
          ? '手動観測'
          : selectedVertex.auto[s.index]
            ? '自動追跡'
            : 'このフレームの対応位置をクリック'
      }${selectedVertex.xyz ? '' : ' · 奥行き未確定'}`
    : '';

  dom.solveSummary.textContent = `カメラ ${registeredCount}/${editIndices.length} · 確定 ${lockedCount}/${editIndices.length}`;
  dom.solveSummary.classList.toggle(
    'fm-camera-confirmed',
    !!editIndices.length && lockedCount === editIndices.length,
  );
  dom.meshStat.textContent = `${s.vertices.length} 頂点 · ${s.edges.length} 辺 · ${s.faces.length} 面`;
  dom.unknownStat.hidden = !s.frames.length;
  dom.unknownStat.textContent = `未登録カメラ ${editIndices.length - registeredCount} · 未確定頂点 ${
    s.vertices.length - resolvedCount
  }`;
  dom.featureStat.textContent = s.features.length
    ? `${s.features.length} 特徴軌跡${s.loop ? ' · 周回接続' : ''}`
    : '特徴追跡なし';

  dom.errorText.textContent =
    selectedVertex && selectedVertex.error != null
      ? `再投影誤差 ${((selectedVertex.error * (frame?.img.naturalHeight || 1000)) / 2).toFixed(1)} px`
      : '';

  dom.lock.disabled = !frame || frame.angle == null || s.index === 0 || store.busy;
  dom.lock.textContent =
    s.index === 0 && frame ? '正面固定' : frame?.locked ? '確定解除' : 'カメラを確定';
  dom.lock.setAttribute('aria-pressed', String(!!frame?.locked));

  const currentAngle = store.getFrameAngle(frame);
  dom.cameraAngle.disabled = !frame || s.index === 0 || frame.locked || store.busy;
  dom.cameraAngle.value =
    currentAngle == null
      ? ''
      : String((Math.round(((((currentAngle / DEG_TO_RAD) % 360) + 360) % 360) * 10) / 10) % 360);

  dom.referenceProjection.textContent = s.perspective ? '透視投影' : '平行投影';
  dom.cameraSettingsToggle.disabled = !frame || store.busy;
  dom.cameraSettingsToggle.setAttribute('aria-expanded', String(vState.cameraSettingsOpen));
  dom.cameraSettings.hidden = !frame || !vState.cameraSettingsOpen;
  dom.cameraSettingsToggle.textContent = `共通カメラ設定 ${vState.cameraSettingsOpen ? '▴' : '▾'}`;
  dom.cameraOpticsInfo.textContent =
    `原点からの高さ ${camHeight.toFixed(2)} · ` +
    (s.perspective
      ? `水平軌道半径 ${(1 / s.perspective).toFixed(2)} · 仰俯角 ${(
          -Math.atan(s.perspective * (camHeight - s.imageOffset)) / DEG_TO_RAD
        ).toFixed(1)}°`
      : '平行投影');

  const opticsBindings: [HTMLInputElement, OpticsKey][] = [
    [dom.imageOffsetRange, 'imageOffset'],
    [dom.imageOffsetY, 'imageOffset'],
    [dom.cameraHeightRange, 'cameraImageY'],
    [dom.cameraHeight, 'cameraImageY'],
    [dom.perspectiveRange, 'perspective'],
    [dom.perspectiveAmount, 'perspective'],
  ];
  for (const [input, key] of opticsBindings) {
    if (document.activeElement !== input) input.value = String(s[key]);
    input.disabled = store.busy;
  }

  dom.undo.disabled = !store.history.length || store.busy;
  dom.redo.disabled = !store.future.length || store.busy;

  store.pruneInvalidBatch();
  const batchCount = store.getBatchSize();
  const countText = batchCount
    ? (Object.entries(store.batch) as [SelectionKind, Set<string>][])
        .filter(([, set]) => set.size > 0)
        .map(([kind, set]) => `${set.size} ${SELECTION_LABELS[kind]}`)
        .join(' · ') + ' 選択中'
    : selectedVertex
      ? `V${selectedVertex.id}${
          selectedVertex.group === s.active
            ? ' 選択中'
            : ` · ${store.getGroup(selectedVertex.group)?.name || ''}（参照）`
        }`
      : '未選択';

  const canRemove = !store.busy && (batchCount > 0 || store.isVertexEditable(selectedVertex));
  dom.remove.disabled = dom.remove2.disabled = !canRemove;
  dom.unlink.disabled = dom.unlink2.disabled =
    s.previous == null || !store.isVertexEditable(selectedVertex) || store.busy;

  const boxControls: [HTMLButtonElement, HTMLSelectElement, 'c2' | 'c3'][] = [
    [dom.boxSelect2, dom.boxTarget2, 'c2'],
    [dom.boxSelect, dom.boxTarget, 'c3'],
  ];
  for (const [button, select, viewportId] of boxControls) {
    button.disabled = store.busy || !frame;
    button.setAttribute('aria-pressed', String(store.boxArmed === viewportId));
    select.disabled = store.busy || !frame;
  }

  const target3 = dom.boxTarget.value;
  dom.selectionCount.textContent =
    store.boxArmed === 'c3'
      ? '3Dビューをドラッグして選択'
      : batchCount || selectedVertex
        ? countText
        : target3 === 'vertex'
          ? '頂点をクリックして選択・辺接続'
          : `${target3 === 'edge' ? '辺' : '面'}をクリックして選択`;
  dom.clearBatch.hidden = !batchCount && !selectedVertex && store.boxArmed !== 'c3';

  dom.flipFaces.disabled = store.busy || !store.batch.face.size;
  dom.focus3.disabled = store.busy || !isViewport3DReady || !store.getSelectedPoints3D().length;

  dom.solve.disabled = !s.frames.some((f, i) => i > 0 && !f.locked) || store.busy;
  dom.groupBtn.disabled = store.busy;
  dom.vertexBtn.disabled = store.busy;
  dom.flip.disabled = store.busy || !s.frames.length || s.frames.some((f, i) => i > 0 && f.locked);
  dom.flip.title = dom.flip.disabled
    ? '回転方向を反転するには確定済みのカメラを解除してください'
    : '回転方向の鏡像を反転';
  dom.track.disabled = s.frames.length < 2 || store.busy;

  dom.importBtn.disabled = store.busy || !!frame;
  dom.importBtn.textContent = frame ? '素材読み込み済み' : '素材を開く';
  dom.importBtn.title = frame ? '素材は1プロジェクトにつき1回だけ読み込めます' : '';
  dom.emptyImport.disabled = store.busy || !!frame;
  dom.files.disabled = store.busy || !!frame;

  const isMatching = !!selectedVertex && store.pendingMatch === selectedVertex.id;
  const target2 = dom.boxTarget2.value;
  dom.guideText.textContent = store.busy
    ? '処理中…'
    : !frame
      ? '素材を開いて開始'
      : isMatching
        ? `V${selectedVertex.id} の位置を画像上でクリック（右クリックで取消）`
        : store.boxArmed === 'c2'
          ? '2Dビューをドラッグして選択'
          : batchCount
            ? countText
            : target2 !== 'vertex'
              ? `${selectedVertex ? `${countText} · ` : ''}画像上の${
                  target2 === 'edge' ? '辺' : '面'
                }をクリック`
              : selectedVertex
                ? `V${selectedVertex.id} 選択中 · 別の頂点で辺接続／空白で新規追加`
                : '画像上をクリックして頂点を追加';

  dom.matchBtn.hidden = !selectedVertex || !frame;
  dom.matchBtn.disabled = store.busy || !store.isVertexEditable(selectedVertex);
  dom.matchBtn.textContent = isMatching
    ? '指定を取消'
    : `V${selectedVertex?.id ?? ''} の対応位置を指定`;
  dom.matchBtn.dataset.pending = String(isMatching);
  dom.clearSelection.hidden = !selectedVertex && !batchCount && store.boxArmed !== 'c2';

  dom.openProject.disabled = store.busy;
  dom.projectFile.disabled = store.busy;
  dom.save.disabled = store.busy || !store.projectId;
  dom.sourceName.textContent = store.projectName
    ? store.projectName + (s.source ? ` · ${s.source}` : '')
    : s.source || '無題';

  dom.obj.disabled = store.busy || !resolvedCount;
  dom.glb.disabled = store.busy || !resolvedCount;
  dom.groupBtn.textContent = `${store.getGroup(s.active)?.name || 'グループ'} ▾`;

  updateTimelineStrip(store, dom);
  dom.groupBtn.setAttribute('aria-expanded', String(!dom.groupPop.hidden));
  dom.vertexBtn.setAttribute('aria-expanded', String(!dom.vertexPop.hidden));
  if (!dom.groupPop.hidden) renderGroupPopover(store, dom, onOpenRename);
  if (!dom.vertexPop.hidden) renderVertexPopover(store, dom);
}
