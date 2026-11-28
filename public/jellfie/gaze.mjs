/**
 * 眼眶片元着色器与全窗口视线状态控制器；网页与离线壁纸共用。
 * 人类平静格在杏仁形眼眶内刚性平移完整黑眼珠并用同眼左右真实眼白柔和补位，眼皮与睫毛不动；
 * 宠物圆眼与四格惊恐/委屈格则统一走 C2 连续球面 UV 推拉，避免无眼白猫眼或眼位偏移帧出现双层月牙断层。
 * 错误示范：在人类平静格用小幅连续 UV 扭曲替代刚性平移，或在无外露白眼白的猫眼上套用采眼白切圆盘。
 */
export const EYE_FRAGMENT_SHADER = `precision mediump float;
varying vec2 tex;
varying vec3 vShade;
uniform sampler2D image;
uniform sampler2D portraitAtlas;
uniform vec3 portraitExpression;
uniform float uRelief;
uniform vec4 leftEye;
uniform vec4 rightEye;
uniform vec4 leftIris;
uniform vec4 rightIris;
uniform vec2 eyeAxis;
uniform vec2 gaze;
uniform float gazeActive;
vec2 toUv(vec2 local, vec2 axis) {
  return vec2(local.x * axis.x - local.y * axis.y, local.x * axis.y + local.y * axis.x);
}
vec4 renderEye(vec2 uv, vec4 base, vec4 eye, vec4 iris, vec2 axis, vec2 shift) {
  if (eye.z <= 0.0001 || eye.w <= 0.0001 || iris.z <= 0.0001) return base;
  vec2 d = uv - eye.xy;
  vec2 local = vec2(d.x * axis.x + d.y * axis.y, -d.x * axis.y + d.y * axis.x);
  float nx = local.x / eye.z;
  float almond = max(0.25, 1.0 - 0.35 * nx * nx);
  float ny = local.y / (eye.w * almond);
  float rEye = sqrt(nx * nx + ny * ny);
  float socket = 1.0 - smoothstep(0.76, 1.0, rEye);
  if (socket <= 0.001) return base;
  float maxX = max(0.0, eye.z - iris.z * 0.65);
  float maxY = eye.w * 0.65;
  vec2 delta = toUv(vec2(shift.x * maxX, shift.y * maxY), axis);
  float moveMag = length(shift);
  // 采样平静图同眼左右眼白，按当前像素横向位置插值保留真实光照梯度。
  vec4 scleraL = texture2D(image, eye.xy + toUv(vec2(-eye.z * 0.66, 0.0), axis));
  vec4 scleraR = texture2D(image, eye.xy + toUv(vec2(eye.z * 0.66, 0.0), axis));
  vec4 sclera = mix(scleraL, scleraR, clamp(nx * 0.5 + 0.5, 0.0, 1.0));
  sclera.rgb *= 1.0 - 0.08 * clamp(-ny, 0.0, 1.0);
  // 原虹膜位置露出时用真实眼白补齐；视线回正时平滑退回 100% 原图。
  float oldIris = (1.0 - smoothstep(iris.z * 0.78, iris.z * 1.18, length(uv - iris.xy))) * smoothstep(0.0, 0.22, moveMag);
  vec4 filled = mix(base, sclera, oldIris);
  // 刚性平移完整黑眼珠圆盘到新位置。
  vec2 srcUv = uv - delta;
  float newIris = 1.0 - smoothstep(iris.z * 0.80, iris.z * 1.12, length(srcUv - iris.xy));
  vec4 irisCol = texture2D(image, srcUv);
  vec4 composed = mix(filled, irisCol, newIris);
  return mix(base, composed, socket);
}
// 宠物圆眼共用 C2 球面虹膜位移：平静格与四格表情使用同一组半径和纵横系数，淡入淡出不跳变、不拉扯黑眼线。
vec2 petEyeOffset(vec2 uv, vec4 eye, vec2 axis, vec2 shift, float dilation, out float tOut) {
  tOut = 0.0;
  if (eye.z <= 0.0001 || eye.w <= 0.0001) return vec2(0.0);
  vec2 d = uv - eye.xy;
  vec2 local = vec2(d.x * axis.x + d.y * axis.y, -d.x * axis.y + d.y * axis.x);
  float nx = local.x / eye.z;
  float ny = local.y / eye.w;
  float r2 = nx * nx + ny * ny;
  if (r2 >= 1.0) return vec2(0.0);
  // C2 平滑球面权重：中心瞳孔区位移最大、越靠近虹膜外缘平滑衰减为 0，绝不拖动黑眼线或眼周毛发。
  float t = 1.0 - r2;
  tOut = t;
  float falloff = t * t * (3.0 - 2.0 * t);
  // 贴合猫科纵长瞳孔特征：横向在宽阔琥珀虹膜内清晰滑动，纵向克制在 0.20 避免把竖瞳拉成断截半圆。
  vec2 gazeOffset = toUv(vec2(shift.x * eye.z * 0.34, shift.y * eye.w * 0.20), axis) * falloff;
  // 受惊/受击猫瞳放大：沿径向把中心黑瞳孔温和扩张，松手后再缓慢缩回。
  return gazeOffset + d * (dilation * 0.22 * t * t);
}
// 宠物圆眼专用球面虹膜折射：彻底替代“切圆盘+补眼白”，避免月牙断层、双高光重影和眼线拉扯。
vec4 renderPetEye(vec2 uv, vec4 base, vec4 eye, vec2 axis, vec2 shift, float dilation) {
  float t;
  vec2 offset = petEyeOffset(uv, eye, axis, shift, dilation, t);
  if (t <= 0.0) return base;
  vec4 warped = texture2D(image, uv - offset);
  float edge = smoothstep(0.0, 0.22, t);
  return vec4(mix(base.rgb, warped.rgb, edge), base.a);
}
// 四格惊恐/委屈格的睁眼幅度与眼位可能与平静格略有偏差，改用 C2 连续眼眶 UV 推拉，彻底避免定点补眼白咬出白洞或月牙缺口。
vec2 warpExpressionEye(vec2 uv, vec4 eye, vec4 iris, vec2 axis, vec2 shift, float isPet, float dilation) {
  if (isPet > 0.5) {
    float t;
    return petEyeOffset(uv, eye, axis, shift, dilation, t);
  }
  if (eye.z <= 0.0001 || eye.w <= 0.0001 || iris.z <= 0.0001) return vec2(0.0);
  float wStretch = portraitExpression.x;
  float wRebound = portraitExpression.z;
  float rx = eye.z * (1.02 + 0.14 * wStretch);
  float ry = max(eye.w * (1.10 + 1.20 * wStretch + 0.15 * wRebound), eye.z * (0.36 + 0.30 * wStretch));
  vec2 center = iris.xy + toUv(vec2(0.0, eye.z * (-0.04 * wStretch + 0.04 * wRebound)), axis);
  vec2 d = uv - center;
  vec2 local = vec2(d.x * axis.x + d.y * axis.y, -d.x * axis.y + d.y * axis.x);
  float nx = local.x / rx;
  float almond = max(0.35, 1.0 - 0.28 * nx * nx);
  float ny = local.y / (ry * almond);
  float r2 = nx * nx + ny * ny;
  if (r2 >= 1.0) return vec2(0.0);
  float t = 1.0 - r2;
  float falloff = t * t * (3.0 - 2.0 * t);
  float maxX = rx * (0.16 + 0.13 * wStretch);
  float maxY = min(ry * 0.20, eye.w * (0.18 + 0.62 * wStretch));
  return toUv(vec2(shift.x * maxX, shift.y * maxY), axis) * falloff;
}
void main() {
  float exprTotal = portraitExpression.x + portraitExpression.y + portraitExpression.z;
  float isPet = leftIris.w;
  float dilation = rightIris.w;
  vec4 col = texture2D(image, tex);
  if (gazeActive > 0.5 && exprTotal < 0.999) {
    if (isPet > 0.5) {
      col = renderPetEye(tex, col, leftEye, eyeAxis, gaze, dilation);
      col = renderPetEye(tex, col, rightEye, eyeAxis, gaze, dilation);
    } else {
      col = renderEye(tex, col, leftEye, leftIris, eyeAxis, gaze);
      col = renderEye(tex, col, rightEye, rightIris, eyeAxis, gaze);
    }
  }
  if (exprTotal > 0.001) {
    vec2 exprUv = tex;
    if (gazeActive > 0.5) {
      exprUv -= warpExpressionEye(tex, leftEye, leftIris, eyeAxis, gaze, isPet, dilation);
      exprUv -= warpExpressionEye(tex, rightEye, rightIris, eyeAxis, gaze, isPet, dilation);
    }
    // 四格成品中每格有固定透明边，轻微内缩防过滤越界；三路独立权重支持表情之间直接平滑过渡，不闪回平静帧。
    vec2 local = clamp(exprUv, vec2(0.001), vec2(0.999)) * 0.5;
    vec4 expr = vec4(0.0);
    if (portraitExpression.x > 0.001) expr += texture2D(portraitAtlas, local + vec2(0.5, 0.0)) * portraitExpression.x;
    if (portraitExpression.y > 0.001) expr += texture2D(portraitAtlas, local + vec2(0.0, 0.5)) * portraitExpression.y;
    if (portraitExpression.z > 0.001) expr += texture2D(portraitAtlas, local + vec2(0.5, 0.5)) * portraitExpression.z;
    col = mix(col, expr / exprTotal, min(1.0, exprTotal));
  }
  if (uRelief > 0.001 && col.a > 0.01) {
    // 依据网格形变梯度合成方向光阴影、柔和皮肤高光及拉伸泛白/挤压发红，静止时 vShade 为 0 不改原图。
    vec3 n = normalize(vec3(-vShade.xy * uRelief, 1.0));
    vec3 l = normalize(vec3(-0.42, -0.55, 0.72));
    float lit = dot(n, l) / l.z;
    float bump = 1.0 - n.z;
    vec3 rgb = col.rgb * clamp(mix(1.0, lit, 0.85), 0.66, 1.32);
    float stretch = clamp(vShade.z, -1.0, 2.0);
    rgb = mix(rgb, rgb * vec3(1.09, 1.06, 1.04) + 0.025, clamp(stretch * 0.45, 0.0, 0.55) * uRelief);
    rgb *= mix(vec3(1.0), vec3(0.93, 0.83, 0.81), clamp(-stretch * 1.1, 0.0, 0.65) * uRelief);
    vec3 h = normalize(l + vec3(0.0, 0.0, 1.0));
    rgb += pow(max(dot(n, h), 0.0), 26.0) * smoothstep(0.0, 0.05, bump) * 0.14 * uRelief;
    col.rgb = clamp(rgb, 0.0, 1.0);
  }
  gl_FragColor = col;
}`;

