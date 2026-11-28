/**
 * 耦合 2D 弹性薄片软体引擎与实时形变 3D 浮雕法线计算。
 *
 * 物理仿真运行在 41×41 耦合网格上，再双线性插值写入 81×81 渲染网格，
 * 兼顾 8 倍仿真速度与细腻的五官曲面形变。
 * 皮肤位移场 u(x, y) 遵循带肉感粘滞阻尼的耦合波动方程：
 *   ü = c²∇²u − ω²·u − γ·u̇ + ν∇²u̇
 * 边缘采用自由边界（Neumann）而非刚性钉死框，允许脸皮顺滑扯出贴纸边界外而不压扁；
 * 抓取手刷核心完全锁速，按住不动绝不自行滑脱缩回；额外叠加独立脖子软弹簧。
 */

const MAX_STEPS = 40;
const HARDEST = 8;
const GRIP = 3200;
const PROD = 24;

// 松手回弹三档映射到耦合波动方程的阻尼比与脖子弹性，保持明显递进。
const BOUNCE_PROFILES = {
  soft: { wobble: 2.2, damping: 0.30, flesh: 0.42, sway: 0.85 },
  bouncy: { wobble: 2.35, damping: 0.16, flesh: 0.35, sway: 1.05 },
  extreme: { wobble: 2.5, damping: 0.115, flesh: 0.28, sway: 1.25 },
};

