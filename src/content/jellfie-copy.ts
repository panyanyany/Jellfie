type ArticleKey = 'trend' | 'howTo'

type HomeFaqItem = {
  q: string
  a: string
  guide?: { article: ArticleKey; label: string }
}

// 业务界面文案成对维护；公共品牌只由site配置提供。
export const jellfieEn = {
  guides: 'Guides', github: 'GitHub', githubLabel: 'View open-source repository on GitHub', dismiss: 'Dismiss message',
  navLabel: 'Page sections', navPlay: 'Playground', navFeatures: 'Features', navHow: 'How it works', navFaq: 'FAQ', language: '简体中文',
  playHint: 'Pull a cheek, punch with the boxing glove, watch the eyes follow your cursor, or export an offline Windows interactive wallpaper.',
  chooseRole: 'Choose a character', humanRole: 'Portrait', catRole: 'Tabby cat', playSettings: 'Play settings',
  create: 'Create a jelly avatar', createCat: 'Create a jelly cat', arrow: 'Go on. Pull a cheek.',
  live: 'Jelly Avatar Playground', demo: 'Original AI-created demo portrait', demoCat: 'Original AI-created demo cat',
  stageLabel: 'Interactive jelly portrait. Drag to stretch, use Give it a wobble, or enable the boxing glove to punch.',
  ready: 'Grab, stretch, release. Repeat.', controls: 'Tune the feel',
  outline: 'Sticker border', dragRange: 'Pinch range',
  settingsMenus: { appearance: 'Look', feel: 'Feel', expression: 'Face', hit: 'Hit' },
  pinchRanges: { broad: 'Broad', skin: 'Snap pinch' },
  hitRippleAmplitude: 'Ripple amplitude', hitRippleAmplitudes: { normal: 'Slight', high: 'Pronounced', max: 'Extreme' },
  releaseBounce: 'Release bounce', releaseBounces: { soft: 'Soft', bouncy: 'Bouncy', extreme: 'Extreme' },
  borderWidths: { none: 'None', thin: 'Thin', regular: 'Regular', thick: 'Thick' },
  expression: 'React to a pinch',
  reactionWords: { ouch: 'Ouch!', angry: 'Hey, easy!', hitWords: ['POW!', 'BAM!', 'WHAM!', 'CRACK!'] },
  expressionReady: 'Pull a cheek to furrow the brows, squint and wince. Pull further for a stronger reaction.',
  expressionNoFace: 'This portrait has no prepared facial landmarks. It still stretches and wobbles.',
  expressionAtlas: 'Drag, release, or use the boxing glove to trigger the prepared expressions.',
  expressionOff: 'Facial expressions are off. The photo still stretches and wobbles.',
  petEyeReady: 'Pet eyes found. Move your pointer across the window for eye tracking and subtle 2.5D head tilt.',
  petEyeNoFace: 'No clear pet eyes found. Jelly stretching and punching still work.',
  petReactionsNote: 'Pet mode focuses on eye tracking and jelly physics; human blush, tears and speech bubbles stay off.',
  reactions: 'Lively reactions',
  reactionsOn: 'Adds dodging, head shakes, blush, tears and speech bubbles.',
  reactionsOff: 'Extra reactions are off. Facial expressions and jelly stretching stay on.',
  reactionsNeedsExpression: 'Turn on React to a pinch to use lively reactions. Your choice is kept while expressions are off.',
  eyeTracking: 'Eyes follow cursor',
  eyeTrackingOn: 'Eyes and a subtle 2.5D head tilt follow your pointer across the window without pulling the eyelids.',
  eyeTrackingOff: 'Eye tracking is off. Expressions and stretching stay on.',
  eyeTrackingNeedsExpression: 'Turn on React to a pinch to use eye tracking. Your choice is kept while expressions are off.',
  punch: 'Boxing glove', punchOn: 'Punch mode is on. Click to turn it off.', punchOff: 'Turn on the boxing glove to punch.',
  sound: 'Sound effects', soundOn: 'Sound effects on. Click to mute.', soundOff: 'Sound effects muted. Click to turn on.',
  hitStyle: 'Hit effect', hitStyles: { light: 'Light', comic: 'Default', bouncy: 'Exaggerated' },
  hitHint: 'Turn on the boxing glove to punch toward the face center. Drag to pinch. Default adds deeper impacts, and Exaggerated adds quick compression and extra bounce. Use Feel to adjust hit ripple amplitude and release bounce.',
  background: 'Backdrop', backgrounds: ['Peach', 'Lilac', 'Lime', 'Paper'],
  wobble: 'Give it a wobble', reset: 'Reset shape', motion: 'Enable shake', motionOn: 'Shake is on', motionWaiting: 'Move your phone gently…',
  motionHint: 'On supported phones, enable motion and gently tilt or shake. This works inside this page.',
  save: 'Save PNG', saving: 'Saving…', saved: 'PNG saved. The downloaded image is static.',
  saveHint: 'Saves the current pose, blush, tears and bubble as a still PNG.',
  wallpaper: {
    label: 'Windows interactive wallpaper', shortLabel: 'Wallpaper', software: 'Wallpaper software',
    hosts: { lively: 'Lively', 'wallpaper-engine': 'Wallpaper Engine' },
    download: 'Download wallpaper ZIP', exporting: 'Preparing offline wallpaper…',
    processing: 'Finish processing the photo before exporting.', recognizing: 'Waiting for facial features before exporting…',
    unavailable: 'The portrait is not ready yet.', ready: 'Uses your current look, feel, expressions and hit settings.',
    noFace: 'No facial features are available. The wallpaper will support ordinary stretching without facial expressions.',
    saved: 'Wallpaper ZIP downloaded. Follow the included README.txt to import it.',
    error: 'Wallpaper export failed. Your portrait is kept; try downloading again.',
    pending: 'Windows import and interaction in both apps still await real-device testing.',
    guides: {
      lively: 'Install Lively on Windows, then drag this ZIP into its library. Open the imported wallpaper. Keep mouse input enabled to stretch the portrait.\nClicking punches only if the boxing glove was enabled before export.\nThe package runs offline and contains your processed portrait, facial coordinates and settings. It needs no models. Keep private photos private when sharing this ZIP.\nIf import fails, check that LivelyInfo.json and index.html are at the ZIP root. If startup fails, read the on-screen error and inspect the wallpaper browser console for the original exception.\nWindows host compatibility is awaiting real-device testing.',
      'wallpaper-engine': 'Install Wallpaper Engine on Windows. Extract every file from this ZIP into one folder. Open Create Wallpaper and drag index.html into the editor, then save and apply it. Keep the accompanying files together and enable mouse input.\nClicking punches only if the boxing glove was enabled before export.\nThe package runs offline and contains your processed portrait, facial coordinates and settings. It needs no models. Keep private photos private when sharing this ZIP.\nIf import fails, extract the whole ZIP and import index.html rather than the ZIP. If startup fails, read the on-screen error and inspect the wallpaper browser console for the original exception.\nWindows host compatibility is awaiting real-device testing.',
    },
    messages: { image: 'The wallpaper portrait could not load. Re-extract the complete ZIP.', webgl: 'The wallpaper graphics could not start. Check hardware acceleration and your graphics driver.', startup: 'The wallpaper could not start. Check that all extracted files are together; inspect the console for details.' },
  },
  home: {
    whatIs: {
      label: 'WHAT IT IS',
      title: 'What is a Jelly Avatar?',
      paragraphs: [
        'A jelly avatar turns a still portrait or pet avatar into a squishy avatar sticker that bends, wobbles and springs back when you grab a cheek or tap with the boxing glove.',
        'Instead of playing a pre-rendered video loop, the playground simulates a soft-body mesh in real time with WebGL. Facial expressions, eye tracking and subtle 2.5D head tilt respond directly to your pointer or phone motion.',
        'You can test the featured human portrait and tabby cat right here with zero uploads, save a funny frame as a PNG, or package the live sticker as a standalone offline Windows interactive wallpaper.',
      ],
      linkLabel: 'Read the full Jelly Avatar guide',
    },
    features: {
      label: 'FEATURES',
      title: 'Built for squishy physics, expressions and offline wallpapers',
      items: [
        {
          title: 'Soft-body jelly physics',
          body: 'Drag anywhere on the cheek to stretch the mesh and release to watch it wobble back. Tune pinch range, hit ripple amplitude and release bounce from soft to extreme.',
        },
        {
          title: 'Full-window eye tracking & 2.5D tilt',
          body: 'Move your cursor across the window and the eyes naturally follow your pointer with a subtle 2.5D head turn, working on both human and pet avatars.',
        },
        {
          title: 'Boxing glove combos & reactions',
          body: 'Switch on the boxing glove for comic hitstop frames, 4-beat punch combos, directional particles, bilingual onomatopoeia popups and procedural Web Audio sound effects.',
        },
        {
          title: 'Human & pet avatar modes',
          body: 'Try the built-in demo portrait and orange tabby cat immediately. Pet mode uses dedicated eye landmarks so cats follow your cursor without human blush or tear overlays.',
        },
        {
          title: 'Offline Windows interactive wallpaper',
          body: 'Export a self-contained ZIP package for Lively Wallpaper or Wallpaper Engine. It preserves your current look, feel, expressions and hit settings and runs offline without ML models.',
        },
        {
          title: 'Instant browser play, no account needed',
          body: 'The homepage playground runs locally in your browser via WebGL with pre-prepared demo assets. No sign-up, no app install and no waiting for video rendering.',
        },
      ],
    },
    howItWorks: {
      label: 'HOW IT WORKS',
      title: 'How to make a Jelly Avatar or interactive wallpaper in 3 steps',
      steps: [
        {
          title: 'Play & tune the feel',
          body: 'Pick the featured portrait or tabby cat above, drag a cheek or turn on the boxing glove, then adjust sticker border, backdrop, bounce strength and hit style.',
        },
        {
          title: 'Create your own jelly avatar or cat',
          body: 'When instant creation is enabled, upload a clear front-facing photo or cat picture to generate a matched 4-expression sheet and test it live on the same stage.',
        },
        {
          title: 'Save PNG or export wallpaper ZIP',
          body: 'Download a still PNG of your favorite mid-squish expression, or export an offline ZIP ready to import into Lively Wallpaper or Wallpaper Engine on Windows.',
        },
      ],
      linkLabel: 'Step-by-step Jelly Avatar tutorial',
    },
    ideas: {
      label: 'IDEAS',
      title: 'Fun ways to use your squishy avatar',
      items: [
        {
          title: 'Interactive desktop companion',
          body: 'Export your character or tabby cat as a Windows interactive wallpaper so it watches your cursor while you work and wobbles whenever you poke it.',
        },
        {
          title: 'Custom reaction stickers',
          body: 'Stretch a cheek until the blush, cartoon tear or angry bubble pops up, then hit Save PNG to grab an expressive meme or chat sticker.',
        },
        {
          title: 'Quick stress-relief desk toy',
          body: 'Toggle the boxing glove for crisp comic punches with sound effects, or turn on Shake mode on supported phones for a pocket wobble toy.',
        },
      ],
    },
    closing: {
      title: 'Ready to squish an avatar or make your own?',
      body: 'Jump back into the live playground, or turn your own portrait or cat photo into a bouncy 4-expression jelly avatar.',
      staticTitle: 'Ready to squish and export your wallpaper?',
      staticBody: 'Jump back into the live playground to play with the featured portrait and tabby cat, save a transparent PNG, or download an offline Windows wallpaper ZIP.',
      playAction: 'Back to playground',
      createAction: 'Create a jelly avatar',
      catAction: 'Create a jelly cat',
    },
  },
  faqTitle: 'A few things before you squish.',
  faqs: [
    {
      q: 'How do the pinch expressions work?',
      a: 'Keep React to a pinch on, then drag a cheek. Eyes tighten first, the head dodges and the mouth follows. Hold to blush, pull hard for a cartoon tear, or pinch three times in quick succession for an angry bubble and a head shake on release. Reactions fade after release. Turn off Lively reactions to keep just the basic facial expressions. Reduced motion removes extra blinks, dodging, shaking and falling tears.',
      guide: { article: 'trend', label: 'Learn more about Jelly Avatar expressions' },
    },
    {
      q: 'Does it work with cats and pet avatars?',
      a: 'Yes. You can switch to the featured tabby cat directly in the playground to try pet eye tracking, 2.5D head tilt, jelly stretching and punching. When instant creation is enabled, you can also upload a clear cat photo to build your own jelly pet avatar.',
    },
    {
      q: 'Can I use it as my Windows interactive wallpaper?',
      a: 'You can save a static PNG or export a complete offline Windows wallpaper package for Lively Wallpaper or Wallpaper Engine. The ZIP includes your current look, feel, expressions and hit settings with no external models required. Import and interaction in both Windows apps still await real-device testing, and interactive phone wallpapers are not included.',
      guide: { article: 'howTo', label: 'See how to export and set up a wallpaper ZIP' },
    },
    {
      q: 'Do I need an account or app to play?',
      a: 'No. The homepage playground works directly in modern desktop and mobile browsers without signing up or installing an app. Featured demo portraits run locally in WebGL and never upload your photos.',
    },
    {
      q: 'Why does shake mode not work on my device?',
      a: 'Your browser and device must support motion sensors. Some browsers ask for permission after you tap Enable shake. You can always drag the portrait, tap Give it a wobble, or use the boxing glove instead.',
    },
    {
      q: 'What is the difference between desktop and mobile?',
      a: 'Desktop browsers give you full-window cursor eye tracking, boxing glove hover aiming and Windows wallpaper ZIP downloads. Mobile browsers support touch pinching, tapping to punch and optional Shake mode on devices with motion sensors.',
    },
  ] as HomeFaqItem[],
  footer: 'A softer side of the internet.', privacyLink: 'Privacy', termsLink: 'Terms',
  errors: {
    webgl: 'This browser could not start the playground. Enable hardware acceleration or try another browser.',
    startup: 'The playground files could not load. Check your connection and reload the page.',
    demo: 'The demo photo could not load. Check your connection and reload the page.',
    render: 'The portrait could not be displayed. Reload the page and try again.',
    motion: 'Motion is unavailable or permission was declined. You can still drag the face or use the wobble button.',
    save: 'The image could not be saved. Try again in your browser.',
  },
}
export type JellfieCopy = typeof jellfieEn

