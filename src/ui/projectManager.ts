import { isFiniteNumber } from '../core/math';
import type { DomElements, FeedbackController } from '../state/dom';
import type { EditorStore } from '../state/store';
import { createFrameFromImage, loadImage, triggerDownload } from '../storage/mediaImport';
import {
  computeProjectSignature,
  generateProjectId,
  sanitizeProjectFilename,
  serializeProject,
  validateProjectFile,
} from '../storage/projectCodec';
import {
  deleteProjectRecord,
  listProjectMetas,
  readProjectRecord,
  saveProjectMeta,
  saveProjectRecord,
} from '../storage/projectDb';
import type { Frame, ProjectFileData, ProjectMeta } from '../types/domain';

export class ProjectManager {
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private saveChain: Promise<void> = Promise.resolve();
  private savedSignature = '';
  private exportedSignature = '';
  private saveFailed = false;

  constructor(
    private readonly store: EditorStore,
    private readonly dom: DomElements,
    private readonly feedback: FeedbackController,
  ) {}

  private setSaveStatus(text: string, isError = false): void {
    this.dom.autosaveStatus.textContent = text;
    this.dom.autosaveStatus.dataset.error = String(isError);
    this.dom.projectStorageStatus.textContent = text;
  }

  private getCurrentSignature(data = serializeProject(this.store.state)): string {
    return computeProjectSignature(this.store.projectName, data);
  }

  private setActiveProject(id: string, name: string): void {
    this.store.projectId = id;
    this.store.projectName = name;
    this.savedSignature = '';
    this.exportedSignature = '';
    this.saveFailed = false;
    this.store.refresh();
  }

