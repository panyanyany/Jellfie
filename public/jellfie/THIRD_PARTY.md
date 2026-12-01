# Jellfie 素材与依赖来源

- `demo.png` 和 `demo-atlas.png`：为 Jellfie 原创生成的男性 AI 示例肖像及同一角色的四格。按平静、惊恐、吃痛、委屈排列。
- `studio-demo-grid.jpg`：创作模式本地联调用的同角色四格样图。
- `demo-cat.png`、`demo-cat-atlas.png`：为 Jellfie 原创生成的 AI 橘猫示例及 2×2 四表情图集（呆萌平静、紧眯龇牙、怒瞪露牙、委屈水汪汪眼），不是真实用户作品。
- `physics.mjs`、`renderer.mjs`、`images.mjs`：本站本地照片处理和动画代码。
- `/assets/jellfie/vendor/vision-a5933cb1d6f74f49/vision_bundle.mjs`、`/assets/jellfie/vendor/vision-a5933cb1d6f74f49/wasm/*`：Google MediaPipe Tasks Vision 1.2.3，来自 npm 的 `@mediapipe/tasks-vision` 发布包。Apache-2.0，许可证见 `/assets/jellfie/vendor/vision-a5933cb1d6f74f49/LICENSE`。上游：<https://github.com/google-ai-edge/mediapipe>。
- `/assets/jellfie/vendor/vision-a5933cb1d6f74f49/selfie-multiclass.tflite`：Google Selfie Multiclass 256x256 float32 模型。下载：<https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite>。模型说明：<https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter/index#models>。
- `/assets/jellfie/vendor/vision-a5933cb1d6f74f49/face_landmarker.task`：Google Face Landmarker float16 版本 1，3,758,596 字节，复用上述 Apache-2.0 运行库。固定版本下载：<https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task>。说明：<https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker>。SHA-256：`64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`。
- `demo-landmarks.mjs`：由上述 Face Landmarker 在开发时识别本站示例图生成，页面直接读取坐标，无需模型。
- `vision.mjs`：本站视觉库按需加载入口；模型与运行文件所在目录名绑定整套文件内容摘要。
- `faces.mjs`、`expressions.mjs`、`gaze.mjs`、`pets.mjs`：本站五官定位装配、坐标映射、眼神跟随与宠物抠图代码。
- `/assets/jellfie/vendor/pet-e26465d9aa3ab8eb/ort.wasm.min.mjs`、`/assets/jellfie/vendor/pet-e26465d9aa3ab8eb/ort-wasm-simd-threaded.{mjs,wasm}`：ONNX Runtime Web 1.21.0，来自 npm 的 `onnxruntime-web` 发布包。MIT 许可证。上游：<https://github.com/microsoft/onnxruntime>。
- `/assets/jellfie/vendor/pet-e26465d9aa3ab8eb/u2netp.onnx`：U2-NetP 通用前景分割模型，4,574,861 字节。Apache-2.0 许可证。上游：<https://github.com/xuebinqin/U-2-Net>（ONNX 导出自 `danielgatis/rembg`）。
- `/assets/jellfie/vendor/pet-e26465d9aa3ab8eb/rtmpose-ap10k-int8.onnx`：RTMPose-m AP-10K 256×256 动态 INT8 量化模型，13,728,649 字节，用于识别猫狗双眼、鼻子与脖颈关键点。Apache-2.0 许可证。上游：<https://github.com/open-mmlab/mmpose>（基于 `hr16/UnJIT-DWPose/rtmpose-m_ap10k_256.onnx` 量化）。
- `reactions.mjs`：本站动作编排和程序绘制的腮红、水滴、怒气符号及气泡，无新增外部图片或模型。
- `fonts/bagel.ttf`：Bagel Fat One，Google Fonts 拉丁子集。`fonts/manrope.ttf`：Manrope 可变字体。SIL Open Font License，许可证见同目录 `*-OFL.txt`。上游：<https://github.com/google/fonts/tree/main/ofl/bagelfatone>、<https://github.com/google/fonts/tree/main/ofl/manrope>。

模型和字体均由本站同源提供。用户的照片不发送给这些上游项目。
