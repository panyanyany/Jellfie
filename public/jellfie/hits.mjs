import { mapMeshPoint } from './reactions.mjs';
import { pickMesh } from './physics.mjs';
import { spawnHitParticles, stepHitParticles, clearHitParticles, drawHitFeedback } from './hit-vfx.mjs';

const duration = 0.55;
const COMBO_WINDOW = 0.85;

export { drawHitFeedback };

/** 每个渲染器只保留最新物理命中，同时持有独立 VFX 粒子池引用，连点不断生成且绝不随拳套瞬移。 */
export function makeHit(nodes) {
  return {
    active: false, age: 0, sinceLast: Infinity, pain: 0, amount: 0,
    bouncy: false, face: false, vivid: false, decorated: false, proceduralPain: false,
    x: 0, y: 0, side: 0, radius: 0.16, directionX: 0, directionY: 0, reduced: false,
    combo: 0, crit: false, wordIndex: 0, spawnTick: 0,
    hitstop: 0, freezeAge: 0, inHitstop: false, justReleased: false, flash: 0,
    vibX: 0, vibY: 0,
    particles: [],
    popups: [],
    smears: [],
    local: new Float32Array(nodes.length * 2),
    field: { offsets: new Float64Array(nodes.length * 2), dampingWeights: new Float32Array(nodes.length) },
  };
}

/** 脸部范围与表情开关独立，也用于沿拳路寻找实际接触点。 */
function isFaceHit(rig, point) {
  const p = rig?.local(point);
  return Boolean(p && p.x >= rig.minX && p.x <= rig.maxX && p.y >= rig.minY && p.y <= rig.maxY);
}

/** 受力中心独立于表情开关，有脸部命中时使用脸心。 */
function hitTarget(rig, point) {
  const onFace = isFaceHit(rig, point);
  return { onFace, center: onFace ? rig.center : { x: 0.5, y: 0.5 } };
}

/** 沿同一拳路取首个人像接触和可达脸部；两者可能是不同位置。 */
export function resolvePunch(mesh, rig, origin, side, alphaAt) {
  const aim = mapMeshPoint(mesh, rig?.center ?? { x: 0.5, y: 0.5 });
  const dx = aim.x - origin.x, dy = aim.y - origin.y, distance = Math.hypot(dx, dy);
  const limit = Math.min(distance, 0.36, 140 / side);
  // 每半格采样。点击落在不透明发梢时仍继续向内寻找脸部，避免轮廓两侧的力度突变。
  const steps = Math.ceil(limit * (Math.sqrt(mesh.nodes.length) - 1) * 2);
  let first = null;
  const resolve = ({ point, offset }) => {
    const target = hitTarget(rig, point);
    return { point, target, reach: offset * side, aim: mapMeshPoint(mesh, offset ? point : target.center) };
  };
  for (let i = 0; i <= steps; i++) {
    const offset = i === 0 ? 0 : limit * i / steps;
    const ratio = i === 0 ? 0 : offset / distance;
    const point = pickMesh(mesh, origin.x + dx * ratio, origin.y + dy * ratio, alphaAt);
    if (!point) continue;
    const sample = { point, offset };
    if (isFaceHit(rig, point)) return resolve(sample);
    first ??= sample;
    if (!rig) break;
  }
  return first && resolve(first);
}

/**
 * 完成的单击建立受击；采用 1-2-3 快刺拳 + 第 4 拳重击终结（Finisher）的格斗连招节拍。
 * 弹脸皮松手（pinchSnap = true）仅触发回抽痛感，不推进拳击连击、不顿帧、不发射拳击拟声词与拳影。
 */
