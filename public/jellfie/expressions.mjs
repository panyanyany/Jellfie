import { makeReaction, stepReaction, clearReaction } from './reactions.mjs';

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const smooth = value => { const t = clamp(value, 0, 1); return t * t * (3 - 2 * t); };

/** 将原图关键点与抠图使用同一裁剪、缩放和居中变换，白边不改变五官位置。 */
export function mapStickerLandmarks(landmarks, width, height, crop, side) {
  if (!landmarks) return null;
  const { x, y, w, h, scale } = crop;
  return landmarks.map(point => ({
    x: ((point.x * width - x) * scale + (side - w * scale) / 2) / side,
    y: ((point.y * height - y) * scale + (side - h * scale) / 2) / side,
  }));
}

/** 为猫狗 4 点头部关键点（左眼、右眼、鼻、颈）构建眼神跟随、2.5D 视差与拳击靶心；不启用人类皱眉与卡通表情。 */
function makePetRig(nodes, landmarks) {
  if (landmarks.some(point => !Number.isFinite(point?.x) || !Number.isFinite(point?.y))) return null;
  const [a, b, nose] = landmarks;
  const origin = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const scale = Math.hypot(b.x - a.x, b.y - a.y);
  if (scale < 0.015) return null;
  const ux = (b.x - a.x) / scale, uy = (b.y - a.y) / scale;
  const local = point => ({ x: ((point.x - origin.x) * ux + (point.y - origin.y) * uy) / scale, y: (-(point.x - origin.x) * uy + (point.y - origin.y) * ux) / scale });
  const noseL = local(nose);
  const minX = -1.3, maxX = 1.3, minY = -1.1, maxY = Math.max(1.2, noseL.y + 0.85);
  const width = maxX - minX, height = maxY - minY;
  const cx = 0, cy = clamp(noseL.y * 0.45, 0.1, 0.7);
  const center = { x: origin.x + (cx * ux - cy * uy) * scale, y: origin.y + (cx * uy + cy * ux) * scale };
  // 猫狗眼眶偏圆且虹膜占满绝大部分眼眶，半径严格收在虹膜外缘内避免拖动黑眼线和眼周毛发。
  const rx = scale * 0.174, ry = scale * 0.152, ir = scale * 0.095;
  const eyes = {
    pet: true,
    left: { x: a.x, y: a.y, rx, ry, ix: a.x, iy: a.y, ir },
    right: { x: b.x, y: b.y, rx, ry, ix: b.x, iy: b.y, ir },
    axis: { x: ux, y: uy },
  };
  const offsets = new Float32Array(nodes.length * 4), mouthOffsets = new Float32Array(nodes.length * 4), blinkOffsets = new Float32Array(nodes.length * 2), headWeights = new Float32Array(nodes.length), gazeParallax = new Float32Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    const p = local({ x: nodes[i].rx, y: nodes[i].ry });
    headWeights[i] = Math.exp(-0.5 * ((p.x / (width * 0.65)) ** 2 + ((p.y - height * 0.12) / (height * 0.72)) ** 2));
    const fx = (p.x - cx) / (width * 0.48), fy = (p.y - cy) / (height * 0.48);
    const faceCore = Math.exp(-0.5 * (fx * fx + fy * fy));
    gazeParallax[i] = headWeights[i] * (faceCore * 1.15 - 0.22);
  }
  const field = { offsets: new Float64Array(nodes.length * 2), dampingWeights: new Float32Array(nodes.length) };
  return {
    pet: true, offsets, mouthOffsets, blinkOffsets, headWeights, gazeParallax, origin, center, eyes, landmarks, local, field,
    width, minX: Math.min(minX, maxX), maxX: Math.max(minX, maxX), minY, maxY, scale, strength: 0, side: 0, hold: 0, left: 0, right: 0, gazeX: 0, gazeY: 0, pupilDilation: 0, reaction: makeReaction(),
  };
}

