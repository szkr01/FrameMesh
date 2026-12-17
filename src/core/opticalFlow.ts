import type { FeatureTrack, Frame, ImagePyramid, PyramidLevel, Vec2, Vertex } from '../types/domain';
import { isFiniteNumber, nextFrame } from './math';

interface ActiveTrack {
  p: Vec2;
  vel: Vec2;
  y: number;
  o: Record<number, Vec2>;
}

/**
 * Builds a 3-level grayscale image pyramid (max width 480px) for Lucas-Kanade tracking.
 */
export function buildImagePyramid(image: HTMLImageElement): ImagePyramid {
  const srcWidth = image.naturalWidth || image.width;
  const srcHeight = image.naturalHeight || image.height;
  const w = Math.min(480, srcWidth);
  const h = Math.max(1, Math.round((srcHeight * w) / srcWidth));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2Dキャンバスの初期化に失敗しました');

  ctx.drawImage(image, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const gray = new Float32Array(w * h);
  for (let i = 0; i < gray.length; i++) {
    const p = i * 4;
    gray[i] = (0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]) * (rgba[p + 3] / 255);
  }

  const levels: ImagePyramid = [{ w, h, g: gray }];
  for (let levelIndex = 1; levelIndex < 3; levelIndex++) {
    const prev = levels[levelIndex - 1];
    const nextW = prev.w >> 1;
    const nextH = prev.h >> 1;
    if (nextW < 20 || nextH < 20) break;

    const nextGray = new Float32Array(nextW * nextH);
    for (let y = 0; y < nextH; y++) {
      for (let x = 0; x < nextW; x++) {
        const idx = 2 * y * prev.w + 2 * x;
        nextGray[y * nextW + x] =
          (prev.g[idx] + prev.g[idx + 1] + prev.g[idx + prev.w] + prev.g[idx + prev.w + 1]) * 0.25;
      }
    }
    levels.push({ w: nextW, h: nextH, g: nextGray });
  }

  return levels;
}

export function sampleBilinear(level: PyramidLevel, x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const idx = iy * level.w + ix;
  const top = level.g[idx] * (1 - fx) + level.g[idx + 1] * fx;
  const bottom = level.g[idx + level.w] * (1 - fx) + level.g[idx + level.w + 1] * fx;
  return top * (1 - fy) + bottom * fy;
}

function isInsideLevel(level: PyramidLevel, x: number, y: number, radius: number): boolean {
  return x >= radius && y >= radius && x < level.w - radius - 1 && y < level.h - radius - 1;
}

export function lucasKanadeTrack(
  pyrA: ImagePyramid,
  pyrB: ImagePyramid,
  x: number,
  y: number,
  guessX = x,
  guessY = y,
): Vec2 | null {
  let dx = guessX - x;
  let dy = guessY - y;
  const maxLevel = Math.min(pyrA.length, pyrB.length) - 1;
  const radius = 4;

  for (let levelIdx = maxLevel; levelIdx >= 0; levelIdx--) {
    const a = pyrA[levelIdx];
    const b = pyrB[levelIdx];
    const scale = 2 ** levelIdx;
    const px = x / scale;
    const py = y / scale;
    let qx = (x + dx) / scale;
    let qy = (y + dy) / scale;

    if (!isInsideLevel(a, px, py, radius + 2) || !isInsideLevel(b, qx, qy, radius + 2)) {
      if (levelIdx === 0) return null;
      continue;
    }

    const patches: [i: number, j: number, val: number, gx: number, gy: number][] = [];
    let aa = 0;
    let ab = 0;
    let bb = 0;

    for (let j = -radius; j <= radius; j++) {
      for (let i = -radius; i <= radius; i++) {
        const sampleX = px + i;
        const sampleY = py + j;
        const val = sampleBilinear(a, sampleX, sampleY);
        const gx = (sampleBilinear(a, sampleX + 1, sampleY) - sampleBilinear(a, sampleX - 1, sampleY)) * 0.5;
        const gy = (sampleBilinear(a, sampleX, sampleY + 1) - sampleBilinear(a, sampleX, sampleY - 1)) * 0.5;
        patches.push([i, j, val, gx, gy]);
        aa += gx * gx;
        ab += gx * gy;
        bb += gy * gy;
      }
    }

    const det = aa * bb - ab * ab;
    const minEigenvalue = (aa + bb - Math.sqrt((aa - bb) ** 2 + 4 * ab * ab)) / 2;
    if (det < 1000 || minEigenvalue < 35) {
      if (levelIdx === 0) return null;
      continue;
    }

    let cost = Infinity;
    for (let iter = 0; iter < 13; iter++) {
      if (!isInsideLevel(b, qx, qy, radius + 2)) return null;

      let delta = 0;
      for (const [i, j, val] of patches) {
        delta += sampleBilinear(b, qx + i, qy + j) - val;
      }
      delta /= patches.length;

      let au = 0;
      let bu = 0;
      cost = 0;
      for (const [i, j, val, gx, gy] of patches) {
        const err = sampleBilinear(b, qx + i, qy + j) - val - delta;
        au += gx * err;
        bu += gy * err;
        cost += err * err;
      }

      const ux = (ab * bu - bb * au) / det;
      const uy = (ab * au - aa * bu) / det;
      if (!isFiniteNumber(ux + uy) || Math.hypot(ux, uy) > 7) return null;

      qx += ux;
      qy += uy;
      if (ux * ux + uy * uy < 0.0009) break;
    }

    if (levelIdx === 0 && Math.sqrt(cost / patches.length) > 25) return null;
    dx = (qx - px) * scale;
    dy = (qy - py) * scale;
  }

  return [x + dx, y + dy];
}

