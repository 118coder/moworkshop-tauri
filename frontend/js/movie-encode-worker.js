/* 离线出片的帧编码 worker：把主线程传过来的 ImageBitmap 编成 JPEG/PNG Blob。
 * 编码在多线程并行进行，主线程继续画下一帧，避免 1080p canvas.toBlob 串行拖慢出片。 */
self.onmessage = async (e) => {
  const { id, bitmap, type, quality } = e.data || {};
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const g = canvas.getContext('2d');
    g.drawImage(bitmap, 0, 0);
    try { bitmap.close(); } catch (_) {}
    const blob = await canvas.convertToBlob(quality == null ? { type } : { type, quality });
    self.postMessage({ id, blob });
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
