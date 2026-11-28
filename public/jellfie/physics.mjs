/** 建立有原位锚点的网格；位置、速度都使用图片归一坐标。 */
export function makeMesh(size = 33) {
  const nodes = [], indices = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    nodes.push({ x: x / (size - 1), y: y / (size - 1), rx: x / (size - 1), ry: y / (size - 1), vx: 0, vy: 0 });
    if (x < size - 1 && y < size - 1) {
      const a = y * size + x;
      indices.push(a, a + 1, a + size, a + 1, a + size + 1, a + size);
    }
  }
  return { nodes, indices: new Uint16Array(indices) };
}

/** 仅修正将翻折的局部三角形；复用方形拓扑，不减弱整图拉伸或增加耗散。 */
function preserveOrientation(nodes, dt, previous) {
  const side = Math.sqrt(nodes.length), minimumArea = 0.02 / (side - 1) ** 2;
  const project = (a, b, c) => {
    const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    // 留出求解余量，避免相邻修正把节点反复推回同一阈值而耗尽迭代。
    if (area >= minimumArea * 0.5) return false;
    const gradients = [[a, b.y - c.y, c.x - b.x], [b, c.y - a.y, a.x - c.x], [c, a.y - b.y, b.x - a.x]];
    const norm = gradients.reduce((sum, [, x, y]) => sum + x * x + y * y, 0);
    if (norm < 1e-16) throw new Error('Degenerate portrait triangle');
    const scale = (minimumArea - area) / norm;
    for (const [node, gx, gy] of gradients) {
      const dx = gx * scale, dy = gy * scale;
      node.x += dx; node.y += dy;
      // 投影位置须同步速度，否则下一子步会沿旧速度再次穿过邻点。
      node.vx += dx / dt; node.vy += dy / dt;
    }
    return true;
  };
  // 狭长拉伸释放时相邻约束会反复影响；有修正才继续，正常帧只扫描一遍。
  for (let pass = 0; pass < 64; pass++) {
    let corrected = false;
    for (let y = 0; y < side - 1; y++) for (let x = 0; x < side - 1; x++) {
      const a = y * side + x;
      corrected = project(nodes[a], nodes[a + 1], nodes[a + side]) || corrected;
      corrected = project(nodes[a + 1], nodes[a + side + 1], nodes[a + side]) || corrected;
    }
    if (!corrected) return;
  }
  // 有限次投影只能改善形状，不能当作方向保证；逐一检查最终结果。
  for (let y = 0; y < side - 1; y++) for (let x = 0; x < side - 1; x++) {
    const i = y * side + x, a = nodes[i], b = nodes[i + 1], c = nodes[i + side], d = nodes[i + side + 1];
    const first = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const second = (d.x - b.x) * (c.y - b.y) - (d.y - b.y) * (c.x - b.x);
    if (first <= 0 || second <= 0) { acceptSafeMoves(nodes, previous, dt); return; }
  }
}

/** 投影未能解开折叠时，从上一安全网格逐点接受位移；每次只移动一个点，面积是位移的线性函数。 */
function acceptSafeMoves(nodes, previous, dt) {
  const side = Math.sqrt(nodes.length), proposed = new Float64Array(nodes.length * 2);
  for (let i = 0; i < nodes.length; i++) {
    proposed[i * 2] = nodes[i].x; proposed[i * 2 + 1] = nodes[i].y;
    nodes[i].x = previous[i * 2]; nodes[i].y = previous[i * 2 + 1];
  }
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i], dx = proposed[i * 2] - n.x, dy = proposed[i * 2 + 1] - n.y;
    let fraction = 1;
    const constrain = (ia, ib, ic) => {
      if (i !== ia && i !== ib && i !== ic) return;
      const a = nodes[ia], b = nodes[ib], c = nodes[ic];
      const area = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
      // 前一子步和已接受的移动都保持正向；损坏状态必须带堆栈报错，不能静默吞掉。
      if (!(area > 0)) throw new Error('Invalid portrait orientation before vertex move');
      const gx = i === ia ? b.y - c.y : i === ib ? c.y - a.y : a.y - b.y;
      const gy = i === ia ? c.x - b.x : i === ib ? a.x - c.x : b.x - a.x;
      const delta = gx * dx + gy * dy;
      // 保留当前面积的一半作为内侧余量，避免浮点数落在恰好共线的边界。
      if (delta < 0) fraction = Math.min(fraction, area * 0.5 / -delta);
    };
    const x = i % side, y = Math.floor(i / side);
    for (let cy = Math.max(0, y - 1); cy <= Math.min(side - 2, y); cy++) {
      for (let cx = Math.max(0, x - 1); cx <= Math.min(side - 2, x); cx++) {
        const a = cy * side + cx;
        constrain(a, a + 1, a + side); constrain(a + 1, a + side + 1, a + side);
      }
    }
    const xNext = n.x + dx * fraction, yNext = n.y + dy * fraction;
    n.vx += (xNext - proposed[i * 2]) / dt; n.vy += (yNext - proposed[i * 2 + 1]) / dt;
    n.x = xNext; n.y = yNext;
  }
}

