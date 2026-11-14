// Preparing pictures for a note: large photos are scaled down and re-encoded as
// WebP so notes stay small. Small images that are already compressed are kept.

import { newId } from '../ink/model';

const MAX_SIDE = 1600;

export interface PreparedImage {
  id: string;
  mime: string;
  data: Uint8Array;
  width: number;
  height: number;
}

export async function prepareImage(file: Blob): Promise<PreparedImage> {
  const bitmap = await createImageBitmap(file);
  const { width, height } = bitmap;
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const original = new Uint8Array(await file.arrayBuffer());
  const keep = scale === 1 && /^image\/(jpeg|webp|png|gif)$/.test(file.type) && original.length < 600_000;
  if (keep) {
    bitmap.close();
    return { id: newId('a'), mime: file.type, data: original, width, height };
  }
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  let blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 });
  if (blob.type !== 'image/webp') blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
  const data = new Uint8Array(await blob.arrayBuffer());
  // keep the original if re-encoding did not help
  if (scale === 1 && original.length <= data.length && /^image\/(jpeg|webp|png|gif)$/.test(file.type)) {
    return { id: newId('a'), mime: file.type, data: original, width, height };
  }
  return { id: newId('a'), mime: blob.type, data, width: w, height: h };
}

/** Blob URLs for note pictures (revoked when the note is closed). */
export class AssetUrls {
  private urls = new Map<string, string>();
  get(id: string, assets: Map<string, { mime: string; data: Uint8Array }>): string {
    let u = this.urls.get(id);
    if (!u) {
      const a = assets.get(id);
      if (!a) return '';
      u = URL.createObjectURL(new Blob([a.data as BlobPart], { type: a.mime }));
      this.urls.set(id, u);
    }
    return u;
  }
  clear() {
    for (const u of this.urls.values()) URL.revokeObjectURL(u);
    this.urls.clear();
  }
}
