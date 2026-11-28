import { gloveCursor, createPunchGlove } from './glove.mjs';
import { makeMesh, stepMesh, pickMesh } from './physics.mjs';
import { makeExpressionRig, stepExpression, expressionField, clearExpression } from './expressions.mjs';
import { drawFeedback, clearReaction, mapMeshPoint } from './reactions.mjs';
import { makeHit, resolvePunch, startHit, stepHit, hitField, clearHit, clearHitDecorations, drawHitFeedback } from './hits.mjs';
import { createRipples, MAX_RIPPLE_STRENGTH, BOUNCY_HIT_RIPPLE_SCALE } from './ripples.mjs';
import { EYE_FRAGMENT_SHADER, createGaze } from './gaze.mjs';
import { createPortraitExpressions } from './portrait-expressions.mjs';
import { createSoftBody, computeMeshShade } from './softbody.mjs';
import { createSound } from './sound.mjs';

const legacyHitRippleStrength = { light: 0.4, comic: 0.7, bouncy: 1 };
const hitRippleAmplitudes = { off: 0, low: 0.45, normal: 0.95, high: 3.0, stronger: 3.0, max: MAX_RIPPLE_STRENGTH };
// 松手回弹三档同时联动：松手低阻尼弹簧、整头果冻余波及极弹档的松手初速度过冲。
const releaseBounceProfiles = {
  soft: { stiffnessScale: 0.95, dampingScale: 1.05, expressionDamping: 0.35, ripple: 0.9, kick: 0 },
  bouncy: { stiffnessScale: 0.82, dampingScale: 0.5, expressionDamping: 0.08, ripple: 2.4, kick: 0 },
  extreme: { stiffnessScale: 0.78, dampingScale: 0.42, expressionDamping: 0.04, ripple: 4.0, kick: 5.2 },
};

