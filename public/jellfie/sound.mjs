/**
 * 零外部音频文件的纯 Web Audio 触感音效合成器（网页与离线壁纸共用）。
 *
 * 合成三类互动音效：
 * 1. 拳击受击（punch）：低频打肉闷响 + 中频耳光体 + 高频破风脆响，连击音调递升，暴击加厚重低音与漫画轰鸣；
 * 2. 拉扯橡胶（stretch）：带通锯齿波模拟橡皮筋粘滑吱嘎声，越远音越高、手越快越响；
 * 3. 松手弹响（snap）：短促噪声爆裂模拟皮筋抽回 + 带颤音的下坠三角波模拟果冻晃动。
 * 仅在浏览器用户手势中惰性创建 AudioContext；静音或不支持 Web Audio 时零开销且不抛错。
 */

export function createSound({ volume = 0.55 } = {}) {
  let ctx = null, master = null, creak = null, creakFilter = null, creakGain = null;
  let enabled = true, suspended = false, asleep = 0;

  function boot() {
    if (!enabled || suspended) return false;
    clearTimeout(asleep);
    if (typeof window === 'undefined') return false;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    if (ctx) {
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
      return true;
    }
    try {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = volume;
      master.connect(ctx.destination);

      creak = ctx.createOscillator();
      creak.type = 'sawtooth';
      creakFilter = ctx.createBiquadFilter();
      creakFilter.type = 'bandpass';
      creakFilter.Q.value = 7;
      creakGain = ctx.createGain();
      creakGain.gain.value = 0;
      creak.connect(creakFilter).connect(creakGain).connect(master);
      creak.start();
      return true;
    } catch {
      ctx = null;
      return false;
    }
  }

  function ready() {
    return enabled && !suspended && ctx && ctx.state === 'running';
  }

  /** 同步音频主音量与上下文挂起状态（用于静音开关或暂停/切后台）。 */
  function syncAudioState() {
    if (!ctx || !master) return;
    clearTimeout(asleep);
    const active = enabled && !suspended;
    master.gain.setTargetAtTime(active ? volume : 0, ctx.currentTime, 0.02);
    if (active) {
      if (ctx.state !== 'running') ctx.resume().catch(() => {});
    } else {
      if (creakGain) creakGain.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
      if (suspended) {
        ctx.suspend().catch(() => {});
      } else {
        asleep = setTimeout(() => { if (ctx && (!enabled || suspended)) ctx.suspend().catch(() => {}); }, 260);
      }
    }
  }

  /** 拳击命中音效：低频重拳闷响 + 中频肉感拍击 + 高频清脆爆裂，连击递升音调。 */
  function punch(power = 0.85, combo = 1, crit = false) {
    if (!enabled || suspended) return;
    if (!boot() || !ctx) return;
    const play = () => {
      if (!ctx || !enabled || suspended) return;
      const now = ctx.currentTime;
      const intensity = Math.max(0.25, Math.min(1.25, power));
      // 按 1-2-3-终结技 4 拍递升音调：前三拳干脆阶梯抬高，第 4 拳终结技沉底轰鸣。
      const beat = ((Math.max(1, combo) - 1) % 4);
      const comboLift = crit ? 1.18 : 1 + beat * 0.085;

      // 1. Sub-bass 重拳打肉闷响（终结技下潜至 32Hz 更有轰飞感）
      const thump = ctx.createOscillator();
      thump.type = 'sine';
      thump.frequency.setValueAtTime((crit ? 168 : 132) * comboLift, now);
      thump.frequency.exponentialRampToValueAtTime(crit ? 32 : 46, now + (crit ? 0.165 : 0.095));
      const thumpGain = ctx.createGain();
      thumpGain.gain.setValueAtTime(0.0001, now);
      thumpGain.gain.exponentialRampToValueAtTime((crit ? 0.68 : 0.42) * intensity, now + 0.004);
      thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + (crit ? 0.19 : 0.11));
      thump.connect(thumpGain).connect(master);
      thump.start(now); thump.stop(now + 0.20);

      // 2. 中频拍击体（肉感 slap）
      const slap = ctx.createOscillator();
      slap.type = 'triangle';
      slap.frequency.setValueAtTime(340 * comboLift, now);
      slap.frequency.exponentialRampToValueAtTime(92, now + 0.055);
      const slapGain = ctx.createGain();
      slapGain.gain.setValueAtTime(0.0001, now);
      slapGain.gain.exponentialRampToValueAtTime(0.26 * intensity, now + 0.004);
      slapGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);
      slap.connect(slapGain).connect(master);
      slap.start(now); slap.stop(now + 0.075);

      // 3. 高频清脆爆裂（漫画 CRACK / 啪）
      const dur = crit ? 0.065 : 0.045;
      const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 1.8;
      const crack = ctx.createBufferSource();
      crack.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = (crit ? 1900 : 1550) * comboLift;
      filter.Q.value = 1.8;
      const crackGain = ctx.createGain();
      crackGain.gain.value = (crit ? 0.55 : 0.38) * intensity;
      crack.connect(filter).connect(crackGain).connect(master);
      crack.start(now);

      // 4. 暴击附加一记卡通高频鸣响
      if (crit) {
        const zing = ctx.createOscillator();
        zing.type = 'sawtooth';
        zing.frequency.setValueAtTime(560, now + 0.01);
        zing.frequency.exponentialRampToValueAtTime(160, now + 0.14);
        const zFilter = ctx.createBiquadFilter();
        zFilter.type = 'lowpass';
        zFilter.frequency.value = 1400;
        const zGain = ctx.createGain();
        zGain.gain.setValueAtTime(0.0001, now + 0.01);
        zGain.gain.exponentialRampToValueAtTime(0.18, now + 0.02);
        zGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
        zing.connect(zFilter).connect(zGain).connect(master);
        zing.start(now + 0.01); zing.stop(now + 0.16);
      }
    };
    if (ctx.state === 'running') play();
    else ctx.resume().then(play, () => {});
  }

  /** 拉扯过程中的橡胶吱嘎声：越远音越高、手速越快越响，停手立刻静音。 */
  function stretch(pull, speed, active) {
    if (!ready() || !creak || !creakGain || !creakFilter) return;
    const now = ctx.currentTime;
    if (!active) {
      creakGain.gain.setTargetAtTime(0, now, 0.02);
      return;
    }
    const pitch = 155 + Math.min(1, pull * 1.8) * 560;
    creak.frequency.setTargetAtTime(pitch, now, 0.03);
    creakFilter.frequency.setTargetAtTime(pitch * 3.0, now, 0.03);
    const grit = 0.58 + Math.random() * 0.42;
    const loud = Math.min(1, speed * 0.85) * 0.14 * grit;
    creakGain.gain.setTargetAtTime(loud, now, 0.025);
  }

  /** 松手回弹：短促皮筋抽回爆裂 + 带颤音的卡通果冻 Boing。 */
  function snap(pulled) {
    if (creakGain && ctx) creakGain.gain.setTargetAtTime(0, ctx.currentTime, 0.018);
    if (!enabled || suspended) return;
    if (!boot() || !ctx) return;
    const play = () => {
      if (!ctx || !enabled || suspended) return;
      const size = Math.min(1, pulled * 2.6);
      if (size < 0.08) return;
      const now = ctx.currentTime;

      const len = Math.max(1, Math.floor(ctx.sampleRate * 0.048));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
      const pop = ctx.createBufferSource();
      pop.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1450;
      const popGain = ctx.createGain();
      popGain.gain.value = 0.34 * size;
      pop.connect(filter).connect(popGain).connect(master);
      pop.start(now);

      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(190 + size * 250, now);
      osc.frequency.exponentialRampToValueAtTime(72, now + 0.52);
      const wobble = ctx.createOscillator();
      wobble.frequency.value = 9 + size * 5;
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(48 * size, now);
      depth.gain.exponentialRampToValueAtTime(1, now + 0.55);
      wobble.connect(depth).connect(osc.frequency);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.30 * size, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);
      osc.connect(gain).connect(master);
      osc.start(now); wobble.start(now);
      osc.stop(now + 0.68); wobble.stop(now + 0.68);
    };
    if (ctx.state === 'running') play();
    else ctx.resume().then(play, () => {});
  }

  return {
    get enabled() { return enabled; },
    set enabled(value) {
      enabled = Boolean(value);
      if (enabled && !suspended) boot();
      syncAudioState();
    },
    /** 暂停、切后台或故障时挂起音频上下文，防止已排程的拳击与弹响在后台继续出声。 */
    setSuspended(value) {
      const next = Boolean(value);
      if (suspended === next) return;
      suspended = next;
      syncAudioState();
    },
    unlock: boot,
    punch,
    stretch,
    snap,
    silence() {
      if (creakGain && ctx) creakGain.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
    },
    destroy() {
      enabled = false;
      clearTimeout(asleep);
      if (ctx) ctx.close().catch(() => {});
      ctx = master = creak = creakFilter = creakGain = null;
    },
  };
}
