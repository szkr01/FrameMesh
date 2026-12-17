import { clamp, DEG_TO_RAD, isFiniteNumber } from '../core/math';
import { buildGlbBinary, buildObjText, collectExportableMesh } from '../core/meshExport';
import { trackFeaturesAcrossFrames, trackVertexAcrossFrames } from '../core/opticalFlow';
import type { Viewport3D } from '../render/viewport3d';
import type { DomElements, FeedbackController } from '../state/dom';
import type { EditorStore } from '../state/store';
import { loadMediaFiles, triggerDownload } from '../storage/mediaImport';
import type { OpticsKey } from '../types/domain';
import type { ProjectionMode, RenderMode } from '../types/ui';
import { bindDialogs, chooseMediaFiles } from './dialogs';
import type { ProjectManager } from './projectManager';
import { bindVertexContextMenu, closeVertexContextMenu } from './vertexContextMenu';

function bindOpticsPair(
  store: EditorStore,
  rangeInput: HTMLInputElement,
  numberInput: HTMLInputElement,
  key: OpticsKey,
  min: number,
  max: number,
): void {
  let before: string | null = null;

  const begin = (): void => {
    if (before === null) before = store.snapshot();
  };

  const commit = (): void => {
    if (before !== null && before !== store.snapshot()) {
      store.updateOpticsErrors();
      store.pushHistoryEntry(before);
    }
    before = null;
    store.refresh();
  };

  rangeInput.oninput = () => {
    begin();
    store.changeOptics(key, rangeInput.valueAsNumber);
    numberInput.value = String(store.state[key]);
  };
  rangeInput.onchange = commit;
  rangeInput.onblur = commit;

  numberInput.onchange = () => {
    begin();
    store.changeOptics(key, clamp(numberInput.valueAsNumber, min, max));
    numberInput.value = String(store.state[key]);
    rangeInput.value = String(store.state[key]);
    commit();
  };
  numberInput.onkeydown = (e) => {
    if (e.key === 'Enter') numberInput.blur();
  };
}