export function trackFlowBidirectional(
  pyrA: ImagePyramid,
  pyrB: ImagePyramid,
  x: number,
  y: number,
  guessX: number,
  guessY: number,
  perspective: number,
): Vec2 | null {
  const forward = lucasKanadeTrack(pyrA, pyrB, x, y, guessX, guessY);
  if (!forward) return null;

  const backward = lucasKanadeTrack(pyrB, pyrA, forward[0], forward[1], x, y);
  if (
    !backward ||
    Math.hypot(backward[0] - x, backward[1] - y) > 1.1 ||
    Math.abs(forward[1] - y) > 3.2 + perspective * 8
  ) {
    return null;
  }
  return forward;
}

export function detectShiTomasiCorners(
  level: PyramidLevel,
  occupied: readonly Vec2[],
  maxCount: number,
): Vec2[] {
  const { w, h, g } = level;
  const candidates: [x: number, y: number, score: number][] = [];

  for (let y = 8; y < h - 8; y += 3) {
    for (let x = 8; x < w - 8; x += 3) {
      let a = 0;
      let b = 0;
      let c = 0;
      for (let j = -2; j <= 2; j++) {
        for (let i = -2; i <= 2; i++) {
          const idx = (y + j) * w + x + i;
          const gx = (g[idx + 1] - g[idx - 1]) * 0.5;
          const gy = (g[idx + w] - g[idx - w]) * 0.5;
          a += gx * gx;
          b += gx * gy;
          c += gy * gy;
        }
      }
      const eigenvalue = (a + c - Math.sqrt((a - c) ** 2 + 4 * b * b)) * 0.5;
      if (eigenvalue > 110) candidates.push([x, y, eigenvalue]);
    }
  }

  candidates.sort((p, q) => q[2] - p[2]);
  const selected: Vec2[] = [];

  for (const candidate of candidates) {
    if (selected.length >= maxCount) break;
    const tooClose =
      occupied.some((q) => (q[0] - candidate[0]) ** 2 + (q[1] - candidate[1]) ** 2 < 81) ||
      selected.some((q) => (q[0] - candidate[0]) ** 2 + (q[1] - candidate[1]) ** 2 < 81);
    if (tooClose) continue;
    selected.push([candidate[0], candidate[1]]);
  }

  return selected;
}

export function pixelToNormalized(p: readonly number[], level: PyramidLevel): Vec2 {
  return [(p[0] - level.w * 0.5) / (level.h * 0.5), (level.h * 0.5 - p[1]) / (level.h * 0.5)];
}

export function normalizedToPixel(p: readonly number[], level: PyramidLevel): Vec2 {
  return [p[0] * level.h * 0.5 + level.w * 0.5, level.h * 0.5 - p[1] * level.h * 0.5];
}

export function trackVertexAcrossFrames(
  vertex: Vertex,
  frames: readonly Frame[],
  perspective: number,
): void {
  vertex.auto = {};
  const manualKeys = Object.keys(vertex.obs)
    .map(Number)
    .sort((a, b) => a - b);
  if (!frames.length || !frames.every((frame) => frame.pyr)) return;

  const maxVerticalDelta = 0.035 + perspective * 0.65;

  for (const start of manualKeys) {
    for (const dir of [-1, 1] as const) {
      let point = normalizedToPixel(vertex.obs[start], frames[start].pyr[0]);
      let vel: Vec2 = [0, 0];

      for (let i = start + dir; i >= 0 && i < frames.length; i += dir) {
        if (vertex.obs[i] || vertex.hidden[i]) break;

        const prevPyr = frames[i - dir].pyr;
        const currPyr = frames[i].pyr;
        if (prevPyr[0].w !== currPyr[0].w || prevPyr[0].h !== currPyr[0].h) break;

        const nextPoint = trackFlowBidirectional(
          prevPyr,
          currPyr,
          point[0],
          point[1],
          point[0] + vel[0],
          point[1] + vel[1],
          perspective,
        );
        if (!nextPoint) break;

        const normalized = pixelToNormalized(nextPoint, currPyr[0]);
        if (Math.abs(normalized[1] - vertex.obs[start][1]) > maxVerticalDelta) break;

        if (
          vertex.auto[i] &&
          Math.hypot(vertex.auto[i][0] - normalized[0], vertex.auto[i][1] - normalized[1]) > 0.035
        ) {
          delete vertex.auto[i];
          break;
        }

        vertex.auto[i] = normalized;
        vel = [nextPoint[0] - point[0], nextPoint[1] - point[1]];
        point = nextPoint;
      }
    }
  }
}