  queueSave(): void {
    if (!this.store.projectId || this.store.busy) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      void this.persistProject();
    }, 800);
  }

  persistProject(force = false): Promise<void> {
    clearTimeout(this.saveTimer);
    if (!this.store.projectId || this.store.busy) return this.saveChain;

    const id = this.store.projectId;
    const name = this.store.projectName;
    const data = serializeProject(this.store.state);
    const signature = this.getCurrentSignature(data);

    if (!force && signature === this.savedSignature) return this.saveChain;

    const meta: ProjectMeta = {
      id,
      name,
      source: data.source,
      updated: Date.now(),
      frames: data.frames.filter((f) => f.edit !== false).length,
      vertices: data.vertices.length,
      thumb: this.store.state.frames[0]?.thumb || '',
    };
    const record = { id, data: structuredClone(data) };

    this.savedSignature = signature;
    this.setSaveStatus('保存中…');

    this.saveChain = this.saveChain
      .then(() => saveProjectRecord(record, meta))
      .then(
        () => {
          this.saveFailed = false;
          if (this.store.projectId === id) this.setSaveStatus('自動保存済み');
        },
        (err) => {
          console.error(err);
          this.saveFailed = true;
          if (this.store.projectId === id) {
            this.savedSignature = '';
            this.setSaveStatus('自動保存失敗', true);
          }
        },
      );

    return this.saveChain;
  }

  private async canSwitch(): Promise<boolean> {
    await this.persistProject();
    if (
      !this.store.projectId ||
      !this.saveFailed ||
      !this.store.state.frames.length ||
      this.exportedSignature === this.getCurrentSignature()
    ) {
      return true;
    }
    this.feedback.notify('自動保存できません。ファイルに書き出してから切り替えてください');
    return false;
  }

  exportProjectFile(): void {
    const filename = sanitizeProjectFilename(this.store.projectName);
    const payload = { ...serializeProject(this.store.state), name: this.store.projectName };
    triggerDownload(filename, JSON.stringify(payload), 'application/json');
    this.exportedSignature = this.getCurrentSignature();
    this.feedback.notify('プロジェクトファイルを書き出しました');
  }

  private async restoreProjectData(raw: unknown): Promise<ProjectFileData> {
    const data = validateProjectFile(raw);
    const frames: Frame[] = [];

    for (let i = 0; i < data.frames.length; i++) {
      const f = data.frames[i];
      const img = await loadImage(f.src);
      frames.push({
        ...createFrameFromImage(f.src, img, f.time),
        edit: f.edit !== false,
        angle: f.angle,
        locked: !!f.locked || (!!data.camerasConfirmed && isFiniteNumber(f.angle)),
        quality: f.quality,
        error: f.error,
      });
      this.feedback.setProgress(`復元中 ${i + 1}/${data.frames.length}`, (i + 1) / data.frames.length);
    }

    this.store.applyRestoredProject(frames, data);
    this.feedback.setProgress('プロジェクトを復元しました', null);
    return data;
  }

  async openManager(): Promise<void> {
    if (this.store.busy) return;
    if (!this.dom.projectDialog.open) this.dom.projectDialog.showModal();
    this.dom.closeProjects.hidden = !this.store.projectId;
    this.dom.exportProject.disabled = !this.store.projectId;
    await this.persistProject();
    await this.renderProjectList();
  }

  async renderProjectList(): Promise<void> {
    const root = this.dom.projectList;
    root.replaceChildren();
    this.dom.closeProjects.hidden = !this.store.projectId;
    this.dom.exportProject.disabled = !this.store.projectId;
    this.dom.projectCount.textContent = '';

    try {
      const records = (await listProjectMetas()).sort((a, b) => b.updated - a.updated);
      this.dom.projectCount.textContent = `${records.length} 件`;

      if (!records.length) {
        const empty = document.createElement('div');
        empty.className = 'fm-project-empty';
        empty.textContent = '保存済みのプロジェクトはありません';
        root.append(empty);
      }

      for (const record of records) {
        root.append(this.buildProjectRow(record));
      }
    } catch (err) {
      console.error(err);
      const empty = document.createElement('div');
      empty.className = 'fm-project-empty';
      empty.textContent =
        'ブラウザの保存領域を利用できません。ファイルの書き出しを利用してください。';
      root.append(empty);
      this.setSaveStatus('ローカル保存不可', true);
    }
  }

  private buildProjectRow(record: ProjectMeta): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'fm-project-row';
    row.dataset.current = String(record.id === this.store.projectId);

    const openBtn = document.createElement('button');
    openBtn.className = 'fm-project-info';
    const title = document.createElement('strong');
    const detail = document.createElement('small');
    title.textContent = record.name;
    const updatedLabel = new Date(record.updated).toLocaleString('ja-JP', {
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
    detail.textContent = `${record.frames} フレーム · ${record.vertices} 頂点 · ${updatedLabel}${
      record.id === this.store.projectId ? ' · 編集中' : ''
    }`;
    openBtn.append(title, detail);
    openBtn.onclick = () => {
      void this.switchProject(record);
    };

    const renameBtn = document.createElement('button');
    renameBtn.textContent = '名前変更';
    renameBtn.onclick = () => {
      const input = document.createElement('input');
      input.value = record.name;
      input.maxLength = 100;

      const okBtn = document.createElement('button');
      okBtn.textContent = '保存';
      okBtn.className = 'fm-outline';

      const cancelBtn = document.createElement('button');
      cancelBtn.textContent = '取消';
      cancelBtn.onclick = () => {
        void this.renderProjectList();
      };

      okBtn.onclick = async () => {
        const nextName = input.value.trim();
        if (!nextName) return;
        try {
          if (record.id === this.store.projectId) {
            this.store.projectName = nextName;
            await this.persistProject(true);
            this.store.refresh();
          } else {
            await saveProjectMeta({ ...record, name: nextName, updated: Date.now() });
          }
          void this.renderProjectList();
        } catch {
          this.feedback.notify('名前を保存できません');
        }
      };

      input.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          okBtn.click();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          void this.renderProjectList();
        }
      };

      row.replaceChildren(input, okBtn, cancelBtn);
      input.focus();
      input.select();
    };

    const removeBtn = document.createElement('button');
    removeBtn.textContent = '削除';
    removeBtn.className = 'fm-danger';
    removeBtn.onclick = () => {
      const msg = document.createElement('span');
      msg.className = 'fm-project-confirm';
      msg.textContent = `「${record.name}」を削除しますか？`;

      const yesBtn = document.createElement('button');
      yesBtn.textContent = '削除';
      yesBtn.className = 'fm-danger fm-outline';

      const noBtn = document.createElement('button');
      noBtn.textContent = '取消';
      noBtn.onclick = () => {
        void this.renderProjectList();
      };

      yesBtn.onclick = async () => {
        try {
          await this.saveChain;
          clearTimeout(this.saveTimer);
          await deleteProjectRecord(record.id);
          if (record.id === this.store.projectId) {
            this.store.clearScheduledSolve();
            this.store.projectId = null;
            this.store.projectName = '';
            this.savedSignature = '';
            this.exportedSignature = '';
            this.saveFailed = false;
            this.store.resetData([], '');
            this.setSaveStatus('未保存');
          }
          void this.renderProjectList();
        } catch {
          this.feedback.notify('削除に失敗しました');
        }
      };

      row.replaceChildren(msg, yesBtn, noBtn);
    };

    if (record.thumb) {
      const thumb = document.createElement('img');
      thumb.className = 'fm-project-thumb';
      thumb.src = record.thumb;
      thumb.alt = '';
      row.append(thumb);
    }
    row.append(openBtn, renameBtn, removeBtn);
    return row;
  }

  async switchProject(meta: ProjectMeta): Promise<void> {
    if (this.store.busy) return;
    if (meta.id === this.store.projectId) {
      this.dom.projectDialog.close();
      return;
    }
    if (!(await this.canSwitch())) return;

    this.store.clearScheduledSolve();
    this.store.busy = true;
    this.store.refresh();
    this.dom.projectDialog.close();

    try {
      const record = await readProjectRecord(meta.id);
      if (!record) throw new Error('プロジェクトが見つかりません');
      await this.restoreProjectData(record.data);
      this.setActiveProject(meta.id, meta.name);
      this.savedSignature = this.getCurrentSignature();
      this.setSaveStatus('自動保存済み');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.feedback.notify(`復元失敗：${message}`);
      this.dom.projectDialog.showModal();
    } finally {
      this.store.busy = false;
      this.store.refresh();
    }
  }

  async loadProjectFile(file: File | undefined): Promise<void> {
    if (this.store.busy || !file) return;
    if (!(await this.canSwitch())) {
      this.dom.projectFile.value = '';
      return;
    }

    this.store.clearScheduledSolve();
    this.store.busy = true;
    this.store.refresh();
    if (this.dom.projectDialog.open) this.dom.projectDialog.close();

    try {
      const parsed = JSON.parse(await file.text()) as ProjectFileData;
      const data = await this.restoreProjectData(parsed);
      this.setActiveProject(
        generateProjectId(),
        data.name || file.name.replace(/\.(framemesh|json)$/i, ''),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.feedback.notify(message);
      this.feedback.setProgress(`復元失敗：${message}`, null);
      if (!this.store.projectId) this.dom.projectDialog.showModal();
    } finally {
      this.store.busy = false;
      this.store.refresh();
      this.dom.projectFile.value = '';
      await this.persistProject();
    }
  }

  bind(): void {
    this.dom.newProjectForm.onsubmit = async (e) => {
      e.preventDefault();
      if (this.store.busy || !(await this.canSwitch())) return;
      this.store.clearScheduledSolve();
      this.store.projectId = null;
      this.store.resetData([], '');
      this.setActiveProject(
        generateProjectId(),
        this.dom.newProjectName.value.trim() || '無題のプロジェクト',
      );
      this.dom.newProjectName.value = '';
      this.dom.projectDialog.close();
      await this.persistProject(true);
    };

    this.dom.closeProjects.onclick = () => {
      if (this.store.projectId) this.dom.projectDialog.close();
    };

    this.dom.projectDialog.addEventListener('cancel', (e) => {
      if (!this.store.projectId) e.preventDefault();
    });

    this.dom.importProject.onclick = () => this.dom.projectFile.click();
    this.dom.exportProject.onclick = () => this.exportProjectFile();
    this.dom.openProject.onclick = () => {
      void this.openManager();
    };
    this.dom.projectFile.onchange = (e) => {
      const input = e.target as HTMLInputElement;
      void this.loadProjectFile(input.files?.[0]);
    };
    this.dom.save.onclick = () => {
      void this.persistProject(true);
    };

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void this.persistProject();
    });
  }
}
