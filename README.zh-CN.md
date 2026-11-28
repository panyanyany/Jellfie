# Jellfie

果冻互动游乐场，包含人像和猫咪示例。拖动肖像让它晃起来，也可以导出 Lively 或 Wallpaper Engine 互动壁纸。

需要 Node.js 24 和 pnpm 10.33.0。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 Vite 打印的地址，中文入口为 `/zh/`。`pnpm check` 检查类型，`pnpm test` 运行壁纸测试，`pnpm build` 将静态站构建到 `dist/`。把产物放到 HTTP 站点的根路径即可。示例无需账号、后端接口或识别模型。

本仓库提供静态游乐场。上传创作和托管服务属于完整应用。

代码采用 MIT 许可证。见 [LICENSE](LICENSE) 和[素材说明](public/jellfie/THIRD_PARTY.md)。
