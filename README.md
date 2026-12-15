<img src="docs/images/matsby/hero-zh.png" alt="KISS Translator Matsby：用大模型 API 翻译网页与视频字幕" width="100%">

中文 | [English](README.en.md)

[KISS Translator（简约翻译）](https://github.com/fishjar/kiss-translator) 的改造版，基于原版 2.2.0，专门用于大模型 API 翻译。

**[下载最新版](https://github.com/Moy339339/kiss-translator-matsby/releases/latest)**

## 功能

<img src="docs/images/matsby/web-zh.png" alt="网页翻译，默认仅显示译文" width="100%">

<img src="docs/images/matsby/x-zh.png" alt="X 视频字幕翻译" width="100%">

<img src="docs/images/matsby/live-zh.png" alt="YouTube 直播字幕实时翻译" width="100%">

<img src="docs/images/matsby/settings-zh.png" alt="填入 API Key 即可使用" width="100%">

## 与原版的不同

### 新增

- **X（推特）视频字幕翻译**：视频自带字幕时显示译文字幕。播放器控制条中增加「译」按钮，可开关翻译、切换双语、调整字号。
- **YouTube 直播字幕翻译**：直播提供自动字幕时实时翻译。原版在直播中提示「此视频暂无可用字幕」。
- **记住显示方式**：在弹窗中切换双语对照或仅译文后，其他网站沿用同一设置。YouTube 字幕菜单中的切换同样保留。
- **填写 API Key 后自动启用服务**。
- **截图翻译缺少本地模型时**，提示缺少的模型名称，并提供下载入口。

### 调整

- 只保留大模型 API：DeepSeek、OpenAI、Claude、Gemini、OpenRouter、Ollama、硅基流动、阿里云百炼等，以及自定义接口。需自行填写 API Key。
- 移除谷歌、微软、DeepL、百度、腾讯、火山、Yandex 等机器翻译服务，以及浏览器内置 AI 和本地翻译模型。旧设置中填写过 Key 的服务继续可用。
- 默认翻译服务为 DeepSeek；网页翻译和视频字幕默认仅显示译文。
- 本地模型（文字识别、版面分析、语音识别）保留，在设置页「本地 AI」中下载。
- 不再检查原版更新。
- 新的名称和图标。

### 修复

- 部分网站（如 X）保存「自动扫描」等选项后，刷新页面设置失效。
- X 上鼠标悬停图片时不出现翻译按钮。
- 设置页修改图片悬停规则后，已打开的网页需刷新才生效。

## 安装

1. 在 [Releases](https://github.com/Moy339339/kiss-translator-matsby/releases/latest) 下载 `kiss-translator-matsby-chrome-*.zip` 并解压。
2. Chrome 打开 `chrome://extensions`，开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择解压后的文件夹。
4. 打开扩展设置页「服务配置」，填写 API Key。

## 从源码构建

需要 Node.js 20 以上和 pnpm 9。

```bash
pnpm install
pnpm build:chrome   # 输出至 build/chrome
pnpm test
```

其他用法见原版文档。

## 许可证

[GPL-3.0](LICENSE)，与原版相同。原版版权归 [KISS Translator](https://github.com/fishjar/kiss-translator) 作者所有，改造部分 © 2026 Matsby。

## 作者的其他项目

<a href="https://github.com/Moy339339/SnipToss"><img src="https://raw.githubusercontent.com/Moy339339/SnipToss/main/docs/images/hero.png" alt="SnipToss" width="100%"></a>

**[SnipToss](https://github.com/Moy339339/SnipToss)**：在图片、视频画面或屏幕任意位置标注，把截图和批注一起交给 AI。支持 Windows 和 macOS。
