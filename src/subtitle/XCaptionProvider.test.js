import { XCaptionProvider, findCaptionContainer } from "./XCaptionProvider.js";
import { BilingualSubtitleManager } from "./BilingualSubtitleManager.js";

import { getFromLang } from "./youtubeSubtitleProcessing.js";
import { getDocInfo } from "../libs/docInfo.js";
import { logger } from "../libs/log.js";

// 项目的 Jest 配置会在每个测试前重置 mock，具体实现放在 beforeEach 里设置。
jest.mock("./BilingualSubtitleManager.js", () => ({
  BilingualSubtitleManager: jest.fn(),
}));

jest.mock("./youtubeSubtitleProcessing.js", () => ({
  getFromLang: jest.fn(),
}));

jest.mock("../libs/docInfo.js", () => ({
  getDocInfo: jest.fn(),
}));

jest.mock("../libs/log.js", () =>
  jest.requireActual("../testUtils/scopedLogMock").withScopedLogMock(
    (() => ({
      LogLevel: { INFO: { value: "info" } },
      logger: { debug: jest.fn(), warn: jest.fn(), error: jest.fn() },
    }))()
  )
);

const MEDIA_ID = "2119833138889158657";
const MASTER_URL = `https://video.twimg.com/amplify_video/${MEDIA_ID}/pl/NhxX_vigv3vjnDEn.m3u8?tag=29&v=6ed`;
const SUB_PLAYLIST_URL = `https://video.twimg.com/amplify_video/${MEDIA_ID}/pl/s0/DnoWaK1z1sf3D6W8.m3u8`;
const VTT_URL = `https://video.twimg.com/subtitles/amplify_video/${MEDIA_ID}/0/CeRSmt5_jgtZtryS.vtt`;
const POSTER = `https://pbs.twimg.com/amplify_video_thumb/${MEDIA_ID}/img/tBwXGqHF9Nt0cudp?format=webp&name=medium`;

const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="English",DEFAULT=NO,FORCED=NO,URI="/amplify_video/${MEDIA_ID}/pl/s0/DnoWaK1z1sf3D6W8.m3u8",LANGUAGE="en",AUTOSELECT=YES
#EXT-X-STREAM-INF:BANDWIDTH=223613,RESOLUTION=480x270,SUBTITLES="subs"
/amplify_video/${MEDIA_ID}/pl/avc1/480x270/SnSVHjUT1XizZik5.m3u8
`;
const MASTER_WITHOUT_SUBTITLES = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=223613,RESOLUTION=480x270
/amplify_video/${MEDIA_ID}/pl/avc1/480x270/SnSVHjUT1XizZik5.m3u8
`;
const SUB_PLAYLIST = `#EXTM3U
#EXTINF:86.708,
/subtitles/amplify_video/${MEDIA_ID}/0/CeRSmt5_jgtZtryS.vtt
#EXT-X-ENDLIST
`;
const VTT = `WEBVTT

01:00:01.583 --> 01:00:03.083
<b>Welcome to Max Power.</b>

01:00:13.833 --> 01:00:16.000
<b>NASA lit the fires and hosted a four-day</b>

01:00:16.000 --> 01:00:17.250
<b>showcase of American excellence.</b>
`;

const setting = { toLang: "zh-CN", longSentenceThreshold: 100, apiSlug: "ms" };

let resourceEntries;
let resourceObservers;
let responses;

function emitResources(...urls) {
  const entries = urls.map((name) => ({ name }));
  resourceEntries.push(...entries);
  resourceObservers.forEach((callback) =>
    callback({ getEntries: () => entries })
  );
}

function createVideo({ poster = POSTER, paused = true, duration = 86.7 } = {}) {
  const article = document.createElement("article");
  const text = document.createElement("div");
  text.setAttribute("lang", "en");
  text.textContent = "American ambition at full throttle.";
  const wrapper = document.createElement("div");
  wrapper.style.position = "relative";
  const video = document.createElement("video");
  if (poster) video.setAttribute("poster", poster);
  video.setAttribute("src", "blob:https://x.com/985521a2");
  Object.defineProperty(video, "paused", { value: paused, writable: true });
  Object.defineProperty(video, "duration", { value: duration, writable: true });
  wrapper.appendChild(video);
  article.append(text, wrapper);
  document.body.appendChild(article);
  return { article, wrapper, video };
}

const play = (video) => video.dispatchEvent(new Event("playing"));

const providers = [];
function startProvider() {
  const provider = new XCaptionProvider(setting);
  providers.push(provider);
  provider.initialize();
  return provider;
}