/** 在双眼坐标系预计算两侧表情，逐帧只插值，避免每个网格点重复计算高斯场。 */
export function makeExpressionRig(nodes, landmarks) {
  if (Array.isArray(landmarks) && landmarks.length === 4) return makePetRig(nodes, landmarks);
  const required = [10, 33, 70, 98, 105, 107, 133, 145, 152, 159, 234, 263, 300, 327, 334, 336, 362, 374, 386, 454, 61, 291];
  if (!landmarks || required.some(id => !Number.isFinite(landmarks[id]?.x) || !Number.isFinite(landmarks[id]?.y))) return null;
  const midpoint = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const a = midpoint(landmarks[33], landmarks[133]), b = midpoint(landmarks[362], landmarks[263]);
  const origin = midpoint(a, b), scale = Math.hypot(b.x - a.x, b.y - a.y);
  if (scale < 0.015) return null;
  const ux = (b.x - a.x) / scale, uy = (b.y - a.y) / scale;
  const local = point => ({ x: ((point.x - origin.x) * ux + (point.y - origin.y) * uy) / scale, y: (-(point.x - origin.x) * uy + (point.y - origin.y) * ux) / scale });
  const points = landmarks.map(local), left = points[234], right = points[454], top = points[10], bottom = points[152];
  const width = Math.abs(right.x - left.x), height = bottom.y - top.y;
  if (width < 1 || height < 1) return null;
  // 虚拟脸心取轮廓在双眼坐标系中的中点，随偏移、缩放和歪头一同变换。
  const cx = (left.x + right.x) / 2, cy = (top.y + bottom.y) / 2;
  const center = { x: origin.x + (cx * ux - cy * uy) * scale, y: origin.y + (cx * uy + cy * ux) * scale };
  const sides = [
    { sign: -1, eye: midpoint(points[159], points[145]), outer: 33, inner: 133, upper: 159, lower: 145, iris: 468, irisRing: [469, 470, 471, 472], brow: 107, browOuter: 70, corner: 61, nose: 98 },
    { sign: 1, eye: midpoint(points[386], points[374]), outer: 263, inner: 362, upper: 386, lower: 374, iris: 473, irisRing: [474, 475, 476, 477], brow: 336, browOuter: 300, corner: 291, nose: 327 },
  ];
  /** 提取 UV 空间杏仁眼眶与虹膜圆盘参数，供片元着色器刚性平移黑眼珠并补全原图眼白。 */
  const eyeBox = side => {
    const outer = landmarks[side.outer], inner = landmarks[side.inner];
    const upper = landmarks[side.upper], lower = landmarks[side.lower];
    const iris = landmarks[side.iris];
    const mid = midpoint(midpoint(outer, inner), midpoint(upper, lower));
    const eyeW = Math.hypot(inner.x - outer.x, inner.y - outer.y);
    const eyeH = Math.hypot(lower.x - upper.x, lower.y - upper.y);
    const rx = eyeW * 0.46, ry = eyeH * 0.48;
    const hasIris = Number.isFinite(iris?.x) && Number.isFinite(iris?.y);
    let irisRadius = eyeW * 0.22;
    if (hasIris && side.irisRing.every(id => Number.isFinite(landmarks[id]?.x) && Number.isFinite(landmarks[id]?.y))) {
      irisRadius = side.irisRing.reduce((sum, id) => sum + Math.hypot(landmarks[id].x - iris.x, landmarks[id].y - iris.y), 0) / side.irisRing.length;
    }
    // 闭眼或极细眯眼照片不启用眼珠平移，避免把眼皮纹理拉糊。
    if (ry < rx * 0.14) return { x: mid.x, y: mid.y, rx: 0, ry: 0, ix: mid.x, iy: mid.y, ir: 0 };
    return {
      x: mid.x, y: mid.y, rx, ry,
      ix: hasIris ? iris.x : mid.x,
      iy: hasIris ? iris.y : mid.y,
      ir: Math.min(irisRadius * 1.06, rx * 0.65),
    };
  };
  const eyes = { left: eyeBox(sides[0]), right: eyeBox(sides[1]), axis: { x: ux, y: uy } };
  const offsets = new Float32Array(nodes.length * 4), mouthOffsets = new Float32Array(nodes.length * 4), blinkOffsets = new Float32Array(nodes.length * 2), headWeights = new Float32Array(nodes.length), gazeParallax = new Float32Array(nodes.length);
  for (let i = 0; i < nodes.length; i++) {
    const p = local({ x: nodes[i].rx, y: nodes[i].ry });
    headWeights[i] = Math.exp(-0.5 * ((p.x / (width * 0.65)) ** 2 + ((p.y - height * 0.15) / (height * 0.7)) ** 2));
    // 2.5D 视差权重：五官居中靠前（正权重顺鼠标移），外轮廓与发梢微幅反向，形成立体转头错觉。
    const fx = (p.x - cx) / (width * 0.46), fy = (p.y - cy) / (height * 0.46);
    const faceCore = Math.exp(-0.5 * (fx * fx + fy * fy));
    gazeParallax[i] = headWeights[i] * (faceCore * 1.15 - 0.22);
    for (let j = 0; j < sides.length; j++) {
      const side = sides[j];
      const weight = (center, rx, ry) => Math.exp(-0.5 * (((p.x - center.x) / rx) ** 2 + ((p.y - center.y) / ry) ** 2));
      const eyeWidth = Math.abs(points[side.outer].x - points[side.inner].x);
      const eyeHeight = Math.abs(points[side.lower].y - points[side.upper].y);
      const eye = weight(side.eye, eyeWidth * 0.65, Math.max(eyeHeight * 1.6, 0.14));
      const brow = weight(points[side.brow], 0.23, 0.16), outer = weight(points[side.browOuter], 0.20, 0.15);
      const mouth = weight(points[side.corner], 0.28, 0.25), nose = weight(points[side.nose], 0.16, 0.17);
      // 上下眼睑相向收紧、内眉下压并靠拢，嘴角下牵；保持原照片纹理，不补画牙齿。
      const dx = -side.sign * 0.10 * brow + side.sign * 0.055 * mouth;
      const dy = -(p.y - side.eye.y) * 0.72 * eye + 0.13 * brow + 0.025 * outer + 0.19 * mouth - 0.045 * nose;
      offsets[i * 4 + j * 2] = (dx * ux - dy * uy) * scale;
      offsets[i * 4 + j * 2 + 1] = (dx * uy + dy * ux) * scale;
      mouthOffsets[i * 4 + j * 2] = (side.sign * 0.055 * mouth * ux - 0.19 * mouth * uy) * scale;
      mouthOffsets[i * 4 + j * 2 + 1] = (side.sign * 0.055 * mouth * uy + 0.19 * mouth * ux) * scale;
      const blink = -(p.y - side.eye.y) * 0.48 * eye * scale;
      blinkOffsets[i * 2] -= blink * uy;
      blinkOffsets[i * 2 + 1] += blink * ux;
    }
  }
  const field = { offsets: new Float64Array(nodes.length * 2), dampingWeights: new Float32Array(nodes.length) };
  return { offsets, mouthOffsets, blinkOffsets, headWeights, gazeParallax, origin, center, eyes, landmarks, local, field, width, minX: Math.min(left.x, right.x), maxX: Math.max(left.x, right.x), minY: top.y, maxY: bottom.y,
    scale, strength: 0, side: 0, hold: 0, left: 0, right: 0, gazeX: 0, gazeY: 0, reaction: makeReaction() };
}