/** 创建 41×41 耦合软体仿真器，并映射到 renderSide×renderSide 渲染网格。 */
export function createSoftBody(renderSide = 81, simSide = 41) {
  const G = simSide - 1;
  const S = simSide;
  const N = S * S;
  const RG = renderSide - 1;
  const RS = renderSide;
  const ux = new Float32Array(N), uy = new Float32Array(N);
  const vx = new Float32Array(N), vy = new Float32Array(N);
  const ax = new Float32Array(N), ay = new Float32Array(N);
  const held = new Uint8Array(N);
  const bob = new Float32Array(RS * RS);
  const head = {
    tilt: 0, tiltV: 0, x: 0, xV: 0, y: 0, yV: 0,
    // 2.5D 纵深退缩（像被轰进屏幕深处）、受击轴向拍扁（Squash & Stretch）及连击硬直计时（Hitstun）。
    recoil: 0, recoilV: 0,
    squash: 0, squashV: 0, squashCos: 1, squashSin: 0,
    stun: 0,
  };

  const neckX = 0.5, neckY = 0.86;
  for (let j = 0; j < RS; j++) {
    const v = j / RG;
    const t = Math.max(0, Math.min(1, (0.96 - v) / 0.24));
    const w = 0.35 + 0.65 * t * t * (3 - 2 * t);
    for (let i = 0; i < RS; i++) bob[j * RS + i] = w;
  }

  let moving = 0, displaced = 0;
  let atRest = true;

  function params(tier = 'bouncy', scale = 0.55) {
    const profile = BOUNCE_PROFILES[tier] ?? BOUNCE_PROFILES.bouncy;
    const host = Math.max(0.24, Math.min(1.0, scale));
    // 空间扩散半径与手刷大小随人像脸宽缩放，大脸牵动更宽，小脸更聚拢。
    const ratio = host / 0.55;
    const reach = 0.088 * (0.45 + 0.55 * ratio);
    const grabRadius = 0.095 * (0.50 + 0.50 * ratio);
    const maxPull = 0.55;
    const w = 2 * Math.PI * profile.wobble;
    const c = reach * G * w;
    return {
      w, w2: w * w, c, c2: c * c,
      gamma: 2 * profile.damping * w,
      nu: profile.flesh * c,
      limit: (maxPull * G) ** 2,
      grabRadius: Math.max(2.0, grabRadius * G),
      rubRadius: Math.max(1.8, 0.08 * G),
      sway: profile.sway,
    };
  }

  function sampleU(gx, gy) {
    const i = Math.max(0, Math.min(G - 1, Math.floor(gx)));
    const j = Math.max(0, Math.min(G - 1, Math.floor(gy)));
    const fx = Math.max(0, Math.min(1, gx - i));
    const fy = Math.max(0, Math.min(1, gy - j));
    const a = j * S + i, b = a + 1, c = a + S, d = c + 1;
    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
    return [
      ux[a] * w00 + ux[b] * w10 + ux[c] * w01 + ux[d] * w11,
      uy[a] * w00 + uy[b] * w10 + uy[c] * w01 + uy[d] * w11,
    ];
  }

  /** 反求当前变形坐标下对应的原始休息坐标（网格单位），用于悬停轻揉滑脱判定。 */
  function restPoint(gx, gy) {
    let rx = gx, ry = gy;
    for (let n = 0; n < 3; n++) {
      const [dx, dy] = sampleU(rx, ry);
      rx = gx - dx; ry = gy - dy;
    }
    return [rx, ry];
  }

  /**
   * 在变形后的当前皮肤空间施加平顶圆形手刷：
   * 抓取模式（hardLock = true）下，手刷中心区直接完全锁死为手速（按住不动零回缩），
   * 并标记 held 防止防翻折投影把捏住的皮推出手心；悬停轻揉模式保持弹性滑脱。
   */
  function brush(hx, hy, hvx, hvy, radius, grip, dt, hardLock) {
    const r2 = radius * radius;
    if (hardLock) held.fill(0);
    for (let j = 0; j < S; j++) {
      const row = j * S;
      for (let i = 0; i < S; i++) {
        const k = row + i;
        const dx = i + ux[k] - hx;
        if (dx >= radius || dx <= -radius) continue;
        const dy = j + uy[k] - hy;
        const d2 = dx * dx + dy * dy;
        if (d2 >= r2) continue;
        const q = 1 - d2 / r2;
        const hold = Math.min(1, q * q * 2.6);
        if (hardLock && hold >= 0.98) {
          vx[k] = hvx;
          vy[k] = hvy;
          held[k] = 1;
        } else {
          const blend = 1 - Math.exp(-grip * hold * dt);
          vx[k] += (hvx - vx[k]) * blend;
          vy[k] += (hvy - vy[k]) * blend;
          if (hardLock && hold > 0.35) held[k] = 1;
        }
      }
    }
  }

  /**
   * 独立脖子与三轴受击弹簧：
   * - 连击硬直期（head.stun > 0）降低回正刚度并加重阻尼，把头压在受击退缩姿态里继续挨打，打破“不倒翁左右晃”；
   * - 停手回正阶段（速度指向原位）加重阻尼实现“快抽慢回”（Sakurai Fast Snap & Slow Recovery）。
   */
  function swayStep(p, dt, pullX, pullY) {
    if (head.stun > 0) head.stun = Math.max(0, head.stun - dt);
    const inStun = head.stun > 0 && pullX === 0 && pullY === 0;
    const w = 2 * Math.PI * 1.35, baseK = w * w, baseC = 2 * 0.28 * w;
    const tiltTo = Math.max(-0.26, Math.min(0.26, pullX * 0.32 * p.sway));
    const xTo = Math.max(-0.07, Math.min(0.07, pullX * 0.055 * p.sway));
    const yTo = Math.max(-0.07, Math.min(0.07, pullY * 0.075 * p.sway));

    // 硬直期压低回正力、拖住头不急着弹回中位；停手后回正方向采用更重的阻尼，避免节拍器来回摆。
    const kMul = inStun ? 0.24 : 1;
    const tiltReturning = (head.tilt - tiltTo) * head.tiltV < 0;
    const xReturning = (head.x - xTo) * head.xV < 0;
    const yReturning = (head.y - yTo) * head.yV < 0;
    const cTilt = baseC * (inStun ? 2.1 : tiltReturning ? 1.75 : 1.05);
    const cX = baseC * (inStun ? 2.1 : xReturning ? 1.7 : 1.05);
    const cY = baseC * (inStun ? 2.1 : yReturning ? 1.7 : 1.05);

    head.tiltV += (baseK * kMul * (tiltTo - head.tilt) - cTilt * head.tiltV) * dt;
    head.tilt = Math.max(-0.36, Math.min(0.36, head.tilt + head.tiltV * dt));
    head.xV += (baseK * kMul * (xTo - head.x) - cX * head.xV) * dt;
    head.x = Math.max(-0.11, Math.min(0.11, head.x + head.xV * dt));
    head.yV += (baseK * kMul * (yTo - head.y) - cY * head.yV) * dt;
    head.y = Math.max(-0.10, Math.min(0.10, head.y + head.yV * dt));

    // 2.5D 纵深退缩弹簧（硬直期保持微缩压制，停手后富有弹性地回弹归位）。
    const wR = 2 * Math.PI * 2.1, kR = wR * wR * (inStun ? 0.22 : 1), cR = 2 * (inStun ? 0.95 : 0.56) * wR;
    head.recoilV += (-kR * head.recoil - cR * head.recoilV) * dt;
    head.recoil = Math.max(-0.04, Math.min(0.16, head.recoil + head.recoilV * dt));

    // 轴向拍扁弹簧（Squash -> 轻微 Stretch 回弹 -> 归零，赋予 Q 弹肉感）。
    const wS = 2 * Math.PI * 3.8, kS = wS * wS, cS = 2 * 0.42 * wS;
    head.squashV += (-kS * head.squash - cS * head.squashV) * dt;
    head.squash = Math.max(-0.06, Math.min(0.14, head.squash + head.squashV * dt));

    return Math.abs(head.tiltV) + Math.abs(head.xV) + Math.abs(head.yV)
      + Math.abs(head.recoilV) * 2 + Math.abs(head.squashV) * 2
      + (Math.abs(head.tilt) + Math.abs(head.x) + Math.abs(head.y) + Math.abs(head.recoil) * 2 + Math.abs(head.squash) * 2) * 8;
  }

  function reset() {
    ux.fill(0); uy.fill(0); vx.fill(0); vy.fill(0); ax.fill(0); ay.fill(0); held.fill(0);
    Object.assign(head, {
      tilt: 0, tiltV: 0, x: 0, xV: 0, y: 0, yV: 0,
      recoil: 0, recoilV: 0, squash: 0, squashV: 0, squashCos: 1, squashSin: 0, stun: 0,
    });
    moving = displaced = 0;
    atRest = true;
  }

  /**
   * 推进一帧软体物理。
   * gesture: { fromX, fromY, toX, toY, vx, vy, mode: 'grab' | 'rub', pullX, pullY }（单位：图像 [0, 1]）。
   */
  function step(elapsed, gesture, tier = 'bouncy', scale = 0.55) {
    if (elapsed <= 0) return !atRest;
    const dtFrame = Math.max(0.001, Math.min(0.05, elapsed));
    const p = params(tier, scale);
    let grip = 0, radius = 0, hardLock = false;
    let fromX = 0, fromY = 0, toX = 0, toY = 0, hvx = 0, hvy = 0;
    let pullX = 0, pullY = 0;

    if (gesture && gesture.mode === 'grab') {
      fromX = gesture.fromX * G; fromY = gesture.fromY * G;
      toX = gesture.toX * G; toY = gesture.toY * G;
      hvx = gesture.vx * G; hvy = gesture.vy * G;
      pullX = gesture.pullX; pullY = gesture.pullY;
      radius = p.grabRadius;
      grip = GRIP;
      hardLock = true;
      atRest = false;
    } else if (gesture && gesture.mode === 'rub') {
      fromX = gesture.fromX * G; fromY = gesture.fromY * G;
      toX = gesture.toX * G; toY = gesture.toY * G;
      const [rx, ry] = restPoint(toX, toY);
      const rubSlip = 0.085;
      const dragged = Math.hypot(toX - rx, toY - ry) / G;
      const hold = Math.max(0, 1 - dragged / rubSlip);
      radius = p.rubRadius;
      grip = 460 * hold * hold;
      hvx = gesture.vx * G; hvy = gesture.vy * G;
      const speed = Math.hypot(hvx, hvy), most = rubSlip * G * 24;
      if (speed > most && speed > 1e-6) { hvx *= most / speed; hvy *= most / speed; }
      if (grip > 0.5) atRest = false;
    }

    if (atRest) return false;
    if (!hardLock) held.fill(0);

    const K = 8 * p.c2 + HARDEST * p.w2, d = p.gamma + 8 * p.nu;
    const stable = (0.8 * (Math.sqrt(d * d + 4 * K) - d)) / K;
    const reachSteps = grip > 0 && radius > 0 ? Math.ceil(Math.hypot(toX - fromX, toY - fromY) / (radius * 0.5)) : 0;
    const steps = Math.min(MAX_STEPS, Math.max(2, Math.ceil(dtFrame / stable), reachSteps));
    const dt = Math.min(dtFrame / steps, stable);
    const slowed = dtFrame / (steps * dt);
    const { c2, w2, gamma, nu, limit } = p;

    for (let s = 1; s <= steps; s++) {
      const f = s / steps;
      // 自由边界拉普拉斯耦合：头框边缘可随大幅拉扯自然延展，不再出现撞墙压扁。
      for (let j = 0; j < S; j++) {
        const row = j * S;
        const rowU = j > 0 ? row - S : row;
        const rowD = j < G ? row + S : row;
        for (let i = 0; i < S; i++) {
          const k = row + i;
          const kL = i > 0 ? k - 1 : k;
          const kR = i < G ? k + 1 : k;
          const kU = rowU + i;
          const kD = rowD + i;
          const x = ux[k], y = uy[k];
          const hard = w2 * Math.min(HARDEST, 1 + (x * x + y * y) / limit);
          ax[k] = c2 * (ux[kL] + ux[kR] + ux[kU] + ux[kD] - 4 * x) - hard * x - gamma * vx[k]
            + nu * (vx[kL] + vx[kR] + vx[kU] + vx[kD] - 4 * vx[k]);
          ay[k] = c2 * (uy[kL] + uy[kR] + uy[kU] + uy[kD] - 4 * y) - hard * y - gamma * vy[k]
            + nu * (vy[kL] + vy[kR] + vy[kU] + vy[kD] - 4 * vy[k]);
        }
      }
      for (let k = 0; k < N; k++) {
        vx[k] += ax[k] * dt; vy[k] += ay[k] * dt;
      }
      if (grip > 0) {
        brush(fromX + (toX - fromX) * f, fromY + (toY - fromY) * f, hvx * slowed, hvy * slowed, radius, grip, dt, hardLock);
      }
      const headEnergy = swayStep(p, dt, pullX, pullY);
      let maxV = 0, maxU = 0;
      const maxDisp = G * 0.65;
      for (let k = 0; k < N; k++) {
        const nx = ux[k] + vx[k] * dt;
        if (nx > maxDisp) { ux[k] = maxDisp; if (vx[k] > 0) vx[k] = 0; }
        else if (nx < -maxDisp) { ux[k] = -maxDisp; if (vx[k] < 0) vx[k] = 0; }
        else ux[k] = nx;
        const ny = uy[k] + vy[k] * dt;
        if (ny > maxDisp) { uy[k] = maxDisp; if (vy[k] > 0) vy[k] = 0; }
        else if (ny < -maxDisp) { uy[k] = -maxDisp; if (vy[k] < 0) vy[k] = 0; }
        else uy[k] = ny;
      }
      // 仅对未被手指捏住的邻接挤压区做轻量防翻折保护，绝不把捏住的皮推出手心。
      for (let j = 1; j < S; j++) {
        const row = j * S;
        for (let i = 1; i < S; i++) {
          const k = row + i;
          const dxL = 1 + ux[k] - ux[k - 1];
          if (dxL < 0.15) {
            const fix = 0.15 - dxL;
            if (held[k] && !held[k - 1]) ux[k - 1] -= fix;
            else if (held[k - 1] && !held[k]) ux[k] += fix;
            else if (!held[k] && !held[k - 1]) { ux[k - 1] -= fix * 0.5; ux[k] += fix * 0.5; }
          }
          const dyU = 1 + uy[k] - uy[k - S];
          if (dyU < 0.15) {
            const fix = 0.15 - dyU;
            if (held[k] && !held[k - S]) uy[k - S] -= fix;
            else if (held[k - S] && !held[k]) uy[k] += fix;
            else if (!held[k] && !held[k - S]) { uy[k - S] -= fix * 0.5; uy[k] += fix * 0.5; }
          }
        }
      }
      for (let k = 0; k < N; k++) {
        const vm = Math.abs(vx[k]) + Math.abs(vy[k]);
        const um = Math.abs(ux[k]) + Math.abs(uy[k]);
        if (vm > maxV) maxV = vm;
        if (um > maxU) maxU = um;
      }
      moving = maxV / G + headEnergy;
      displaced = maxU / G;
    }

    if (!Number.isFinite(moving + displaced)) { reset(); return false; }
    // 最大单点残余位移与速度均低于视觉阈值时立即收稳停帧省电。
    if (moving < 0.004 && displaced < 0.0005 && grip === 0) { reset(); return false; }
    return true;
  }

  /** 对指定落点施加真实局部物理冲量（用于松手反抽与轻戳），并解除连击硬直。 */
  function shove(u, v, du, dv, prod = 0, radiusNorm = 0.16, headKick = 0.35) {
    atRest = false;
    head.stun = 0;
    moving = Math.max(moving, 0.5);
    const cx = u * G, cy = v * G, R = Math.max(2.0, radiusNorm * G);
    for (let j = 0; j < S; j++) {
      const row = j * S;
      for (let i = 0; i < S; i++) {
        const k = row + i;
        const rx = i - cx, ry = j - cy;
        const d = Math.hypot(rx, ry) / R;
        if (d >= 1) continue;
        const wt = (1 - d * d) ** 2;
        vx[k] += (du * G * 26 - rx * prod * PROD) * wt;
        vy[k] += (dv * G * 26 - ry * prod * PROD) * wt;
      }
    }
    head.tiltV += Math.max(-3.6, Math.min(3.6, du * 3.5 * headKick));
    head.xV += Math.max(-1.0, Math.min(1.0, du * 0.8 * headKick));
    head.yV += Math.max(-1.0, Math.min(1.0, dv * 0.8 * headKick));
  }

  /**
   * 接触瞬间静态凹坑：用于 Hitstop 卡肉第 1 帧把拳面落点立刻压陷进去，
   * 保持克制深度避免五官扭曲，顿帧结束后再由 punch() 释放清脆歪头与局部回弹。
   */
  function dent(u, v, dirX, dirY, depth = 0.5, bouncy = false) {
    atRest = false;
    moving = Math.max(moving, 0.5);
    const cx = u * G, cy = v * G;
    const R = Math.max(2.0, (bouncy ? 0.16 : 0.14) * G);
    const hasDir = Math.hypot(dirX, dirY) > 1e-6;
    const shift = Math.min(0.45, depth * 0.34) * G * 0.042;
    for (let j = 0; j < S; j++) {
      const row = j * S;
      for (let i = 0; i < S; i++) {
        const k = row + i;
        const rx = i - cx, ry = j - cy;
        const d = Math.hypot(rx, ry) / R;
        if (d >= 1) continue;
        const wt = (1 - d * d) ** 2;
        if (hasDir) {
          ux[k] = Math.max(-G * 0.16, Math.min(G * 0.16, ux[k] + dirX * shift * wt));
          uy[k] = Math.max(-G * 0.16, Math.min(G * 0.16, uy[k] + dirY * shift * wt));
        } else {
          ux[k] -= rx * 0.032 * depth * wt;
          uy[k] -= ry * 0.032 * depth * wt;
        }
      }
    }
  }

  /**
   * 格斗级三轴快抽慢回受击冲量（Sakurai Fast Snap + Hitstun + 2.5D 拍扁退缩 + 1-2-3-终结技递进）：
   * 1) 受力轴局部压凹 + 垂直轴轻度侧鼓，靠 3D 浮雕光影突出肉感而不糊掉五官；
   * 2) 瞬间直接抽动姿态（Fast Snap）并叠加 2.5D 纵深微缩与整头轴向拍扁，按落点区分侧抽/上仰/低头；
   * 3) 1～3 拳快刺拳用硬直压住头持续退缩、递增受力，第 4 拳终结技（crit）爆发大幅纵深击退与拍扁回弹。
   */
  function punch(u, v, dirX, dirY, power = 1, bouncy = false, crit = false, combo = 1) {
    atRest = false;
    moving = Math.max(moving, 0.9);
    const cx = u * G, cy = v * G;
    const stepIdx = ((Math.max(1, combo) - 1) % 4); // 0, 1, 2 = 快刺拳; 3 = 终结重拳
    const escalate = 1 + stepIdx * 0.12;
    const boost = power * escalate * (crit ? 1.32 : 1) * (bouncy ? 1.15 : 1);
    const R = Math.max(2.2, (bouncy ? 0.17 : 0.14) * G);
    const hasDir = Math.hypot(dirX, dirY) > 1e-6;
    const px = hasDir ? -dirY : 0, py = hasDir ? dirX : 0;
    const push = boost * G * 4.8;
    const squeeze = boost * 2.2;
    const maxPunchSpeed = G * (crit ? 7.2 : 5.6) * (bouncy ? 1.15 : 1);
    for (let j = 0; j < S; j++) {
      const row = j * S;
      for (let i = 0; i < S; i++) {
        const k = row + i;
        const rx = i - cx, ry = j - cy;
        const d = Math.hypot(rx, ry) / R;
        if (d >= 1) continue;
        const wt = (1 - d * d) ** 2;
        // 朝有界受击目标速度做凸插值（与 hits.mjs 一致），首拳力度不变，高频连点严格收敛到 1× 目标速度。
        let tvx, tvy;
        if (hasDir) {
          const along = rx * dirX + ry * dirY;
          const perp = rx * px + ry * py;
          tvx = dirX * (push - along * squeeze * 0.5) + px * perp * squeeze;
          tvy = dirY * (push - along * squeeze * 0.5) + py * perp * squeeze;
        } else {
          tvx = -rx * boost * 6.0;
          tvy = -ry * boost * 6.0;
        }
        const speedLimit = Math.max(1, Math.hypot(tvx, tvy) / maxPunchSpeed);
        vx[k] += (tvx / speedLimit - vx[k]) * wt;
        vy[k] += (tvy / speedLimit - vy[k]) * wt;
      }
    }
    // 1. 快抽姿态与随动速度：瞬间把头抽到受击角，避免“慢悠悠摆过去再摆回来”的不倒翁感。
    const lever = hasDir ? ((u - neckX) * dirY - (v - neckY) * dirX) * 1.35 + dirX * 0.85 : 0;
    const snapSign = lever === 0 ? 0 : Math.sign(lever);
    const snapTilt = lever * (crit ? 0.11 : 0.055) * (bouncy ? 1.15 : 1);
    head.tilt = Math.max(-0.30, Math.min(0.30, head.tilt * 0.55 + snapTilt));
    const tiltKick = Math.max(-2.6, Math.min(2.6, lever * boost * (crit ? 2.1 : 1.25)));
    head.tiltV = Math.max(-2.8, Math.min(2.8, tiltKick));

    // 按落点区分三轴推击：打下巴明显上仰退缩、打额头低头顿挫、打左右颊侧推压扁。
    const snapX = dirX * (crit ? 0.036 : 0.018) * boost;
    const snapY = dirY * (crit ? 0.032 : 0.016) * boost + (dirY < -0.35 ? -0.014 : 0);
    head.x = Math.max(-0.085, Math.min(0.085, head.x * 0.55 + snapX));
    head.y = Math.max(-0.075, Math.min(0.075, head.y * 0.55 + snapY));
    head.xV = Math.max(-0.9, Math.min(0.9, dirX * boost * (crit ? 0.72 : 0.42)));
    head.yV = Math.max(-0.75, Math.min(0.75, dirY * boost * (crit ? 0.58 : 0.34)));

    // 2. 2.5D 纵深退缩（被一拳轰进屏幕深处）：连打逐拳累计退缩，终结技爆发最深退缩再弹回。
    const recoilAdd = (crit ? 0.068 : 0.028 + stepIdx * 0.008) * power * (bouncy ? 1.12 : 1);
    head.recoil = Math.min(crit ? 0.135 : 0.095, head.recoil * 0.65 + recoilAdd);
    head.recoilV = (crit ? 0.42 : 0.18) * boost;

    // 3. 受击轴向瞬时拍扁（Squash & Stretch）：整头平滑仿射压缩，五官清晰不糊。
    head.squashCos = hasDir ? dirX : (snapSign || 1);
    head.squashSin = hasDir ? dirY : 0;
    head.squash = Math.min(crit ? 0.12 : 0.075, head.squash * 0.35 + (crit ? 0.095 : 0.052) * power);
    head.squashV = (crit ? 0.55 : 0.32) * power;

    // 4. 连击硬直（Hitstun）：1～3 拳按住头不急着回中；第 4 拳终结技短硬直后带重量感缓回。
    head.stun = crit ? 0.14 : 0.30;
  }

  /** 晃一晃按钮：解除连击硬直并给整张脸施加柔和的波浪初速度与歪头晃动。 */
  function jiggle() {
    atRest = false;
    head.stun = 0;
    moving = Math.max(moving, 0.5);
    for (let j = 0; j < S; j++) {
      const row = j * S, ry = j / G;
      for (let i = 0; i < S; i++) {
        const k = row + i, rx = i / G;
        const flex = Math.sin(rx * Math.PI) * Math.sin(ry * Math.PI);
        vx[k] += Math.sin(ry * 7) * flex * G * 1.45;
        vy[k] -= Math.sin(rx * 6) * flex * G * 0.95;
      }
    }
    head.tiltV += 2.2;
  }

  /** 将 41×41 软体位移双线性插值并合并三轴受击（歪头 + 2.5D 纵深退缩 + 轴向拍扁）写入 81×81 渲染网格。 */
  function applyToMesh(nodes, deformation) {
    const offsets = deformation?.offsets;
    const cosT = Math.cos(head.tilt), sinT = Math.sin(head.tilt);
    const hx = head.x, hy = head.y;
    const zScale = 1 - head.recoil;
    const sq = head.squash, sc = head.squashCos, ss = head.squashSin;
    // 2.5D 纵深微缩与体积守恒轴向拍扁合并为单个平滑 2×2 仿射矩阵，保证五官不扭曲不糊。
    const m00 = zScale * (1 - sq * sc * sc + sq * 0.62 * ss * ss) - 1;
    const m01 = zScale * (-sq * 1.62 * sc * ss);
    const m11 = zScale * (1 - sq * ss * ss + sq * 0.62 * sc * sc) - 1;
    const invG = 1 / G;
    const scaleStep = G / RG;
    for (let rj = 0; rj < RS; rj++) {
      const gy = rj * scaleStep;
      const j0 = Math.min(G - 1, Math.floor(gy)), fy = gy - j0;
      const row0 = j0 * S, row1 = row0 + S;
      const vNorm = rj / RG;
      const ry = vNorm - neckY;
      const cdy = vNorm - 0.52;
      const rRow = rj * RS;
      for (let ri = 0; ri < RS; ri++) {
        const gx = ri * scaleStep;
        const i0 = Math.min(G - 1, Math.floor(gx)), fx = gx - i0;
        const a = row0 + i0, b = a + 1, c = row1 + i0, d = c + 1;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        const sux = (ux[a] * w00 + ux[b] * w10 + ux[c] * w01 + ux[d] * w11) * invG;
        const suy = (uy[a] * w00 + uy[b] * w10 + uy[c] * w01 + uy[d] * w11) * invG;
        const svx = (vx[a] * w00 + vx[b] * w10 + vx[c] * w01 + vx[d] * w11) * invG;
        const svy = (vy[a] * w00 + vy[b] * w10 + vy[c] * w01 + vy[d] * w11) * invG;
        const k = rRow + ri;
        const n = nodes[k];
        const uNorm = ri / RG;
        const rx = uNorm - neckX, cdx = uNorm - 0.5, bw = bob[k];
        const sdx = m00 * cdx + m01 * cdy;
        const sdy = m01 * cdx + m11 * cdy;
        const dx = sux + bw * (cosT * rx - sinT * ry - rx + hx + sdx);
        const dy = suy + bw * (sinT * rx + cosT * ry - ry + hy + sdy);
        n.x = n.rx + dx + (offsets ? offsets[k * 2] : 0);
        n.y = n.ry + dy + (offsets ? offsets[k * 2 + 1] : 0);
        n.vx = svx;
        n.vy = svy;
      }
    }
  }

  return {
    get active() { return !atRest; },
    /** 是否仍在明显晃动/减速阶段；供四格表情在停稳前锁死当前表情不切换。 */
    get wobbling() { return !atRest && (moving > 0.045 || displaced > 0.008); },
    step,
    shove,
    dent,
    punch,
    jiggle,
    applyToMesh,
    reset,
    restPoint: (u, v) => { const [rx, ry] = restPoint(u * G, v * G); return { x: rx / G, y: ry / G }; },
  };
}