export function bindAppControls(
  store: EditorStore,
  dom: DomElements,
  feedback: FeedbackController,
  viewport3d: Viewport3D,
  projectManager: ProjectManager,
): void {
  const runFeatureTracking = async (): Promise<void> => {
    if (store.busy || store.state.frames.length < 2) return;
    store.busy = true;
    store.refresh();
    store.state.features = [];

    try {
      const { features, loop } = await trackFeaturesAcrossFrames(
        store.state.frames,
        store.state.perspective,
        (msg, ratio) => feedback.setProgress(msg, ratio),
      );
      store.state.features = features;
      store.state.loop = loop;
      for (const v of store.state.vertices) {
        trackVertexAcrossFrames(v, store.state.frames, store.state.perspective);
      }
      store.solveCameras();
      feedback.setProgress(`特徴追跡完了：${store.state.features.length} 軌跡`, null);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      feedback.setProgress(`特徴追跡に失敗：${message}`, null);
      console.error(err);
    } finally {
      store.busy = false;
      store.refresh();
    }
  };

  const importMedia = async (files: File[], count = 8): Promise<void> => {
    if (store.busy || store.state.frames.length || !files.length) return;
    store.busy = true;
    store.refresh();

    try {
      const { frames, sourceName } = await loadMediaFiles(files, count, (msg, ratio) =>
        feedback.setProgress(msg, ratio),
      );
      store.resetData(frames, sourceName);
      feedback.setProgress('素材読み込み完了', null);
      store.busy = false;
      store.refresh();
      if (frames.length >= 3) await runFeatureTracking();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      feedback.setProgress(`読み込み失敗：${message}`, null);
      feedback.notify(message);
      console.error(err);
    } finally {
      store.busy = false;
      store.refresh();
      dom.files.value = '';
    }
  };

  bindDialogs(store, dom, feedback, importMedia);
  bindVertexContextMenu(store, dom);
  projectManager.bind();

  // Split pane resizer
  dom.split.addEventListener('pointerdown', (e) => {
    dom.split.setPointerCapture(e.pointerId);
    dom.split.onpointermove = (moveEvent) => {
      const rect = dom.work.getBoundingClientRect();
      const ratio = clamp((moveEvent.clientX - rect.left) / rect.width, 0.23, 0.77);
      dom.work.style.gridTemplateColumns = `minmax(0,${ratio}fr) 5px minmax(0,${1 - ratio}fr)`;
      store.requestDraw();
    };
    dom.split.onpointerup = dom.split.onpointercancel = () => {
      dom.split.onpointermove = null;
    };
  });

  // Box selection toggles & targets
  const boxBindings: [HTMLButtonElement, HTMLSelectElement, 'c2' | 'c3'][] = [
    [dom.boxSelect2, dom.boxTarget2, 'c2'],
    [dom.boxSelect, dom.boxTarget, 'c3'],
  ];
  for (const [button, select, viewportId] of boxBindings) {
    button.onclick = () => {
      store.boxArmed = store.boxArmed === viewportId ? null : viewportId;
      store.pendingMatch = null;
      store.refresh();
    };
    select.onchange = () => {
      if (viewportId === 'c2') store.pendingMatch = null;
      store.refresh();
    };
  }

  // Export OBJ & GLB
  dom.obj.onclick = () => {
    const mesh = collectExportableMesh(
      store.state.groups,
      store.state.vertices,
      store.state.edges,
      store.state.faces,
    );
    const content = buildObjText(mesh);
    triggerDownload('FrameMesh.obj', content, 'text/plain');
    feedback.notify(
      `${mesh.vertices.length} 頂点を出力 · 未確定 ${
        mesh.totalVertexCount - mesh.vertices.length
      } 点を除外`,
    );
  };

  dom.glb.onclick = () => {
    const mesh = collectExportableMesh(
      store.state.groups,
      store.state.vertices,
      store.state.edges,
      store.state.faces,
    );
    const binary = buildGlbBinary(mesh);
    triggerDownload('FrameMesh.glb', binary, 'model/gltf-binary');
    feedback.notify(
      `${mesh.vertices.length} 頂点を出力 · 未確定 ${
        mesh.totalVertexCount - mesh.vertices.length
      } 点を除外`,
    );
  };

  // Editing & history actions
  dom.undo.onclick = () => store.undo();
  dom.redo.onclick = () => store.redo();
  dom.remove.onclick = dom.remove2.onclick = () => store.removeSelected();
  dom.unlink.onclick = dom.unlink2.onclick = () => store.unlink();
  dom.clearSelection.onclick = dom.clearBatch.onclick = () => store.deselect();
  dom.flipFaces.onclick = () => store.flipSelectedFaces();

  dom.matchBtn.onclick = () => {
    const selected = store.getVertex(store.state.selected);
    if (!store.isVertexEditable(selected)) return;
    store.pendingMatch = store.pendingMatch === selected.id ? null : selected.id;
    if (store.pendingMatch != null) {
      dom.boxTarget2.value = 'vertex';
      store.boxArmed = null;
    }
    store.refresh();
  };

  dom.theme.onclick = () => {
    document.documentElement.dataset.theme =
      document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    store.requestDraw();
  };

  // Camera solver & calibration controls
  dom.solve.onclick = () => {
    if (!store.busy && store.state.frames.some((f, i) => i > 0 && !f.locked)) {
      store.clearScheduledSolve();
      store.checkpoint();
      store.solveCameras();
      feedback.setProgress('カメラ推定を更新しました', null);
    }
  };

  dom.track.onclick = () => {
    void runFeatureTracking();
  };

  dom.cameraAngle.onchange = () => {
    const frame = store.getCurrentFrame();
    const angleDeg = dom.cameraAngle.valueAsNumber;
    if (
      store.busy ||
      !frame ||
      store.state.index === 0 ||
      frame.locked ||
      !isFiniteNumber(angleDeg)
    ) {
      store.refresh();
      return;
    }
    store.clearScheduledSolve();
    store.checkpoint();
    store.setCameraAngle(store.state.index, angleDeg * DEG_TO_RAD);
    store.refresh();
  };

  dom.cameraAngle.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLInputElement).blur();
    }
  };

  dom.lock.onclick = () => {
    const frame = store.getCurrentFrame();
    if (store.busy || !frame || !isFiniteNumber(frame.angle) || store.state.index === 0) return;
    store.clearScheduledSolve();
    store.checkpoint();
    frame.locked = !frame.locked;
    store.refresh();
  };

  dom.flip.onclick = () => store.flipRotationDirection();

  // Viewport display controls
  dom.projection.onchange = () => {
    store.view.projection = dom.projection.value as ProjectionMode;
    viewport3d.switchProjection();
    store.requestDraw();
  };

  dom.renderMode.onchange = () => {
    const mode = dom.renderMode.value as RenderMode;
    store.view.renderMode = mode;
    store.view.wire = mode === 'solid';
    dom.wire.disabled = mode === 'wire';
    dom.wire.setAttribute('aria-pressed', String(store.view.wire || mode === 'wire'));
    store.requestDraw();
  };

  const viewToggles: [
    HTMLButtonElement,
    'overlay' | 'grid' | 'xray' | 'xray3' | 'wire' | 'normalArrows',
  ][] = [
    [dom.overlayBtn, 'overlay'],
    [dom.gridBtn, 'grid'],
    [dom.xrayBtn, 'xray'],
    [dom.xray3Btn, 'xray3'],
    [dom.wire, 'wire'],
    [dom.normalArrows, 'normalArrows'],
  ];
  for (const [button, key] of viewToggles) {
    button.onclick = () => {
      store.view[key] = !store.view[key];
      button.setAttribute('aria-pressed', String(store.view[key]));
      store.requestDraw();
    };
  }

  dom.reset2.onclick = () => {
    store.view.zoom2 = 1;
    store.view.pan2 = [0, 0];
    store.requestDraw();
  };
  dom.reset3.onclick = () => viewport3d.resetView();
  dom.focus3.onclick = () => viewport3d.focusSelection();

  // Floating panels & optics sliders
  dom.imageToolsToggle.onclick = () => {
    store.view.imageToolsOpen = !store.view.imageToolsOpen;
    store.refresh();
  };
  dom.cameraSettingsToggle.onclick = () => {
    store.view.cameraSettingsOpen = !store.view.cameraSettingsOpen;
    store.refresh();
  };

  bindOpticsPair(store, dom.imageOffsetRange, dom.imageOffsetY, 'imageOffset', -1.2, 1.2);
  bindOpticsPair(store, dom.cameraHeightRange, dom.cameraHeight, 'cameraImageY', -1, 1);
  bindOpticsPair(store, dom.perspectiveRange, dom.perspectiveAmount, 'perspective', 0, 0.35);

  dom.imageReset.onclick = () => {
    if (store.state.imageOffset === 0) return;
    store.checkpoint();
    store.changeOptics('imageOffset', 0);
    store.updateOpticsErrors();
    store.refresh();
  };

  // Group & vertex popovers
  const popovers: [HTMLButtonElement, HTMLDivElement, HTMLDivElement][] = [
    [dom.groupBtn, dom.groupPop, dom.vertexPop],
    [dom.vertexBtn, dom.vertexPop, dom.groupPop],
  ];
  for (const [button, pop, other] of popovers) {
    button.onclick = () => {
      pop.hidden = !pop.hidden;
      other.hidden = true;
      store.refresh();
    };
  }

  document.addEventListener('pointerdown', (e) => {
    const target = e.target as Node | null;
    if (
      !dom.renameDialog.open &&
      !dom.groupPop.contains(target) &&
      !dom.groupBtn.contains(target)
    ) {
      dom.groupPop.hidden = true;
      dom.groupBtn.setAttribute('aria-expanded', 'false');
    }
    if (!dom.vertexPop.contains(target) && !dom.vertexBtn.contains(target)) {
      dom.vertexPop.hidden = true;
      dom.vertexBtn.setAttribute('aria-expanded', 'false');
    }
    if (
      store.view.imageToolsOpen &&
      !dom.imageTools.contains(target) &&
      !dom.imageToolsToggle.contains(target)
    ) {
      dom.imageToolsToggle.setAttribute('aria-pressed', 'false');
      store.view.imageToolsOpen = false;
      store.refresh();
    }
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement | null;
    if (
      target?.matches('input,textarea,select') ||
      store.busy ||
      dom.importDialog.open ||
      dom.renameDialog.open ||
      dom.projectDialog.open
    ) {
      return;
    }

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      store.stepFrame(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      store.stepFrame(1);
    } else if (e.key === 'Escape') {
      if (!dom.vertexContext3.hidden) {
        closeVertexContextMenu(dom);
      } else {
        store.ref3 = null;
        store.deselect();
      }
    } else if (e.key === 'Delete') {
      store.removeSelected();
    } else if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      viewport3d.focusSelection();
    } else if (e.ctrlKey && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) store.redo();
      else store.undo();
    } else if (e.ctrlKey && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      store.redo();
    }
  });

  // Drag & drop import
  document.addEventListener('dragstart', (e) => {
    if (e.target instanceof HTMLImageElement) e.preventDefault();
  });

  window.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = store.busy || store.pendingFiles ? 'none' : 'copy';
    }
  });

  window.addEventListener('drop', (e) => {
    e.preventDefault();
    if (store.busy || store.pendingFiles || (!store.projectId && !dom.projectDialog.open)) return;
    if (e.dataTransfer?.files.length) {
      const firstFile = e.dataTransfer.files[0];
      if (/\.(framemesh|json)$/i.test(firstFile.name)) {
        void projectManager.loadProjectFile(firstFile);
      } else if (!store.state.frames.length && store.projectId) {
        chooseMediaFiles(store, dom, e.dataTransfer.files, importMedia);
      }
    }
  });

  new ResizeObserver(() => store.requestDraw()).observe(dom.work);
}