export function startHit(hit, nodes, rig, point, {
  expressionEnabled = true,
  proceduralPain = expressionEnabled,
  reactionsEnabled = true,
  style = 'comic',
  reduced = false,
  pinchSnap = false,
  target = hitTarget(rig, point),
} = {}) {
  const { onFace, center } = target;
  const p = rig?.local(point);
  const face = expressionEnabled && onFace && !rig?.pet;
  const canExpress = expressionEnabled && onFace;
  const towardX = center.x - point.x, towardY = center.y - point.y, distance = Math.hypot(towardX, towardY);
  const combo = pinchSnap ? 0 : (hit.sinceLast < COMBO_WINDOW ? hit.combo + 1 : 1);
  // 每 4 拳触发一次重拳终结技（1-2-3-BOOM!），赋予连续点击明确的节拍高潮。
  const crit = !pinchSnap && !reduced && style !== 'light' && combo > 0 && combo % 4 === 0;
  // 顿帧时长：1～3 拳快刺拳极速干脆（14～18ms），第 4 拳终结技拉长至 44ms 卖足重击停顿。
  const hitstop = pinchSnap || reduced || style === 'light' || !canExpress
    ? 0
    : crit ? 0.044 : (style === 'bouncy' ? 0.014 : 0.018);

  Object.assign(hit, {
    active: true, age: 0, sinceLast: pinchSnap ? hit.sinceLast : 0, pain: 0, amount: 0,
    x: point.x, y: point.y, face,
    proceduralPain: proceduralPain && face,
    vivid: canExpress && reactionsEnabled,
    decorated: canExpress && reactionsEnabled && style !== 'light',
    reduced,
    bouncy: style === 'bouncy' && !reduced,
    combo: pinchSnap ? hit.combo : combo,
    crit,
    wordIndex: pinchSnap ? hit.wordIndex : (hit.wordIndex + 1) % 16,
    hitstop, freezeAge: 0, inHitstop: hitstop > 0, justReleased: !pinchSnap && hitstop === 0,
    flash: pinchSnap || reduced || style === 'light' ? 0 : 1,
    vibX: 0, vibY: 0,
    side: canExpress ? Math.max(-1, Math.min(1, (p.x - rig.local(center).x) / (rig.width * 0.3))) : 0,
    radius: onFace ? Math.max(0.09, Math.min(0.24, rig.scale * rig.width * 0.42)) : 0.16,
    directionX: distance > 1e-8 ? towardX / distance : 0,
    directionY: distance > 1e-8 ? towardY / distance : 0,
  });
  if (hit.bouncy) hit.radius *= 1.25;
  if (hit.decorated && !reduced && !pinchSnap) spawnHitParticles(hit, point);

  const travel = Math.min(distance * 0.6, hit.radius * 0.5);
  for (let i = 0; i < nodes.length; i++) {
    const dx = nodes[i].rx - hit.x, dy = nodes[i].ry - hit.y;
    const weight = Math.exp(-(dx * dx + dy * dy) / (hit.radius * hit.radius * 0.5));
    // 临近节点朝受力点并沿拳路方向压缩，正中命中保持对称收缩，避免传统网格在高频连点下翻折；
    // 体积守恒侧鼓与三轴快抽慢回由 softbody.punch() 在连续体 PDE 层单独施加。
    hit.local[i * 2] = (-dx * 0.28 + hit.directionX * travel) * weight;
    hit.local[i * 2 + 1] = (-dy * 0.28 + hit.directionY * travel) * weight;
    if (!reduced) {
      // 每拳立即更新局部速度；朝有上限的速度平滑靠拢，不能无限累加冲量。
      const gain = hit.bouncy ? 8 : 2;
      const speed = hit.bouncy ? 0.7 : 0.3;
      const vx = hit.local[i * 2] * gain, vy = hit.local[i * 2 + 1] * gain;
      const limit = Math.max(1, Math.hypot(vx, vy) / speed);
      nodes[i].vx += (vx / limit - nodes[i].vx) * weight;
      nodes[i].vy += (vy / limit - nodes[i].vy) * weight;
    }
  }
  return center;
}

/** 仅结束单次受击物理脉冲，保留空中仍在按抛物线飞行的独立星星与飘字。 */
function clearImpulse(hit) {
  hit.active = hit.face = hit.vivid = hit.decorated = hit.bouncy = hit.proceduralPain = false;
  hit.inHitstop = hit.justReleased = hit.crit = false;
  hit.age = hit.freezeAge = hit.hitstop = hit.pain = hit.amount = hit.flash = hit.vibX = hit.vibY = 0;
}

