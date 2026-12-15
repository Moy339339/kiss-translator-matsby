// Matsby 版：只给大模型 API 用的翻译服务清单，以及从原版设置迁移过来的一次性处理。
//
// 原版的服务类型都还保留在 DEFAULT_API_LIST 和插件注册里（填过 Key 的老服务照常能用），
// 这里只决定：新装时给哪些、「添加服务」里列哪些、老设置里哪些没用的要删掉。
import {
  OPT_TRANS_APIMART,
  OPT_TRANS_AZUREAI,
  OPT_TRANS_BAIDU,
  OPT_TRANS_BUILTINAI,
  OPT_TRANS_CLOUDFLAREAI,
  OPT_TRANS_DEEPL,
  OPT_TRANS_DEEPLFREE,
  OPT_TRANS_DEEPLX,
  OPT_TRANS_DEEPSEEK,
  OPT_TRANS_EPHONEAI,
  OPT_TRANS_GOOGLE,
  OPT_TRANS_GOOGLE_2,
  OPT_TRANS_GOOGLE_CLOUD,
  OPT_LANGDETECTOR_MAP,
  OPT_TRANS_LOCALAI,
  OPT_TRANS_MICROSOFT,
  OPT_TRANS_TENCENT,
  OPT_TRANS_VOLCENGINE,
  OPT_TRANS_YANDEX,
  OPT_TRANS_YANDEXFREE,
} from "./apiConstants";

// 只依赖 apiConstants，避免和 rules / setting / serviceSelection 循环引用。
const GLOBAL_KEY = "*";

/** 新装和场景默认用的翻译服务；没填 Key 时各处会提示去设置。 */
export const FORK_DEFAULT_TRANS_SLUG = OPT_TRANS_DEEPSEEK;

/** 不再提供的翻译服务：机器翻译、浏览器内置 AI、原版赞助商的服务。 */
export const FORK_HIDDEN_TRANS_TYPES = new Set([
  OPT_TRANS_BUILTINAI,
  OPT_TRANS_GOOGLE,
  OPT_TRANS_GOOGLE_2,
  OPT_TRANS_GOOGLE_CLOUD,
  OPT_TRANS_MICROSOFT,
  OPT_TRANS_AZUREAI,
  OPT_TRANS_DEEPL,
  OPT_TRANS_DEEPLFREE,
  OPT_TRANS_DEEPLX,
  OPT_TRANS_BAIDU,
  OPT_TRANS_TENCENT,
  OPT_TRANS_VOLCENGINE,
  OPT_TRANS_YANDEX,
  OPT_TRANS_YANDEXFREE,
  OPT_TRANS_CLOUDFLAREAI,
  OPT_TRANS_EPHONEAI,
  OPT_TRANS_APIMART,
]);

/** 本地翻译模型（LocalAI 里能翻译的那个实例）。文字识别、版面分析、语音识别等本地模型不算。 */
export const isLocalTranslationApi = (api) =>
  api?.apiType === OPT_TRANS_LOCALAI &&
  (api.apiSlug === "LocalAI-Translation" ||
    (Array.isArray(api.enabledCapabilities) &&
      api.enabledCapabilities.includes("translate")));

export const isForkHiddenApi = (api) =>
  FORK_HIDDEN_TRANS_TYPES.has(api?.apiType) || isLocalTranslationApi(api);

/**
 * 老设置里要删掉的：不再提供、而且用户没填过自己 Key 的服务。填过 Key 的说明用户在用，留着。
 * 原版有的服务自带 Key（如 Google2），和模板里一样就不算用户填的；`defaultKeys` 是 apiType → 模板 Key。
 */
export const isRemovableForkApi = (api, defaultKeys) => {
  if (!isForkHiddenApi(api)) return false;
  const key = String(api?.key || "").trim();
  return !key || key === String(defaultKeys?.get?.(api.apiType) || "").trim();
};

/** 第一个启用着、能翻译的服务（按设置页里的顺序）。`canTranslate` 由调用方给。 */
export function firstTranslateApi(apis = [], canTranslate = () => true) {
  return apis
    .map((api, index) => ({ api, index }))
    .filter(({ api }) => api?.apiSlug && !api.isDisabled && canTranslate(api))
    .sort(
      (a, b) =>
        (Number(a.api.sortOrder) || 0) - (Number(b.api.sortOrder) || 0) ||
        a.index - b.index
    )
    .map(({ api }) => api)[0];
}

