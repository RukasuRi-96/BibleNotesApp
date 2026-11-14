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
