# Jellfie

果冻互动游乐场，包含人像和猫咪示例。拖动肖像让它晃起来，也可以导出 Lively 或 Wallpaper Engine 互动壁纸。

需要 Node.js 24 和 pnpm 10.33.0。

## 自托管即时创作

将 `.env.example` 复制为 `.env`。填写 Turnstile 公钥与私钥、图片审核密钥和至少一组中转。使用 DefAPI 时，设置 `STUDIO_IMAGE_RELAY_1_BASE_URL=https://api.defapi.org`，将密钥填入 `STUDIO_IMAGE_RELAY_1_KEY`。模型留空即用 `openai/gpt-image-2`，配置后优先使用 DefAPI。其他兼容中转的基础地址填到 `/v1`。DefAPI 的 JSON 请求上限为 10 MiB，扣除 Base64 和请求字段后，原图约可到 7.5 MiB。

在私有网络运行 Redis 7 或更高版本。Redis 在本机时可将 `REDIS_URL` 留空，默认连接 `redis://127.0.0.1:6379`。其他实例请填写连接地址。提取头部时完成人机验证，生成的头部图暂存 30 分钟。确认生成四格时只传临时编号，无需再传图或验证。Redis 重启或切换后需重新提取头部图。Redis 快照和备份遵循该实例的保留策略。

按 [studio-assets.txt](studio-assets.txt) 放置浏览器模型文件后再构建。来源见[素材说明](public/jellfie/THIRD_PARTY.md)。缺少必需文件时，服务会关闭创作。
运行 `pnpm install --frozen-lockfile`、`pnpm build` 和 `pnpm studio`，打开 `http://127.0.0.1:4173/zh/create/`。
对外托管时，将 `STUDIO_ORIGIN` 设置为站点来源，使用真实的 Turnstile 密钥，并在反向代理限制创作 API 调用频率。
只开发游乐场时可以运行 `pnpm dev`。创作使用上面的同源 Node 入口。

浏览器通过短请求轮询本站创作任务，Node 进程在后台运行 Redis 队列。为 Redis 设置内存上限时，请使用 `noeviction`，保留排队任务和防重复提交记录。 Node 在提取头部前审核原始上传照片。生成四格时复用 Redis 中生成的头部图，跳过重复审核。

代码采用 [MIT 许可证](LICENSE)。
