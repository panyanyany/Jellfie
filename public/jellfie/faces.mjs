import { loadVision, visionRoot } from './vision.mjs';

let landmarkerPromise;
const photos = new WeakMap();

/** 复用同源视觉运行库；每张照片仅检测一次，失败后允许用户重新开启重试。 */
export async function detectFace(source) {
  if (photos.has(source)) return photos.get(source);
  const pending = findFace(source).catch(error => { photos.delete(source); throw error; });
  photos.set(source, pending);
  return pending;
}

/** 缓存只依附当前图像对象，不保存照片；重做抠图和调白边不重复推理。 */
async function findFace(source) {
  if (!landmarkerPromise) landmarkerPromise = (async () => {
    const { tasks: { FaceLandmarker }, files } = await loadVision();
    return FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: `${visionRoot}/face_landmarker.task`, delegate: 'CPU' },
      runningMode: 'IMAGE', numFaces: 1, outputFaceBlendshapes: false, outputFacialTransformationMatrixes: false,
    });
  })().catch(error => { landmarkerPromise = undefined; throw error; });
  const landmarker = await landmarkerPromise;
  return landmarker.detect(source).faceLandmarks[0]?.map(({ x, y }) => ({ x, y })) ?? null;
}
