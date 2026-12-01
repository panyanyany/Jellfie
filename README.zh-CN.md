# Jellfie

果冻互动游乐场，包含人像和猫咪示例。拖动肖像让它晃起来，也可以导出 Lively 或 Wallpaper Engine 互动壁纸。

需要 Node.js 24 和 pnpm 10.33.0。

## 自托管即时创作

将 `.env.example` 复制为 `.env`。填写 Turnstile 公钥与私钥、图片审核密钥和至少一组中转。使用 DefAPI 时，设置 `STUDIO_IMAGE_RELAY_1_BASE_URL=https://api.defapi.org`，将密钥填入 `STUDIO_IMAGE_RELAY_1_KEY`。模型留空即用 `openai/gpt-image-2`，配置后优先使用 DefAPI。其他兼容中转的基础地址填到 `/v1`。DefAPI 的 JSON 请求上限为 10 MiB，扣除 Base64 和请求字段后，原图约可到 7.5 MiB。
按 [studio-assets.txt](studio-assets.txt) 放置浏览器模型文件后再构建。来源见[素材说明](public/jellfie/THIRD_PARTY.md)。缺少必需文件时，服务会关闭创作。
运行 `pnpm install --frozen-lockfile`、`pnpm build` 和 `pnpm studio`，打开 `http://127.0.0.1:4173/zh/create/`。
对外托管时，将 `STUDIO_ORIGIN` 设置为站点来源，使用真实的 Turnstile 密钥，并在反向代理限制创作 API 调用频率。
只开发游乐场时可以运行 `pnpm dev`。创作使用上面的同源 Node 入口。

代码采用 [MIT 许可证](LICENSE)。
