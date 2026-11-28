const clamp = (value, low = 0, high = 1) => Math.max(low, Math.min(high, value));
const ease = (value, target, dt, time) => {
  const next = value + (target - value) * (1 - Math.exp(-dt / time));
  return Math.abs(next - target) < 0.0001 ? target : next;
};

/** 每张脸独立保存情绪；用连续力度判定一次捏动，不按 pointermove 次数累计。 */
export function makeReaction() {
  return { time: 0, lastPinch: -Infinity, engaged: false, count: 0, gap: 4, held: 0, lastForce: 0, startled: false,
    flinch: 0, blink: 0, blush: 0, anger: 0, tear: 0, tearAge: 0, bubble: 0, mood: 'ouch', shake: 0,
    mouthLeft: null, mouthRight: null, x: 0, y: 0, angle: 0, active: false };
}

/** 眼睛先收紧，头部随后躲闪；急拉流泪，连续捏三次生气，松手后摇头再恢复。 */
export function stepReaction(rig, dt, drag, force, reduced = false, now) {
  const r = rig.reaction;
  r.time = now ?? r.time + dt;
  r.gap = r.time - r.lastPinch;
  const engaged = Boolean(drag) && force > (r.engaged ? 0.025 : 0.06);
  if (engaged && !r.engaged) {
    r.count = r.gap < 2.4 ? Math.min(4, r.count + 1) : 1;
    r.gap = 0; r.held = 0; r.startled = false;
    r.flinch = 1; r.bubble = 1.1; r.mood = r.count >= 3 ? 'angry' : 'ouch';
  }
  if (engaged) {
    r.held += dt; r.gap = 0; r.lastPinch = r.time;
    // 慢拉也可在持续受力后流泪；同一次捏动只触发一次，避免每帧重新生成。
    if (!r.startled && force > 0.65 && ((force - r.lastForce) / Math.max(dt, 0.001) > 3 || r.held > 0.75)) {
      r.startled = true; r.flinch = 1; r.tear = 1; r.tearAge = 0; r.bubble = 1.2;
    }
  } else {
    if (r.engaged) { r.bubble = Math.max(r.bubble, 0.65); if (r.count >= 3) r.shake = 0.65; }
    if (r.gap > 2.4) r.count = 0;
  }
  r.engaged = engaged; r.lastForce = force;
  r.flinch = Math.max(0, r.flinch - dt * 4.5);
  r.blink = reduced ? 0 : ease(r.blink, r.flinch * 0.85, dt, 0.025);
  r.mouthLeft = ease(r.mouthLeft ?? 0, rig.left, dt, 0.11);
  r.mouthRight = ease(r.mouthRight ?? 0, rig.right, dt, 0.11);
  r.blush = ease(r.blush, engaged ? clamp(force * 0.65 + r.held * 0.25) : 0, dt, engaged ? 0.3 : 0.55);
  r.anger = ease(r.anger, r.count >= 3 && (engaged || r.gap < 0.8) ? 1 : 0, dt, 0.2);
  r.bubble = Math.max(0, r.bubble - dt); r.shake = Math.max(0, r.shake - dt);
  if (r.tear > 0) { r.tearAge += dt; r.tear = Math.max(0, 1 - r.tearAge / 1.15); }
  const faceWidth = rig.scale * rig.width;
  const distance = Math.hypot(drag?.dx ?? 0, drag?.dy ?? 0);
  const avoid = reduced ? 0 : faceWidth * (rig.strength * 0.045 + r.flinch * 0.025);
  const shake = reduced ? 0 : Math.sin((0.65 - r.shake) * 16) * r.shake * 0.28;
  r.x = ease(r.x, engaged && distance > 0 ? -drag.dx / distance * avoid : 0, dt, 0.10);
  r.y = ease(r.y, reduced ? 0 : -rig.strength * faceWidth * 0.018 - r.flinch * faceWidth * 0.018, dt, 0.10);
  r.angle = ease(r.angle, reduced ? 0 : -rig.side * rig.strength * 0.045 + shake, dt, 0.07);
  // 归零后可停帧，计数在下次交互按真实间隔过期，不维持空动画。
  r.active = r.flinch > 0 || r.blink > 0 || r.mouthLeft > 0 || r.mouthRight > 0 || r.blush > 0 || r.anger > 0 || r.tear > 0 || r.bubble > 0 || r.shake > 0 || r.x !== 0 || r.y !== 0 || r.angle !== 0;
}

/** 换图、复位、切后台和关表情同时清除所有反馈，避免残留旧脸情绪。 */
export function clearReaction(reaction) { Object.assign(reaction, makeReaction()); }

/** 以同一三角网格插值关键点，装饰跟着被拉扯的脸走，不能只跟原图位置。 */
export function mapMeshPoint(mesh, point) {
  const size = Math.round(Math.sqrt(mesh.nodes.length)), last = size - 1;
  const gx = clamp(point.x) * last, gy = clamp(point.y) * last;
  const ix = Math.min(last - 1, Math.floor(gx)), iy = Math.min(last - 1, Math.floor(gy));
  const u = gx - ix, v = gy - iy, a = iy * size + ix;
  const ids = u + v <= 1 ? [a, a + 1, a + size] : [a + size + 1, a + size, a + 1];
  const weights = u + v <= 1 ? [1 - u - v, u, v] : [u + v - 1, 1 - u, 1 - v];
  return ids.reduce((p, id, i) => ({ x: p.x + mesh.nodes[id].x * weights[i], y: p.y + mesh.nodes[id].y * weights[i] }), { x: 0, y: 0 });
}