// 这个项目用的 Jest 没有异步推进计时器的接口：分小步推进，每步让挂起的 Promise 跑完。
async function advance(ms) {
  for (let elapsed = 0; elapsed < ms; elapsed += 250) {
    jest.advanceTimersByTime(250);
    await flush();
  }
}

// 下载链路有十几层 await（主列表、字幕列表、字幕文件各一次 fetch + text），多让几轮微任务。
async function flush(times = 60) {
  for (let i = 0; i < times; i++) await Promise.resolve();
}

function managerCalls() {
  return BilingualSubtitleManager.mock.calls.map(([options]) => options);
}

function lastManager() {
  const results = BilingualSubtitleManager.mock.results;
  return results[results.length - 1].value;
}

beforeEach(() => {
  jest.useFakeTimers();
  // 让动画帧回调跟着假计时器走
  window.requestAnimationFrame = (callback) => setTimeout(callback, 16);
  window.cancelAnimationFrame = (id) => clearTimeout(id);
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  BilingualSubtitleManager.mockReset();
  BilingualSubtitleManager.mockImplementation(() => ({
    start: jest.fn(),
    destroy: jest.fn(),
  }));
  getFromLang.mockImplementation((lang) => lang || "auto");
  getDocInfo.mockImplementation(() => ({
    title: "Home / X",
    description: "",
    summary: "",
  }));
  resourceEntries = [];
  resourceObservers = [];
  responses = {
    [MASTER_URL]: MASTER,
    [SUB_PLAYLIST_URL]: SUB_PLAYLIST,
    [VTT_URL]: VTT,
  };
  window.performance.getEntriesByType = jest.fn(() => [...resourceEntries]);
  global.PerformanceObserver = class {
    constructor(callback) {
      resourceObservers.push(callback);
    }
    observe() {}
    disconnect() {}
  };
  global.fetch = jest.fn(async (url) => {
    const body = responses[url];
    return body === undefined
      ? { ok: false, status: 404, text: async () => "" }
      : { ok: true, status: 200, text: async () => body };
  });
});

afterEach(() => {
  providers.splice(0).forEach((provider) => provider.destroy());
  jest.useRealTimers();
});

