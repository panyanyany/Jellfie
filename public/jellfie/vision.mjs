// 目录名取整套第三方文件的内容摘要；内容更新时换目录，复用 /assets/* 的一年缓存。
export const visionRoot = '/assets/jellfie/vendor/vision-a5933cb1d6f74f49';
let visionPromise;

/** 只有用户上传并启用识别功能后才加载视觉库，失败后允许重试。 */
export function loadVision() {
  if (!visionPromise) visionPromise = (async () => {
    const tasks = await import(`${visionRoot}/vision_bundle.mjs`);
    const files = await tasks.FilesetResolver.forVisionTasks(`${visionRoot}/wasm`);
    return { tasks, files };
  })().catch(error => { visionPromise = undefined; throw error; });
  return visionPromise;
}