/** 用矢量绘制柔和腮红、水滴、怒气符号和双语气泡，最终合入同一 WebGL 画布供下载。 */
export function drawFeedback(ctx, mesh, rig, box, words, reduced = false) {
  if (!rig) return;
  const r = rig.reaction;
  if (!r.active) return;
  const point = p => { const n = mapMeshPoint(mesh, p); return { x: box.left + n.x * box.side, y: box.top + n.y * box.side }; };
  const mid = (a, b, t = 0.5) => ({ x: a.x * (1 - t) + b.x * t, y: a.y * (1 - t) + b.y * t });
  const points = rig.landmarks, eyeA = point(mid(points[33], points[133])), eyeB = point(mid(points[263], points[362]));
  const angle = Math.atan2(eyeB.y - eyeA.y, eyeB.x - eyeA.x), width = Math.hypot(eyeB.x - eyeA.x, eyeB.y - eyeA.y) * rig.width;
  if (width < 1) return;
  for (const [eye, mouth] of [[145, 61], [374, 291]]) {
    const cheek = point(mid(points[eye], points[mouth], 0.6));
    ctx.save(); ctx.translate(cheek.x, cheek.y); ctx.rotate(angle); ctx.scale(width, width);
    if (r.blush > 0) {
      const gradient = ctx.createRadialGradient(0, 0, 0.008, 0, 0, 0.12);
      gradient.addColorStop(0, `rgba(244,104,112,${r.blush * 0.55})`); gradient.addColorStop(1, 'rgba(244,104,112,0)');
      ctx.save(); ctx.scale(1, 0.55); ctx.fillStyle = gradient; ctx.beginPath(); ctx.arc(0, 0, 0.12, 0, Math.PI * 2); ctx.fill(); ctx.restore();
      ctx.strokeStyle = `rgba(188,65,84,${r.blush * 0.65})`; ctx.lineWidth = 0.007; ctx.lineCap = 'round';
      for (let i = -1; i <= 1; i++) { ctx.beginPath(); ctx.moveTo(i * 0.028 - 0.009, 0.014); ctx.lineTo(i * 0.028 + 0.005, -0.015); ctx.stroke(); }
    }
    ctx.restore();
  }
  if (r.tear > 0) {
    const eye = point(points[rig.side <= 0 ? 145 : 374]);
    ctx.save(); ctx.translate(eye.x, eye.y); ctx.rotate(angle); ctx.scale(width, width);
    ctx.translate(0, 0.02 + (reduced ? 0.025 : r.tearAge * 0.17)); ctx.globalAlpha = Math.min(1, r.tear * 3);
    ctx.fillStyle = '#93dcea'; ctx.strokeStyle = '#397b98'; ctx.lineWidth = 0.004;
    ctx.beginPath(); ctx.moveTo(0, -0.032); ctx.bezierCurveTo(-0.045, 0.02, -0.023, 0.044, 0, 0.044); ctx.bezierCurveTo(0.03, 0.044, 0.036, 0.018, 0, -0.032); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 0.006; ctx.beginPath(); ctx.moveTo(-0.01, 0.012); ctx.lineTo(-0.012, 0.025); ctx.stroke(); ctx.restore();
  }
  if (r.anger > 0) {
    const brow = point(points[300]);
    ctx.save(); ctx.translate(brow.x + width * 0.11, brow.y - width * 0.12); ctx.rotate(angle + 0.1); ctx.scale(width, width); ctx.globalAlpha = r.anger;
    ctx.strokeStyle = '#df614b'; ctx.lineWidth = 0.014; ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) { ctx.rotate(Math.PI / 2); ctx.beginPath(); ctx.moveTo(-0.04, -0.055); ctx.lineTo(-0.04, -0.023); ctx.quadraticCurveTo(-0.04, -0.012, -0.055, -0.012); ctx.lineTo(-0.075, -0.012); ctx.stroke(); }
    ctx.restore();
  }
  if (r.bubble > 0) {
    const forehead = point(points[10]), text = words[r.mood];
    const font = clamp(width * 0.075, 13, 21), h = font * 2, pad = font * 0.7;
    ctx.save(); ctx.font = `700 ${font}px Manrope, sans-serif`; const w = ctx.measureText(text).width + pad * 2;
    const x = clamp(forehead.x + width * 0.13, 6, Math.max(6, box.r.width - w - 6));
    const y = clamp(forehead.y - h - width * 0.08, 6, Math.max(6, box.r.height - h - 14));
    ctx.globalAlpha = Math.min(1, r.bubble * 5); ctx.fillStyle = r.mood === 'angry' ? '#f5efb5' : '#fffaf1'; ctx.strokeStyle = '#5a403d'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.roundRect(x, y, w, h, h * 0.45); ctx.fill(); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x + pad, y + h - 1); ctx.lineTo(x + pad * 0.65, y + h + font * 0.45); ctx.lineTo(x + pad * 1.8, y + h - 1); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#5a403d'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x + w / 2, y + h / 2); ctx.restore();
  }
}