/** 力度取相对脸宽的拖拽距离；只抓脸部才触发表情，松手短暂停留后平滑恢复。 */
export function stepExpression(rig, elapsed, drag, enabled = true, reduced = false, now, reactionsEnabled = true, hit = null) {
  if (!rig) return;
  if (!enabled) { clearExpression(rig); return; }
  // 宠物模式驱动眼神跟随、2.5D 偏头及惊吓/受击瞳孔放大，不套用人类皱眉、闭眼和卡通反应。
  if (rig.pet) {
    const dt = clamp(elapsed, 0, 0.06);
    const dragBoost = drag ? smooth((Math.hypot(drag.dx, drag.dy) / (rig.scale * 0.35) - 0.06) / 0.55) : 0;
    const hitBoost = hit?.active ? 1 : 0;
    const target = reduced ? 0 : Math.max(dragBoost, hitBoost);
    const current = rig.pupilDilation ?? 0;
    const next = current + (target - current) * (1 - Math.exp(-dt / (target > current ? 0.05 : 0.35)));
    rig.pupilDilation = next < 0.002 && target === 0 ? 0 : next;
    return;
  }
  const dt = clamp(elapsed, 0, 0.06);
  let target = 0, force = 0;
  if (drag) {
    const p = rig.local(drag), margin = rig.width * 0.18;
    const outside = Math.max(rig.minX - p.x, p.x - rig.maxX, rig.minY - p.y, p.y - rig.maxY, 0);
    const influence = 1 - smooth(outside / margin);
    force = smooth((Math.hypot(drag.dx, drag.dy) / (rig.scale * rig.width) - 0.025) / 0.40) * influence;
    target = force;
    const side = clamp(p.x / (rig.width * 0.30), -1, 1);
    rig.side += (side - rig.side) * (1 - Math.exp(-dt / 0.065));
    if (target > 0) rig.hold = 0.075;
  } else if (rig.hold > 0) {
    rig.hold = Math.max(0, rig.hold - dt); target = rig.strength;
  }
  rig.strength += (target - rig.strength) * (1 - Math.exp(-dt / (target > rig.strength ? 0.055 : 0.16)));
  if (rig.strength < 0.0001) rig.strength = 0;
  rig.left = rig.strength * (0.67 - 0.33 * rig.side);
  rig.right = rig.strength * (0.67 + 0.33 * rig.side);
  if (reactionsEnabled) stepReaction(rig, dt, drag, force, reduced, now);
  else clearReaction(rig.reaction);
  // 单击是独立事件：不伪造拖拽，也不计入连续捏动或延迟嘴角状态。
  const pain = hit?.active && hit.face ? hit.pain : 0;
  const left = Math.max(rig.left, pain * (0.75 - 0.25 * (hit?.side ?? 0)));
  const right = Math.max(rig.right, pain * (0.75 + 0.25 * (hit?.side ?? 0)));
  rig.hitLeft = left - rig.left; rig.hitRight = right - rig.right;
  rig.left = left; rig.right = right;
}

