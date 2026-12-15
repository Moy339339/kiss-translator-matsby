<img src="docs/images/matsby/hero-en.png" alt="KISS Translator Matsby: translate web pages and video captions with LLM APIs" width="100%">

[中文](README.md) | English

A modified version of [KISS Translator](https://github.com/fishjar/kiss-translator), based on version 2.2.0, built for translation with LLM APIs.

**[Download the latest release](https://github.com/Moy339339/kiss-translator-matsby/releases/latest)**

## Features

<img src="docs/images/matsby/web-en.png" alt="Web pages, translation only by default" width="100%">

<img src="docs/images/matsby/x-en.png" alt="X video captions" width="100%">

<img src="docs/images/matsby/live-en.png" alt="YouTube live captions in real time" width="100%">

<img src="docs/images/matsby/settings-en.png" alt="Bring your own API key" width="100%">

## Differences from the original

### Added

- **X (Twitter) video captions**: translated captions for videos that have their own caption track. A button in the player's control bar turns translation on or off, switches to bilingual and sets the font size.
- **YouTube live captions**: real-time translation when a live stream provides auto-generated captions. The original reports that the video has no captions.
- **Display mode is remembered**: choosing bilingual or translation-only in the popup applies to other sites as well. The choice in the YouTube caption menu is kept too.
- **A service turns on when you enter its API key.**
- **Missing local models**: screenshot translation names the missing model and links to the download page.

### Changed

- LLM APIs only: DeepSeek, OpenAI, Claude, Gemini, OpenRouter, Ollama, SiliconFlow, Alibaba Cloud Bailian and others, plus custom APIs. Bring your own API key.
- Removed Google, Microsoft, DeepL, Baidu, Tencent, Volcengine, Yandex and other machine translation services, the browser's built-in AI and the local translation model. Services that already have a key in existing settings keep working.
- DeepSeek is the default service. Web pages and video captions show the translation only by default.
- Local models (text recognition, layout analysis, speech recognition) are kept and can be downloaded under "Local AI" in the settings.
- No update checks against the original.
- New name and icon.

### Fixed

- On some sites (such as X), options like "Auto Scan" were lost after saving and reloading the page.
- No translate button when hovering over images on X.
- Changes to image hover rules in the settings needed a page reload to take effect.

## Installation

1. Download `kiss-translator-matsby-chrome-*.zip` from [Releases](https://github.com/Moy339339/kiss-translator-matsby/releases/latest) and unzip it.
2. Open `chrome://extensions` in Chrome and turn on Developer mode.
3. Click "Load unpacked" and select the unzipped folder.
4. Open the extension's settings, go to "Service configuration" and enter your API key.

## Building from source

Requires Node.js 20+ and pnpm 9.

```bash
pnpm install
pnpm build:chrome   # output in build/chrome
pnpm test
```

See the original documentation for more.

## License

[GPL-3.0](LICENSE), the same as the original. The original is copyright of the [KISS Translator](https://github.com/fishjar/kiss-translator) authors; modifications © 2026 Matsby.

## Also by the author

<a href="https://github.com/Moy339339/SnipToss"><img src="https://raw.githubusercontent.com/Moy339339/SnipToss/main/docs/images/hero.png" alt="SnipToss" width="100%"></a>

**[SnipToss](https://github.com/Moy339339/SnipToss)**: mark up images, video frames or anything on your screen, then hand the screenshot and your notes to an AI in one go. For Windows and macOS.
