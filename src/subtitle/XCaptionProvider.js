import { logger } from "../libs/log.js";
import { getDocInfo } from "../libs/docInfo.js";
import { truncateWords } from "../libs/utils.js";
import { BilingualSubtitleManager } from "./BilingualSubtitleManager.js";
import { getFromLang } from "./youtubeSubtitleProcessing.js";
import {
  buildSubtitlesFromCues,
  cleanCueText,
  extractMediaId,
  isMasterPlaylistUrl,
  normalizeCueTimeline,
  parseMediaPlaylist,
  parseSubtitleTracks,
  parseWebVtt,
  pickSubtitleTrack,
} from "./xCaptionParsing.js";
import {
  applyXCaptionSetting,
  normalizeXCaptionSetting,
} from "./xCaptionSetting.js";
import { createXCaptionControls } from "./xCaptionControls.js";
import { findPlayerRoot } from "./hostPlayerControls.js";

const MAX_MASTERS = 300; // 记住的播放列表数量上限
const MAX_CACHED_VIDEOS = 30; // 缓存字幕（含已翻译结果）的视频数量上限
const MAX_VTT_SEGMENTS = 300; // 单个视频最多下载的字幕分片数
const MASTER_WAIT_MS = 2000; // 视频开始播放后，最多等这么久让播放列表地址出现
const SWEEP_INTERVAL_MS = 2000;
const ACTIVE_ATTR = "data-kiss-caption";
const STYLE_ID = "kiss-x-caption-style";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchText(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch failed: ${res.status}`);
  return res.text();
}

/**
 * 选字幕的挂载容器：离 video 最近、带定位、且和 video 一样大的那层包裹节点。
 * 不依赖 X 的类名或 data-testid（它们随版本变化），只看布局。
 */
export function findCaptionContainer(video) {
  const videoRect = video.getBoundingClientRect();
  let el = video.parentElement;
  for (let depth = 0; el && el !== document.body && depth < 4; depth++) {
    const position = getComputedStyle(el).position;
    if (position && position !== "static") {
      const rect = el.getBoundingClientRect();
      if (
        Math.abs(rect.width - videoRect.width) <= 4 &&
        Math.abs(rect.height - videoRect.height) <= 4
      ) {
        return el;
      }
    }
    el = el.parentElement;
  }
  return video.parentElement;
}

/**
 * 我们的双语字幕显示时，隐藏 X 自己的字幕，避免两层叠在一起。
 * X 的字幕走浏览器原生字幕轨渲染（实测：开启字幕后 cue 被加进 video 的 TextTrack），所以用样式就能藏住。
 */
function ensureNativeCaptionStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = STYLE_ID;
  // 两条规则分开写：不认识第一个伪元素的浏览器会丢掉整条规则。
  style.textContent = `
    video[${ACTIVE_ATTR}]::-webkit-media-text-track-container { display: none !important; }
    video[${ACTIVE_ATTR}]::cue { visibility: hidden; opacity: 0; color: transparent; background: transparent; text-shadow: none; }
  `;
  (document.head || document.documentElement).appendChild(style);
}

/** 把帖子正文带给 AI 翻译当上下文；时间线上的页面标题和视频内容无关。 */
function buildDocInfo(video) {
  const info = getDocInfo();
  try {
    const article = video.closest("article");
    const textEl = article?.querySelector('[data-testid="tweetText"], [lang]');
    const text = (textEl?.textContent || "").trim().replace(/\s+/g, " ");
    if (text) return { ...info, description: truncateWords(text) };
  } catch (err) {
    // ignore
  }
  return info;
}

/**
 * X (Twitter) 视频字幕翻译。
 *
 * 工作方式：
 * 1. 监听页面的资源加载记录，记下每个视频的主播放列表地址（按媒体编号索引）；
 * 2. 视频开始播放时，用封面图里的媒体编号找到它的播放列表，下载其中的字幕；
 * 3. 把字幕合并成整句，交给 BilingualSubtitleManager 显示和翻译。
 *
 * 只处理自带字幕轨的视频；没有字幕的视频不做任何事。全程在内容脚本里完成，不向页面注入脚本。
 */
export class XCaptionProvider {
  #setting;
  #xCaption; // X 视频上的开关、字号等（视频右上角的面板里改）
  #masters = new Map(); // 媒体编号 -> 主播放列表地址
  #sessions = new Map(); // video -> { key, manager, state, captions, controls }
  #captionCache = new Map(); // 主播放列表地址（去掉参数）-> Promise<字幕数据|null>
  #sweepTimer = null;
  #resourceObserver = null;
  #onPlaying = (event) => this.#attach(event.target);
  #onEmptied = (event) => this.#destroySession(event.target);

  constructor(setting) {
    this.#setting = setting;
    this.#xCaption = normalizeXCaptionSetting(setting.xCaption, setting);
  }

  initialize() {
    this.#observeResources();
    // 媒体事件不冒泡，在 document 上用捕获阶段统一接收，不必逐个给 video 挂监听。
    document.addEventListener("playing", this.#onPlaying, true);
    document.addEventListener("emptied", this.#onEmptied, true);
    document.querySelectorAll("video").forEach((video) => {
      if (!video.paused && !video.ended) this.#attach(video);
    });
  }

  /** 停止监听并撤掉所有已挂载的字幕。 */
  destroy() {
    document.removeEventListener("playing", this.#onPlaying, true);
    document.removeEventListener("emptied", this.#onEmptied, true);
    this.#resourceObserver?.disconnect?.();
    this.#resourceObserver = null;
    for (const video of [...this.#sessions.keys()]) {
      this.#destroySession(video);
    }
    clearInterval(this.#sweepTimer);
    this.#sweepTimer = null;
  }

  #observeResources() {
    const record = (entries) => {
      const added = new Set();
      for (const entry of entries) {
        const url = entry?.name;
        if (!isMasterPlaylistUrl(url)) continue;
        const mediaId = extractMediaId(url);
        this.#masters.delete(mediaId);
        this.#masters.set(mediaId, url);
        added.add(mediaId);
      }
      while (this.#masters.size > MAX_MASTERS) {
        this.#masters.delete(this.#masters.keys().next().value);
      }
      if (added.size) this.#retryMissing(added);
    };

    try {
      record(performance.getEntriesByType("resource"));
      // 资源记录缓冲区满了以后 getEntries 不再更新，但观察者仍会收到新记录。
      this.#resourceObserver = new PerformanceObserver((list) =>
        record(list.getEntries())
      );
      this.#resourceObserver.observe({ type: "resource", buffered: true });
    } catch (err) {
      logger
        .child("subtitle")
        .warn("X Provider: resource observer failed", err);
    }
  }

  // 播放列表地址比 playing 事件晚到时，给之前没找到的视频补一次。
  #retryMissing(mediaIds) {
    for (const [video, session] of this.#sessions) {
      if (session.state !== "missing" || !mediaIds.has(session.key)) continue;
      this.#sessions.delete(video);
      if (video.isConnected && !video.paused) this.#attach(video);
    }
  }

  async #attach(video) {
    if (!(video instanceof HTMLVideoElement)) return;
    const key =
      extractMediaId(video.poster) || video.currentSrc || video.src || "";
    if (!key) return;

    const existing = this.#sessions.get(video);
    if (existing?.key === key) return;
    if (existing) this.#destroySession(video);

    const session = {
      key,
      manager: null,
      state: "loading",
      captions: null,
      controls: null,
    };
    this.#sessions.set(video, session);
    this.#ensureSweep();

    let captions = null;
    try {
      captions = await this.#loadCaptions(video);
    } catch (err) {
      logger.child("subtitle").warn("X Provider: load captions failed", err);
      // 下载出错时不留记录，这个视频下次播放会重新尝试。
      if (this.#sessions.get(video) === session) this.#sessions.delete(video);
      return;
    }
    if (this.#sessions.get(video) !== session) return;
    if (!video.isConnected) {
      this.#destroySession(video);
      return;
    }
    if (!captions?.subtitles?.length) {
      session.state = captions === undefined ? "missing" : "none";
      return;
    }
    session.captions = captions;
    this.#mountControls(video, session);
    this.#syncManager(video, session);
  }

  // 按当前设置挂上或撤掉这个视频的字幕（开关、字号等变化后也走这里）。
  #syncManager(video, session) {
    this.#stopManager(video, session);
    if (!session.captions) return;
    if (!this.#xCaption.enabled) {
      session.state = "off";
      return;
    }
    try {
      this.#startManager(video, session, session.captions);
    } catch (err) {
      // 挂载失败只影响这一个视频，不能让异常冒到页面上。
      logger.child("subtitle").warn("X Provider: mount captions failed", err);
      this.#stopManager(video, session);
      session.state = "none";
    }
  }

  #stopManager(video, session) {
    session.manager?.destroy();
    session.manager = null;
    video.removeAttribute(ACTIVE_ATTR);
  }

  // 视频右上角的按钮：带字幕的视频都有，关掉翻译后也留着，方便再打开。
  #mountControls(video, session) {
    try {
      // 按钮和面板挂在播放器最外层：旧版 X 的控制条不在 video 的直接父节点里
      const containerEl = findPlayerRoot(video) || findCaptionContainer(video);
      if (!containerEl) return;
      const position = getComputedStyle(containerEl).position;
      if (!position || position === "static") {
        containerEl.style.position = "relative";
      }
      session.controls = createXCaptionControls({
        containerEl,
        videoEl: video,
        xCaption: this.#xCaption,
        uiLang: this.#setting.uiLang,
        onChange: (patch) => this.#updateXCaption(patch),
      });
    } catch (err) {
      logger.child("subtitle").warn("X Provider: mount controls failed", err);
    }
  }

  // 用户在面板里改了设置：保存，并立刻应用到页面上所有带字幕的视频。
  #updateXCaption(patch) {
    this.#xCaption = normalizeXCaptionSetting(
      { ...this.#xCaption, ...patch },
      this.#setting
    );
    this.#setting.onXCaptionSettingChange?.(this.#xCaption);
    for (const [video, session] of this.#sessions) {
      session.controls?.update(this.#xCaption);
      if (session.captions) this.#syncManager(video, session);
    }
  }

  /**
   * @returns {Promise<object|null|undefined>} 字幕数据；null 表示这个视频没有可翻译的字幕；
   *   undefined 表示暂时没找到播放列表（之后地址出现时会重试）。
   */
  async #loadCaptions(video) {
    const mediaId = extractMediaId(video.poster);
    const { url, verified } = await this.#findMaster(video, mediaId);
    if (!url) {
      // 找不到播放列表时，退而读取播放器已经加载好的原生字幕轨（用户开着 X 字幕时才有）。
      return this.#captionsFromTextTracks(video) || undefined;
    }

    const cacheKey = url.split("?")[0];
    let pending = this.#captionCache.get(cacheKey);
    if (pending) {
      this.#captionCache.delete(cacheKey);
    } else {
      pending = this.#fetchCaptions(url).catch((err) => {
        // 下载失败不缓存，下次播放再试。
        if (this.#captionCache.get(cacheKey) === pending) {
          this.#captionCache.delete(cacheKey);
        }
        throw err;
      });
    }
    this.#captionCache.set(cacheKey, pending);
    while (this.#captionCache.size > MAX_CACHED_VIDEOS) {
      this.#captionCache.delete(this.#captionCache.keys().next().value);
    }

    const captions = await pending;
    if (captions && !verified) {
      // 靠"最近加载"猜出来的播放列表，用时长核对一下，对不上就当没有。
      const videoMs = video.duration * 1000;
      if (
        !Number.isFinite(videoMs) ||
        !captions.durationMs ||
        Math.abs(videoMs - captions.durationMs) > 2000
      ) {
        return null;
      }
    }
    return captions;
  }

  async #findMaster(video, mediaId) {
    if (mediaId) {
      const deadline = Date.now() + MASTER_WAIT_MS;
      while (!this.#masters.has(mediaId) && Date.now() < deadline) {
        await sleep(250);
        if (!video.isConnected) break;
      }
      return { url: this.#masters.get(mediaId) || "", verified: true };
    }

    // 封面里没有媒体编号（自定义封面）：取最近加载、且没被页面上其它视频认领的播放列表。
    const claimed = new Set(
      Array.from(document.querySelectorAll("video"), (el) =>
        extractMediaId(el.poster)
      ).filter(Boolean)
    );
    const candidates = [...this.#masters].filter(([id]) => !claimed.has(id));
    const last = candidates[candidates.length - 1];
    return { url: last ? last[1] : "", verified: false };
  }

  async #fetchCaptions(masterUrl) {
    const tracks = parseSubtitleTracks(await fetchText(masterUrl), masterUrl);
    const track = pickSubtitleTrack(tracks, this.#setting.toLang);
    if (!track) return null;

    const playlist = parseMediaPlaylist(await fetchText(track.uri), track.uri);
    const texts = await Promise.all(
      playlist.segments.slice(0, MAX_VTT_SEGMENTS).map(fetchText)
    );
    const cues = normalizeCueTimeline(
      texts.flatMap(parseWebVtt),
      playlist.durationMs
    );
    return this.#buildCaptions(cues, track.language, playlist.durationMs);
  }

  #captionsFromTextTracks(video) {
    const target = String(this.#setting.toLang || "")
      .toLowerCase()
      .split("-")[0];
    for (const track of Array.from(video.textTracks || [])) {
      if (!["subtitles", "captions"].includes(track.kind)) continue;
      if (!track.cues?.length) continue;
      const language = track.language || "";
      if (target && language.toLowerCase().split("-")[0] === target) continue;
      const cues = Array.from(track.cues, (cue) => ({
        start: Math.round(cue.startTime * 1000),
        end: Math.round(cue.endTime * 1000),
        text: cleanCueText(cue.text),
      }));
      const durationMs = Number.isFinite(video.duration)
        ? Math.round(video.duration * 1000)
        : 0;
      const captions = this.#buildCaptions(
        normalizeCueTimeline(cues, durationMs),
        language,
        durationMs
      );
      if (captions) return captions;
    }
    return null;
  }

  #buildCaptions(cues, language, durationMs) {
    const subtitles = buildSubtitlesFromCues(cues, {
      lang: language,
      maxChars: this.#setting.longSentenceThreshold,
    });
    if (!subtitles.length) return null;
    return { subtitles, fromLang: getFromLang(language), durationMs };
  }

  #startManager(video, session, captions) {
    const containerEl = findCaptionContainer(video);
    if (!containerEl) {
      session.state = "none";
      return;
    }

    // 同一个视频再次出现时复用已翻译好的字幕；上一个实例中途销毁留下的状态要清掉，否则这些条目不会再翻译。
    for (const subtitle of captions.subtitles) {
      subtitle.isTranslating = false;
      if (
        subtitle._translationFailed ||
        subtitle.translation === "[Translation failed]"
      ) {
        subtitle.translation = "";
        subtitle._translationFailed = false;
      }
    }

    const manager = new BilingualSubtitleManager({
      videoEl: video,
      containerEl,
      controlsRootEl: findPlayerRoot(video) || containerEl,
      formattedSubtitles: captions.subtitles,
      setting: {
        ...applyXCaptionSetting(this.#setting, this.#xCaption),
        fromLang: captions.fromLang,
        docInfo: buildDocInfo(video),
      },
    });
    session.manager = manager;
    manager.start();
    session.state = "active";
    ensureNativeCaptionStyle();
    video.setAttribute(ACTIVE_ATTR, "");
    logger
      .child("subtitle")
      .debug("X Provider: captions attached", captions.subtitles.length);
  }

  #destroySession(video) {
    const session = this.#sessions.get(video);
    if (!session) return;
    this.#sessions.delete(video);
    session.manager?.destroy();
    session.manager = null;
    session.controls?.destroy();
    session.controls = null;
    session.captions = null;
    if (video instanceof Element) video.removeAttribute(ACTIVE_ATTR);
  }

  // X 的时间线会回收滚出屏幕的帖子：定期清掉已经不在页面上的视频。
  #ensureSweep() {
    if (this.#sweepTimer !== null) return;
    this.#sweepTimer = setInterval(() => {
      for (const video of [...this.#sessions.keys()]) {
        if (!video.isConnected) this.#destroySession(video);
      }
      if (!this.#sessions.size) {
        clearInterval(this.#sweepTimer);
        this.#sweepTimer = null;
      }
    }, SWEEP_INTERVAL_MS);
  }
}

export const XInitializer = (() => {
  let initialized = false;

  return async (setting) => {
    if (initialized) return;
    initialized = true;

    logger.child("subtitle").debug("X Provider: Initializing...");
    new XCaptionProvider(setting).initialize();
  };
})();
