import type { ThemeColors } from '../types/ui';

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing required DOM element: #${id}`);
  return el as T;
}

export interface DomElements {
  // Header
  importBtn: HTMLButtonElement;
  openProject: HTMLButtonElement;
  save: HTMLButtonElement;
  autosaveStatus: HTMLSpanElement;
  undo: HTMLButtonElement;
  redo: HTMLButtonElement;
  sourceName: HTMLSpanElement;
  theme: HTMLButtonElement;
  obj: HTMLButtonElement;
  glb: HTMLButtonElement;

  // Workspace
  work: HTMLElement;
  split: HTMLDivElement;

  // Left (2D) pane
  frameLabel: HTMLSpanElement;
  referenceProjection: HTMLSpanElement;
  overlayBtn: HTMLButtonElement;
  gridBtn: HTMLButtonElement;
  xrayBtn: HTMLButtonElement;
  reset2: HTMLButtonElement;
  boxTarget2: HTMLSelectElement;
  boxSelect2: HTMLButtonElement;
  remove2: HTMLButtonElement;
  unlink2: HTMLButtonElement;
  clearSelection: HTMLButtonElement;
  guideText: HTMLSpanElement;
  matchBtn: HTMLButtonElement;
  c2: HTMLCanvasElement;
  empty: HTMLDivElement;
  emptyImport: HTMLButtonElement;
  leftInfo: HTMLDivElement;
  selectionHint: HTMLSpanElement;
  imageToolsToggle: HTMLButtonElement;
  imageTools: HTMLDivElement;
  imageOffsetRange: HTMLInputElement;
  imageOffsetY: HTMLInputElement;
  imageReset: HTMLButtonElement;

  // Right (3D) pane
  projection: HTMLSelectElement;
  renderMode: HTMLSelectElement;
  wire: HTMLButtonElement;
  normalArrows: HTMLButtonElement;
  xray3Btn: HTMLButtonElement;
  reset3: HTMLButtonElement;
  boxTarget: HTMLSelectElement;
  boxSelect: HTMLButtonElement;
  remove: HTMLButtonElement;
  unlink: HTMLButtonElement;
  flipFaces: HTMLButtonElement;
  groupBtn: HTMLButtonElement;
  groupPop: HTMLDivElement;
  vertexBtn: HTMLButtonElement;
  vertexPop: HTMLDivElement;
  selectionCount: HTMLSpanElement;
  focus3: HTMLButtonElement;
  clearBatch: HTMLButtonElement;
  gl3: HTMLCanvasElement;
  c3: HTMLCanvasElement;
  vertexContext3: HTMLDivElement;
  refTitle3: HTMLHeadingElement;
  refDest3: HTMLParagraphElement;
  copyRef3: HTMLButtonElement;
  copyMirror3: HTMLButtonElement;
  clearRef3: HTMLButtonElement;
  camLabel: HTMLSpanElement;
  cameraFrame: HTMLSpanElement;
  cameraAngle: HTMLInputElement;
  lock: HTMLButtonElement;
  cameraSettingsToggle: HTMLButtonElement;
  cameraSettings: HTMLDivElement;
  cameraHeightRange: HTMLInputElement;
  cameraHeight: HTMLInputElement;
  perspectiveRange: HTMLInputElement;
  perspectiveAmount: HTMLInputElement;
  cameraOpticsInfo: HTMLDivElement;
  meshStat: HTMLSpanElement;
  unknownStat: HTMLSpanElement;

  // Timeline & footer
  timeText: HTMLSpanElement;
  solve: HTMLButtonElement;
  track: HTMLButtonElement;
  flip: HTMLButtonElement;
  solveSummary: HTMLSpanElement;
  featureStat: HTMLSpanElement;
  strip: HTMLDivElement;
  status: HTMLSpanElement;
  errorText: HTMLSpanElement;

  // File inputs & feedback
  files: HTMLInputElement;
  projectFile: HTMLInputElement;
  progress: HTMLDivElement;
  toast: HTMLDivElement;

  // Dialogs
  projectDialog: HTMLDialogElement;
  closeProjects: HTMLButtonElement;
  newProjectForm: HTMLFormElement;
  newProjectName: HTMLInputElement;
  projectCount: HTMLSpanElement;
  projectList: HTMLDivElement;
  importProject: HTMLButtonElement;
  exportProject: HTMLButtonElement;
  projectStorageStatus: HTMLSpanElement;
  importDialog: HTMLDialogElement;
  importForm: HTMLFormElement;
  importFilename: HTMLDivElement;
  cancelImport: HTMLButtonElement;
  startImport: HTMLButtonElement;
  renameDialog: HTMLDialogElement;
  renameForm: HTMLFormElement;
  meshName: HTMLInputElement;
  cancelRename: HTMLButtonElement;
  applyRename: HTMLButtonElement;
}

