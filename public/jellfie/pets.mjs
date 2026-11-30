/**
 * 浏览器本地宠物抠图与猫狗关键点识别（U2-NetP + RTMPose AP-10K INT8）。
 * 仅在用户启用宠物模式时按需加载同源 ONNX 运行时与模型，不影响人脸模式和示例首屏。
 */
export const petRoot = '/assets/jellfie/vendor/pet-e26465d9aa3ab8eb';

const U2NET_SIZE = 320;
const POSE_SIZE = 256;
const SIMCC_BINS = 512;
const SIMCC_KEYPOINTS = 17;
const U2NET_MEAN = [0.485, 0.456, 0.406];
const U2NET_STD = [0.229, 0.224, 0.225];
const POSE_MEAN = [123.675, 116.28, 103.53];
const POSE_STD = [58.395, 57.12, 57.375];

let ortPromise, u2netPromise, posePromise;

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const smoothstep = (edge0, edge1, x) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** 按需加载同源 ONNX Runtime Web；强制单线程 SIMD，避免静态站缺少 COOP/COEP 时报错。 */
async function loadOrt() {
  if (!ortPromise) {
    ortPromise = import(/* @vite-ignore */ `${petRoot}/ort.wasm.min.mjs`).then(mod => {
      const ort = mod.default ?? mod;
      // 错误示范：默认多线程会尝试分配 SharedArrayBuffer，在普通静态托管下直接初始化失败。
      ort.env.wasm.wasmPaths = `${petRoot}/`;
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      return ort;
    }).catch(error => { ortPromise = undefined; throw error; });
  }
  return ortPromise;
}

/** 仅首次宠物抠图加载 U2-NetP；失败清除缓存允许重试。 */
async function getU2Net() {
  if (!u2netPromise) {
    u2netPromise = (async () => {
      const ort = await loadOrt();
      return ort.InferenceSession.create(`${petRoot}/u2netp.onnx`, { executionProviders: ['wasm'] });
    })().catch(error => { u2netPromise = undefined; throw error; });
  }
  return u2netPromise;
}

/** 仅首次宠物头/眼识别加载 RTMPose AP-10K INT8；失败清除缓存允许重试。 */
async function getPose() {
  if (!posePromise) {
    posePromise = (async () => {
      const ort = await loadOrt();
      return ort.InferenceSession.create(`${petRoot}/rtmpose-ap10k-int8.onnx`, { executionProviders: ['wasm'] });
    })().catch(error => { posePromise = undefined; throw error; });
  }
  return posePromise;
}

/** 解码 AP-10K SimCC 一维分布，取 0(左眼)、1(右眼)、2(鼻)、3(颈) 四个头部关键点。 */
export function decodeSimCC(simccX, simccY, bins = SIMCC_BINS, count = SIMCC_KEYPOINTS) {
  const expected = count * bins;
  // 错误示范：张量缺失或尺寸异常时静默返回 null，会被上游误当成“未检出宠物眼睛”而回退整宠，掩盖模型损坏或契约变更。
  if (!simccX || !simccY || simccX.length < expected || simccY.length < expected) {
    throw new Error(`Invalid SimCC output shape: x=${simccX?.length ?? 0}, y=${simccY?.length ?? 0}, expected>=${expected}`);
  }
  const pick = index => {
    const base = index * bins;
    let bx = 0, by = 0, mx = -Infinity, my = -Infinity;
    for (let i = 0; i < bins; i++) {
      const vx = simccX[base + i], vy = simccY[base + i];
      if (vx > mx) { mx = vx; bx = i; }
      if (vy > my) { my = vy; by = i; }
    }
    return { x: (bx + 0.5) / bins, y: (by + 0.5) / bins, score: Math.min(mx, my) };
  };
  return { animalLeftEye: pick(0), animalRightEye: pick(1), nose: pick(2), neck: pick(3) };
}

