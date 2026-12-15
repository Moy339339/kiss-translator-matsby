import { OPT_ENHANCE_OFF, OPT_ENHANCE_ON } from "../config/setting.js";

// X 视频上的字号档位：相对「标准」的倍数
export const X_FONT_SCALES = [0.85, 1, 1.25, 1.5];

// X 的播放器在时间线里只有 500px 左右宽，YouTube 那套默认字号（最小 1rem）放上去太大；
// 这里按字幕区域宽度取字号，时间线里的小播放器用 12px，播放器变大时和 YouTube 一样按 2cqw 放大，24px 封顶。
const X_BASE_FONT_SIZE = "clamp(12px, 2cqw, 24px)";

/**
 * 把存储里的 X 字幕设置补全成完整对象。
 * @param {object} [value] - subtitleSetting.xCaption
 * @param {object} [subtitleSetting] - 「字幕翻译」页的全局设置，用来取默认值
 */
export function normalizeXCaptionSetting(value, subtitleSetting = {}) {
  const source = value && typeof value === "object" ? value : {};
  return {
    // 是否在 X 的视频上显示翻译字幕
    enabled: source.enabled !== false,
    // 双语显示；关掉后只显示译文。没单独设置过时跟随全局的双语开关
    bilingual:
      typeof source.bilingual === "boolean"
        ? source.bilingual
        : subtitleSetting.isBilingual !== false,
    fontScale: X_FONT_SCALES.includes(source.fontScale) ? source.fontScale : 1,
    // 鼠标悬停字幕单词时查词。X 上默认关闭：看的本来就是译好的字幕，悬停还会暂停视频
    hoverLookup: source.hoverLookup === true,
  };
}

/** 把 X 字幕设置落到 BilingualSubtitleManager 认识的配置项上。 */
export function applyXCaptionSetting(setting, xCaption) {
  const fontSize = `calc(${X_BASE_FONT_SIZE} * ${xCaption.fontScale})`;
  return {
    ...setting,
    isBilingual: xCaption.bilingual,
    hoverLookupMode: xCaption.hoverLookup ? OPT_ENHANCE_ON : OPT_ENHANCE_OFF,
    // 追加在用户样式之后：只覆盖字号和内边距，颜色、背景等仍用「字幕翻译」页里的样式
    windowStyle: `${setting.windowStyle || ""};font-size: ${fontSize};padding: 0.3em 0.7em;`,
    originStyle: `${setting.originStyle || ""};font-size: 1em;`,
    translationStyle: `${setting.translationStyle || ""};font-size: 1em;`,
  };
}
