import { computeCameraHeight } from '../core/optics';
import type { ProjectFileData, ProjectState } from '../types/domain';

export function serializeProject(state: ProjectState): ProjectFileData {
  return {
    format: 'framemesh',
    version: 1,
    source: state.source,
    index: state.index,
    groups: state.groups,
    vertices: state.vertices,
    edges: state.edges,
    faces: state.faces,
    faceFacing: state.faceFacing,
    features: state.features,
    active: state.active,
    nextId: state.nextId,
    direction: state.direction,
    loop: state.loop,
    imageOffset: state.imageOffset,
    perspective: state.perspective,
    cameraImageY: state.cameraImageY,
    cameraHeight: computeCameraHeight(state),
    frames: state.frames.map((frame) => ({
      src: frame.src,
      time: frame.time,
      edit: frame.edit !== false,
      angle: frame.angle,
      locked: frame.locked,
      quality: frame.quality,
      error: frame.error,
    })),
  };
}

export function computeProjectSignature(projectName: string, data: ProjectFileData): string {
  return JSON.stringify([
    projectName,
    {
      ...data,
      frames: data.frames.map(({ src: _src, ...frame }) => frame),
    },
  ]);
}

export function validateProjectFile(raw: unknown): ProjectFileData {
  const data = raw as Partial<ProjectFileData> | null;
  if (
    !data ||
    data.format !== 'framemesh' ||
    data.version !== 1 ||
    !Array.isArray(data.frames) ||
    !Array.isArray(data.vertices)
  ) {
    throw new Error('対応していないプロジェクト形式');
  }
  return data as ProjectFileData;
}

export function sanitizeProjectFilename(projectName: string): string {
  return (projectName || 'FrameMesh').replace(/[\\/:*?"<>|]/g, '_') + '.framemesh';
}

export function generateProjectId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}