/** 在像素空间完成几何校验与兜底脖颈计算，再归一化输出，避免竖屏/横屏长宽比失真。 */
export function resolvePetHead(decoded, crop, width, height) {
  if (!decoded || !(width > 0) || !(height > 0)) return null;
  // 错误示范：直接在归一化 [0, 1] 空间求欧氏距离和正交向量 (-uy, ux)，在 9:16 竖图或 16:9 横图上会严重拉伸或压扁几何比例。
  const mapPx = p => ({
    x: crop.x + p.x * crop.w,
    y: crop.y + p.y * crop.h,
    score: p.score,
  });
  const e0 = mapPx(decoded.animalLeftEye), e1 = mapPx(decoded.animalRightEye);
  const nose = mapPx(decoded.nose), neckRaw = mapPx(decoded.neck);
  if (e0.score < 0.35 || e1.score < 0.35 || nose.score < 0.25) return null;
  // 按画面从左到右排列双眼，与人脸 rig 的 ux > 0 坐标系保持一致。
  const leftEye = e0.x <= e1.x ? e0 : e1;
  const rightEye = e0.x <= e1.x ? e1 : e0;
  const eyeDist = Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y);
  if (eyeDist < Math.min(width, height) * 0.03) return null;
  const eyeMidX = (leftEye.x + rightEye.x) / 2, eyeMidY = (leftEye.y + rightEye.y) / 2;
  const noseDist = Math.hypot(nose.x - eyeMidX, nose.y - eyeMidY);
  if (noseDist > eyeDist * 2.4) return null;
  const ux = (rightEye.x - leftEye.x) / eyeDist, uy = (rightEye.y - leftEye.y) / eyeDist;
  const downX = -uy, downY = ux;
  const neckBelow = (neckRaw.x - eyeMidX) * downX + (neckRaw.y - eyeMidY) * downY;
  const noseBelow = (nose.x - eyeMidX) * downX + (nose.y - eyeMidY) * downY;
  const hasNeck = neckRaw.score >= 0.25 && neckBelow > Math.max(noseBelow * 0.85, eyeDist * 0.55) && neckBelow < eyeDist * 3.8;
  const fallbackDist = Math.max(noseBelow, eyeDist * 0.45) + eyeDist * 0.95;
  const neck = hasNeck
    ? { x: neckRaw.x, y: neckRaw.y }
    : { x: eyeMidX + downX * fallbackDist, y: eyeMidY + downY * fallbackDist };
  return [
    { x: leftEye.x / width, y: leftEye.y / height },
    { x: rightEye.x / width, y: rightEye.y / height },
    { x: nose.x / width, y: nose.y / height },
    { x: neck.x / width, y: neck.y / height },
  ];
}

/** 在像素空间预计算猫狗头部柔和椭圆遮罩，上缘留足立耳空间，下缘在脖颈处平滑过渡。 */
export function makePetHeadMask(landmarks, width = 1, height = 1) {
  if (!landmarks || landmarks.length !== 4 || !(width > 0) || !(height > 0)) return null;
  const [le, re, ns, nk] = landmarks;
  const lx0 = le.x * width, ly0 = le.y * height;
  const rx0 = re.x * width, ry0 = re.y * height;
  const scale = Math.hypot(rx0 - lx0, ry0 - ly0);
  if (scale < Math.min(width, height) * 0.03) return null;
  const ox = (lx0 + rx0) / 2, oy = (ly0 + ry0) / 2;
  const ux = (rx0 - lx0) / scale, uy = (ry0 - ly0) / scale;
  const toLocalY = p => (-(p.x * width - ox) * uy + (p.y * height - oy) * ux) / scale;
  const noseY = clamp(toLocalY(ns), 0.25, 1.8);
  const neckY = clamp(toLocalY(nk), noseY + 0.55, 3.0);
  const centerY = noseY * 0.24;
  const ryUp = Math.max(1.68, noseY * 1.65);
  const ryDown = clamp(neckY - centerY, 0.95, 2.05);
  const rx = Math.max(1.48, noseY * 1.55);
  return { ox, oy, ux, uy, scale, centerY, rx, ryUp, ryDown, width, height };
}

/** 计算归一化像素 (px, py) 的头部遮罩权重 [0, 1]，与 U2-NetP 前景透明度相乘得到猫狗头。 */
export function petHeadMaskAlpha(px, py, mask) {
  if (!mask) return 1;
  const dx = px * mask.width - mask.ox, dy = py * mask.height - mask.oy;
  const lx = (dx * mask.ux + dy * mask.uy) / mask.scale;
  const ly = (-dx * mask.uy + dy * mask.ux) / mask.scale - mask.centerY;
  const ry = ly < 0 ? mask.ryUp : mask.ryDown;
  const r = Math.hypot(lx / mask.rx, ly / ry);
  return 1 - smoothstep(0.84, 1.12, r);
}

/** 将图像区域缩放到目标尺寸并生成 CHW Float32 输入张量。 */
function imageToTensor(ort, source, crop, size, mean, std, unitScale) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, crop.x, crop.y, crop.w, crop.h, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);
  const area = size * size;
  const input = new Float32Array(3 * area);
  for (let i = 0; i < area; i++) {
    const r = data[i * 4] * unitScale, g = data[i * 4 + 1] * unitScale, b = data[i * 4 + 2] * unitScale;
    input[i] = (r - mean[0]) / std[0];
    input[area + i] = (g - mean[1]) / std[1];
    input[area * 2 + i] = (b - mean[2]) / std[2];
  }
  return new ort.Tensor('float32', input, [1, 3, size, size]);
}

