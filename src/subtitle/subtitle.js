import { terminologyWarningHandler } from "../libs/terminologyWarning";
import { loadTerminologySnapshot } from "../libs/terminologyStorage";
import { YouTubeInitializer } from "./YouTubeCaptionProvider.js";
import { XInitializer } from "./XCaptionProvider.js";
import { isMatch } from "../libs/utils.js";
import { availableApiForSceneOrFirst } from "../config/serviceSelection.js";
import { DEFAULT_SUBTITLE_SETTING } from "../config/setting.js";
import { STOKEY_SETTING } from "../config/storage.js";
import { logger } from "../libs/log.js";
import { injectJs, INJECTOR } from "../injectors/index.js";
import { saveEdit } from "../libs/storage.js";

// 各视频平台对应的字幕初始化配置
// match: 判断当前网址是否属于该平台；start: 平台的初始化引导器；
// injector: 是否需要向页面注入字幕劫持脚本（YouTube 需要；X 全程在内容脚本里完成，不需要）
const providers = [
  {
    match: (href) => isMatch(href, "https://www.youtube.com"),
    start: YouTubeInitializer,
    injector: true,
  },
  {
    match: (href) => /^https:\/\/(?:[\w-]+\.)?(?:x|twitter)\.com\//.test(href),
    start: XInitializer,
    injector: false,
  },
];

/** Persist only the subtitle position against the latest stored settings. */
export function persistSubtitlePosition(positionRatio) {
  return saveEdit(STOKEY_SETTING, (currentSetting) => ({
    ...currentSetting,
    subtitleSetting: {
      ...(currentSetting.subtitleSetting || DEFAULT_SUBTITLE_SETTING),
      positionRatio,
    },
  }))
    .then(() => undefined)
    .catch((err) => {
      logger.child("subtitle").warn("save subtitle position failed", err);
    });
}

/** 保存在视频字幕菜单里改的显示设置（如双语 / 仅译文），下次打开视频沿用。 */
export function persistSubtitleDisplay(patch) {
  return saveEdit(STOKEY_SETTING, (currentSetting) => ({
    ...currentSetting,
    subtitleSetting: {
      ...(currentSetting.subtitleSetting || DEFAULT_SUBTITLE_SETTING),
      ...patch,
    },
  }))
    .then(() => undefined)
    .catch((err) => {
      logger.child("subtitle").warn("save subtitle display failed", err);
    });
}

/** 保存 X 视频上的字幕开关、字号等（用户在视频右上角的面板里改的）。 */
export function persistXCaptionSetting(xCaption) {
  return saveEdit(STOKEY_SETTING, (currentSetting) => ({
    ...currentSetting,
    subtitleSetting: {
      ...(currentSetting.subtitleSetting || DEFAULT_SUBTITLE_SETTING),
      xCaption,
    },
  }))
    .then(() => undefined)
    .catch((err) => {
      logger.child("subtitle").warn("save X caption setting failed", err);
    });
}

/**
 * 运行双语字幕翻译服务的主入口。
 * 该函数根据当前网页的 href URL，匹配已注册的视频服务提供商列表。
 * 如果匹配成功，则执行底层的 XHR 拦截脚本注入（用于劫持平台字幕数据请求，如 YouTube 的 timedtext 接口），
 * 接着获取用户的字幕/翻译配置，并初始化启动对应平台的字幕翻译渲染引擎。
 *
 * @param {object} params - 引导参数对象
 * @param {string} params.href - 当前浏览器网页的完整链接 (document.location.href)
 * @param {object} params.setting - 全局用户配置选项，包括 subtitleSetting 和 transApis
 */
export async function runSubtitle({ href, setting }) {
  try {
    // 获取字幕配置，若无则使用默认字幕配置
    const subtitleSetting = setting.subtitleSetting || DEFAULT_SUBTITLE_SETTING;

    // 如果用户在设置中关闭了视频双语字幕翻译功能，则不执行任何后续操作，直接返回
    if (!subtitleSetting.enabled) {
      return;
    }

    // 根据当前网页 URL (href) 查找是否有匹配的字幕服务提供商（例如匹配 YouTube 网址）
    const provider = providers.find((item) => item.match(href || ""));
    if (provider) {
      // 1. 注入底层的劫持脚本 (INJECTOR.subtitle)
      // 该操作会在原生页面环境中动态注入一段 JS 脚本，用以劫持底层的 XHR (XMLHttpRequest) 请求。
      // 这对于拦截 YouTube 的 timedtext 异步字幕请求并将其回传给当前扩展至关重要。
      if (provider.injector) {
        const id = "kiss-translator-inject-subtitle-js";
        injectJs(INJECTOR.subtitle, id);
      }

      // 2. 获取当前字幕翻译所关联的翻译 API 配置 (apiSetting)
      const transApis = setting.transApis || [];
      const apiSetting = availableApiForSceneOrFirst(
        subtitleSetting,
        transApis,
        "translate"
      );

      if (!apiSetting) throw new Error("没有可用的字幕翻译接口");

      // 3. 启动特定平台的字幕翻译与渲染引擎 (如 YouTubeCaptionProvider)
      // 将整理好的字幕配置、翻译 API 配置、所有已启用的 API 列表以及 UI 界面语言传递给对应的 provider
      const segmentationApi = transApis.find(
        (api) => api.apiSlug === subtitleSetting.segSlug
      );
      const sources = [subtitleSetting, apiSetting, segmentationApi].filter(
        Boolean
      );
      const terminologyTables = sources.some(
        (source) => source.termsList?.length
      )
        ? await loadTerminologySnapshot(sources)
        : [];
      provider.start({
        terminologyTables,
        onTerminologyWarning: terminologyWarningHandler(setting.uiLang),
        ...subtitleSetting,
        apiSlug: apiSetting.apiSlug,
        apiSetting,
        transApis,
        prompts: setting.prompts,
        uiLang: setting.uiLang,
        translateVariants: setting.translateVariants ?? true,
        parseLatex: setting.parseLatex ?? false,
        onSubtitlePositionChange: persistSubtitlePosition,
        onXCaptionSettingChange: persistXCaptionSetting,
        onSubtitleDisplayChange: persistSubtitleDisplay,
      });
    }
  } catch (err) {
    logger.child("subtitle").error("start subtitle provider failed", err);
  }
}