export function queryDomElements(): DomElements {
  return {
    importBtn: requireEl('importBtn'),
    openProject: requireEl('openProject'),
    save: requireEl('save'),
    autosaveStatus: requireEl('autosaveStatus'),
    undo: requireEl('undo'),
    redo: requireEl('redo'),
    sourceName: requireEl('sourceName'),
    theme: requireEl('theme'),
    obj: requireEl('obj'),
    glb: requireEl('glb'),

    work: requireEl('work'),
    split: requireEl('split'),

    frameLabel: requireEl('frameLabel'),
    referenceProjection: requireEl('referenceProjection'),
    overlayBtn: requireEl('overlayBtn'),
    gridBtn: requireEl('gridBtn'),
    xrayBtn: requireEl('xrayBtn'),
    reset2: requireEl('reset2'),
    boxTarget2: requireEl('boxTarget2'),
    boxSelect2: requireEl('boxSelect2'),
    remove2: requireEl('remove2'),
    unlink2: requireEl('unlink2'),
    clearSelection: requireEl('clearSelection'),
    guideText: requireEl('guideText'),
    matchBtn: requireEl('matchBtn'),
    c2: requireEl('c2'),
    empty: requireEl('empty'),
    emptyImport: requireEl('emptyImport'),
    leftInfo: requireEl('leftInfo'),
    selectionHint: requireEl('selectionHint'),
    imageToolsToggle: requireEl('imageToolsToggle'),
    imageTools: requireEl('imageTools'),
    imageOffsetRange: requireEl('imageOffsetRange'),
    imageOffsetY: requireEl('imageOffsetY'),
    imageReset: requireEl('imageReset'),

    projection: requireEl('projection'),
    renderMode: requireEl('renderMode'),
    wire: requireEl('wire'),
    normalArrows: requireEl('normalArrows'),
    xray3Btn: requireEl('xray3Btn'),
    reset3: requireEl('reset3'),
    boxTarget: requireEl('boxTarget'),
    boxSelect: requireEl('boxSelect'),
    remove: requireEl('remove'),
    unlink: requireEl('unlink'),
    flipFaces: requireEl('flipFaces'),
    groupBtn: requireEl('groupBtn'),
    groupPop: requireEl('groupPop'),
    vertexBtn: requireEl('vertexBtn'),
    vertexPop: requireEl('vertexPop'),
    selectionCount: requireEl('selectionCount'),
    focus3: requireEl('focus3'),
    clearBatch: requireEl('clearBatch'),
    gl3: requireEl('gl3'),
    c3: requireEl('c3'),
    vertexContext3: requireEl('vertexContext3'),
    refTitle3: requireEl('refTitle3'),
    refDest3: requireEl('refDest3'),
    copyRef3: requireEl('copyRef3'),
    copyMirror3: requireEl('copyMirror3'),
    clearRef3: requireEl('clearRef3'),
    camLabel: requireEl('camLabel'),
    cameraFrame: requireEl('cameraFrame'),
    cameraAngle: requireEl('cameraAngle'),
    lock: requireEl('lock'),
    cameraSettingsToggle: requireEl('cameraSettingsToggle'),
    cameraSettings: requireEl('cameraSettings'),
    cameraHeightRange: requireEl('cameraHeightRange'),
    cameraHeight: requireEl('cameraHeight'),
    perspectiveRange: requireEl('perspectiveRange'),
    perspectiveAmount: requireEl('perspectiveAmount'),
    cameraOpticsInfo: requireEl('cameraOpticsInfo'),
    meshStat: requireEl('meshStat'),
    unknownStat: requireEl('unknownStat'),

    timeText: requireEl('timeText'),
    solve: requireEl('solve'),
    track: requireEl('track'),
    flip: requireEl('flip'),
    solveSummary: requireEl('solveSummary'),
    featureStat: requireEl('featureStat'),
    strip: requireEl('strip'),
    status: requireEl('status'),
    errorText: requireEl('errorText'),

    files: requireEl('files'),
    projectFile: requireEl('projectFile'),
    progress: requireEl('progress'),
    toast: requireEl('toast'),

    projectDialog: requireEl('projectDialog'),
    closeProjects: requireEl('closeProjects'),
    newProjectForm: requireEl('newProjectForm'),
    newProjectName: requireEl('newProjectName'),
    projectCount: requireEl('projectCount'),
    projectList: requireEl('projectList'),
    importProject: requireEl('importProject'),
    exportProject: requireEl('exportProject'),
    projectStorageStatus: requireEl('projectStorageStatus'),
    importDialog: requireEl('importDialog'),
    importForm: requireEl('importForm'),
    importFilename: requireEl('importFilename'),
    cancelImport: requireEl('cancelImport'),
    startImport: requireEl('startImport'),
    renameDialog: requireEl('renameDialog'),
    renameForm: requireEl('renameForm'),
    meshName: requireEl('meshName'),
    cancelRename: requireEl('cancelRename'),
    applyRename: requireEl('applyRename'),
  };
}

const THEME_COLOR_KEYS: (keyof ThemeColors)[] = [
  'fg',
  'sub',
  'muted',
  'dim',
  'line',
  'blue',
  'green',
  'amber',
  'red',
  'view',
  'surface',
  'ref-face',
  'ref-edge',
];

export function readThemeColors(): ThemeColors {
  const styles = getComputedStyle(document.documentElement);
  const result = {} as ThemeColors;
  for (const key of THEME_COLOR_KEYS) {
    result[key] = styles.getPropertyValue('--' + key).trim();
  }
  return result;
}

export interface FeedbackController {
  notify(message: string): void;
  setProgress(message: string, ratio: number | null): void;
}

export function createFeedbackController(dom: DomElements): FeedbackController {
  let toastTimer: ReturnType<typeof setTimeout> | undefined;

  return {
    notify(message: string): void {
      dom.toast.textContent = message;
      dom.toast.dataset.show = 'true';
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        dom.toast.dataset.show = 'false';
      }, 2200);
    },

    setProgress(message: string, ratio: number | null): void {
      dom.status.textContent = message;
      dom.progress.hidden = ratio == null;
      if (ratio != null) {
        const bar = dom.progress.firstElementChild as HTMLElement | null;
        if (bar) bar.style.width = `${ratio * 100}%`;
      }
    },
  };
}