export async function trackFeaturesAcrossFrames(
  frames: readonly Frame[],
  perspective: number,
  onProgress: (message: string, ratio: number) => void,
): Promise<{ features: FeatureTrack[]; loop: boolean }> {
  let active: ActiveTrack[] = [];
  const all: ActiveTrack[] = [];
  const maxVerticalDelta = 0.045 + perspective * 0.65;

  for (let i = 0; i < frames.length; i++) {
    const cur = frames[i].pyr;
    if (!cur) continue;

    if (i > 0) {
      const prev = frames[i - 1].pyr;
      const next: ActiveTrack[] = [];
      if (prev && prev[0].w === cur[0].w && prev[0].h === cur[0].h) {
        for (const track of active) {
          const p = track.p;
          const q = trackFlowBidirectional(
            prev,
            cur,
            p[0],
            p[1],
            p[0] + track.vel[0],
            p[1] + track.vel[1],
            perspective,
          );
          if (!q) continue;
          const u = pixelToNormalized(q, cur[0]);
          if (Math.abs(u[1] - track.y) > maxVerticalDelta) continue;
          track.vel = [q[0] - p[0], q[1] - p[1]];
          track.p = q;
          track.o[i] = u;
          next.push(track);
        }
      }
      active = next;
    }

    if (i === 0 || i % 3 === 0 || active.length < 45) {
      const newCorners = detectShiTomasiCorners(
        cur[0],
        active.map((track) => track.p),
        Math.max(0, 130 - active.length),
      );
      for (const corner of newCorners) {
        const u = pixelToNormalized(corner, cur[0]);
        const track: ActiveTrack = { p: corner, vel: [0, 0], y: u[1], o: { [i]: u } };
        active.push(track);
        all.push(track);
      }
    }

    onProgress(`特徴点を追跡中 ${i + 1}/${frames.length}`, (i + 1) / frames.length);
    if (i % 2 === 0) await nextFrame();
  }

  // Close the observation graph only when the actual final-to-first image tracks match.
  let loop = false;
  if (frames.length >= 12 && active.length) {
    const last = frames[frames.length - 1].pyr;
    const first = frames[0].pyr;
    const matches: [ActiveTrack, Vec2][] = [];

    if (last[0].w === first[0].w && last[0].h === first[0].h) {
      for (const track of active) {
        const p = track.p;
        const q = trackFlowBidirectional(
          last,
          first,
          p[0],
          p[1],
          p[0] + track.vel[0],
          p[1] + track.vel[1],
          perspective,
        );
        if (q && Math.hypot(q[0] - p[0], q[1] - p[1]) < first[0].h * 0.055) {
          matches.push([track, q]);
        }
      }

      if (matches.length >= 7 && matches.length >= active.length * 0.45) {
        loop = true;
        const wrapLimit = Math.ceil(frames.length / 5);
        for (const [track, initial] of matches) {
          let p = initial;
          let vel: Vec2 = [0, 0];
          for (let i = 0; i < wrapLimit; i++) {
            if (track.o[i]) break;
            if (i > 0) {
              const q = trackFlowBidirectional(
                frames[i - 1].pyr,
                frames[i].pyr,
                p[0],
                p[1],
                p[0] + vel[0],
                p[1] + vel[1],
                perspective,
              );
              if (!q) break;
              vel = [q[0] - p[0], q[1] - p[1]];
              p = q;
            }
            const u = pixelToNormalized(p, frames[i].pyr[0]);
            if (Math.abs(u[1] - track.y) > maxVerticalDelta) break;
            track.o[i] = u;
          }
        }
      }
    }
  }

  const features: FeatureTrack[] = all
    .filter((track) => {
      const observations = Object.values(track.o);
      if (observations.length < 3) return false;
      const xs = observations.map((p) => p[0]);
      return Math.max(...xs) - Math.min(...xs) > 0.023;
    })
    .map((track) => ({ o: track.o }));

  return { features, loop };
}