/** 运行 U2-NetP 生成全分辨率软边前景透明度，并计算前景包围盒。 */
async function segmentPetForeground(source) {
  const [ort, session] = await Promise.all([loadOrt(), getU2Net()]);
  const width = source.width, height = source.height;
  const tensor = imageToTensor(ort, source, { x: 0, y: 0, w: width, h: height }, U2NET_SIZE, U2NET_MEAN, U2NET_STD, 1 / 255);
  const outputs = await session.run({ [session.inputNames[0]]: tensor });
  const raw = outputs[session.outputNames[0]].data;
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] < low) low = raw[i];
    if (raw[i] > high) high = raw[i];
  }
  const span = high > low ? high - low : 1;
  const small = document.createElement('canvas');
  small.width = small.height = U2NET_SIZE;
  const sctx = small.getContext('2d');
  const simg = sctx.createImageData(U2NET_SIZE, U2NET_SIZE);
  for (let i = 0; i < U2NET_SIZE * U2NET_SIZE; i++) {
    const norm = (raw[i] - low) / span;
    // 压暗背景杂散微雾并收实前景主体，保留毛发与耳朵的柔滑过渡。
    const alpha = Math.round(smoothstep(0.12, 0.72, norm) * 255);
    simg.data[i * 4 + 3] = alpha;
  }
  sctx.putImageData(simg, 0, 0);
  const full = document.createElement('canvas');
  full.width = width; full.height = height;
  const fctx = full.getContext('2d', { willReadFrequently: true });
  fctx.drawImage(small, 0, 0, width, height);
  const alphaPixels = fctx.getImageData(0, 0, width, height).data;
  const alpha = new Uint8Array(width * height);
  let count = 0, x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const a = alphaPixels[idx * 4 + 3];
      alpha[idx] = a;
      if (a > 40) {
        count++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (count < width * height * 0.008 || x0 > x1) throw new Error('pet');
  return { alpha, bbox: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }, width, height };
}

/** 围绕前景包围盒留白扩展为近似正方形裁剪，避免姿态模型把长宽比压扁。 */
function paddedSquareCrop(bbox, width, height) {
  if (!bbox) return { x: 0, y: 0, w: width, h: height };
  const side = Math.min(Math.max(width, height), Math.max(bbox.w, bbox.h) * 1.25);
  const cx = bbox.x + bbox.w / 2, cy = bbox.y + bbox.h / 2;
  const x = clamp(Math.round(cx - side / 2), 0, Math.max(0, width - 1));
  const y = clamp(Math.round(cy - side / 2), 0, Math.max(0, height - 1));
  const w = Math.max(1, Math.min(width - x, Math.round(side)));
  const h = Math.max(1, Math.min(height - y, Math.round(side)));
  return { x, y, w, h };
}

/** 检测宠物双眼、鼻子和脖颈坐标，供“只要脑袋”裁剪及眼神跟随共用。 */
export async function detectPet(source, bbox = null) {
  const [ort, session] = await Promise.all([loadOrt(), getPose()]);
  const width = source.width, height = source.height;
  const crop = paddedSquareCrop(bbox, width, height);
  const tensor = imageToTensor(ort, source, crop, POSE_SIZE, POSE_MEAN, POSE_STD, 1);
  const outputs = await session.run({ [session.inputNames[0]]: tensor });
  const simccX = outputs.simcc_x?.data ?? outputs[session.outputNames[0]]?.data;
  const simccY = outputs.simcc_y?.data ?? outputs[session.outputNames[1]]?.data;
  return resolvePetHead(decodeSimCC(simccX, simccY), crop, width, height);
}

/** 宠物自动抠图：仅在“只要脑袋”且无缓存坐标时同步运行姿态模型；整宠模式只跑 U2-NetP，眼部识别交给异步链路。 */
export async function cutoutPet(source, headOnly, existingLandmarks = undefined) {
  const { alpha, bbox, width, height } = await segmentPetForeground(source);
  // 错误示范：整宠模式强制同步运行姿态模型，会导致关闭表情时仍下载 13.7 MB 姿态模型，且姿态模型故障会连带打断整宠抠图。
  const landmarks = headOnly
    ? (existingLandmarks !== undefined ? existingLandmarks : await detectPet(source, bbox))
    : existingLandmarks;
  let headFallback = false;
  const finalAlpha = new Uint8Array(alpha);
  if (headOnly) {
    const mask = makePetHeadMask(landmarks, width, height);
    if (!mask) {
      headFallback = true;
    } else {
      let visible = 0;
      for (let y = 0; y < height; y++) {
        const py = (y + 0.5) / height;
        for (let x = 0; x < width; x++) {
          const idx = y * width + x;
          if (!finalAlpha[idx]) continue;
          const a = Math.round(finalAlpha[idx] * petHeadMaskAlpha((x + 0.5) / width, py, mask));
          finalAlpha[idx] = a;
          if (a > 40) visible++;
        }
      }
      // 头部区域过小时回退为整个宠物，避免误检导致画面被裁空。
      if (visible < width * height * 0.004) {
        finalAlpha.set(alpha);
        headFallback = true;
      }
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0, width, height);
  const image = ctx.getImageData(0, 0, width, height);
  for (let i = 0; i < finalAlpha.length; i++) {
    image.data[i * 4 + 3] = Math.round((image.data[i * 4 + 3] * finalAlpha[i]) / 255);
  }
  ctx.putImageData(image, 0, 0);
  return { canvas, landmarks, headFallback };
}
