/* 离线出片的帧编码 worker：把主线程传过来的 ImageBitmap 编成 JPEG/PNG Blob 或原始像素。
 * 复用同一个 OffscreenCanvas 避免逐帧分配/销毁缓冲；编码在多线程并行进行，与主线程绘制重叠。 */
let workCanvas = null;
let workCtx = null;

function ensureCanvas(w, h) {
  if (!workCanvas || workCanvas.width !== w || workCanvas.height !== h) {
    workCanvas = new OffscreenCanvas(w, h);
    workCtx = workCanvas.getContext('2d', { willReadFrequently: false });
  }
  return workCtx;
}

self.onmessage = async (e) => {
  const { id, bitmap, type, quality, mode } = e.data || {};
  try {
    const w = bitmap.width, h = bitmap.height;
    if (mode === 'matte-mask') {
      // 把透明图层 ImageBitmap 合成成「黑底白剪影」不透明帧，并按指定格式编码（JPEG/PNG/raw-gray）。
      const g = ensureCanvas(w, h);
      g.globalCompositeOperation = 'source-over';
      g.clearRect(0, 0, w, h);
      g.drawImage(bitmap, 0, 0);
      try { bitmap.close(); } catch (_) {}
      // source-in 把非透明像素填成纯白，保留抗锯齿 alpha。
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, w, h);
      // destination-over 把纯黑底垫在白色剪影下方。
      g.globalCompositeOperation = 'destination-over';
      g.fillStyle = '#000000';
      g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'source-over';
      if (mode === 'matte-mask' && type === 'raw-gray') {
        const img = g.getImageData(0, 0, w, h).data;
        const gray = new Uint8Array(w * h);
        for (let i = 0, p = 0; i < gray.length; i++, p += 4) gray[i] = img[p];
        self.postMessage({ id, blob: new Blob([gray]) });
        return;
      }
      const blob = await workCanvas.convertToBlob(quality == null ? { type } : { type, quality });
      self.postMessage({ id, blob });
      return;
    }
    const g = ensureCanvas(w, h);
    g.globalCompositeOperation = 'copy';
    g.drawImage(bitmap, 0, 0);
    g.globalCompositeOperation = 'source-over';
    try { bitmap.close(); } catch (_) {}
    if (mode === 'raw-rgba') {
      const data = g.getImageData(0, 0, w, h).data;
      self.postMessage({ id, blob: new Blob([data]) });
      return;
    }
    const blob = await workCanvas.convertToBlob(quality == null ? { type } : { type, quality });
    self.postMessage({ id, blob });
  } catch (err) {
    try { bitmap && bitmap.close && bitmap.close(); } catch (_) {}
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