/** 推进顿帧、受击脉冲与独立粒子弹道。 */
export function stepHit(hit, elapsed) {
  const dt = Math.max(0, Math.min(elapsed, 0.06));
  if (hit.sinceLast < 10) hit.sinceLast += dt;
  // 粒子永远独立飞行，不被卡肉冻结也不因下一拳重置。
  stepHitParticles(hit, dt);
  if (!hit.active) {
    hit.justReleased = false;
    return;
  }
  hit.justReleased = false;
  if (hit.inHitstop) {
    hit.freezeAge += dt;
    if (hit.freezeAge < hit.hitstop) {
      // 卡肉冻结期间：首帧快速压入（不因终结技顿帧变长而变浅），叠加垂直拳路的高频贴脸微颤。
      const phase = hit.freezeAge * 380;
      const amp = (hit.crit ? 0.004 : 0.0028) * Math.sin(phase);
      const hasDir = Math.hypot(hit.directionX, hit.directionY) > 1e-6;
      hit.vibX = hasDir ? -hit.directionY * amp : amp;
      hit.vibY = hasDir ? hit.directionX * amp : Math.cos(phase * 1.37) * 0.0028;
      hit.amount = hit.reduced ? 0 : Math.min(0.36, (hit.freezeAge / 0.016) * 0.36);
      hit.flash = 1;
      hit.pain = hit.proceduralPain ? 0.95 : 0;
      return;
    }
    const overflow = hit.freezeAge - hit.hitstop;
    hit.inHitstop = false;
    hit.justReleased = true;
    hit.vibX = hit.vibY = 0;
    hit.age += overflow;
  } else {
    hit.age += dt;
  }

  if (hit.age >= duration) { clearImpulse(hit); return; }
  hit.flash = Math.max(0, 1 - hit.age / (hit.crit ? 0.08 : 0.055));
  const pulse = hit.bouncy ? 0.12 : hit.decorated ? 0.38 : 0.3;
  // 有顿帧时从卡肉末段的 0.36 连续抬升至峰值 1.0 再回落，无阶跃跳变且不超出网格形变上界。
  hit.amount = hit.reduced ? 0
    : hit.hitstop > 0 ? Math.sin(Math.PI * Math.min(1, (hit.age + pulse * 0.12) / (pulse * 1.12)))
    : Math.sin(Math.PI * Math.min(1, hit.age / pulse));
  hit.pain = hit.proceduralPain ? (hit.reduced ? 0.35 : 0.95) * Math.min(1, hit.age / 0.045) * Math.max(0, 1 - hit.age / duration) : 0;
}

/** 表情与击打只在这里合成一次；软体模式下由 softbody 独立承担凹坑与三轴受击，避免双重叠加把五官扭糊。 */
export function hitField(hit, nodes, facialField, rig, softbodyActive = false) {
  const { field } = hit;
  if (softbodyActive) {
    const vx = hit.inHitstop ? hit.vibX : 0, vy = hit.inHitstop ? hit.vibY : 0;
    for (let i = 0; i < nodes.length; i++) {
      const hw = rig?.headWeights[i] ?? 1;
      field.offsets[i * 2] = (facialField?.offsets[i * 2] ?? 0) + vx * hw;
      field.offsets[i * 2 + 1] = (facialField?.offsets[i * 2 + 1] ?? 0) + vy * hw;
      field.dampingWeights[i] = facialField?.dampingWeights[i] ?? 0;
    }
    return field;
  }
  // 传统网格模式下保留原有压入与偏头；夸张档改用短脉冲及更强的弹簧响应。
  const compression = hit.bouncy ? 1.8 : hit.decorated ? 1.55 : 1, recoil = hit.decorated ? 2.4 : 1;
  for (let i = 0; i < nodes.length; i++) {
    const head = hit.active && hit.vivid && !hit.reduced ? rig.headWeights[i] * hit.amount : 0;
    const angle = -hit.side * 0.055, hx = nodes[i].rx - (rig?.origin.x ?? 0), hy = nodes[i].ry - (rig?.origin.y ?? 0);
    field.offsets[i * 2] = (facialField?.offsets[i * 2] ?? 0) + hit.local[i * 2] * hit.amount * compression
      + head * recoil * (hit.directionX * (rig?.scale ?? 0) * 0.05 - hy * angle)
      + (hit.inHitstop ? hit.vibX * (rig?.headWeights[i] ?? 1) : 0);
    field.offsets[i * 2 + 1] = (facialField?.offsets[i * 2 + 1] ?? 0) + hit.local[i * 2 + 1] * hit.amount * compression
      + head * recoil * (hit.directionY * (rig?.scale ?? 0) * 0.05 + hx * angle)
      + (hit.inHitstop ? hit.vibY * (rig?.headWeights[i] ?? 1) : 0);
    field.dampingWeights[i] = Math.max(facialField?.dampingWeights[i] ?? 0, hit.active && hit.amount > 0 ? Math.exp(-((nodes[i].rx - hit.x) ** 2 + (nodes[i].ry - hit.y) ** 2) / (hit.radius * hit.radius)) : 0);
  }
  return field;
}

/** 关闭表情/生动反馈或切轻量档时立刻清空全部装饰及在飞粒子，保留当前基础网格脉冲。 */
export function clearHitDecorations(hit) {
  hit.decorated = false;
  clearHitParticles(hit);
}

/** 清理临时事件、连击计数及全部在飞粒子，不动网格位置；暂停/切档/复位后立刻清干净。 */
export function clearHit(hit) {
  clearImpulse(hit);
  hit.combo = 0;
  hit.sinceLast = Infinity;
  clearHitParticles(hit);
}
