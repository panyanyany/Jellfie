import { mapStickerLandmarks } from './expressions.mjs';
import { demoLandmarks } from './demo-landmarks.mjs';
export { demoLandmarks };

const side = 640;
/** 首页四格示例图集与 demo.png 共用同一 640×640 裁剪参数，直接复用预存 478 点坐标。 */
export const demoAtlasLandmarks = mapStickerLandmarks(
  demoLandmarks,
  1254,
  1254,
  { x: 108, y: 83, w: 1059, h: 1074, scale: (side - 110) / 1074 },
  side,
);
export function loadImage(url) {
  return new Promise((resolve, reject) => { const image = new Image(); image.onload = () => resolve(image); image.onerror = () => reject(new Error('decode')); image.src = url; });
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
