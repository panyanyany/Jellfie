import { loadVision, visionRoot } from './vision.mjs';
import { mapStickerLandmarks } from './expressions.mjs';
import { demoLandmarks } from './demo-landmarks.mjs';
export { detectFace } from './faces.mjs';
export { demoLandmarks };

/** 宠物模式按需动态加载 ONNX 抠图与关键点模块，人脸模式与示例不触发下载。 */
export async function cutoutPet(source, headOnly, existingLandmarks = undefined) {
  const mod = await import('./pets.mjs');
  return mod.cutoutPet(source, headOnly, existingLandmarks);
}
export async function detectPet(source) {
  const mod = await import('./pets.mjs');
  return mod.detectPet(source);
}

let segmenterPromise;
const side = 640;
// 图集坐标与平静帧同时准备，首页无需再运行人脸模型。
export { demoAtlasLandmarks } from './demo-landmarks.mjs';

/** 所有解码、缩放和分割都在本地执行；不发送照片或保存草稿。 */
export async function readPhoto(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('type');
  if (file.size > 10 * 1024 * 1024) throw new Error('size');
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    if (img.naturalWidth * img.naturalHeight > 60_000_000) throw new Error('dimensions');
    const scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * scale)); c.height = Math.max(1, Math.round(img.naturalHeight * scale));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}
export function loadImage(url) {
  return new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error('decode')); image.src = url; });
}
/** 仅首次使用下载同源模型；失败清除Promise，允许明确重试。 */
async function getSegmenter() {
  if (!segmenterPromise) segmenterPromise = (async () => {
    const { tasks: { ImageSegmenter }, files } = await loadVision();
    return ImageSegmenter.createFromOptions(files, { baseOptions: { modelAssetPath: `${visionRoot}/selfie-multiclass.tflite`, delegate: 'CPU' }, runningMode: 'IMAGE', outputCategoryMask: true, outputConfidenceMasks: false });
  })().catch(e => { segmenterPromise = undefined; throw e; });
  return segmenterPromise;
}
/** 类别由Google自拍多类模型定义：背景0、头发1、身体皮肤2、脸3、衣服4、其他5。 */
export async function cutout(source, headOnly) {
  const segmenter = await getSegmenter();
  return new Promise((resolve, reject) => {
    try {
      segmenter.segment(source, result => {
        try {
          const mask = result.categoryMask, values = mask.getAsUint8Array();
          const c = document.createElement('canvas'); c.width = mask.width; c.height = mask.height;
          const ctx = c.getContext('2d'); ctx.drawImage(source, 0, 0, c.width, c.height);
          const pixels = ctx.getImageData(0, 0, c.width, c.height); let count = 0;
          for (let i = 0; i < values.length; i++) {
            const visible = headOnly ? values[i] === 1 || values[i] === 3 : values[i] !== 0;
            pixels.data[i * 4 + 3] = visible ? pixels.data[i * 4 + 3] : 0; if (visible) count++;
          }
          if (count < values.length * 0.008) throw new Error('person');
          ctx.putImageData(pixels, 0, 0); resolve(c);
        } catch (e) { reject(e); }
      });
    } catch (e) { reject(e); }
  });
}
/** 按透明度收紧包围盒，再留足白边和拉伸空间；原图透明边不会挤小人像。 */
export function sticker(source, border, landmarks = null) {
  const raw = document.createElement('canvas'); raw.width = source.width; raw.height = source.height;
  const r = raw.getContext('2d', { willReadFrequently: true }); r.drawImage(source, 0, 0);
  const pixels = r.getImageData(0, 0, raw.width, raw.height).data;
  let x0 = raw.width, y0 = raw.height, x1 = 0, y1 = 0;
  for (let y = 0; y < raw.height; y++) for (let x = 0; x < raw.width; x++) if (pixels[(y * raw.width + x) * 4 + 3] > 40) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x0 > x1) throw new Error('person');
  const w = x1 - x0 + 1, h = y1 - y0 + 1, scale = (side - 110) / Math.max(w, h);
  const foreground = document.createElement('canvas'); foreground.width = foreground.height = side;
  const fg = foreground.getContext('2d');
  fg.drawImage(raw, x0, y0, w, h, (side - w * scale) / 2, (side - h * scale) / 2, w * scale, h * scale);
  const output = document.createElement('canvas'); output.width = output.height = side;
  const ctx = output.getContext('2d');
  if (border) {
    for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 20) ctx.drawImage(foreground, Math.cos(angle) * border, Math.sin(angle) * border);
    ctx.globalCompositeOperation = 'source-in'; ctx.fillStyle = '#fffdf8'; ctx.fillRect(0, 0, side, side);
    ctx.globalCompositeOperation = 'source-over';
  }
  ctx.drawImage(foreground, 0, 0);
  // 保存这张贴纸的坐标变换；识别稍后完成时只补坐标，不重建贴图或复位拖拽。
  const width = raw.width, height = raw.height, crop = { x: x0, y: y0, w, h, scale };
  const mapLandmarks = points => mapStickerLandmarks(points, width, height, crop, side);
  return { image: output, landmarks: mapLandmarks(landmarks), mapLandmarks };
}
