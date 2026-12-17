import type { DomElements, FeedbackController } from '../state/dom';
import type { EditorStore } from '../state/store';
import { isVideoFile } from '../storage/mediaImport';
import type { MeshGroup } from '../types/domain';

export function openRenameDialog(dom: DomElements, group: MeshGroup): void {
  dom.renameDialog.dataset.groupId = String(group.id);
  dom.meshName.value = group.name;
  dom.applyRename.disabled = false;
  dom.renameDialog.showModal();
  dom.meshName.focus();
  dom.meshName.select();
}

export function chooseMediaFiles(
  store: EditorStore,
  dom: DomElements,
  files: FileList | File[] | null,
  onImportMedia: (files: File[], count?: number) => Promise<void>,
): void {
  if (store.busy || store.state.frames.length || store.pendingFiles || !files?.length) return;
  const arr = Array.from(files);
  const video = arr.find(isVideoFile);
  if (!video) {
    void onImportMedia(arr);
    return;
  }
  store.pendingFiles = arr;
  dom.importFilename.textContent = video.name;
  dom.importDialog.showModal();
}

export function bindDialogs(
  store: EditorStore,
  dom: DomElements,
  feedback: FeedbackController,
  onImportMedia: (files: File[], count?: number) => Promise<void>,
): void {
  dom.cancelRename.onclick = () => dom.renameDialog.close();
  dom.meshName.oninput = () => {
    dom.applyRename.disabled = !dom.meshName.value.trim();
  };
  dom.renameForm.onsubmit = (e) => {
    e.preventDefault();
    const targetGroup = store.getGroup(Number(dom.renameDialog.dataset.groupId));
    const nextName = dom.meshName.value.trim();
    if (!targetGroup || !nextName || store.busy) return;
    if (nextName !== targetGroup.name) {
      store.checkpoint();
      targetGroup.name = nextName;
      dom.renameDialog.close();
      store.refresh();
      feedback.notify('メッシュ名を変更しました');
    } else {
      dom.renameDialog.close();
    }
  };

  dom.importBtn.onclick = dom.emptyImport.onclick = () => {
    if (!store.busy && !store.state.frames.length) dom.files.click();
  };
  dom.files.onchange = (e) => {
    const input = e.target as HTMLInputElement;
    chooseMediaFiles(store, dom, input.files, onImportMedia);
  };

  dom.importForm.onchange = () => {
    const count = new FormData(dom.importForm).get('frameCount');
    dom.startImport.textContent = `${count} 枚で読み込む`;
  };
  dom.cancelImport.onclick = () => dom.importDialog.close();
  dom.importDialog.onclose = () => {
    store.pendingFiles = null;
    dom.files.value = '';
  };
  dom.importForm.onsubmit = (e) => {
    e.preventDefault();
    if (!store.pendingFiles) return;
    const files = store.pendingFiles;
    const count = Number(new FormData(dom.importForm).get('frameCount'));
    store.pendingFiles = null;
    dom.importDialog.close();
    void onImportMedia(files, count);
  };
}