describe("XCaptionProvider", () => {
  test("playing a captioned video downloads its captions and mounts the bilingual overlay", async () => {
    const { wrapper, video } = createVideo();
    startProvider();
    emitResources(MASTER_URL, SUB_PLAYLIST_URL.replace("/s0/", "/avc1/"));

    play(video);
    await flush();

    expect(global.fetch.mock.calls.map(([url]) => url)).toEqual([
      MASTER_URL,
      SUB_PLAYLIST_URL,
      VTT_URL,
    ]);
    expect(managerCalls()).toHaveLength(1);
    const options = managerCalls()[0];
    expect(options.videoEl).toBe(video);
    expect(options.containerEl).toBe(wrapper);
    // 整小时偏移已修正，切碎的两条已合并成一句。
    expect(options.formattedSubtitles).toEqual([
      {
        start: 1583,
        end: 3083,
        text: "Welcome to Max Power.",
        translation: "",
        isTranslating: false,
      },
      {
        start: 13833,
        end: 17250,
        text: "NASA lit the fires and hosted a four-day showcase of American excellence.",
        translation: "",
        isTranslating: false,
      },
    ]);
    expect(options.setting).toMatchObject({
      toLang: "zh-CN",
      apiSlug: "ms",
      fromLang: "en",
      docInfo: { description: "American ambition at full throttle." },
    });
    expect(lastManager().start).toHaveBeenCalledTimes(1);
    // X 自带的字幕被样式隐藏，避免两层字幕叠在一起。
    expect(video.hasAttribute("data-kiss-caption")).toBe(true);
    expect(document.getElementById("kiss-x-caption-style")).not.toBeNull();
  });

  test("picks up videos that are already playing when the provider starts", async () => {
    const { video } = createVideo({ paused: false });
    resourceEntries.push({ name: MASTER_URL });
    startProvider();
    await flush();

    expect(managerCalls()).toHaveLength(1);
    expect(managerCalls()[0].videoEl).toBe(video);
  });

  test("does nothing for a video without a subtitle track", async () => {
    responses[MASTER_URL] = MASTER_WITHOUT_SUBTITLES;
    const { video } = createVideo();
    startProvider();
    emitResources(MASTER_URL);

    play(video);
    await flush();
    play(video);
    await flush();

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(managerCalls()).toHaveLength(0);
    expect(video.hasAttribute("data-kiss-caption")).toBe(false);
  });

  test("skips a video whose only captions are already in the target language", async () => {
    responses[MASTER_URL] = MASTER.replace('LANGUAGE="en"', 'LANGUAGE="zh"');
    const { video } = createVideo();
    startProvider();
    emitResources(MASTER_URL);

    play(video);
    await flush();

    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(managerCalls()).toHaveLength(0);
  });

  test("replaying the same video does not start a second overlay", async () => {
    const { video } = createVideo();
    startProvider();
    emitResources(MASTER_URL);

    play(video);
    await flush();
    play(video);
    await flush();

    expect(managerCalls()).toHaveLength(1);
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  test("a reset video element is torn down and reuses the cached captions next time", async () => {
    const { video } = createVideo();
    startProvider();
    emitResources(MASTER_URL);

    play(video);
    await flush();
    const first = lastManager();
    const firstSubtitles = managerCalls()[0].formattedSubtitles;
    firstSubtitles[0].translation = "欢迎来到 Max Power。";
    firstSubtitles[1].isTranslating = true;
    firstSubtitles[1].translation = "[Translation failed]";

    video.dispatchEvent(new Event("emptied"));
    expect(first.destroy).toHaveBeenCalledTimes(1);
    expect(video.hasAttribute("data-kiss-caption")).toBe(false);

    play(video);
    await flush();

    expect(managerCalls()).toHaveLength(2);
    expect(global.fetch).toHaveBeenCalledTimes(3);
    const reused = managerCalls()[1].formattedSubtitles;
    expect(reused).toBe(firstSubtitles);
    // 已翻译的保留；上个实例中断或失败的条目恢复成待翻译。
    expect(reused[0].translation).toBe("欢迎来到 Max Power。");
    expect(reused[1]).toMatchObject({ isTranslating: false, translation: "" });
  });

  test("waits briefly for the playlist address, then retries when it shows up later", async () => {
    const { video } = createVideo();
    startProvider();

    play(video);
    await flush();
    expect(global.fetch).not.toHaveBeenCalled();

    // 等待期内地址出现：直接继续。
    emitResources(MASTER_URL);
    await advance(500);
    await flush();
    expect(managerCalls()).toHaveLength(1);
  });

  test("retries a video once its playlist address arrives after the wait window", async () => {
    const { video } = createVideo({ paused: false });
    startProvider();
    await advance(2500);
    await flush();
    expect(managerCalls()).toHaveLength(0);

    emitResources(MASTER_URL);
    await flush();

    expect(managerCalls()).toHaveLength(1);
    expect(managerCalls()[0].videoEl).toBe(video);
  });

  test("a failed download is retried on the next play", async () => {
    delete responses[VTT_URL];
    const { video } = createVideo();
    startProvider();
    emitResources(MASTER_URL);

    play(video);
    await flush();
    expect(managerCalls()).toHaveLength(0);

    responses[VTT_URL] = VTT;
    play(video);
    await flush();
    expect(managerCalls()).toHaveLength(1);
  });

  test("a video with a custom poster uses the latest unclaimed playlist only when durations agree", async () => {
    const { video } = createVideo({
      poster: "https://pbs.twimg.com/media/Gabc123.jpg",
      duration: 86.7,
    });
    startProvider();
    emitResources(MASTER_URL);
    play(video);
    await flush();
    expect(managerCalls()).toHaveLength(1);

    document.body.innerHTML = "";
    BilingualSubtitleManager.mockClear();
    const other = createVideo({
      poster: "https://pbs.twimg.com/media/Gother.jpg",
      duration: 12,
    });
    other.video.setAttribute("src", "blob:https://x.com/other");
    play(other.video);
    await flush();
    expect(managerCalls()).toHaveLength(0);
  });

  test("falls back to cues the player has already loaded into a native text track", async () => {
    const { video } = createVideo({
      poster: "https://pbs.twimg.com/media/Gabc123.jpg",
    });
    Object.defineProperty(video, "textTracks", {
      value: [
        {
          kind: "subtitles",
          language: "en",
          cues: [
            {
              startTime: 0.26,
              endTime: 2.021,
              text: "<X-word-ms ms=99 index=1>One of the most shocking facts.</X-word-ms>",
            },
          ],
        },
      ],
    });
    startProvider();

    play(video);
    await flush();

    expect(global.fetch).not.toHaveBeenCalled();
    expect(managerCalls()[0].formattedSubtitles).toEqual([
      expect.objectContaining({
        start: 260,
        end: 2021,
        text: "One of the most shocking facts.",
      }),
    ]);
  });

  test("tears down overlays for videos the timeline has removed", async () => {
    const { article, video } = createVideo();
    startProvider();
    emitResources(MASTER_URL);
    play(video);
    await flush();
    const manager = lastManager();

    article.remove();
    await advance(2250);

    expect(manager.destroy).toHaveBeenCalledTimes(1);
  });

  test("a failure while mounting stays contained to that video", async () => {
    BilingualSubtitleManager.mockImplementation(() => ({
      start: () => {
        throw new Error("mount failed");
      },
      destroy: jest.fn(),
    }));
    const { video } = createVideo();
    startProvider();
    emitResources(MASTER_URL);

    play(video);
    await flush();

    expect(lastManager().destroy).toHaveBeenCalledTimes(1);
    expect(video.hasAttribute("data-kiss-caption")).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(
      "X Provider: mount captions failed",
      expect.any(Error)
    );
  });

  test("ignores non-video media", async () => {
    const audio = document.createElement("audio");
    document.body.appendChild(audio);
    startProvider();
    emitResources(MASTER_URL);

    audio.dispatchEvent(new Event("playing"));
    await flush();

    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe("X caption controls and settings", () => {
  const controlsOf = (wrapper) =>
    wrapper.querySelector(".kiss-x-caption-controls");
  const panelOf = (wrapper) => wrapper.querySelector(".kiss-x-caption-panel");
  const click = (wrapper, selector) =>
    panelOf(wrapper).shadowRoot.querySelector(selector).click();

  async function playCaptioned(providerSetting = setting) {
    const created = createVideo();
    const provider = new XCaptionProvider(providerSetting);
    providers.push(provider);
    provider.initialize();
    emitResources(MASTER_URL);
    play(created.video);
    await flush();
    return created;
  }

  test("uses the smaller X font size and keeps hover lookup off by default", async () => {
    await playCaptioned({
      ...setting,
      hoverLookupMode: "on",
      windowStyle: "color: white",
      originStyle: "font-size: clamp(1rem, 2cqw, 3rem);",
    });

    const options = managerCalls()[0];
    expect(options.setting.hoverLookupMode).toBe("off");
    expect(options.setting.isBilingual).toBe(true);
    expect(options.setting.windowStyle).toMatch(
      /^color: white;font-size: calc\(clamp\(12px, 2cqw, 24px\) \* 1\);/
    );
    expect(options.setting.originStyle).toMatch(/;font-size: 1em;$/);
  });

  test("a captioned video gets a button; a video without captions does not", async () => {
    const { wrapper } = await playCaptioned();
    expect(controlsOf(wrapper)).not.toBeNull();

    responses[MASTER_URL] = MASTER_WITHOUT_SUBTITLES;
    const other = createVideo({
      poster: POSTER.replace(MEDIA_ID, "2119833138889150000"),
    });
    emitResources(MASTER_URL.replace(MEDIA_ID, "2119833138889150000"));
    play(other.video);
    await flush();
    expect(controlsOf(other.wrapper)).toBeNull();
  });

  test("switching translation off removes the overlay, keeps the button, and saves the choice", async () => {
    const onXCaptionSettingChange = jest.fn();
    const { wrapper, video } = await playCaptioned({
      ...setting,
      onXCaptionSettingChange,
    });
    const manager = lastManager();

    click(wrapper, '.switch[data-key="enabled"]');

    expect(manager.destroy).toHaveBeenCalledTimes(1);
    expect(video.hasAttribute("data-kiss-caption")).toBe(false);
    expect(controlsOf(wrapper)).not.toBeNull();
    expect(onXCaptionSettingChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: false })
    );

    click(wrapper, '.switch[data-key="enabled"]');
    expect(managerCalls()).toHaveLength(2);
    expect(video.hasAttribute("data-kiss-caption")).toBe(true);
    // 重新打开不需要再下载字幕
    expect(global.fetch).toHaveBeenCalledTimes(3);
  });

  test("starts switched off when the saved setting says so", async () => {
    const { wrapper, video } = await playCaptioned({
      ...setting,
      xCaption: { enabled: false },
    });
    expect(managerCalls()).toHaveLength(0);
    expect(video.hasAttribute("data-kiss-caption")).toBe(false);
    expect(controlsOf(wrapper)).not.toBeNull();
  });

  test("changing font size, bilingual mode or hover lookup remounts with the new setting", async () => {
    const onXCaptionSettingChange = jest.fn();
    const { wrapper } = await playCaptioned({
      ...setting,
      onXCaptionSettingChange,
    });

    click(wrapper, '.size[data-scale="1.5"]');
    click(wrapper, '.switch[data-key="bilingual"]');
    click(wrapper, '.switch[data-key="hoverLookup"]');

    const options = managerCalls()[managerCalls().length - 1];
    expect(options.setting.windowStyle).toContain("* 1.5)");
    expect(options.setting.isBilingual).toBe(false);
    expect(options.setting.hoverLookupMode).toBe("on");
    expect(onXCaptionSettingChange).toHaveBeenLastCalledWith({
      enabled: true,
      bilingual: false,
      fontScale: 1.5,
      hoverLookup: true,
    });
  });

  test("clicks on the button do not reach the host page", async () => {
    const { wrapper } = await playCaptioned();
    const onHostClick = jest.fn();
    wrapper.addEventListener("click", onHostClick);
    document.addEventListener("pointerdown", onHostClick);

    const toggle = controlsOf(wrapper).shadowRoot.querySelector(".toggle");
    toggle.click();
    toggle.dispatchEvent(
      new Event("pointerdown", { bubbles: true, composed: true })
    );

    expect(onHostClick).not.toHaveBeenCalled();
    expect(panelOf(wrapper).style.display).toBe("block");
    document.removeEventListener("pointerdown", onHostClick);
  });

  test("the button goes away with the video", async () => {
    const { article, wrapper } = await playCaptioned();
    article.remove();
    await advance(2000);
    expect(controlsOf(wrapper)).toBeNull();
    expect(panelOf(wrapper)).toBeNull();
  });

  test("docks the button in the host control bar, left of its caption button, and follows the bar", async () => {
    const { wrapper } = await playCaptioned();
    // 没有控制条时浮在视频容器上
    expect(controlsOf(wrapper).parentElement).toBe(wrapper);

    const rect = (left, top, width, height) => () => ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
    });
    wrapper.getBoundingClientRect = rect(0, 0, 568, 320);
    const strip = document.createElement("div");
    const slider = document.createElement("div");
    slider.setAttribute("role", "slider");
    slider.getBoundingClientRect = rect(8, 248, 552, 20);
    const bar = document.createElement("div");
    const playButton = document.createElement("button");
    playButton.getBoundingClientRect = rect(8, 274, 36, 36);
    const row = document.createElement("div");
    const ccButton = document.createElement("button");
    ccButton.getBoundingClientRect = rect(380, 274, 36, 36);
    const fullscreenWrap = document.createElement("div");
    const fullscreenButton = document.createElement("button");
    fullscreenButton.getBoundingClientRect = rect(524, 274, 36, 36);
    fullscreenWrap.appendChild(fullscreenButton);
    row.append(ccButton, fullscreenWrap);
    bar.append(playButton, row);
    strip.append(slider, bar);
    wrapper.appendChild(strip);
    await flush();
    await advance(250);

    const host = controlsOf(wrapper);
    expect(row.firstElementChild).toBe(host);
    expect(host.nextElementSibling).toBe(ccButton);

    host.shadowRoot.querySelector(".toggle").click();
    expect(panelOf(wrapper).style.bottom).toBe("76px");

    // 控制条被移除（播放中）：按钮回到容器上
    strip.remove();
    await flush();
    await advance(250);
    expect(host.parentElement).toBe(wrapper);
  });
});

describe("findCaptionContainer", () => {
  const rect = (width, height) => () => ({ width, height });

  test("picks the nearest positioned wrapper that matches the video size", () => {
    const outer = document.createElement("div");
    outer.style.position = "relative";
    outer.getBoundingClientRect = rect(520, 400);
    const sized = document.createElement("div");
    sized.style.position = "relative";
    sized.getBoundingClientRect = rect(520, 293);
    const plain = document.createElement("div");
    plain.getBoundingClientRect = rect(520, 293);
    const video = document.createElement("video");
    video.getBoundingClientRect = rect(520, 293);
    plain.appendChild(video);
    sized.appendChild(plain);
    outer.appendChild(sized);
    document.body.appendChild(outer);

    expect(findCaptionContainer(video)).toBe(sized);
  });

  test("falls back to the direct parent when no wrapper matches", () => {
    const parent = document.createElement("div");
    parent.getBoundingClientRect = rect(600, 600);
    const video = document.createElement("video");
    video.getBoundingClientRect = rect(520, 293);
    parent.appendChild(video);
    document.body.appendChild(parent);

    expect(findCaptionContainer(video)).toBe(parent);
  });
});
