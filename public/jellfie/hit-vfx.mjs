import { mapMeshPoint } from './reactions.mjs';

const MAX_PARTICLES = 48;
const MAX_POPUPS = 3;
const MAX_SMEARS = 3;
const DEFAULT_HIT_WORDS = ['POW!', 'BAM!', 'WHAM!', 'CRACK!'];

/** 确定性黄金比例微抖动（0～1），让每拳粒子散射自然且单测可复现。 */
function frac(seed) {
  const v = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return v - Math.floor(v);
}

/** 绘制一颗五角漫画星。 */
function drawStar(ctx, radius, fill, strokeWidth) {
  ctx.fillStyle = fill;
  ctx.strokeStyle = '#492b25';
  ctx.lineWidth = strokeWidth;
  ctx.beginPath();
  for (let j = 0; j < 10; j++) {
    const a = j * Math.PI / 5 - Math.PI / 2, r = j % 2 ? radius * 0.44 : radius;
    if (j === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  ctx.closePath(); ctx.fill(); ctx.stroke();
}

/** 发射一批与拳套和脸部彻底解耦的独立弹道星星、汗滴、飘字与快连拳影。 */
export function spawnHitParticles(hit, point) {
  const hasDir = Math.hypot(hit.directionX, hit.directionY) > 1e-6;
  const outAngle = hasDir ? Math.atan2(-hit.directionY, -hit.directionX) : -Math.PI * 0.35;
  const outX = Math.cos(outAngle), outY = Math.sin(outAngle);
  const unit = hit.radius * (hit.crit ? 1.2 : hit.bouncy ? 1.1 : 1.0);
  const tick = ++hit.spawnTick;

  // 1. 独立抛物线星星：从真实击打接触点爆出，以较高初速度朝轮廓外侧扇形炸开（2～3 帧即清离五官）
  const starCount = hit.crit ? 6 : 3;
  for (let i = 0; i < starCount; i++) {
    const seed = tick * 31 + i * 7;
    const ratio = starCount === 1 ? 0 : i / (starCount - 1) - 0.5;
    const spread = outAngle + ratio * (hit.crit ? 1.75 : 1.38) + (frac(seed) - 0.5) * 0.26;
    const speed = (0.52 + frac(seed + 1) * 0.30) * (hit.crit ? 1.24 : 1);
    const size = unit * (0.115 + frac(seed + 2) * 0.045) * (hit.crit ? 1.18 : 1);
    hit.particles.push({
      kind: 'star',
      x: point.x + Math.cos(spread) * unit * 0.08,
      y: point.y + Math.sin(spread) * unit * 0.08,
      vx: Math.cos(spread) * speed,
      vy: Math.sin(spread) * speed - (0.16 + frac(seed + 3) * 0.14),
      g: 1.05,
      drag: 2.05,
      rot: spread + frac(seed + 4) * Math.PI,
      vrot: (frac(seed + 5) < 0.5 ? -1 : 1) * (4.5 + frac(seed + 6) * 4.5),
      size,
      age: 0,
      life: 0.54 + frac(seed + 7) * 0.24,
      crit: hit.crit,
    });
  }

  // 2. 独立抛物线汗滴：同样从接触点高速朝外飞溅
  const dropCount = hit.crit ? 4 : 2;
  for (let i = 0; i < dropCount; i++) {
    const seed = tick * 53 + i * 11;
    const ratio = dropCount === 1 ? 0 : i / (dropCount - 1) - 0.5;
    const spread = outAngle + ratio * 1.1 + (frac(seed) - 0.5) * 0.22;
    const speed = (0.60 + frac(seed + 1) * 0.28) * (hit.crit ? 1.2 : 1);
    hit.particles.push({
      kind: 'drop',
      x: point.x + Math.cos(spread) * unit * 0.06,
      y: point.y + Math.sin(spread) * unit * 0.06,
      vx: Math.cos(spread) * speed,
      vy: Math.sin(spread) * speed - 0.20,
      g: 1.45,
      drag: 1.45,
      rot: spread,
      vrot: 0,
      size: unit * (0.048 + frac(seed + 2) * 0.022),
      age: 0,
      life: 0.42 + frac(seed + 3) * 0.18,
      crit: hit.crit,
    });
  }
  if (hit.particles.length > MAX_PARTICLES) {
    hit.particles.splice(0, hit.particles.length - MAX_PARTICLES);
  }

  // 3. 独立漫画拟声词飘字（字块大且停留久，继续稳妥落在脸轮廓外侧，不挡五官）
  const textAngle = outAngle + (Math.cos(outAngle) >= 0 ? -0.24 : 0.24) + (frac(tick * 19) - 0.5) * 0.26;
  hit.popups.push({
    x: point.x + Math.cos(textAngle) * unit * 1.34,
    y: point.y + Math.sin(textAngle) * unit * 1.16 - unit * 0.28,
    vx: Math.cos(textAngle) * 0.11,
    vy: -0.15,
    rot: (Math.cos(outAngle) >= 0 ? 0.14 : -0.14) + (tick % 2 ? 0.05 : -0.05),
    unit,
    wordIndex: hit.wordIndex,
    crit: hit.crit,
    age: 0,
    life: hit.crit ? 0.54 : 0.42,
  });
  if (hit.popups.length > MAX_POPUPS) {
    hit.popups.splice(0, hit.popups.length - MAX_POPUPS);
  }

  // 4. 连击快拳残影条（第 2 拳起在击打点外侧留下短暂动态拳影弧，营造组合拳暴雨连打感）
  if (hit.combo >= 2) {
    const jitter = (tick % 2 ? 1 : -1) * 0.18;
    hit.smears.push({
      x: point.x + outX * unit * 0.72,
      y: point.y + outY * unit * 0.72,
      angle: outAngle + Math.PI + jitter,
      len: unit * (hit.crit ? 1.15 : 0.88),
      width: unit * (hit.crit ? 0.32 : 0.22),
      age: 0,
      life: 0.11,
      crit: hit.crit,
    });
    if (hit.smears.length > MAX_SMEARS) {
      hit.smears.splice(0, hit.smears.length - MAX_SMEARS);
    }
  }
}

/** 推进独立受击粒子与飘字的抛物线物理，即使受击脉冲已结束也会完整飞完淡出。 */
export function stepHitParticles(hit, dt) {
  for (let i = hit.particles.length - 1; i >= 0; i--) {
    const p = hit.particles[i];
    p.age += dt;
    if (p.age >= p.life) { hit.particles.splice(i, 1); continue; }
    const damp = Math.exp(-p.drag * dt);
    p.vx *= damp;
    p.vy = p.vy * damp + p.g * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.rot += p.vrot * dt;
  }
  for (let i = hit.popups.length - 1; i >= 0; i--) {
    const w = hit.popups[i];
    w.age += dt;
    if (w.age >= w.life) { hit.popups.splice(i, 1); continue; }
    const damp = Math.exp(-3.4 * dt);
    w.vx *= damp; w.vy *= damp;
    w.x += w.vx * dt; w.y += w.vy * dt;
  }
  for (let i = hit.smears.length - 1; i >= 0; i--) {
    const s = hit.smears[i];
    s.age += dt;
    if (s.age >= s.life) hit.smears.splice(i, 1);
  }
}

/** 清空全部在飞粒子、飘字与拳影。 */
export function clearHitParticles(hit) {
  hit.particles.length = 0;
  hit.popups.length = 0;
  hit.smears.length = 0;
}

/**
 * 轮廓外侧漫画受击特效 + 独立弹道粒子层（全程避开眼睛与嘴巴，连击不断产生新星星不随拳套瞬移）：
 * 1) 当前拳的外侧冲击弧线与 1～2 帧外半球漫画速度刺线；
 * 2) 独立抛物线飞行的五角星与汗滴（连打叠加不回收）；
 * 3) 独立上浮淡出的双语漫画拟声词（POW! / 啪! / 轰!）与快连拳影弧。
 */
export function drawHitFeedback(ctx, mesh, hit, box, words = null, duration = 0.55) {
  const hasImpulse = hit.active && hit.decorated;
  const hasParticles = hit.particles.length > 0 || hit.popups.length > 0 || hit.smears.length > 0;
  if (!hasImpulse && !hasParticles) return;

  // A. 当前接触点的外侧冲击弧与 1～2 帧外半球速度刺线
  if (hasImpulse) {
    const p = mapMeshPoint(mesh, hit);
    const progress = hit.reduced ? 0.2 : hit.inHitstop ? 0.02 : hit.age / duration;
    const unit = box.side * hit.radius * (hit.reduced ? 0.85 : hit.crit ? 1.2 : hit.bouncy ? 1.1 : 1.0);
    const hasDir = Math.hypot(hit.directionX, hit.directionY) > 1e-6;
    const outAngle = hasDir ? Math.atan2(-hit.directionY, -hit.directionX) : -Math.PI * 0.35;

    ctx.save();
    ctx.translate(box.left + p.x * box.side, box.top + p.y * box.side);
    ctx.globalAlpha = hit.reduced ? 0.85 : Math.min(1, (1 - progress) * 2.0);

    if (!hit.reduced && hit.flash > 0.05) {
      ctx.save();
      ctx.globalAlpha = Math.min(0.85, hit.flash * 0.85);
      const spikes = hit.crit ? 7 : 4;
      ctx.fillStyle = '#492b25';
      for (let i = 0; i < spikes; i++) {
        const ratio = spikes === 1 ? 0 : i / (spikes - 1) - 0.5;
        const a = outAngle + ratio * (hit.crit ? 2.0 : 1.6);
        const inner = unit * (0.58 + (i % 2) * 0.08);
        const outer = unit * ((i % 2 ? 1.26 : 0.98) * (hit.crit ? 1.2 : 1));
        const spread = 0.048;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a - spread) * inner, Math.sin(a - spread) * inner);
        ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
        ctx.lineTo(Math.cos(a + spread) * inner, Math.sin(a + spread) * inner);
        ctx.fill();
      }
      ctx.restore();
    }

    // 外侧半椭圆冲击弧线（只画背离脸心的外弧，避免细线穿过眼睛）
    ctx.save();
    ctx.globalAlpha *= 0.72;
    ctx.strokeStyle = hit.crit ? '#d93829' : '#e46b39';
    ctx.lineWidth = Math.max(1.5, unit * (hit.crit ? 0.048 : 0.036));
    const arcR = unit * (0.36 + progress * 0.62);
    ctx.beginPath();
    ctx.ellipse(0, 0, arcR, arcR * 0.82, outAngle, -Math.PI * 0.48, Math.PI * 0.48);
    ctx.stroke();
    ctx.restore();

    // 减少动态效果：保留静止的三颗外侧星芒，无飞行粒子。
    if (hit.reduced) {
      for (let i = 0; i < 3; i++) {
        const spread = outAngle + (i - 1) * 0.7;
        const travel = unit * (0.95 + (i % 2) * 0.14);
        ctx.save();
        ctx.translate(Math.cos(spread) * travel, Math.sin(spread) * travel);
        ctx.rotate(spread);
        drawStar(ctx, unit * 0.12, '#ffe17b', Math.max(1.2, unit * 0.026));
        ctx.restore();
      }
    }
    ctx.restore();
  }

  // B. 连击快拳残影弧（画布世界坐标，零额外 DOM 元素）
  for (const s of hit.smears) {
    const t = s.age / s.life;
    ctx.save();
    ctx.translate(box.left + s.x * box.side, box.top + s.y * box.side);
    ctx.rotate(s.angle);
    ctx.globalAlpha = (1 - t) * (s.crit ? 0.42 : 0.30);
    ctx.fillStyle = s.crit ? '#ff6b4a' : '#ef6552';
    const len = s.len * box.side * (0.85 + t * 0.3);
    const w = s.width * box.side * (1 - t * 0.45);
    ctx.beginPath();
    ctx.moveTo(len * 0.45, 0);
    ctx.quadraticCurveTo(0, w * 0.55, -len * 0.55, 0);
    ctx.quadraticCurveTo(0, -w * 0.55, len * 0.45, 0);
    ctx.fill();
    ctx.restore();
  }

  // C. 独立弹道星星与汗滴（完全脱离拳套和网格，按各自抛物线飞行与重力下落）
  for (const p of hit.particles) {
    const t = p.age / p.life;
    const alpha = t < 0.72 ? 1 : Math.max(0, (1 - t) / 0.28);
    const scale = t < 0.12 ? 0.6 + (t / 0.12) * 0.55 : Math.max(0.35, 1.15 - t * 0.55);
    ctx.save();
    ctx.translate(box.left + p.x * box.side, box.top + p.y * box.side);
    ctx.globalAlpha = alpha;
    if (p.kind === 'star') {
      ctx.rotate(p.rot);
      const radius = Math.max(3, p.size * box.side * scale);
      drawStar(ctx, radius, p.crit ? '#ffd43b' : '#ffe47a', Math.max(1.2, radius * 0.2));
    } else {
      ctx.rotate(Math.atan2(p.vy, p.vx));
      const dr = Math.max(2, p.size * box.side * scale);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#492b25';
      ctx.lineWidth = Math.max(1.1, dr * 0.28);
      ctx.beginPath();
      ctx.moveTo(dr * 1.9, 0);
      ctx.quadraticCurveTo(0, dr, -dr * 0.9, 0);
      ctx.quadraticCurveTo(0, -dr, dr * 1.9, 0);
      ctx.fill(); ctx.stroke();
    }
    ctx.restore();
  }

  // D. 独立漫画拟声词飘字（POW! / 啪! / 轰!）
  const wordList = Array.isArray(words?.hitWords) && words.hitWords.length ? words.hitWords : DEFAULT_HIT_WORDS;
  if (typeof ctx.fillText === 'function') {
    for (const w of hit.popups) {
      const t = w.age / w.life;
      const alpha = t < 0.65 ? 1 : Math.max(0, (1 - t) / 0.35);
      const pop = t < 0.16 ? 0.72 + (t / 0.16) * 0.45 : Math.max(0.92, 1.17 - (t - 0.16) * 0.3);
      const word = wordList[w.wordIndex % wordList.length];
      ctx.save();
      ctx.translate(box.left + w.x * box.side, box.top + w.y * box.side);
      ctx.rotate(w.rot);
      ctx.scale(pop, pop);
      ctx.globalAlpha = alpha;
      const fontSize = Math.round(Math.max(14, w.unit * box.side * (w.crit ? 0.34 : 0.26)));
      ctx.font = `900 ${fontSize}px system-ui, -apple-system, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = Math.max(2.6, fontSize * 0.19);
      ctx.strokeStyle = '#492b25';
      ctx.fillStyle = w.crit ? '#ff5733' : '#ffe15c';
      ctx.strokeText(word, 0, 0);
      ctx.fillText(word, 0, 0);
      ctx.restore();
    }
  }
}