const FILE_TYPES = ["pdf", "txt", "image", "markdown", "epub"];

/**
 * 一次性迁移（纯函数）：删掉没用的服务，把各处选中的、已被删掉的服务换成第一个能用的 AI 服务；
 * 网页翻译和视频字幕默认改成仅译文。
 *
 * @returns {{ setting: object|null, rules: Array<object> }}
 */
export function migrateForkData(
  setting,
  rules = [],
  { canTranslate = () => true, defaultKeys } = {}
) {
  const apis = Array.isArray(setting?.transApis) ? setting.transApis : null;
  const removed = new Set(
    (apis || [])
      .filter((api) => isRemovableForkApi(api, defaultKeys))
      .map((api) => api.apiSlug)
  );
  const kept = apis ? apis.filter((api) => !removed.has(api.apiSlug)) : null;
  const first = kept ? firstTranslateApi(kept, canTranslate) : null;
  const swap = (slug, fallback = first?.apiSlug) =>
    removed.has(slug) && fallback ? fallback : slug;
  const clear = (slug, empty) => (removed.has(slug) ? empty : slug);

  let nextSetting = null;
  if (setting) {
    const tranbox = setting.tranboxSetting;
    const tranboxSlugs = Array.isArray(tranbox?.apiSlugs)
      ? tranbox.apiSlugs.filter((slug) => !removed.has(slug))
      : null;
    const subtitle = setting.subtitleSetting;
    const files = setting.fileTranslateSetting;
    nextSetting = {
      ...setting,
      ...(kept && { transApis: kept }),
      ...(setting.inputRule && {
        inputRule: {
          ...setting.inputRule,
          apiSlug: swap(setting.inputRule.apiSlug),
        },
      }),
      ...(tranbox && {
        tranboxSetting: {
          ...tranbox,
          ...(tranboxSlugs && {
            apiSlugs:
              tranboxSlugs.length || !first ? tranboxSlugs : [first.apiSlug],
          }),
          aiDictApiSlug: clear(tranbox.aiDictApiSlug, "-"),
        },
      }),
      subtitleSetting: {
        ...(subtitle || {}),
        ...(subtitle?.apiSlug && { apiSlug: swap(subtitle.apiSlug) }),
        ...(subtitle?.segSlug && { segSlug: clear(subtitle.segSlug, "-") }),
        ...(subtitle?.aiContextSlug && {
          aiContextSlug: clear(subtitle.aiContextSlug, "-"),
        }),
        ...(subtitle?.summaryApiSlug && {
          summaryApiSlug: clear(subtitle.summaryApiSlug, "-"),
        }),
        isBilingual: false,
        ...(subtitle?.xCaption && {
          xCaption: { ...subtitle.xCaption, bilingual: false },
        }),
      },
      ...(setting.imageTranslateSetting && {
        imageTranslateSetting: {
          ...setting.imageTranslateSetting,
          apiSlug: swap(setting.imageTranslateSetting.apiSlug),
        },
      }),
      ...(setting.mouseHoverSetting && {
        mouseHoverSetting: {
          ...setting.mouseHoverSetting,
          apiSlug: clear(setting.mouseHoverSetting.apiSlug, GLOBAL_KEY),
        },
      }),
      ...(files && {
        fileTranslateSetting: Object.fromEntries(
          Object.entries(files).map(([type, value]) => [
            type,
            FILE_TYPES.includes(type) && value?.apiSlug
              ? { ...value, apiSlug: swap(value.apiSlug) }
              : value,
          ])
        ),
      }),
      // 谷歌、百度等语言检测走单独的接口，不依赖翻译服务，只清掉指向已删服务的选择。
      ...(setting.langDetector &&
        !OPT_LANGDETECTOR_MAP.has(setting.langDetector) && {
          langDetector: clear(setting.langDetector, "-"),
        }),
    };
  }

  const nextRules = (rules || []).map((rule) =>
    rule?.pattern === GLOBAL_KEY
      ? { ...rule, apiSlug: swap(rule.apiSlug), transOnly: "true" }
      : rule && removed.has(rule.apiSlug)
        ? { ...rule, apiSlug: GLOBAL_KEY }
        : rule
  );
  return { setting: nextSetting, rules: nextRules };
}