/** 每帧合成五官和情绪位移；物理层只接收位移与阻尼权重，不解释具体动作。 */
export function expressionField(rig, nodes) {
  if (!rig) return null;
  const { field, offsets, mouthOffsets, blinkOffsets, headWeights, gazeParallax, origin, eyes, scale, left, right, reaction } = rig;
  const lagLeft = left - (rig.hitLeft ?? 0) - (reaction.mouthLeft ?? left), lagRight = right - (rig.hitRight ?? 0) - (reaction.mouthRight ?? right);
  const cos = Math.cos(reaction.angle), sin = Math.sin(reaction.angle);
  const gx = rig.gazeX ?? 0, gy = rig.gazeY ?? 0;
  const hasGaze = Math.abs(gx) + Math.abs(gy) > 1e-4;
  // 2.5D 转头视差：宠物主要靠整颗头顺视线轻转轻歪、眼睛小幅瞄向目标，比人类多约 1.35 倍转头幅度。
  const parallaxMul = rig.pet ? 1.35 : 1;
  const shiftX = hasGaze ? (gx * eyes.axis.x - gy * eyes.axis.y) * scale * 0.14 * parallaxMul : 0;
  const shiftY = hasGaze ? (gx * eyes.axis.y + gy * eyes.axis.x) * scale * 0.11 * parallaxMul : 0;
  const tilt = hasGaze ? gx * (rig.pet ? 0.052 : 0.032) : 0;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i], offset = i * 4, head = headWeights[i], hx = n.rx - origin.x, hy = n.ry - origin.y;
    const parallax = hasGaze ? gazeParallax[i] : 0;
    field.offsets[i * 2] = offsets[offset] * left + offsets[offset + 2] * right
      - (mouthOffsets[offset] * lagLeft + mouthOffsets[offset + 2] * lagRight)
      + blinkOffsets[i * 2] * reaction.blink + head * (reaction.x + hx * (cos - 1) - hy * sin - hy * tilt)
      + parallax * shiftX;
    field.offsets[i * 2 + 1] = offsets[offset + 1] * left + offsets[offset + 3] * right
      - (mouthOffsets[offset + 1] * lagLeft + mouthOffsets[offset + 3] * lagRight)
      + blinkOffsets[i * 2 + 1] * reaction.blink + head * (reaction.y + hx * sin + hy * (cos - 1) + hx * tilt)
      + parallax * shiftY;
    field.dampingWeights[i] = left + right > 0 || reaction.active ? head : 0;
  }
  // 数组随表情实例复用；不能在物理子步中重复分配或重新解释表情规则。
  return field;
}

/** 重置、换图、切后台和关闭表情时清除暂留状态。 */
export function clearExpression(rig) {
  if (rig) { rig.strength = 0; rig.side = 0; rig.hold = 0; rig.left = 0; rig.right = 0; rig.hitLeft = rig.hitRight = 0; rig.gazeX = rig.gazeY = 0; rig.pupilDilation = 0; clearReaction(rig.reaction); }
}
