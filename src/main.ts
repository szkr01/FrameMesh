import './styles/main.css';

import { drawBoxSelectionOverlay } from './render/canvas2dUtils';
import { Viewport2D } from './render/viewport2d';
import { Viewport3D } from './render/viewport3d';
import { createFeedbackController, queryDomElements, readThemeColors } from './state/dom';
import { EditorStore } from './state/store';
import { bindAppControls } from './ui/bindings';
import { openRenameDialog } from './ui/dialogs';
import { ProjectManager } from './ui/projectManager';
import { syncUiFromState, updateTimelineStrip } from './ui/syncUi';
import { closeVertexContextMenu } from './ui/vertexContextMenu';
import { bindViewport2DInput } from './ui/viewport2dInput';
import { bindViewport3DInput } from './ui/viewport3dInput';

function bootstrap(): void {
  const dom = queryDomElements();
  const feedback = createFeedbackController(dom);

  let renderPending = false;
  let viewport2d: Viewport2D;
  let viewport3d: Viewport3D;
  let projectManager: ProjectManager;
  let input2d = {
    isDragging: () => false,
    isPanOrBoxDragging: () => false,
  };

  const drawAll = (): void => {
    renderPending = false;
    viewport2d.draw();
    viewport3d.draw();
    const boxDrag = store.activeBoxDrag;
    if (boxDrag?.box && boxDrag.moved) {
      const canvas = boxDrag.id === 'c2' ? dom.c2 : dom.c3;
      drawBoxSelectionOverlay(canvas, boxDrag.p, boxDrag.last, readThemeColors().blue);
    }
  };

  const requestDraw = (): void => {
    if (!renderPending) {
      renderPending = true;
      requestAnimationFrame(drawAll);
    }
  };

  const store = new EditorStore({
    onRefresh: () => {
      syncUiFromState(store, dom, viewport3d.isReady, (group) => openRenameDialog(dom, group));
      requestDraw();
      projectManager.queueSave();
    },
    onRequestDraw: requestDraw,
    onNotify: (message) => feedback.notify(message),
    onRebuildStrip: () => updateTimelineStrip(store, dom, true),
    onCloseVertexContext: () => closeVertexContextMenu(dom),
    onResetView3: () => viewport3d.resetView(),
    onScrollFrameIntoView: (frameIndex) => {
      dom.strip
        .querySelector(`[data-i="${frameIndex}"]`)
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    },
    getFaceCamera3D: () => viewport3d.getFaceCamera(),
  });

  viewport2d = new Viewport2D(
    store,
    dom,
    () => renderPending,
    () => input2d.isDragging(),
    () => input2d.isPanOrBoxDragging(),
  );

  viewport3d = new Viewport3D(store, dom, requestDraw, () => store.refresh());
  projectManager = new ProjectManager(store, dom, feedback);

  input2d = bindViewport2DInput(store, dom, viewport2d);
  bindViewport3DInput(store, dom, viewport3d);
  bindAppControls(store, dom, feedback, viewport3d, projectManager);

  store.refresh();
  void projectManager.openManager();
  viewport3d.init();
}

bootstrap();
