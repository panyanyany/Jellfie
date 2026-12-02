# Jellfie

> **开源的果冻头像（Jelly Avatar）互动游乐场与 Windows 离线壁纸工具** —— 在浏览器里把人像或猫咪照片变成 Q 弹、可捏可打、眼神跟随鼠标的 WebGL 果冻贴纸。

[English](README.md) · [在线试玩 (jellfie.com)](https://jellfie.com/zh) · [GitHub 开源仓库](https://github.com/panyanyany/Jellfie)

![Jellfie 果冻头像互动游乐场演示](docs/demo.gif)

---

## 核心特性

- **实时软体果冻物理**：基于 41×41 耦合波动方程软体网格，拖动脸颊拉扯形变、松手 Q 弹回弹；支持调节捏动范围、击打波纹幅度与三档松手回弹（`柔和` / `Q 弹` / `极弹`）。
- **全窗口眼神跟随与 2.5D 偏头**：指针在整个浏览器窗口移动时，眼珠自然跟随转动并伴随轻微 2.5D 偏头视差，人像和猫咪模式都支持。
- **拳击手套连击与零素材音效**：开启拳击手套即可点击出拳，内置两段式卡肉顿帧、1-2-3-终结技四拍连招、星星/汗滴抛物线粒子、双语拟声飘字与程序化 Web Audio 音效。
- **人像与猫咪/宠物双模式**：首页预置原创人像和橘猫示例，使用预存关键点，打开即玩且零模型下载；宠物模式专注眼神跟随、2.5D 偏头与果冻物理。
- **导出 Windows 离线互动壁纸 ZIP**：支持导出适用于 **Lively Wallpaper** 与 **Wallpaper Engine** 的完整离线壁纸包，保留当前外观、手感、表情与拳套设置，运行时无需模型和网络。
- **零后端即开即玩**：默认游乐场直接在现代浏览器通过 WebGL 本地运行，无需登录账号或后端服务。

## 快速开始（游乐场）

需要 **Node.js 24** 与 **pnpm 10.33.0**。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

类型检查、单元测试与构建：

```sh
pnpm check && pnpm test && pnpm build
pnpm preview
```

## 自托管图片创作与推荐 AI 生图 API

Jellfie 同时内置自托管创作服务端（`pnpm studio`），支持上传人像或猫咪照片先提取头部，再生成匹配的 **2×2 四格表情图集**（平静、惊恐、委屈、受击），直接在网页试玩或打包成 Windows 离线壁纸 ZIP。

### 推荐 AI 生图网关：[DefAPI](https://defapi.org)

Jellfie 的示例图与四格表情生成管线在服务端首选 **[DefAPI](https://defapi.org)** —— 一个高性价比、开箱即用的 AI 生图与图片编辑 API 中转站，无需逐家折腾上游模型账号。

- 复制 `.env.example` 为 `.env`，填入 Cloudflare Turnstile 密钥、视觉内容审核密钥与至少一个生图中转配置。
- 使用 **[DefAPI（defapi.org）](https://defapi.org)** 时，设置 `STUDIO_IMAGE_RELAY_1_BASE_URL=https://api.defapi.org` 并填写 `STUDIO_IMAGE_RELAY_1_KEY`，模型留空即默认使用 `openai/gpt-image-2`（配置后优先使用 DefAPI）。其他 OpenAI 兼容中转使用以 `/v1` 结尾的地址。DefAPI 单次 JSON 请求上限为 10 MiB，扣除 Base64 开销后原图建议控制在 7.5 MiB 以内。

### Redis 与本地素材准备

1. 在内网运行 **Redis 7+**（`REDIS_URL` 留空默认连 `redis://127.0.0.1:6379`；设置内存上限时建议使用 `noeviction`）。提取头部时完成人机验证和视觉图片审核，并将生成的头部图暂存 Redis 30 分钟；生成四格表情时直接复用暂存头部图，无需重复上传或再次验证。
2. 构建前按 [studio-assets.txt](studio-assets.txt) 准备好本地素材（来源说明见 [第三方素材声明](public/jellfie/THIRD_PARTY.md)）；缺少必要文件时服务端会自动禁用创作入口。
3. 构建并启动创作服务：

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm studio
```

启动后访问 `http://127.0.0.1:4173/create/`。公网部署时请设置 `STUDIO_ORIGIN` 为你的公开域名、替换真实 Turnstile 密钥，并在反向代理层对创作接口限流。

## 许可证

代码采用 [MIT](LICENSE) 许可证开源。