/**
 * 基于任意当前变形网格实时计算 3D 肉感浮雕法线与局部面积变化（拉伸 > 0，挤压 < 0）。
 * 静止时直接清空输出，画面与原图逐像素一致；拉伸或挤压时自动产生方向光立体阴影与肤色变化。
 */
export function computeMeshShade(nodes, side, out, liftScratch, active = true) {
  if (!active) { out.fill(0); return out; }
  const G = side - 1;
  const S = side;
  out.fill(0);
  liftScratch.fill(0);
  for (let j = 1; j < G; j++) {
    const row = j * S;
    for (let i = 1; i < G; i++) {
      const k = row + i;
      const nL = nodes[k - 1], nR = nodes[k + 1], nU = nodes[k - S], nD = nodes[k + S], nC = nodes[k];
      const uxx = ((nR.x - nR.rx) - (nL.x - nL.rx)) * G * 0.5;
      const uxy = ((nD.x - nD.rx) - (nU.x - nU.rx)) * G * 0.5;
      const uyx = ((nR.y - nR.ry) - (nL.y - nL.ry)) * G * 0.5;
      const uyy = ((nD.y - nD.ry) - (nU.y - nU.ry)) * G * 0.5;
      const area = (1 + uxx) * (1 + uyy) - uxy * uyx - 1;
      out[k * 3 + 2] = area;
      const mag = Math.hypot((nC.x - nC.rx) * G, (nC.y - nC.ry) * G);
      liftScratch[k] = mag * 0.16 - Math.max(-1, Math.min(1.5, area)) * 0.9;
    }
  }
  for (let j = 1; j < G; j++) {
    const row = j * S;
    for (let i = 1; i < G; i++) {
      const k = row + i;
      out[k * 3] = (liftScratch[k + 1] - liftScratch[k - 1]) * 0.5;
      out[k * 3 + 1] = (liftScratch[k + S] - liftScratch[k - S]) * 0.5;
    }
  }
  return out;
}
