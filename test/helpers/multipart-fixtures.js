export function buildChatAssetFormData({
  bytes = null,
  data = null,
  mimeType = '',
  filename = '',
  width = null,
  height = null,
  alt = undefined,
} = {}) {
  const formData = new FormData();
  let buf = null;
  if (bytes !== null && bytes !== undefined) {
    buf = bytes instanceof Uint8Array ? bytes : Buffer.from(bytes);
  } else if (typeof data === 'string') {
    const trimmed = data.trim();
    if (trimmed) {
      const commaIdx = trimmed.indexOf(',');
      const b64 =
        trimmed.startsWith('data:') && commaIdx !== -1 ? trimmed.slice(commaIdx + 1) : trimmed;
      buf = Buffer.from(b64, 'base64');
    } else {
      buf = Buffer.alloc(0);
    }
  }
  if (buf !== null) {
    formData.append(
      'file',
      new Blob([buf], { type: mimeType || 'application/octet-stream' }),
      filename || 'upload.bin',
    );
  }
  if (filename) formData.append('filename', filename);
  if (mimeType) formData.append('mimeType', mimeType);
  if (width !== null && width !== undefined) formData.append('width', String(width));
  if (height !== null && height !== undefined) formData.append('height', String(height));
  if (typeof alt === 'string') formData.append('alt', alt);
  return formData;
}

export function buildMeetingDeckFormData({ title = '', slides = [] } = {}) {
  const formData = new FormData();
  const manifestSlides = [];
  for (let i = 0; i < slides.length; i++) {
    const slide = slides[i];
    manifestSlides.push({
      kind: slide.kind ?? 'image',
      title: slide.title ?? '',
      alt: slide.alt ?? '',
      mimeType: slide.mimeType ?? '',
    });
    let buf = Buffer.alloc(0);
    if (slide.bytes !== undefined && slide.bytes !== null) {
      buf = slide.bytes instanceof Uint8Array ? slide.bytes : Buffer.from(slide.bytes);
    } else if (typeof slide.data === 'string') {
      const trimmed = slide.data.trim();
      if (trimmed) {
        const commaIdx = trimmed.indexOf(',');
        const b64 =
          trimmed.startsWith('data:') && commaIdx !== -1 ? trimmed.slice(commaIdx + 1) : trimmed;
        buf = Buffer.from(b64, 'base64');
      }
    }
    const mimeType = slide.mimeType || 'application/octet-stream';
    const ext = mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/webp' ? 'webp' : 'png';
    formData.append('slides', new Blob([buf], { type: mimeType }), `slide-${i + 1}.${ext}`);
  }
  formData.append('manifest', JSON.stringify({ title, slides: manifestSlides }));
  return formData;
}