/** WebGL绘制人像网格并合入透明装饰；交互与双语文案由页面传入。 */
export function createJelly(canvas, words) {
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
  if (!gl) throw new Error('webgl');
  const shader = (type, source) => {
    const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
    return s;
  };
  const vs = shader(gl.VERTEX_SHADER, 'attribute vec2 pos; attribute vec2 uv; attribute vec3 shade; varying vec2 tex; varying vec3 vShade; void main(){tex=uv;vShade=shade;gl_Position=vec4(pos,0.,1.);}');
  const fs = shader(gl.FRAGMENT_SHADER, EYE_FRAGMENT_SHADER);
  const program = gl.createProgram();
  gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(program)}`);
  gl.useProgram(program);
  const gaze = createGaze(gl, program), portraitExpressions = createPortraitExpressions(gl, program);
  const reliefLoc = gl.getUniformLocation(program, 'uRelief');
  const positionBuffer = gl.createBuffer(), uvBuffer = gl.createBuffer(), shadeBuffer = gl.createBuffer(), indexBuffer = gl.createBuffer(), texture = gl.createTexture();
  const feedbackTexture = gl.createTexture(), feedbackPosition = gl.createBuffer(), feedbackUv = gl.createBuffer();
  const feedback = document.createElement('canvas'), feedbackContext = feedback.getContext('2d');
  gl.bindBuffer(gl.ARRAY_BUFFER, feedbackPosition); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, 1, 1, 1, -1, -1, 1, 1, 1, -1, -1, -1]), gl.STATIC_DRAW);
  gl.bindBuffer(gl.ARRAY_BUFFER, feedbackUv); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1]), gl.STATIC_DRAW);
  const pos = gl.getAttribLocation(program, 'pos'), uv = gl.getAttribLocation(program, 'uv'), shadeLoc = gl.getAttribLocation(program, 'shade');
  // 较密的网格保留眼睑和嘴角的小范围形变；软体引擎与表情场共用 81×81 网格。
  const mesh = makeMesh(81), positions = new Float32Array(mesh.nodes.length * 2);
  const shadeData = new Float32Array(mesh.nodes.length * 3), liftScratch = new Float32Array(mesh.nodes.length);
  const softbody = createSoftBody(81);
  const sound = createSound();
  const shake = { x: 0, y: 0, vx: 0, vy: 0 };
  let pendingPunch = null;
  const hit = makeHit(mesh.nodes), glove = createPunchGlove(canvas.closest('dialog')), ripples = createRipples(mesh.nodes);
  gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mesh.nodes.flatMap(n => [n.rx, n.ry])), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(uv); gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
  for (const tex of [texture, feedbackTexture]) {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }
  gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  let portraitWidth = 1;
  let image = null, pixels = null, softness = 65, drag = null, start = null, raf = 0, last = 0, destroyed = false;
  let motion = { x: 0, y: 0 }, active = false, dragged = false, paused = false, failed = false;
  let expression = null, expressionEnabled = true, reactionsEnabled = true, eyeTrackingEnabled = false, hitStyle = 'comic', punchEnabled = false;
  // 拖拽统一沿用原夸张档弹簧；每次击打单独选择弹簧，释放后保留到自然收稳。
  let elasticSpring = true;
  // 新范围显式启用；旧壁纸继续由 softness 控制，不能把旧数字解释为范围。
  let dragRange = null, dragResponse = false;
  let hover = null, hoverRub = false, guardRippleTail = false;
  const hand = { x: 0.5, y: 0.5, touching: false };
  // 弹脸皮（>= 80）启用耦合 2D 波动方程软体引擎与脖子软弹簧；宽广模式与旧壁纸沿用经典网格。
  const useSoftBody = () => dragRange !== null && dragRange >= 80 && !reduced.matches;
  // 旧壁纸缺少波纹档位，继续使用原基础击打及回弹。
  const rippleRanges = { hit: 'off', release: 'off' };
  let hitRippleAmplitude = null;
  let releaseBounce = null;
  /** 光标朝向当前形变后的脸心；没有坐标时仍可指向贴纸中心，不触发识别。 */
  const updateCursor = () => {
    const center = mapMeshPoint(mesh, expression?.center ?? { x: 0.5, y: 0.5 });
    let cursor = start ? 'grabbing' : 'grab';
    if (punchEnabled) cursor = glove.active ? 'none' : gloveCursor(hover ? center.x - hover.x : 0, hover ? center.y - hover.y : 0);
    if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
  };
  /** 沿拳路方向给舞台施加短促定向震屏，随后高频阻尼回正。 */
  const kickShake = (dirX, dirY, mag) => {
    if (reduced.matches || !(mag > 0)) return;
    const len = Math.hypot(dirX, dirY);
    const sx = len > 1e-6 ? dirX / len : (Math.random() < 0.5 ? -1 : 1);
    const sy = len > 1e-6 ? dirY / len : -0.5;
    shake.x = Math.max(-14, Math.min(14, shake.x + sx * mag));
    shake.y = Math.max(-14, Math.min(14, shake.y + sy * mag));
  };
  const clearShake = () => {
    shake.x = shake.y = shake.vx = shake.vy = 0;
    if (canvas.style.transform) canvas.style.transform = '';
  };
  const stepShake = dt => {
    if (!(shake.x || shake.y || shake.vx || shake.vy)) return false;
    if (!Number.isFinite(shake.x + shake.y + shake.vx + shake.vy)) {
      clearShake();
      return false;
    }
    const d = Math.max(0, Math.min(dt, 0.04));
    // k=1750、c=28 的半隐式欧拉单步稳定上限约 34.5ms；拆到 240Hz 子步防止掉帧时震屏指数发散甩飞画布。
    const steps = Math.max(1, Math.ceil(d * 240));
    const h = d / steps;
    const k = 1750, c = 28;
    for (let s = 0; s < steps; s++) {
      shake.vx += (-k * shake.x - c * shake.vx) * h;
      shake.vy += (-k * shake.y - c * shake.vy) * h;
      shake.x += shake.vx * h;
      shake.y += shake.vy * h;
    }
    shake.x = Math.max(-14, Math.min(14, shake.x));
    shake.y = Math.max(-14, Math.min(14, shake.y));
    shake.vx = Math.max(-400, Math.min(400, shake.vx));
    shake.vy = Math.max(-400, Math.min(400, shake.vy));
    if (Math.hypot(shake.x, shake.y) < 0.15 && Math.hypot(shake.vx, shake.vy) < 4) {
      clearShake();
      return false;
    }
    canvas.style.transform = `translate3d(${shake.x.toFixed(1)}px, ${shake.y.toFixed(1)}px, 0)`;
    return true;
  };
  /** 受击与出拳同步清理，所有生命周期入口都恢复原生光标与画布位置。 */
  const clearImpact = () => { clearHit(hit); pendingPunch = null; clearShake(); glove.clear(); updateCursor(); };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const faceWidth = () => expression ? expression.scale * expression.width : portraitWidth;
  /** 有效动作从实际受力点起波，已知脸宽和人像边界均来自当前图像。 */
  function triggerRipple(source, origin, dx, dy, strength) {
    const range = rippleRanges[source];
    if (reduced.matches || range === 'off') return;
    if (ripples.trigger({ source, x: origin.x, y: origin.y, dx, dy, range,
      faceWidth: faceWidth(), headWidth: portraitWidth, strength,
      jelly: source === 'hit' ? hitRippleAmplitude !== null : releaseBounce !== null })) guardRippleTail = true;
  }
  /** 关闭只终止本项余波，不清另一项的波或重置当前姿态。 */
  function setRippleRange(source, value) {
    if (!['off', 'local', 'face', 'head'].includes(value)) throw new Error(`Invalid ${source} ripple range: ${value}`);
    rippleRanges[source] = value;
    if (value === 'off') ripples.clear(source);
  }
  const box = () => { const r = canvas.getBoundingClientRect(); const side = Math.min(r.width, r.height) * 0.78; return { r, side, left: (r.width - side) / 2, top: (r.height - side) / 2 }; };
  const point = e => { const b = box(); return { x: (e.clientX - b.r.left - b.left) / b.side, y: (e.clientY - b.r.top - b.top) / b.side }; };
  const alphaAt = (x, y) => pixels ? pixels.data[(Math.max(0, Math.min(pixels.height - 1, Math.floor(y * pixels.height))) * pixels.width + Math.max(0, Math.min(pixels.width - 1, Math.floor(x * pixels.width)))) * 4 + 3] : 0;
  /** 每帧推进物理与绘制，异常由外层 draw 统一清理。 */
  function renderFrame(now) {
    const b = box(), dpr = Math.min(devicePixelRatio || 1, 2);
    const width = Math.round(b.r.width * dpr), height = Math.round(b.r.height * dpr);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    gl.viewport(0, 0, canvas.width, canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    const dt = last ? (now - last) / 1000 : 1 / 60; last = now;
    if (reduced.matches) ripples.clear();
    else ripples.step(dt);
    stepHit(hit, dt);
    if (hit.justReleased && pendingPunch) {
      // 顿帧解冻瞬间同步引爆三轴快抽受击、全脸波纹与轻震屏，卖足连击爆发感。
      const p = pendingPunch;
      pendingPunch = null;
      if (useSoftBody()) softbody.punch(p.x, p.y, p.dirX, p.dirY, p.power, p.bouncy, p.crit, p.combo);
      kickShake(p.dirX, p.dirY, p.shake);
      triggerRipple('hit', p, p.dirX, p.dirY, p.rippleStrength);
    }
    const shakeMoving = stepShake(dt);
    glove.step(hit.active ? hit.age : Infinity, hit.inHitstop, hit.freezeAge);
    const tracking = eyeTrackingEnabled && expressionEnabled && !reduced.matches && Boolean(expression?.eyes);
    // 宠物模式不跑人类皱眉与腮红，但带四格图集时仍需随拖拽/受击驱动猫瞳放大；关闭眼神跟随时同步归零停帧。
    const expressionActive = expression?.pet ? tracking : (expressionEnabled && !portraitExpressions.enabled);
    stepExpression(expression, dt, drag, expressionActive, reduced.matches, now / 1000, reactionsEnabled, hit);
    const gazeMoving = gaze.step(dt, tracking);
    // 四格表情在惊恐拉扯和委屈回弹时保持睁眼盯住手指，只在受击吃痛瞬间压低眼珠跟随。
    const atlasOpen = portraitExpressions.enabled ? Math.max(0, 1 - portraitExpressions.impact * 0.9) : 1;
    const open = expression ? Math.max(0, 1 - (expression.strength * 0.75 + hit.pain * 0.85 + expression.reaction.blink * 0.9)) * atlasOpen : 0;
    // 捏动拉拽期间保持充分眼珠追踪幅度，同时控制上限避免拉扯眼睑。
    const eyeOpen = drag && portraitExpressions.enabled ? Math.min(1.05, open * 1.08) : open;
    if (expression) {
      // 将平滑视线同步给表情层，驱动 2.5D 五官与轻微转头视差。
      expression.gazeX = tracking ? gaze.x * open : 0;
      expression.gazeY = tracking ? gaze.y * open : 0;
    }
    // 拖拽松手后仍沿用最软基准收稳，下一次拳击或晃动才恢复原默认参数。
    const responseSoftness = dragRange === null ? softness : dragResponse ? 100 : 65;
    const softActive = useSoftBody();
    const deformation = hitField(hit, mesh.nodes, expressionField(expression, mesh.nodes), expression, softActive);
    ripples.apply(deformation);
    let softMoving = false;
    if (softActive) {
      const safeDt = Math.max(0.004, Math.min(0.05, dt));
      const prevX = hand.x, prevY = hand.y;
      let gesture = null;
      if (drag) {
        hand.x = drag.curX; hand.y = drag.curY;
        const hvx = (hand.x - prevX) / safeDt, hvy = (hand.y - prevY) / safeDt;
        gesture = {
          mode: 'grab', fromX: prevX, fromY: prevY, toX: hand.x, toY: hand.y,
          vx: hvx, vy: hvy,
          pullX: drag.dx, pullY: drag.dy,
        };
        sound.stretch(Math.hypot(drag.dx, drag.dy), Math.hypot(hvx, hvy), !reduced.matches);
        hand.touching = false;
      } else if (hoverRub && hover && !punchEnabled) {
        hand.x = hover.x; hand.y = hover.y;
        const vx = hand.touching ? (hand.x - prevX) / safeDt : 0;
        const vy = hand.touching ? (hand.y - prevY) / safeDt : 0;
        gesture = {
          mode: 'rub',
          fromX: hand.touching ? prevX : hand.x, fromY: hand.touching ? prevY : hand.y,
          toX: hand.x, toY: hand.y, vx, vy, pullX: 0, pullY: 0,
        };
        sound.silence();
        hand.touching = true;
      } else {
        sound.silence();
        hand.touching = false;
      }
      // 命中顿帧（Hitstop）期间冻结软体积分，把脸锁死在最深凹坑+微颤上，解冻瞬间再轰然甩飞。
      softMoving = hit.inHitstop ? true : softbody.step(dt, gesture, releaseBounce ?? 'bouncy', faceWidth());
      softbody.applyToMesh(mesh.nodes, deformation);
    } else {
      // 波形和尾部回摆都经过网格保护，但不借用捏动范围来启用防翻折。
      const releaseProfile = !drag && dragResponse && elasticSpring && !reduced.matches && releaseBounce ? releaseBounceProfiles[releaseBounce] : null;
      stepMesh(mesh.nodes, dt, responseSoftness, drag, motion, deformation, elasticSpring && !reduced.matches,
        dragResponse ? dragRange : null, faceWidth(), guardRippleTail, releaseProfile);
      sound.silence();
    }
    updateCursor();
    // 正在晃动或减速停稳期间锁死四格表情不切换（忽略纯眼神跟随），等彻底停稳后再暂停一拍回平静。
    const faceWobbling = softActive
      ? (softbody.wobbling || hit.inHitstop || shakeMoving)
      : (hit.active || shakeMoving || ripples.active || mesh.nodes.some((n, i) => Math.abs(n.x - (n.rx + deformation.offsets[i * 2])) + Math.abs(n.y - (n.ry + deformation.offsets[i * 2 + 1])) > 0.008 || Math.abs(n.vx) + Math.abs(n.vy) > 0.04));
    const expressionMoving = portraitExpressions.draw(dt, drag, hit.active ? hit.age : null, expressionEnabled && !reduced.matches, faceWobbling);
    if (image) {
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuffer); gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 0, 0);
      gaze.apply(expression?.eyes, eyeOpen, tracking, expression?.pupilDilation ?? 0);
      // 3D 肉感浮雕法线与面积变化须在 positionBuffer 之前用 STREAM_DRAW 上传，兼容所有 WebGL 上下文。
      const shadeActive = !reduced.matches && (Boolean(drag) || softMoving || ripples.active || hit.active || !softActive);
      computeMeshShade(mesh.nodes, 81, shadeData, liftScratch, shadeActive);
      gl.bindBuffer(gl.ARRAY_BUFFER, shadeBuffer); gl.bufferData(gl.ARRAY_BUFFER, shadeData, gl.STREAM_DRAW);
      if (shadeLoc >= 0) { gl.enableVertexAttribArray(shadeLoc); gl.vertexAttribPointer(shadeLoc, 3, gl.FLOAT, false, 0, 0); }
      gl.uniform1f(reliefLoc, reduced.matches ? 0 : 0.95);
      for (let i = 0; i < mesh.nodes.length; i++) {
        const n = mesh.nodes[i];
        positions[i * 2] = ((b.left + n.x * b.side) / b.r.width) * 2 - 1;
        positions[i * 2 + 1] = 1 - ((b.top + n.y * b.side) / b.r.height) * 2;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer); gl.bufferData(gl.ARRAY_BUFFER, positions, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(pos); gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
      gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
    }
    const hasHitVisuals = (hit.active && hit.decorated) || hit.particles.length > 0 || hit.popups.length > 0 || hit.smears.length > 0;
    if ((expression?.reaction.active || hasHitVisuals) && feedbackContext) {
      if (feedback.width !== width || feedback.height !== height) { feedback.width = width; feedback.height = height; }
      feedbackContext.setTransform(1, 0, 0, 1, 0, 0); feedbackContext.clearRect(0, 0, width, height);
      feedbackContext.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawFeedback(feedbackContext, mesh, expression, b, words, reduced.matches);
      drawHitFeedback(feedbackContext, mesh, hit, b, words);
      // 装饰图层覆盖整张画布，绘制前必须关闭眼眶合成与 3D 浮雕光照。
      gaze.disable(); portraitExpressions.disable();
      gl.uniform1f(reliefLoc, 0);
      if (shadeLoc >= 0) gl.disableVertexAttribArray(shadeLoc);
      gl.bindTexture(gl.TEXTURE_2D, feedbackTexture); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, feedback);
      gl.bindBuffer(gl.ARRAY_BUFFER, feedbackPosition); gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, feedbackUv); gl.vertexAttribPointer(uv, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }
    // 2.5D 转头视差到位后网格停在目标偏移位，比较当前位移与目标位才能正常停帧省电。
    // 错误示范：只拿 n.x 与原位 n.rx 比较，开启眼神跟随时鼠标停住后动画帧会永远不停。
    const settled = softActive ? !softMoving : mesh.nodes.every((n, i) => Math.abs(n.x - (n.rx + deformation.offsets[i * 2])) + Math.abs(n.y - (n.ry + deformation.offsets[i * 2 + 1])) + Math.abs(n.vx) + Math.abs(n.vy) <= 0.0003);
    const moving = drag || softMoving || shakeMoving || expressionMoving || ripples.active || hit.active || hasHitVisuals || gazeMoving || (expression?.pupilDilation ?? 0) > 0.001 || expression?.strength > 0 || expression?.reaction.active || !settled;
    if (!moving) guardRippleTail = false;
    if (moving || active) raf = requestAnimationFrame(draw); else { raf = 0; last = 0; }
  }
  /** 帧异常也释放临时交互；原异常交给网页控制台或离线入口，不能静默重试。 */
  function draw(now) {
    if (destroyed || paused || failed || document.hidden) return;
    try { renderFrame(now); }
    catch (error) {
      // 错误示范：只停帧会留下拳套和隐藏光标；旧帧号还会阻断用户显式复位。
      failed = true;
      syncPlayback();
      throw error;
    }
  }
  const wake = () => { if (!raf && !destroyed && !paused && !failed && !document.hidden) raf = requestAnimationFrame(draw); };
  /** 结束交互时先清除指针状态，避免释放捕获触发的回调被当作点击。 */
  function cancelDrag() {
    const pointer = start?.pointer;
    start = null;
    drag = null;
    if (pointer != null && canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    updateCursor();
  }
  /** 用户复位或更换图片才恢复网格原位；补坐标、切后台不能复用整图复位。 */
  function reset() {
    failed = false;
    elasticSpring = true;
    dragResponse = false;
    cancelDrag();
    softbody.reset();
    sound.silence();
    hoverRub = false; hand.touching = false;
    for (const n of mesh.nodes) { n.x = n.rx; n.y = n.ry; n.vx = n.vy = 0; }
    motion = { x: 0, y: 0 };
    gaze.clear();
    clearExpression(expression);
    portraitExpressions.clear();
    clearImpact();
    ripples.clear(); guardRippleTail = false;
    wake();
  }
  const down = e => {
    if (destroyed || paused || failed || document.hidden || e.button !== 0 || start) return;
    if (!reduced.matches) sound.unlock();
    const p = point(e), picked = pickMesh(mesh, p.x, p.y, alphaAt);
    hover = p; updateCursor();
    if (eyeTrackingEnabled && expressionEnabled && !reduced.matches && expression?.eyes) {
      gaze.aim(e.clientX, e.clientY, box(), expression.origin, expression.eyes.axis);
    }
    if (!picked && !(punchEnabled && image)) return;
    canvas.setPointerCapture(e.pointerId); start = { ...p, picked, pointer: e.pointerId }; dragged = false;
    // 三档拳套共用抓取时机，移动超过阈值才捏脸；单击不抓住回弹中的网格。
    drag = punchEnabled ? null : { ...picked, dx: p.x - picked.x, dy: p.y - picked.y, curX: p.x, curY: p.y };
    if (drag) {
      hand.x = p.x; hand.y = p.y; hand.touching = false; hoverRub = false;
      dragResponse = true; wake();
    }
    updateCursor();
  };
  const move = e => {
    if (destroyed || paused || failed || document.hidden || start && start.pointer !== e.pointerId) return;
    hover = point(e); updateCursor();
    if (!start || start.pointer !== e.pointerId) {
      // 鼠标悬停路过人像时轻柔带皮揉动，离开皮肤边界或切换拳套立即停止，触屏不触发以免干扰滚动。
      if (!drag && !punchEnabled && e.pointerType === 'mouse' && useSoftBody() && image) {
        const rest = softbody.restPoint(hover.x, hover.y);
        const inside = rest.x >= 0 && rest.x <= 1 && rest.y >= 0 && rest.y <= 1 && alphaAt(rest.x, rest.y) > 20;
        hoverRub = inside;
        if (inside) wake(); else hand.touching = false;
      } else {
        hoverRub = false; hand.touching = false;
      }
      return;
    }
    const p = hover;
    dragged ||= Math.hypot(p.x - start.x, p.y - start.y) > 0.02;
    if (!start.picked || !drag && !dragged) return;
    const dx = p.x - start.picked.x, dy = p.y - start.picked.y;
    if (!drag) { hand.x = start.x; hand.y = start.y; }
    drag ??= { ...start.picked, dx: 0, dy: 0, curX: start.picked.x, curY: start.picked.y };
    const rawDist = Math.hypot(dx, dy);
    // 弹脸皮软体模式放宽到 0.54 像宽（支持拉出头框外），保持 1:1 紧跟手指不加阻力；宽广模式沿用 0.38。
    const maxPull = useSoftBody() ? 0.54 : 0.38;
    const limit = Math.max(1, rawDist / maxPull);
    drag.dx = dx / limit; drag.dy = dy / limit;
    drag.curX = start.picked.x + drag.dx; drag.curY = start.picked.y + drag.dy;
    elasticSpring = true;
    dragResponse = true;
    wake();
  };
  const leave = () => { hoverRub = false; hand.touching = false; };
  const up = e => {
    if (!start || start.pointer !== e.pointerId) return;
    const p = point(e);
    hover = p;
    dragged ||= Math.hypot(p.x - start.x, p.y - start.y) > 0.02;
    const b = box();
    const contact = punchEnabled && !dragged ? resolvePunch(mesh, expression, p, b.side, alphaAt) : null;
    const grabbed = start.picked, released = dragged ? drag : null;
    cancelDrag();
    if (released) {
      const releaseDistance = Math.hypot(released.dx, released.dy);
      const snapPinch = dragRange !== null && dragRange >= 80;
      portraitExpressions.release(releaseDistance, snapPinch);
      if (snapPinch && !reduced.matches && releaseDistance > 0.045) {
        // 补跑松手前最后一段瞬时手速，保证快甩脱手也能带出真实惯性回抽。
        const snapPower = Math.min(1, (releaseDistance - 0.04) / 0.24);
        const dirX = -released.dx / releaseDistance, dirY = -released.dy / releaseDistance;
        if (Math.hypot(released.curX - hand.x, released.curY - hand.y) > 0.004) {
          const catchUp = 0.016;
          softbody.step(catchUp, {
            mode: 'grab', fromX: hand.x, fromY: hand.y, toX: released.curX, toY: released.curY,
            vx: (released.curX - hand.x) / catchUp, vy: (released.curY - hand.y) / catchUp,
            pullX: released.dx, pullY: released.dy,
          }, releaseBounce ?? 'bouncy', faceWidth());
          hand.x = released.curX; hand.y = released.curY;
        }
        // 给软体波动方程与脖子弹簧叠加一记反抽冲量，放大“啪”地弹痛甩头感，并播放橡皮弹响音效。
        softbody.shove(released.x, released.y, dirX * 0.22 * snapPower, dirY * 0.22 * snapPower, 0, 0.20, 0.85);
        sound.snap(releaseDistance);
        guardRippleTail = true;
        if (snapPower > 0.16) {
          startHit(hit, mesh.nodes, expression, { x: released.x, y: released.y }, {
            expressionEnabled,
            proceduralPain: expressionEnabled && !portraitExpressions.enabled,
            reactionsEnabled, style: 'bouncy', reduced: false, pinchSnap: true,
            target: { onFace: Boolean(expression), center: expression?.center ?? { x: 0.5, y: 0.5 } },
          });
          elasticSpring = true;
          dragResponse = false;
        }
        triggerRipple('release', released, dirX, dirY, MAX_RIPPLE_STRENGTH * (0.55 + 0.45 * snapPower));
      } else if (releaseBounce !== null) {
        const profile = releaseBounceProfiles[releaseBounce];
        if (!reduced.matches && profile.kick > 0) {
          // 极弹档在松手瞬间补一段有界回弹初速度，让轻扯也能弹出强烈果冻感。
          for (const n of mesh.nodes) {
            const vx = (n.rx - n.x) * profile.kick, vy = (n.ry - n.y) * profile.kick;
            const limit = Math.max(1, Math.hypot(vx, vy) / 0.9);
            n.vx += vx / limit; n.vy += vy / limit;
          }
          guardRippleTail = true;
        }
        const strength = Math.min(1, releaseDistance / 0.22) * profile.ripple;
        triggerRipple('release', released, -released.dx, -released.dy, strength);
      } else {
        const strength = Math.min(1, releaseDistance / 0.24);
        triggerRipple('release', released, -released.dx, -released.dy, strength);
      }
    }
    if (reduced.matches && (grabbed || contact)) reset();
    if (contact) {
      const { point: impact, target, reach, aim } = contact;
      // 错误示范：连击时调用 clear() 会把当前受击权重瞬间归零，导致每一拳之间闪回平静微笑。
      portraitExpressions.hit();
      startHit(hit, mesh.nodes, expression, impact, {
        expressionEnabled,
        proceduralPain: expressionEnabled && !portraitExpressions.enabled,
        reactionsEnabled, style: hitStyle, reduced: reduced.matches, target,
      });
      elasticSpring = hit.bouncy;
      dragResponse = false;
      if (!reduced.matches) {
        // 夸张档的高频弹簧刚度更高，略微提高波前速度激励；软体模式下克制波纹叠加与震屏，保证五官清晰可读。
        const baseStrength = hitRippleAmplitude ?? legacyHitRippleStrength[hitStyle];
        const rawRipple = hitRippleAmplitude !== null && elasticSpring ? baseStrength * BOUNCY_HIT_RIPPLE_SCALE : baseStrength;
        const rippleStrength = useSoftBody() ? rawRipple * 0.6 : rawRipple;
        const punchPower = hitStyle === 'light' ? 0.55 : hitStyle === 'bouncy' ? 1.15 : 0.85;
        const shakeMag = hitStyle === 'light' ? 0 : (hitStyle === 'bouncy' ? 3.6 : 2.1) * (hit.crit ? 1.25 : 1);
        sound.punch(punchPower, hit.combo, hit.crit);
        if (hit.inHitstop) {
          // 接触第 1 帧先立刻压出贴脸凹坑锁进卡肉，顿帧结束一帧再轰然释放三轴快抽与震屏。
          if (useSoftBody()) softbody.dent(impact.x, impact.y, hit.directionX, hit.directionY, punchPower, hit.bouncy);
          pendingPunch = { x: impact.x, y: impact.y, dirX: hit.directionX, dirY: hit.directionY, power: punchPower, bouncy: hit.bouncy, crit: hit.crit, combo: hit.combo, shake: shakeMag, rippleStrength };
        } else {
          if (useSoftBody()) softbody.punch(impact.x, impact.y, hit.directionX, hit.directionY, punchPower, hit.bouncy, hit.crit, hit.combo);
          kickShake(hit.directionX, hit.directionY, shakeMag);
          triggerRipple('hit', impact, hit.directionX, hit.directionY, rippleStrength);
        }
        // 错误示范：移动系统指针会误伤拖拽；浮层只表现出拳，不接收输入。
        glove.start({ x: e.clientX, y: e.clientY }, { x: b.r.left + b.left + aim.x * b.side, y: b.r.top + b.top + aim.y * b.side }, hitStyle !== 'comic', reach, hit.combo);
        updateCursor();
      }
    }
    wake();
  };
  // 错误示范：cancel/lostcapture 复用正常松手入口，会把取消和释放捕获误当成击打。
  const cancel = e => { if (start?.pointer === e.pointerId) { cancelDrag(); sound.silence(); portraitExpressions.clear(); if (reduced.matches) reset(); else wake(); } };
  function jiggle() {
    elasticSpring = true;
    dragResponse = false;
    if (useSoftBody()) {
      softbody.jiggle();
    } else {
      for (const n of mesh.nodes) {
        const flex = Math.sin(n.rx * Math.PI) * Math.sin(n.ry * Math.PI);
        n.vx += Math.sin(n.ry * 7) * flex * 1.7; n.vy -= Math.sin(n.rx * 6) * flex * 1.1;
      }
    }
    wake();
  }
  /** 全窗口指针移动时按基准两眼中心计算视线目标，平滑饱和后短暂唤醒动画帧。 */
  const windowMove = e => {
    if (destroyed || paused || failed || document.hidden || !eyeTrackingEnabled || !expressionEnabled || reduced.matches || !expression?.eyes) return;
    if (gaze.aim(e.clientX, e.clientY, box(), expression.origin, expression.eyes.axis)) wake();
  };
  const resetGazeTarget = () => { if (gaze.relax()) wake(); };
  /** 暂停、后台与故障共用清理；保留软体与网格当前位移姿态，故障只经显式复位或换图解除。 */
  const syncPlayback = () => {
    if (paused || failed || document.hidden) {
      cancelAnimationFrame(raf); raf = 0; last = 0;
      cancelDrag();
      sound.setSuspended(true); hoverRub = false; hand.touching = false;
      motion = { x: 0, y: 0 };
      gaze.clear();
      clearExpression(expression);
      portraitExpressions.clear();
      clearImpact();
      ripples.clear();
    } else {
      sound.setSuspended(false);
      wake();
    }
  };
  const observer = new ResizeObserver(wake); observer.observe(canvas);
  const pointerEvents = [['pointerdown', down], ['pointerenter', move], ['pointermove', move], ['pointerleave', leave], ['pointerup', up], ['pointercancel', cancel], ['lostpointercapture', cancel]];
  for (const [name, fn] of pointerEvents) canvas.addEventListener(name, fn);
  document.addEventListener('visibilitychange', syncPlayback);
  document.addEventListener('mouseleave', resetGazeTarget);
  const hostWindow = typeof window !== 'undefined' ? window : null;
  hostWindow?.addEventListener('pointermove', windowMove);
  hostWindow?.addEventListener('blur', resetGazeTarget);
  updateCursor();
  return {
    // 真正换图才更新像素、纹理并复位；白边变化沿用原有换图行为。
    setImage(source, landmarks = null, atlas = null) {
      if (atlas && (atlas.width !== source.width * 2 || atlas.height !== source.height * 2)) {
        throw new Error('Invalid portrait expression atlas dimensions');
      }
      portraitExpressions.setAtlas(atlas);
      image = source;
      pixels = source.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, source.width, source.height);
      // 无脸坐标时复用已读透明像素的人像宽度，不为抓取尺度下载识别模型。
      let left = pixels.width, right = -1;
      for (let y = 0; y < pixels.height; y++) for (let x = 0; x < pixels.width; x++) {
        if (pixels.data[(y * pixels.width + x) * 4 + 3] > 30) { left = Math.min(left, x); right = Math.max(right, x); }
      }
      portraitWidth = right >= left ? (right - left + 1) / pixels.width : 1;
      ripples.setSilhouette((x, y) => alphaAt(x, y) > 30);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      expression = makeExpressionRig(mesh.nodes, landmarks);
      reset();
      return Boolean(expression);
    },
    // 错误示范：补坐标若调用 setImage，会释放指针捕获并让正在捏动的照片跳回原位。
    setLandmarks(landmarks) {
      hit.face = hit.vivid = false; hit.pain = 0; clearHitDecorations(hit);
      gaze.clear();
      expression = makeExpressionRig(mesh.nodes, landmarks);
      wake();
      return Boolean(expression);
    },
    setExpressionEnabled(value) { expressionEnabled = value; if (!value) { clearExpression(expression); portraitExpressions.clear(); hit.face = hit.vivid = false; hit.pain = 0; clearHitDecorations(hit); gaze.clear(); } wake(); },
    // 生动反馈单独控制；关闭时清除装饰、在飞粒子及捏动计数，保留基础五官表情和当前拖拽。
    setReactionsEnabled(value) { reactionsEnabled = value; if (!value) { if (expression) clearReaction(expression.reaction); hit.vivid = false; clearHitDecorations(hit); } wake(); },
    /** 眼神跟随鼠标独立控制；关闭时归零视线并重绘回正。 */
    setEyeTrackingEnabled(value) {
      if (typeof value !== 'boolean') throw new Error('Invalid eyeTracking: expected boolean');
      eyeTrackingEnabled = value;
      if (!value) gaze.clear();
      wake();
    },
    // 档位只选择后续拳击表现；错误示范：直接用 hitStyle 选择网格弹簧，会改变拖拽手感。
    setHitStyle(value) {
      if (!['light', 'comic', 'bouncy'].includes(value)) throw new Error(`Unknown hit style: ${value}`);
      // 切换夸张击打时结束旧脉冲，保留当前拖拽、弹簧、姿态和速度。
      if (value !== hitStyle && (value === 'bouncy' || hitStyle === 'bouncy')) clearImpact();
      hitStyle = value;
      if (value === 'light') clearHitDecorations(hit);
      wake();
    },
    /** 工具切换取消未完成手势并清除临时反馈，保留网格自然回弹。 */
    setPunchEnabled(value) {
      if (punchEnabled === value) return;
      punchEnabled = value;
      cancelDrag(); sound.silence(); clearImpact(); ripples.clear(); clearExpression(expression); portraitExpressions.clear(); wake();
    },
    /** 开关零素材 Web Audio 拳击与橡胶音效；关闭时立刻静音并休眠音频上下文。 */
    setSoundEnabled(value) {
      if (typeof value !== 'boolean') throw new Error('Invalid sound: expected boolean');
      sound.enabled = value;
    },
    // 软弹独立更新当前实例，不复位网格或借切换击打档位唤醒。
    setSoftness(value) { softness = value; wake(); },
    /** 范围即时更新，不释放当前抓取；损坏配置应保留明确错误。 */
    setDragRange(value) {
      if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error(`Invalid drag range: ${value}`);
      const wasSoft = dragRange !== null && dragRange >= 80;
      dragRange = value;
      const nowSoft = dragRange >= 80;
      if (wasSoft !== nowSoft) {
        softbody.reset(); hoverRub = false; hand.touching = false;
        if (nowSoft && drag) { hand.x = drag.x; hand.y = drag.y; }
      }
      if (drag) dragResponse = true;
      wake();
    },
    /** 只用于旧壁纸配置，保留原波及范围及随击打档位变化的幅度。 */
    setHitRippleRange(value) {
      setRippleRange('hit', value);
      hitRippleAmplitude = null;
    },
    /** 新设置只改变波纹位移，启用时始终使用整头范围。 */
    setHitRippleAmplitude(value) {
      if (typeof value !== 'string' || !Object.hasOwn(hitRippleAmplitudes, value)) throw new Error(`Invalid hit ripple amplitude: ${value}`);
      hitRippleAmplitude = hitRippleAmplitudes[value];
      setRippleRange('hit', hitRippleAmplitude === 0 ? 'off' : 'head');
    },
    /** 只用于旧壁纸配置，保留原松手余震范围及基础回弹。 */
    setReleaseRippleRange(value) {
      setRippleRange('release', value);
      releaseBounce = null;
    },
    /** 新松手回弹三档固定使用整头果冻余波，并同步调整松手弹簧阻尼。 */
    setReleaseBounce(value) {
      if (typeof value !== 'string' || !Object.hasOwn(releaseBounceProfiles, value)) throw new Error(`Invalid release bounce: ${value}`);
      releaseBounce = value;
      setRippleRange('release', 'head');
    },
    setMotion(x, y) { motion = { x: Math.max(-0.12, Math.min(0.12, x)), y: Math.max(-0.12, Math.min(0.12, y)) }; wake(); },
    setActive(value) { active = value; if (!value) motion = { x: 0, y: 0 }; wake(); },
    // 错误示范：setActive(false) 只关闭运动唤醒，不能停止拖拽和已排队的动画。
    setPaused(value) { paused = value; syncPlayback(); },
    reset, jiggle,
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      cancelDrag();
      clearImpact();
      ripples.clear();
      sound.destroy();
      glove.destroy();
      observer.disconnect();
      document.removeEventListener('visibilitychange', syncPlayback);
      document.removeEventListener('mouseleave', resetGazeTarget);
      hostWindow?.removeEventListener('pointermove', windowMove);
      hostWindow?.removeEventListener('blur', resetGazeTarget);
      for (const [name, fn] of pointerEvents) canvas.removeEventListener(name, fn);
      portraitExpressions.destroy();
      gl.deleteTexture(texture); gl.deleteTexture(feedbackTexture);
      gl.deleteBuffer(feedbackPosition); gl.deleteBuffer(feedbackUv);
      gl.deleteBuffer(positionBuffer); gl.deleteBuffer(uvBuffer); gl.deleteBuffer(shadeBuffer); gl.deleteBuffer(indexBuffer);
      gl.deleteProgram(program); gl.deleteShader(vs); gl.deleteShader(fs);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