/** 维护平滑阻尼视线与着色器 uniform 绑定；所有生命周期清理统一走 clear()。 */
export function createGaze(gl, program) {
  const leftEyeLoc = gl.getUniformLocation(program, 'leftEye');
  const rightEyeLoc = gl.getUniformLocation(program, 'rightEye');
  const leftIrisLoc = gl.getUniformLocation(program, 'leftIris');
  const rightIrisLoc = gl.getUniformLocation(program, 'rightIris');
  const eyeAxisLoc = gl.getUniformLocation(program, 'eyeAxis');
  const gazeLoc = gl.getUniformLocation(program, 'gaze');
  const gazeActiveLoc = gl.getUniformLocation(program, 'gazeActive');
  let x = 0, y = 0, targetX = 0, targetY = 0;

  return {
    get x() { return x; },
    get y() { return y; },

    /** 立即归零视线与目标；换图、补坐标、暂停、关闭开关和复位共用此入口。 */
    clear() { x = y = targetX = targetY = 0; },

    /** 失焦或指针离开窗口时平滑回正，仅在有偏移时请求唤醒动画帧。 */
    relax() {
      if (!(targetX || targetY)) return false;
      targetX = targetY = 0;
      return true;
    },

    /** 按未受 2.5D 视差偏移的基准眼心计算指针方向，避免视线追着自身偏移微颤。 */
    aim(clientX, clientY, box, origin, axis) {
      if (!(box.side > 0)) return false;
      const dx = clientX - (box.r.left + box.left + origin.x * box.side);
      const dy = clientY - (box.r.top + box.top + origin.y * box.side);
      const dist = Math.hypot(dx, dy);
      const mag = dist > 1e-4 ? Math.tanh(dist / (box.side * 0.72)) : 0;
      const nx = dist > 1e-4 ? dx / dist : 0, ny = dist > 1e-4 ? dy / dist : 0;
      targetX = (nx * axis.x + ny * axis.y) * mag;
      targetY = (-nx * axis.y + ny * axis.x) * mag;
      return true;
    },

    /** 每帧指数阻尼趋近目标；到位后直接吸附并返回 false 以便渲染器停帧省电。 */
    step(dt, tracking) {
      if (!tracking) { this.clear(); return false; }
      const alpha = 1 - Math.exp(-Math.min(dt, 0.06) * 14);
      x += (targetX - x) * alpha;
      y += (targetY - y) * alpha;
      if (Math.hypot(targetX - x, targetY - y) <= 0.001) {
        x = targetX; y = targetY;
        return false;
      }
      return true;
    },

    /** 绘制人像前上传眼眶、虹膜与视线 uniform；无偏移且无瞳孔缩放或闭眼时关闭眼眶合成。 */
    apply(eyes, open, tracking, dilation = 0) {
      const petMode = Boolean(eyes?.pet);
      const petDilation = petMode ? Math.max(0, Math.min(1, dilation)) : 0;
      const active = tracking && open > 0.01 && (Math.hypot(x, y) > 0.001 || petDilation > 0.002);
      gl.uniform1f(gazeActiveLoc, active ? 1 : 0);
      if (!active) return;
      const { left, right, axis } = eyes;
      gl.uniform4f(leftEyeLoc, left.x, left.y, left.rx, left.ry);
      gl.uniform4f(rightEyeLoc, right.x, right.y, right.rx, right.ry);
      // 复用既有 vec4 尾部槽位传递宠物模式与猫瞳放大系数，保持离线包与测试 uniform 契约零变更。
      gl.uniform4f(leftIrisLoc, left.ix, left.iy, left.ir, petMode ? 1 : 0);
      gl.uniform4f(rightIrisLoc, right.ix, right.iy, right.ir, petDilation);
      gl.uniform2f(eyeAxisLoc, axis.x, axis.y);
      gl.uniform2f(gazeLoc, x * open, y * open);
    },

    /** 绘制 2D 卡通装饰图层前必须关闭眼眶合成。错误示范：不关 gazeActive 会把腮红和眼泪也跟着眼眶扭曲。 */
    disable() { gl.uniform1f(gazeActiveLoc, 0); },
  };
}