/** 每步最多1/120秒，低帧率不改变阻尼，也不会造成弹簧数值爆炸。 */
export function stepMesh(nodes, elapsed, softness, drag, motion = { x: 0, y: 0 }, deformation = null, elastic = false, dragRange = null, dragScale = 1, guardOrientation = false, releaseBounce = null) {
  const steps = Math.max(1, Math.ceil(Math.min(elapsed, 0.06) * 120));
  const dt = Math.min(elapsed, 0.06) / steps;
  // 每个子步复用同一快照；范围拖拽及波纹可防翻折，普通旧路径无需快照。
  const previous = dragRange !== null || guardOrientation ? new Float64Array(nodes.length * 2) : null;
  const baseStiffness = 160 - softness * 1.1;
  // 松手自由回弹可按档位降低阻尼并略微柔化刚度，让果冻连续 Q 弹回荡；按住拖拽保持原参数。
  const release = !drag ? releaseBounce : null;
  // 夸张保留既有弹力范围，软弹独立调整耗散；65% 沿用原有刚度与耗散。
  const stiffness = (elastic ? 180 + baseStiffness * 2.5 : baseStiffness) * (release?.stiffnessScale ?? 1);
  // 越软越少耗散；错误示范：只降低刚度会让软档的阻尼比升高，回摆反而减小。
  // 高频弹簧保留较多耗散，让最软端的连击稳定且及时收稳。
  const dampingScale = 1 + (65 - softness) * (elastic ? 0.003 : 0.006);
  const damping = (elastic ? 9 + (100 - softness) * 0.025 : 8 + (100 - softness) * 0.055) * dampingScale * (release?.dampingScale ?? 1);
  const offsets = deformation?.offsets, dampingWeights = deformation?.dampingWeights;
  const targetDamping = Math.max(damping, 1.8 * Math.sqrt(stiffness) * dampingScale);
  const length = drag ? Math.hypot(drag.dx, drag.dy) : 0;
  const ux = length > 1e-8 ? drag.dx / length : 0, uy = length > 1e-8 ? drag.dy / length : 0;
  // 错误示范：仅改弹簧刚度，拖住后仍落到相同目标；软硬还须控制拉伸幅度。
  // 最软端沿用原最大拉伸，不放大命中坐标、表情力度或拖距上限。
  const dragCompliance = 0.4 + softness * 0.006;
  // 范围只改变空间分布，不改变接触点拉伸、弹簧或耗散；未触发局部保护时 0% 保留旧场。
  const broadVariance = elastic ? 0.12 : 0.045;
  const focus = (dragRange ?? 0) / 100, blend = 1 - (1 - focus) ** 3;
  // 尺度由宿主传入，物理层不读取五官；核心按脸宽定义，白边不会扩大抓取区域。
  const cell = 1 / (Math.sqrt(nodes.length) - 1);
  // 小脸仍须覆盖命中的三角形，避免抓取点落在网格顶点之间却没有节点跟手。
  // 弹脸皮（只捏皮）模式：用平顶圆润的超高斯形成饱满 U 形卡通拉扯，杜绝尖三角形与硬边界，外围脸肉保持稳定。
  const skinRadius = Math.max(dragScale * ((elastic ? 0.22 : 0.15) + (1 - focus) * 0.07), cell * 4.5);
  const skinForward = Math.max(skinRadius, length * 1.25);
  // 大拖距沿受力轴保留平滑过渡，避免压缩侧翻折；横向仍可保持局部。
  // 减少动态路径不使用局部高阻尼，需要更宽的轴向过渡；不改旧配置的历史行为。
  const axialVariance = dragRange === null ? broadVariance : Math.max(broadVariance, (elastic ? 0.12 : 0.2) * (length / 0.38) ** 2);
  for (let s = 0; s < steps; s++) {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (previous) { previous[i * 2] = n.x; previous[i * 2 + 1] = n.y; }
      const px = drag ? n.rx - drag.x : 0, py = drag ? n.ry - drag.y : 0;
      const axial = px * ux + py * uy, transverse = -px * uy + py * ux;
      const broadWeight = !drag ? 0 : axialVariance === broadVariance ? Math.exp(-(px ** 2 + py ** 2) / broadVariance)
        : Math.exp(-(axial ** 2 / axialVariance + transverse ** 2 / broadVariance));
      // 沿拉伸方向保持圆润饱满的 U 形平顶过渡，无硬截断环、无尖刺折角。
      const axR = axial > 0 ? skinForward : skinRadius;
      const normR = !drag || !blend ? 0 : Math.hypot(axial / axR, transverse / skinRadius);
      const focusedWeight = !drag || !blend ? 0 : Math.exp(-0.85 * Math.pow(normR, 2.6));
      const weight = broadWeight + (focusedWeight - broadWeight) * blend;
      // 宽广模式保留原整颊外鼓；弹脸皮模式保持柔和圆润微鼓，不做尖锐收腰折痕。
      const bulge = elastic && drag ? transverse * length * dragCompliance * (0.55 - 0.35 * blend) * weight : 0;
      const flex = 0.35 + Math.sin(n.rx * Math.PI) * Math.sin(n.ry * Math.PI) * 0.65;
      // 外部形变与拉伸共用弹簧和命中网格；物理层不依赖眼睛、嘴角或情绪状态。
      const tx = n.rx + (drag?.dx ?? 0) * dragCompliance * weight - uy * bulge + motion.x * flex + (offsets?.[i * 2] ?? 0);
      const ty = n.ry + (drag?.dy ?? 0) * dragCompliance * weight + ux * bulge + motion.y * flex + (offsets?.[i * 2 + 1] ?? 0);
      // 指定区域提高阻尼，避免局部快速形变翻折；松手自由回弹时减轻整脸表情阻尼，避免按死 Q 弹。
      // 错误示范：松手后仍对整张脸施加表情高阻尼，会让阻尼比翻倍、过冲跌到约 20%，导致松手缩回即停。
      const expressionDamping = release ? release.expressionDamping : elastic ? 0.35 : 1;
      const dampingWeight = Math.max((dampingWeights?.[i] ?? 0) * expressionDamping, elastic ? weight : 0);
      const localDamping = damping + (targetDamping - damping) * dampingWeight;
      // 外围稍慢跟随，释放后沿同一网格回摆，不另叠整图 CSS 动画。
      const localStiffness = stiffness * (elastic ? 0.72 + flex * 0.28 : 1);
      n.vx += (localStiffness * (tx - n.x) - localDamping * n.vx) * dt;
      n.vy += (localStiffness * (ty - n.y) - localDamping * n.vy) * dt;
      n.x += n.vx * dt; n.y += n.vy * dt;
      // 有限拉伸保留照片可读性，极端传感器输入不能破坏网格。
      n.x = Math.max(n.rx - 0.45, Math.min(n.rx + 0.45, n.x));
      n.y = Math.max(n.ry - 0.45, Math.min(n.ry + 0.45, n.y));
    }
    // 错误示范：只验证各个静态范围，会遗漏切范围与五官叠加时的局部翻折。
    if (previous && dt > 0) preserveOrientation(nodes, dt, previous);
  }
}

/** 抓取变形后的三角形，重心坐标映射回原图；反复抓取不会跳回旧位置。 */
export function pickMesh(mesh, x, y, alphaAt) {
  const ns = mesh.nodes, ids = mesh.indices;
  for (let i = ids.length - 3; i >= 0; i -= 3) {
    const a = ns[ids[i]], b = ns[ids[i + 1]], c = ns[ids[i + 2]];
    const d = (b.y - c.y) * (a.x - c.x) + (c.x - b.x) * (a.y - c.y);
    if (Math.abs(d) < 1e-8) continue;
    const u = ((b.y - c.y) * (x - c.x) + (c.x - b.x) * (y - c.y)) / d;
    const v = ((c.y - a.y) * (x - c.x) + (a.x - c.x) * (y - c.y)) / d;
    const w = 1 - u - v;
    if (u >= -0.001 && v >= -0.001 && w >= -0.001) {
      const rx = u * a.rx + v * b.rx + w * c.rx, ry = u * a.ry + v * b.ry + w * c.ry;
      if (alphaAt(rx, ry) > 30) return { x: rx, y: ry };
    }
  }
  return null;
}
