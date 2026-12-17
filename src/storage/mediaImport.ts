import { isFiniteNumber, nextFrame } from '../core/math';
import { buildImagePyramid } from '../core/opticalFlow';
import type { Frame } from '../types/domain';

const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|ogv)$/i;

export function isVideoFile(file: File): boolean {
  return file.type.startsWith('video/') || VIDEO_EXT_RE.test(file.name);
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('画像の読み込みに失敗'));
    img.src = src;
  });
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

export function createFrameFromImage(
  src: string,
  img: HTMLImageElement,
  time: number | null = null,
): Frame {
  const canvas = document.createElement('canvas');
  canvas.width = 100;
  canvas.height = Math.round((100 * img.naturalHeight) / img.naturalWidth);
  const ctx = canvas.getContext('2d');
  if (ctx) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  return {
    src,
    img,
    thumb: canvas.toDataURL('image/jpeg', 0.65),
    pyr: buildImagePyramid(img),
    time,
    angle: null,
    locked: false,
    quality: 0,
  };
}

export async function extractVideoFrames(
  file: File,
  count: number,
  onProgress: (message: string, ratio: number) => void,
): Promise<Frame[]> {
  const video = document.createElement('video');
  const objectUrl = URL.createObjectURL(file);
  video.muted = true;
  video.preload = 'auto';
  video.playsInline = true;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error('この動画形式をブラウザでデコードできません'));
      video.src = objectUrl;
    });

    if (!isFiniteNumber(video.duration) || video.duration <= 0) {
      throw new Error('動画の長さを取得できません');
    }

    const intervals = Math.max(1, Math.ceil(64 / count));
    const totalSamples = count * intervals;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2Dキャンバスの初期化に失敗しました');

    const frames: Frame[] = [];
    for (let i = 0; i < totalSamples; i++) {
      const time = (video.duration * i) / totalSamples;
      if (Math.abs(video.currentTime - time) > 0.0001) {
        await new Promise<void>((resolve, reject) => {
          video.onseeked = () => resolve();
          video.onerror = () => reject(new Error('フレーム取得失敗'));
          video.currentTime = time;
        });
      }

      const isEditFrame = i % intervals === 0;
      const width = Math.min(isEditFrame ? 1280 : 480, video.videoWidth);
      const height = Math.round((video.videoHeight * width) / video.videoWidth);
      canvas.width = width;
      canvas.height = height;
      ctx.drawImage(video, 0, 0, width, height);

      const src = canvas.toDataURL('image/webp', isEditFrame ? 0.93 : 0.78);
      const img = await loadImage(src);
      const frame = createFrameFromImage(src, img, time);
      frame.edit = isEditFrame;
      frames.push(frame);

      onProgress(
        `動画解析用サンプル ${i + 1}/${totalSamples} · 編集用 ${count}枚`,
        (i + 1) / totalSamples,
      );
      if (i % 3 === 0) await nextFrame();
    }

    return frames;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

export async function loadMediaFiles(
  files: File[],
  count: number,
  onProgress: (message: string, ratio: number) => void,
): Promise<{ frames: Frame[]; sourceName: string }> {
  const videoFile = files.find(isVideoFile);
  if (videoFile) {
    const frames = await extractVideoFrames(videoFile, count, onProgress);
    return { frames, sourceName: videoFile.name };
  }

  const sorted = files
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const frames: Frame[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const src = await readFileAsDataUrl(sorted[i]);
    const img = await loadImage(src);
    frames.push(createFrameFromImage(src, img));
    onProgress(`画像を読み込み中 ${i + 1}/${sorted.length}`, (i + 1) / sorted.length);
    if (i % 3 === 0) await nextFrame();
  }

  const sourceName =
    sorted[0].name + (sorted.length > 1 ? ` 他 ${sorted.length - 1} 枚` : '');
  return { frames, sourceName };
}

export function triggerDownload(filename: string, data: BlobPart, mimeType: string): void {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}
