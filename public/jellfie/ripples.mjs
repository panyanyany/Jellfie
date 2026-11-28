const speed = 2.2;
const tail = 0.52;
const period = 0.27;
const maxPulses = 6;
const maxOffset = 0.022;
const jellyFront = 0.045;
// 最高档与波形保护共用上限；夸张档高频弹簧的波纹激励倍率同步在此处定义，避免跨文件暗合魔数。
export const MAX_RIPPLE_STRENGTH = 6;
export const BOUNCY_HIT_RIPPLE_SCALE = 1.15;
const MAX_RIPPLE_GAIN = MAX_RIPPLE_STRENGTH * BOUNCY_HIT_RIPPLE_SCALE;

/** 按图片归一坐标计算波及距离，百分比与档位的转换由调用方负责。 */
function waveRadius(range, faceWidth, headWidth) {
  switch (range) {
    case 'off': return 0;
    case 'local': return faceWidth * 0.5;
    case 'face': return faceWidth * 1.25;
    case 'head': return Math.min(Math.SQRT2, Math.max(faceWidth * 1.25, headWidth * 1.5));
    default: throw new Error(`Invalid ripple range: ${range}`);
  }
}

/** 波纹在形变目标上叠加传播；果冻击打波同时在波前注入有界速度脉冲，避免连击抵消。 */
export function createRipples(nodes) {
  const pulses = [];
  let silhouette = null;
  return {
    get active() { return pulses.length > 0; },

    /** 换图时用透明度测量到轮廓的距离，逐帧只读预先算好的软边权重。 */
    setSilhouette(isOpaque) {
      const side = Math.sqrt(nodes.length), edge = side - 1;
      const distances = Float32Array.from(nodes, (n, i) => {
        const x = i % side, y = Math.floor(i / side);
        return isOpaque(n.rx, n.ry) ? Math.min(x, y, edge - x, edge - y) : 0;
      });
      for (const step of [1, -1]) {
        for (let i = step > 0 ? 0 : nodes.length - 1; i >= 0 && i < nodes.length; i += step) {
          const x = i % side, y = Math.floor(i / side);
          const canCross = step > 0 ? y > 0 : y < edge;
          if (step > 0 ? x > 0 : x < edge) distances[i] = Math.min(distances[i], distances[i - step] + 1);
          if (!canCross) continue;
          const adjacent = i - step * side;
          distances[i] = Math.min(distances[i], distances[adjacent] + 1);
          if (x > 0) distances[i] = Math.min(distances[i], distances[adjacent - 1] + Math.SQRT2);
          if (x < edge) distances[i] = Math.min(distances[i], distances[adjacent + 1] + Math.SQRT2);
        }
      }
      silhouette = distances.map(distance => {
        const blend = Math.max(0, Math.min(1, (distance - 1) / (edge * 0.08)));
        // 外缘保留适度柔弹，让发梢与轮廓顺着果冻波自然抖动而不发紧。
        return 0.55 + 0.45 * blend * blend * (3 - 2 * blend);
      });
    },

    /** 连点即时起波，仅保留最新几次；静止或关闭档不创建动画。 */
    trigger({ source, x, y, dx, dy, range, faceWidth, headWidth, strength, jelly = false }) {
      const radius = waveRadius(range, faceWidth, headWidth);
      if (!(radius > 0 && strength > 0)) return false;
      const direction = Math.hypot(dx, dy);
      const gain = Math.min(strength, MAX_RIPPLE_GAIN);
      const strong = gain > 1;
      // 果冻波在波前掠过节点时注入帧率无关的有界速度冲击，并辅以轻度回弹引导。
      // 错误示范：只叠加长尾正弦位置波，快速连击（约半周期 140-190ms）时会正负反相抵消，越连点越轻微。
      const travelSpeed = jelly ? 2.0 : speed;
      const cycle = jelly ? 0.34 : strong ? 0.44 : period;
      const decay = jelly ? 0.44 : strong ? 0.78 : tail;
      pulses.push({
        source, x, y, radius, age: 0, prevAge: 0, end: radius / travelSpeed + decay,
        travelSpeed, jelly, decay, cycle, limit: maxOffset * Math.max(1, gain),
        ux: direction > 1e-8 ? dx / direction : 0,
        uy: direction > 1e-8 ? dy / direction : 0,
        centered: direction <= 1e-8,
        gain,
        // 小脸的波及距离较短，等比例限制位移，避免短过渡被推得过陡。
        amplitude: Math.min(maxOffset * gain, radius * 0.16),
      });
      if (pulses.length > maxPulses) pulses.shift();
      return true;
    },

    /** 与网格共用帧时间上限，移除已传完且完全衰减的波。 */
    step(dt) {
      const elapsed = Math.max(0, Math.min(dt, 0.06));
      for (let i = pulses.length - 1; i >= 0; i--) {
        const pulse = pulses[i];
        pulse.prevAge = pulse.age;
        pulse.age += elapsed;
        if (pulse.age >= pulse.end) pulses.splice(i, 1);
      }
    },

    /**
     * 逐点延迟到达，并在波及边界平滑淡出。
     * 错误示范：整张脸同时套同一个位移，会变成摇晃而看不到传播。
     */
    apply(field) {
      if (!pulses.length) return field;
      const limit = pulses.reduce((largest, pulse) => Math.max(largest, pulse.limit), maxOffset);
      for (let i = 0; i < nodes.length; i++) {
        let offsetX = 0, offsetY = 0;
        for (const pulse of pulses) {
          const dx = nodes[i].rx - pulse.x, dy = nodes[i].ry - pulse.y;
          const distance = Math.sqrt(dx * dx + dy * dy);
          const arrival = distance / pulse.travelSpeed;
          const timeSinceArrival = pulse.age - arrival;
          if (distance >= pulse.radius || timeSinceArrival <= 0 || timeSinceArrival >= pulse.decay) continue;
          const edge = Math.min(1, (1 - distance / pulse.radius) * 5);
          const spatial = edge * edge * (3 - 2 * edge) * (1 - 0.2 * distance / pulse.radius);
          const silhouetteWeight = pulse.jelly ? (silhouette?.[i] ?? 1) : 1;
          // 果冻波以出拳/回弹动量为主、辅以平滑向外挤开的径向分量；正中命中对称向外荡开。
          // 旧击打和旧松手范围仍由原来的方向场带动。
          const radial = pulse.jelly
            ? (pulse.centered ? 0.85 : 0.35) / (distance + 0.08)
            : 0.35 / Math.max(distance, 0.055);
          const carry = pulse.jelly ? 0.72 : 1;
          const dirX = carry * pulse.ux + radial * dx;
          const dirY = carry * pulse.uy + radial * dy;
          if (pulse.jelly) {
            // 在波前短窗口内用解析积分注入有界速度脉冲，避免连击时反相抵消且与帧率无关。
            const a0 = Math.max(0, Math.min(jellyFront, pulse.prevAge - arrival));
            const a1 = Math.max(0, Math.min(jellyFront, timeSinceArrival));
            if (a1 > a0) {
              const frac = 0.5 * (Math.cos(Math.PI * a0 / jellyFront) - Math.cos(Math.PI * a1 / jellyFront));
              const kick = pulse.amplitude * 9.5 * spatial * silhouetteWeight;
              const tvx = kick * dirX, tvy = kick * dirY;
              const maxSpeed = 0.34 * pulse.gain;
              const vLimit = Math.max(1, Math.hypot(tvx, tvy) / maxSpeed);
              nodes[i].vx += (tvx / vLimit - nodes[i].vx * 0.55) * frac;
              nodes[i].vy += (tvy / vLimit - nodes[i].vy * 0.55) * frac;
            }
          }
          const envelope = (1 - timeSinceArrival / pulse.decay) ** 2;
          const temporal = envelope * Math.sin(timeSinceArrival * 2 * Math.PI / pulse.cycle);
          const shift = pulse.amplitude * (pulse.jelly ? 0.32 : 1) * spatial * temporal * silhouetteWeight;
          offsetX += shift * dirX;
          offsetY += shift * dirY;
        }
        const bound = Math.max(1, Math.sqrt(offsetX * offsetX + offsetY * offsetY) / limit);
        field.offsets[i * 2] += offsetX / bound;
        field.offsets[i * 2 + 1] += offsetY / bound;
      }
      // 消耗本帧已处理的速度脉冲窗口，保证同一帧重复调用 apply(field) 幂等不重复加速。
      for (const pulse of pulses) pulse.prevAge = pulse.age;
      return field;
    },

    /** 关闭单项只清对应波；生命周期清理清除全部波。 */
    clear(source) {
      if (source === undefined) { pulses.length = 0; return; }
      for (let i = pulses.length - 1; i >= 0; i--) {
        if (pulses[i].source === source) pulses.splice(i, 1);
      }
    },
  };
}
