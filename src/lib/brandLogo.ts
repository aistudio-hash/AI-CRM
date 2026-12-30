/**
 * A brand logo file as the data the brand list keeps. A small PNG, WebP or JPEG is kept exactly as it is; a large one, or an SVG, is drawn
 * smaller with the same proportions and colours. Nothing is cropped, stretched or redrawn.
 */
const LIMIT = 135_000; // characters: about 100 KB

const read = (file: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result)); r.onerror = () => reject(new Error('The file could not be read.'));
  r.readAsDataURL(file);
});

export async function logoDataUrl(file: File): Promise<string> {
  if (!/^image\/(png|webp|jpeg|svg\+xml)$/.test(file.type)) throw new Error('Choose a PNG, WebP, JPEG or SVG logo.');
  if (file.size > 5_000_000) throw new Error('The file is too large: use a logo under 5 MB.');
  const original = await read(file);
  if (file.type !== 'image/svg+xml' && original.length <= LIMIT) return original;
  const img = new Image();
  img.src = original;
  await img.decode().catch(() => { throw new Error('This file is not an image the browser can open.'); });
  const w = img.naturalWidth || 600, h = img.naturalHeight || 300;
  for (const max of [600, 440, 320]) {
    const scale = Math.min(file.type === 'image/svg+xml' ? max / Math.max(w, h) : 1, max / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    const out = canvas.toDataURL('image/webp', 0.92); // a browser without WebP output gives PNG
    if (out.length <= LIMIT) return out;
  }
  throw new Error('The logo is too detailed to store: use a simpler or smaller file.');
}