export const jellfieZh: JellfieCopy = {
  guides: '使用指南', github: 'GitHub', githubLabel: '在 GitHub 查看开源仓库', dismiss: '关闭提示',
  navLabel: '页面导航', navPlay: '游乐场', navFeatures: '核心玩法', navHow: '三步上手', navFaq: '常见问题', language: 'English',
  playHint: '拖动捏脸、戴拳套击打、全窗口眼神跟随，还可一键导出 Windows 离线互动壁纸。',
  chooseRole: '选择角色', humanRole: '男性', catRole: '橘猫', playSettings: '玩法设置',
  create: '创作我的果冻', createCat: '制作猫咪果冻', arrow: '来，拉一下脸颊。',
  live: 'Jelly Avatar 果冻头像游乐场', demo: '原创 AI 示例肖像', demoCat: '原创 AI 橘猫示例',
  stageLabel: '可互动的果冻肖像。普通点击无效果，拖拽可以拉伸；可按晃一晃，或开启拳击手套后点击击打。',
  ready: '拉一下，松手，再来一下。', controls: '调出你的手感',
  outline: '贴纸白边', dragRange: '捏动范围',
  settingsMenus: { appearance: '外观', feel: '手感', expression: '表情', hit: '击打' },
  pinchRanges: { broad: '宽广', skin: '弹脸皮' },
  hitRippleAmplitude: '击打波纹幅度', hitRippleAmplitudes: { normal: '轻微', high: '明显', max: '极强' },
  releaseBounce: '松手回弹', releaseBounces: { soft: '柔和', bouncy: 'Q 弹', extreme: '极弹' },
  borderWidths: { none: '无', thin: '细', regular: '适中', thick: '粗' },
  expression: '被捏时做表情',
  reactionWords: { ouch: '哎哟！', angry: '轻点嘛！', hitWords: ['啪!', '咚!', '轰!', '砰!'] },
  expressionReady: '拉一下脸颊，眉头、眼睛和嘴角会作出反应。拉得越远，反应越明显。',
  expressionNoFace: '这个肖像没有预设五官坐标，仍可拉伸和晃动。',
  expressionAtlas: '拖动、松手或戴上拳套击打，即可触发不同表情。',
  expressionOff: '五官表情已关闭，仍可拉伸和晃动照片。',
  petEyeReady: '已识别到宠物眼睛，指针在窗口内移动时会眼神跟随并轻微 2.5D 偏头。',
  petEyeNoFace: '未识别到清晰宠物眼睛，仍可正常果冻拉伸和拳击。',
  petReactionsNote: '宠物模式专注眼神跟随与果冻物理，不套用人类脸红、眼泪和气泡。',
  reactions: '生动反馈',
  reactionsOn: '增加躲闪、摇头、脸红、眼泪和小气泡。',
  reactionsOff: '生动反馈已关闭，保留五官表情和果冻拉伸。',
  reactionsNeedsExpression: '开启“被捏时做表情”后可使用生动反馈，暂时关闭表情不会改变这里的选择。',
  eyeTracking: '眼神跟随鼠标',
  eyeTrackingOn: '指针在窗口内移动时，眼珠会顺着方向转动并伴随轻微 2.5D 偏头，不拉动眼皮。',
  eyeTrackingOff: '眼神跟随已关闭，保留五官表情和果冻拉伸。',
  eyeTrackingNeedsExpression: '开启“被捏时做表情”后可使用眼神跟随，暂时关闭表情不会改变这里的选择。',
  punch: '拳击手套', punchOn: '拳击模式已开启，点击退出', punchOff: '开启拳击手套后点击击打',
  sound: '互动音效', soundOn: '音效已开启，点击静音', soundOff: '音效已静音，点击开启',
  hitStyle: '击打效果', hitStyles: { light: '轻量', comic: '默认', bouncy: '夸张' },
  hitHint: '开启拳击手套后，点击可朝脸心击打，拖拽可捏脸。默认档加深压入，夸张档增加快速挤压和回弹。击打波纹幅度和松手回弹在「手感」里调节。',
  background: '背景颜色', backgrounds: ['蜜桃', '淡紫', '青柠', '米白'],
  wobble: '晃一晃', reset: '恢复原样', motion: '开启摇一摇', motionOn: '摇一摇已开启', motionWaiting: '轻轻晃动一下手机…',
  motionHint: '支持运动传感器的手机，开启后可以轻轻倾斜或摇动。效果在当前网页内运行。',
  save: '保存 PNG', saving: '正在保存…', saved: 'PNG 已保存，下载的是静态图片。',
  saveHint: '将当前表情、脸红、眼泪和气泡一起保存为静态 PNG。',
  wallpaper: {
    label: 'Windows 互动壁纸', shortLabel: '互动壁纸', software: '壁纸软件',
    hosts: { lively: 'Lively', 'wallpaper-engine': 'Wallpaper Engine' },
    download: '下载壁纸 ZIP', exporting: '正在制作完整离线壁纸…',
    processing: '照片处理完成后才可导出。', recognizing: '等待五官识别完成后导出…',
    unavailable: '人像尚未准备好。', ready: '沿用当前外观、手感、表情和击打设置。',
    noFace: '当前没有可用五官坐标，壁纸仍可普通拉伸，但没有五官表情。',
    saved: '壁纸 ZIP 已下载，请按包内 README.txt 导入对应软件。',
    error: '壁纸导出失败，当前作品已保留，请重试下载。',
    pending: '两款软件在 Windows 上的实际导入和互动仍待真机验证。',
    guides: {
      lively: '在 Windows 安装 Lively，将此 ZIP 拖入软件壁纸库，再打开导入的壁纸。保持鼠标输入开启，即可尝试拖拽人像。\n只有导出前开启拳套，壁纸点击才会击打。\n作品可完整离线运行，包含处理后的人像、五官坐标和设置，不需要模型。分享 ZIP 前请注意其中包含你的照片。\n无法导入时，检查 ZIP 根目录是否有 LivelyInfo.json 和 index.html。启动失败时先看页面提示，再查看壁纸浏览器控制台的原始异常。\nWindows 宿主兼容性仍待真机验证。',
      'wallpaper-engine': '在 Windows 安装 Wallpaper Engine，将 ZIP 全部解压到同一文件夹。在创建壁纸入口，将 index.html 拖入编辑器，保存并应用。请保留同目录的其它文件，并开启鼠标输入。\n只有导出前开启拳套，壁纸点击才会击打。\n作品可完整离线运行，包含处理后的人像、五官坐标和设置，不需要模型。分享 ZIP 前请注意其中包含你的照片。\n无法导入时，请解压整个 ZIP 后导入 index.html，不要直接导入 ZIP。启动失败时先看页面提示，再查看壁纸浏览器控制台的原始异常。\nWindows 宿主兼容性仍待真机验证。',
    },
    messages: { image: '壁纸人像加载失败，请重新完整解压 ZIP。', webgl: '壁纸图形初始化失败，请检查硬件加速和显卡驱动。', startup: '壁纸未能启动，请确认解压文件完整且位于同一目录，详情见控制台。' },
  },
  home: {
    whatIs: {
      label: '什么是果冻头像',
      title: '什么是 Jelly Avatar 果冻头像？',
      paragraphs: [
        '果冻头像可以把一张静态人像或宠物照片变成 Q 弹可交互的果冻贴纸：拖动脸颊会随之拉伸形变，松手后像果冻一样回弹晃动，戴上拳击手套还能打出连击反应。',
        '与固定循环播放的视频不同，游乐场在浏览器内通过 WebGL 实时计算软体物理网格。五官表情、全窗口眼神跟随与轻微 2.5D 偏头都会随鼠标移动或手机晃动即时响应。',
        '你可以在首页直接试玩预制的人像和橘猫示例（零上传），把有趣的瞬间保存为静态 PNG，也可以打包成离线 ZIP 导入 Windows 互动壁纸软件。',
      ],
      linkLabel: '阅读果冻头像完整介绍',
    },
    features: {
      label: '核心玩法',
      title: '软体果冻物理、实时表情反馈与离线互动壁纸',
      items: [
        {
          title: '实时软体果冻物理',
          body: '拖拽脸颊即可拉扯变形，松手自动 Q 弹回弹。可在设置面板微调捏动范围、击打波纹幅度与柔和到极弹的三档回弹手感。',
        },
        {
          title: '全窗口眼神跟随与 2.5D 偏头',
          body: '鼠标在浏览器窗口内移动时，眼珠会自然跟随指针转动并伴随轻微 2.5D 偏头视差，人像和猫咪头像都支持。',
        },
        {
          title: '拳击手套连击与音效反馈',
          body: '开启拳击手套即可点击击打，内置卡肉顿帧、四拍连招递进、漫画星星/汗滴粒子、双语拟声飘字与零素材 Web Audio 音效。',
        },
        {
          title: '人像与猫咪/宠物双模式',
          body: '首页内置原创人像与橘猫示例，一键切换试玩。宠物模式专注宠物眼神跟随、2.5D 偏头与果冻物理，不套用人类脸红或眼泪。',
        },
        {
          title: '导出 Windows 离线互动壁纸',
          body: '支持导出适用于 Lively Wallpaper 与 Wallpaper Engine 的完整离线 ZIP 包，保留当前外观、手感、表情与拳击设置，运行无需模型。',
        },
        {
          title: '打开即玩，无需注册或安装 App',
          body: '首页精选示例全部在本地浏览器 WebGL 实时渲染，无需登录账号、无需下载客户端，打开网页就能捏。',
        },
      ],
    },
    howItWorks: {
      label: '三步上手',
      title: '三步制作 Jelly Avatar 果冻头像与互动壁纸',
      steps: [
        {
          title: '在游乐场试玩并调手感',
          body: '先在上方选择人像或橘猫，试试拖拽捏脸和拳击手套，按喜好调好贴纸白边、背景色、回弹力度与击打档位。',
        },
        {
          title: '生成你自己的果冻头像或猫咪',
          body: '在支持即时创作的版本里，上传清晰的正面人像或猫咪照片，生成匹配的四格表情图集并直接在同款舞台试玩。',
        },
        {
          title: '保存 PNG 或导出壁纸 ZIP',
          body: '点击保存 PNG 留住搞怪瞬间，或下载离线壁纸 ZIP，按包内说明导入 Lively Wallpaper 或 Wallpaper Engine 设为互动桌面。',
        },
      ],
      linkLabel: '查看果冻头像详细制作教程',
    },
    ideas: {
      label: '玩法灵感',
      title: '除了捏着玩，果冻头像还能怎么用？',
      items: [
        {
          title: '电脑摸鱼互动桌面',
          body: '把人像或橘猫导出为 Windows 离线互动壁纸，工作时它会在桌面上跟着鼠标转眼珠，随时戳一下晃一晃。',
        },
        {
          title: '自制搞怪表情包与贴纸',
          body: '拉扯脸颊触发害羞脸红、卡通眼泪或生气气泡，趁表情最夸张的时候一键保存静态 PNG 当聊天表情。',
        },
        {
          title: '网页与手机轻解压小玩具',
          body: '电脑端开拳击手套配合音效连打几拳，或在支持运动传感器的手机上开启“摇一摇”，随时晃一晃放松一下。',
        },
      ],
    },
    closing: {
      title: '准备好开捏，或做一个属于你的果冻头像了吗？',
      body: '回到上方游乐场继续调出喜欢的手感，或直接用人像、猫咪照片生成四格表情果冻头像。',
      staticTitle: '准备好继续开捏，或导出互动壁纸了吗？',
      staticBody: '回到上方游乐场试玩预制人像和橘猫，一键保存透明 PNG，或下载适用于 Windows 的离线互动壁纸 ZIP。',
      playAction: '回到游乐场',
      createAction: '创作我的果冻',
      catAction: '制作猫咪果冻',
    },
  },
  faqTitle: '开捏之前，你可能想知道。',
  faqs: [
    {
      q: '怎么做出被捏痛的表情？',
      a: '保持“被捏时做表情”开启，再拖拽脸颊。眼睛先缩紧，头稍后躲开，嘴角再跟上。持续捏住会脸红，用力拉会冒卡通眼泪；短时间连续捏三次，会出现生气气泡，松手后摇摇头。反应会逐渐消退。关闭“生动反馈”可只保留基础五官表情。系统开启减少动态效果时，会停用额外眨眼、躲闪、摇头和眼泪下落。',
      guide: { article: 'trend', label: '了解更多果冻头像表情机制' },
    },
    {
      q: '支持猫咪和宠物照片吗？',
      a: '支持。你可以直接在首页游乐场切换到橘猫示例，体验宠物眼神跟随、轻微 2.5D 偏头、果冻拉伸和拳击互动；在开启即时创作的版本中，也可以上传清晰猫咪照片制作自己的猫咪果冻。',
    },
    {
      q: '可以设成 Windows 互动壁纸吗？',
      a: '可以保存静态 PNG，或导出供 Lively Wallpaper、Wallpaper Engine 使用的 Windows 完整离线壁纸 ZIP 包。导出的包会沿用你当前的外观、手感、表情和拳击设置，且离线运行不需要模型。两款软件在 Windows 上的实际导入和互动仍待真机验证；手机互动壁纸和手表应用暂不包含。',
      guide: { article: 'howTo', label: '查看互动壁纸导出与使用指南' },
    },
    {
      q: '需要下载 App 或注册账号才能玩吗？',
      a: '不需要。首页游乐场在现代电脑和手机浏览器里打开即可直接玩，无需登录或安装客户端；首页精选示例完全在浏览器本地渲染，不会上传你的照片。',
    },
    {
      q: '为什么摇一摇没有反应？',
      a: '设备和浏览器需要支持运动传感器。部分浏览器会在点击开启后请求授权。也可以直接拖拽人像、点击晃一晃按钮，或开启拳击手套击打。',
    },
    {
      q: '电脑端和手机端体验有什么区别？',
      a: '电脑端支持全窗口鼠标眼神跟随、拳击手套瞄准以及导出 Windows 互动壁纸 ZIP；手机端支持触屏捏脸、点击出拳，并在支持运动传感器的设备上提供“摇一摇”互动。',
    },
  ] as HomeFaqItem[],
  footer: '互联网，也可以软一点。', privacyLink: '隐私说明', termsLink: '使用条款',
  errors: {
    webgl: '浏览器未能启动游乐场。请开启硬件加速，或换个浏览器。',
    startup: '游乐场文件加载失败，请检查网络并刷新页面。',
    demo: '示例照片加载失败，请检查网络并刷新页面。',
    render: '人像显示失败，请刷新页面后重试。',
    motion: '运动传感器不可用，或未获得权限。你仍可拖拽人像，或点击晃一晃。',
    save: '图片保存失败，请在浏览器中重试。',
  },
}
