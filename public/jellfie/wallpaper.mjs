import { createJelly } from './renderer.mjs';

/** 离线作品只消费已处理人像与五官坐标；不包含识别或抠图依赖。 */
export async function startWallpaper(config) {
  const canvas = document.getElementById('wallpaper');
  let jelly, hostPaused = false, failed = false, failure, stage = 'image';
  /** 宿主暂停可恢复，故障停止只随重新打开作品清除。 */
  const applyPause = () => jelly?.setPaused(hostPaused || failed);
  // 宿主可能在图片准备期间暂停；先登记回调，创建渲染器后再应用状态。
  const setPaused = value => { hostPaused = value; applyPause(); };
  const propertyListener = { setPaused };
  const playbackChanged = value => setPaused(JSON.parse(value).IsPaused);
  /** 初始化失败也清理已注册的宿主回调，重试不会留下旧实例。 */
  const destroy = () => {
    jelly?.destroy(); jelly = null;
    if (window.wallpaperPropertyListener === propertyListener) delete window.wallpaperPropertyListener;
    if (window.livelyWallpaperPlaybackChanged === playbackChanged) delete window.livelyWallpaperPlaybackChanged;
    window.removeEventListener('error', runtimeError);
    window.removeEventListener('unhandledrejection', runtimeRejection);
  };
  /** 保留原始异常与 cause，用户提示使用导出时带入的双语文案。 */
  const report = (error, message) => {
    const banner = document.getElementById('wallpaper-error');
    banner.textContent = message; banner.hidden = false;
    console.error('[Jellfie wallpaper]', error);
  };
  /** 独立壁纸页面没有站点错误界面；运行错误需停帧并保留原始堆栈。 */
  const fail = error => { failed = true; failure = error; applyPause(); report(error, config.messages.startup); };
  const runtimeError = event => fail(event.error ?? new Error(event.message));
  const runtimeRejection = event => fail(event.reason);
  window.wallpaperPropertyListener = propertyListener;
  window.livelyWallpaperPlaybackChanged = playbackChanged;
  window.addEventListener('error', runtimeError);
  window.addEventListener('unhandledrejection', runtimeRejection);
  try {
    // 旧壁纸没有图集，只加载平静帧。两个图像都内嵌在离线页面。
    const loadImage = src => new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = cause => reject(new Error(config.messages.image, { cause }));
      image.src = src;
    });
    const [image, atlas] = await Promise.all([
      loadImage(config.portrait),
      Object.hasOwn(config, 'expressionAtlas') ? loadImage(config.expressionAtlas) : null,
    ]);
    // 错误示范：异步图片加载完成后直接继续，会覆盖此前已经显示的故障提示。
    if (failed) throw failure;
    const portrait = document.createElement('canvas');
    portrait.width = image.naturalWidth; portrait.height = image.naturalHeight;
    portrait.getContext('2d').drawImage(image, 0, 0);
    canvas.style.background = config.background;
    stage = 'webgl';
    jelly = createJelly(canvas, config.words);
    stage = 'startup';
    // 旧标签页可能下载新版脚本；只兼容缺失字段，不能把非法值也当成默认值。
    const { hitStyle = 'comic', punchEnabled = false } = config;
    if (typeof punchEnabled !== 'boolean') throw new Error('Invalid punchEnabled: expected boolean');
    applyPause();
    jelly.setSoftness(config.softness);
    // 错误示范：将旧 softness 改作范围，或用 ?? 默认值，会悄悄改变旧作品或掩盖非法配置。
    if (Object.hasOwn(config, 'dragRange')) jelly.setDragRange(config.dragRange);
    // 新导出显式携带档位；旧包缺失时沿用渲染器的关闭档。
    if (Object.hasOwn(config, 'hitRippleAmplitude')) jelly.setHitRippleAmplitude(config.hitRippleAmplitude);
    else if (Object.hasOwn(config, 'hitRippleRange')) jelly.setHitRippleRange(config.hitRippleRange);
    if (Object.hasOwn(config, 'releaseBounce')) jelly.setReleaseBounce(config.releaseBounce);
    else if (Object.hasOwn(config, 'releaseRippleRange')) jelly.setReleaseRippleRange(config.releaseRippleRange);
    jelly.setExpressionEnabled(config.expression);
    jelly.setReactionsEnabled(config.reactions);
    if (Object.hasOwn(config, 'eyeTracking')) jelly.setEyeTrackingEnabled(config.eyeTracking);
    if (Object.hasOwn(config, 'sound')) jelly.setSoundEnabled(config.sound);
    jelly.setHitStyle(hitStyle);
    jelly.setPunchEnabled(punchEnabled);
    if (atlas && (atlas.naturalWidth !== portrait.width * 2 || atlas.naturalHeight !== portrait.height * 2)) {
      throw new Error('Invalid wallpaper expression atlas dimensions');
    }
    jelly.setImage(portrait, config.landmarks, atlas);
    // HTML 初始提示也覆盖脚本丢失；所有初始化完成后才隐藏。
    document.getElementById('wallpaper-error').hidden = true;
    return { destroy };
  } catch (error) {
    // 仅去重已经报告的同一异常，后续不同故障仍需保留诊断信息。
    if (!failed || error !== failure) report(error, config.messages[stage]);
    destroy(); throw error;
  }
}

// 启动失败已在入口显示并记录；不再产生第二次未处理 rejection。
if (typeof window !== 'undefined' && window.jellfieWallpaper) {
  void startWallpaper(window.jellfieWallpaper).catch(() => {});
}
