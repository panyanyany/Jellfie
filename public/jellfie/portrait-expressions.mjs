const clamp = value => Math.max(0, Math.min(1, value));
const ease = value => { const t = clamp(value); return t * t * (3 - 2 * t); };
const approach = (current, target, dt, tau) => {
  const next = current + (target - current) * (1 - Math.exp(-dt / tau));
  return Math.abs(next - target) < 0.001 ? target : next;
};

/**
 * 把四格表情与网格解耦。换作品时上传一次，交互时用三路独立阻尼权重
 * `portraitExpression = (stretch, impact, rebound)` 平滑混合，避免表情硬切或闪回平静帧。
 */
export function createPortraitExpressions(gl, program) {
  const sampler = gl.getUniformLocation(program, 'portraitAtlas');
  const mix = gl.getUniformLocation(program, 'portraitExpression');
  let texture = null, enabled = false;
  let wStretch = 0, wImpact = 0, wRebound = 0;
  // 运动锁定状态：晃动与减速期间锁死单一表情，停稳后再暂停一拍，最后干脆回平静，避免边晃边切脸眼花。
  let lockedMode = null, lockedStrength = 0, settlePause = 0;

  const disable = () => { if (enabled) gl.uniform3f(mix, 0, 0, 0); };
  return {
    get enabled() { return enabled; },
    /** 当前表情图集混合总权重。 */
    get blend() { return Math.min(1, wStretch + wImpact + wRebound); },
    /** 当前受击吃痛权重，供眼珠跟随在闭眼/皱眉吃痛期间让位，惊恐与委屈格保持睁眼盯手指。 */
    get impact() { return wImpact; },
    /** 四格纹理放在独立纹理单元，离线单图和装饰图层仍走原单元。 */
    setAtlas(atlas) {
      if (!atlas) {
        if (enabled) { disable(); gl.uniform1i(sampler, 0); }
        enabled = false;
        return;
      }
      gl.activeTexture(gl.TEXTURE1);
      try {
        if (!texture) {
          texture = gl.createTexture();
          if (!texture) throw new Error('Unable to allocate portrait expression texture');
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        } else gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
        gl.uniform1i(sampler, 1);
        enabled = true;
      } finally {
        gl.activeTexture(gl.TEXTURE0);
      }
    },
    release(distance, snapSting = false) {
      const strength = ease((distance - 0.02) / 0.10);
      if (strength <= 0) return;
      if (snapSting && distance > 0.065) {
        // 大幅弹脸皮松手：全程锁死吃痛格直到脸完全停稳，再暂停 0.45s 后一次性回平静。
        lockedMode = 'impact';
        lockedStrength = 1;
        settlePause = 0.45;
      } else {
        // 轻拉松手：全程锁死委屈回弹格直到停稳，再暂停 0.55s 后一次性回平静。
        lockedMode = 'rebound';
        lockedStrength = strength;
        settlePause = 0.55;
      }
    },
    /** 每次拳击命中续期受击表情并取消回弹，连击与晃动期间不闪回平静或其他表情。 */
    hit() {
      lockedMode = 'impact';
      lockedStrength = 1;
      settlePause = 0.45;
    },
    clear() {
      wStretch = wImpact = wRebound = 0;
      lockedMode = null; lockedStrength = 0; settlePause = 0;
    },
    /**
     * 运动锁定表情状态机：
     * - 晃动/减速阶段（settling === true）锁死当前表情不倒计时，绝不在画面未停稳时半透明切脸；
     * - 完全停稳后先清晰停顿一拍（settlePause），再一次性干脆淡回平静。
     */
    draw(elapsed, drag, hitAge, animate, settling = false) {
      if (!enabled) return false;
      const dt = Math.max(0, Math.min(elapsed, 0.06));
      if (!animate) {
        this.clear();
        gl.uniform3f(mix, 0, 0, 0);
        return false;
      }
      let targetStretch = 0, targetImpact = 0, targetRebound = 0;
      if (drag) {
        lockedMode = null; lockedStrength = 0; settlePause = 0;
        targetStretch = ease((Math.hypot(drag.dx, drag.dy) - 0.012) / 0.085);
      } else {
        if (!lockedMode && hitAge !== null && hitAge < 0.35) {
          lockedMode = 'impact';
          lockedStrength = 1;
          settlePause = 0.45;
        }
        if (lockedMode) {
          if (!settling) settlePause = Math.max(0, settlePause - dt);
          if (settlePause > 0 || settling) {
            if (lockedMode === 'impact') targetImpact = lockedStrength;
            else targetRebound = lockedStrength;
          } else {
            lockedMode = null;
            lockedStrength = 0;
          }
        }
      }
      // 切入迅速、停稳后一次性干脆淡回（tau=0.14s），避免长时间半透明重影。
      wStretch = approach(wStretch, targetStretch, dt, targetStretch > wStretch ? 0.055 : 0.09);
      wImpact = approach(wImpact, targetImpact, dt, targetImpact > wImpact ? 0.03 : 0.14);
      wRebound = approach(wRebound, targetRebound, dt, targetRebound > wRebound ? 0.06 : 0.14);
      if (wStretch < 0.002) wStretch = 0;
      if (wImpact < 0.002) wImpact = 0;
      if (wRebound < 0.002) wRebound = 0;
      gl.uniform3f(mix, wStretch, wImpact, wRebound);
      return lockedMode !== null || wStretch > 0 || wImpact > 0 || wRebound > 0;
    },
    disable,
    destroy() { if (texture) gl.deleteTexture(texture); },
  };
}
