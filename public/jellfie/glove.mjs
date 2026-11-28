// 光标内嵌矢量图，网页与离线包共用，不依赖外部图片或字体。
const gloveImages = new Map();
/** 按 32 个方向复用光标；拳面尖端固定为热点，转向时不改变点击位置。 */
function gloveImage(dx, dy) {
  const direction = Math.hypot(dx, dy) < 1e-8 ? 0 : Math.round((Math.atan2(dy, dx) + Math.PI / 2) * 16 / Math.PI);
  const angle = (direction + 32) % 32;
  if (!gloveImages.has(angle)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><g transform="rotate(${angle * 11.25} 32 32)"><g transform="translate(16 28)" stroke="#492b25" stroke-width="1.5" stroke-linejoin="round"><path fill="#ef6552" d="M9 25C5 22 3 17 5 13L6 8Q6 4 10 4H22Q27 4 27 9V18Q27 23 22 25Z"/><path fill="#db493d" d="M9 23C5 21 3 17 5 14Q7 12 10 15L14 19"/><path fill="none" d="M10 8H22" stroke="#ffb4a5"/><rect x="10" y="24" width="13" height="6" rx="2" fill="#fff0d4"/></g></g></svg>`;
    gloveImages.set(angle, `data:image/svg+xml,${encodeURIComponent(svg)}`);
  }
  return gloveImages.get(angle);
}

/** 静止时使用原生光标；出拳图与光标共用同一矢量图。 */
export function gloveCursor(dx, dy) {
  return `url("${gloveImage(dx, dy)}") 32 32, crosshair`;
}

/** 单个渲染器只复用一个出拳图，加入 Sakuga 拉伸残影与卡肉压扁，不进入照片纹理或 PNG 导出。 */
export function createPunchGlove(layer = null) {
  let image = null, flight = null;
  const clear = () => { flight = null; if (image) image.style.display = 'none'; };
  /**
   * 冲出拉伸（Smear）→ 卡肉压扁颤抖（Hitstop Contact Squash）→ 阻尼回摆收回。
   * 兼容只传 age 的既有调用方式，默认 inHitstop = false。
   */
  const step = (age, inHitstop = false, freezeAge = 0) => {
    if (!flight) return;
    // 用包含顿帧在内的总耗时控制收拳，保证快速档 140ms 收手（满足 160ms 快速窗口），不拖慢连击节奏。
    if (!inHitstop && age + freezeAge >= flight.duration) { clear(); return; }
    let spring, sx, sy, jitterX = 0, jitterY = 0;
    if (inHitstop) {
      // 命中顿帧瞬间：拳套死死压进脸颊并横向压扁变宽、微微颤抖，卖足卡肉重量感。
      spring = 1.08;
      sx = 1.32; sy = 0.74;
      const vib = freezeAge * 420;
      jitterX = Math.sin(vib) * 2.4;
      jitterY = Math.cos(vib * 1.3) * 2.4;
    } else if (age < 0.026) {
      // 极速冲出 Smear Frame：沿出拳轴大幅拉长，制造肉眼追不上的出拳速度感。
      const k = age / 0.026;
      spring = 0.25 + k * 0.92;
      sx = 0.78 + k * 0.14;
      sy = 1.46 - k * 0.28;
    } else {
      const remain = Math.max(0.05, flight.duration - freezeAge - 0.026);
      const t = 0.2 + (age - 0.026) / remain * 0.8;
      spring = 2.2 * Math.exp(-3.1 * t) * Math.sin(t * Math.PI * 2);
      const scale = 1 + 0.28 * Math.max(0, spring);
      sx = scale; sy = scale;
    }
    const tx = flight.x - 32 + flight.dx * spring + jitterX;
    const ty = flight.y - 32 + flight.dy * spring + jitterY;
    // 在拳套自身方向坐标系下做轴向拉伸/压扁，再旋回世界坐标系。
    image.style.transform = `translate(${tx}px, ${ty}px) rotate(${flight.angleDeg}deg) scale(${sx}, ${sy}) rotate(${-flight.angleDeg}deg)`;
  };
  return {
    get active() { return flight !== null; },
    /** 正常完成的命中才出拳；连击时带轻微左右交替勾拳角度变化，告别机械同轨往返。 */
    start(point, center, rapid = false, reach = 0, combo = 1) {
      if (!image) {
        image = document.createElement('img');
        image.className = 'jf-punch-glove';
        image.alt = ''; image.draggable = false; image.setAttribute('aria-hidden', 'true');
        Object.assign(image.style, { position: 'fixed', left: '0', top: '0', width: '64px', height: '64px',
          pointerEvents: 'none', zIndex: '2147483647', transformOrigin: '32px 32px' });
        // 模态框处于浏览器顶层，拳套必须在同一层才能盖在舞台上。
        (layer ?? document.body).appendChild(image);
      }
      const dx = center.x - point.x, dy = center.y - point.y, distance = Math.hypot(dx, dy);
      const travel = reach || Math.min(70, distance * 0.7), ratio = distance > 1e-8 ? travel / distance : 0;
      const hookSwing = combo >= 2 ? (combo % 2 === 0 ? 7 : -7) : 0;
      const angleDeg = (distance > 1e-8 ? (Math.atan2(dy, dx) * 180 / Math.PI) + 90 : 0) + hookSwing;
      flight = { x: point.x, y: point.y, dx: dx * ratio, dy: dy * ratio, angleDeg, duration: rapid ? 0.14 : 0.46 };
      image.src = gloveImage(dx, dy); image.style.display = 'block'; step(0);
    },
    step, clear,
    /** 销毁时移除浮层，避免网页或离线作品重建后留下旧拳套。 */
    destroy() { clear(); image?.remove(); image = null; },
  };
}
