import { isTauri } from './backend';

// Copying text to the clipboard. Rich HTML (bold reference, verse numbers) is offered
// alongside plain text, so pasting into OneNote or Word keeps the formatting while
// plain editors get clean text.

export async function copyText(plain: string, html?: string): Promise<void> {
  try {
    if (html && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': new Blob([plain], { type: 'text/plain' }),
          'text/html': new Blob([html], { type: 'text/html' }),
        }),
      ]);
      return;
    }
    await navigator.clipboard.writeText(plain);
  } catch {
    // fallback for environments without the async clipboard API
    const ta = document.createElement('textarea');
    ta.value = plain;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (!ok) throw new Error('The clipboard is not available');
  }
}

/**
 * Read what is on the system clipboard: a picture or text.
 * In the desktop app this goes through the native clipboard (no permission pop-up).
 */
export async function readClipboard(): Promise<{ text?: string; image?: Blob }> {
  if (isTauri) {
    const cm = await import('@tauri-apps/plugin-clipboard-manager');
    try {
      const img = await cm.readImage();
      const { width, height } = await img.size();
      if (width > 0 && height > 0) {
        const rgba = await img.rgba();
        const canvas = new OffscreenCanvas(width, height);
        canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
        return { image: await canvas.convertToBlob({ type: 'image/png' }) };
      }
    } catch {
      /* no picture on the clipboard */
    }
    try {
      const text = await cm.readText();
      if (text) return { text };
    } catch {
      /* no text either */
    }
    return {};
  }
  try {
    for (const item of await navigator.clipboard.read()) {
      const imageType = item.types.find((t) => t.startsWith('image/'));
      if (imageType) return { image: await item.getType(imageType) };
      if (item.types.includes('text/plain')) return { text: await (await item.getType('text/plain')).text() };
    }
  } catch {
    try {
      return { text: await navigator.clipboard.readText() };
    } catch {
      /* clipboard not readable */
    }
  }
  return {};
}
