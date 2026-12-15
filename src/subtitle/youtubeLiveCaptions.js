// YouTube 直播字幕：解析视频流里的 srv3 字幕段、去重、断句。纯函数，不碰页面。
//
// 直播没有 /api/timedtext 字幕轨。播放器从 SABR 视频流里收到 text/mp4 字幕段
// （约 5 秒一段，比画面早到 6～8 秒），每段里是 srv3 XML：
//   <timedtext format="3"><body><p t="0" d="3000">words</p>…</body></timedtext>
// t 相对于该段的 startMs，加起来就是视频时间轴（video.currentTime）上的毫秒数。
import { prepareTimedTextEvents } from "./youtubeSubtitleProcessing.js";

const NO_SPACE_LANGUAGES = ["zh", "ja", "ko", "th", "lo", "km", "my"];
const ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};
// 句子过长时，遇到这些词或逗号就提前断开，避免把一句切在不自然的地方。
const PAUSE_WORDS = new Set([
  "actually",
  "also",
  "although",
  "and",
  "anyway",
  "basically",
  "because",
  "but",
  "however",
  "if",
  "instead",
  "maybe",
  "now",
  "okay",
  "or",
  "so",
  "then",
  "though",
  "um",
  "uh",
  "well",
  "when",
  "where",
  "which",
  "while",
  "yeah",
]);

export const LIVE_SEGMENT_LIMIT = 2400; // 约 3.3 小时的 5 秒字幕段

const isNoSpace = (lang = "") =>
  NO_SPACE_LANGUAGES.some((code) => String(lang).startsWith(code));

export function decodeXmlText(text = "") {
  return String(text).replace(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (match, code) => {
      if (code[0] === "#") {
        const value =
          code[1] === "x" || code[1] === "X"
            ? parseInt(code.slice(2), 16)
            : parseInt(code.slice(1), 10);
        return Number.isInteger(value) && value > 0 && value <= 0x10ffff
          ? String.fromCodePoint(value)
          : match;
      }
      return ENTITIES[code.toLowerCase()] ?? match;
    }
  );
}

/** srv3 XML → [{start, end, text}]，时间相对于字幕段开头。 */
export function parseLiveTimedText(xml = "") {
  const cues = [];
  for (const [, attrs, body] of String(xml).matchAll(
    /<p\b([^>]*)>([\s\S]*?)<\/p>/g
  )) {
    const start = Number(/\bt="(\d+)"/.exec(attrs)?.[1]);
    const duration = Number(/\bd="(\d+)"/.exec(attrs)?.[1]);
    const text = decodeXmlText(
      body.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "")
    )
      .replace(/\s+/g, " ")
      .trim();
    if (Number.isFinite(start) && duration > 0 && text)
      cues.push({ start, end: start + duration, text });
  }
  return cues;
}

/**
 * 按时间排好，并合并跨段重复：一句话跨两个字幕段时，两段里各有一份相同文字，
 * 后一份从新段开头算起，和前一份时间重叠。
 */
export function mergeLiveFragments(segments = []) {
  const cues = segments
    .flatMap((segment) => segment.cues || [])
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [];
  for (const cue of cues) {
    const last = merged[merged.length - 1];
    if (
      last &&
      cue.start <= last.end + 50 &&
      (cue.text === last.text ||
        cue.text.startsWith(last.text) ||
        last.text.startsWith(cue.text))
    ) {
      if (cue.text.length > last.text.length) last.text = cue.text;
      last.end = Math.max(last.end, cue.end);
      continue;
    }
    merged.push({ ...cue });
  }
  for (let i = 0; i < merged.length - 1; i++) {
    if (merged[i].end > merged[i + 1].start)
      merged[i].end = Math.max(merged[i].start + 1, merged[i + 1].start);
  }
  return merged;
}

/**
 * 从左到右贪心断句：一句话一旦后面有了下一句，就不会再变，
 * 新到的字幕只会影响最后一句。直播自动字幕很少有标点，所以主要靠停顿和时长。
 */
export function segmentLiveWords(
  words = [],
  {
    lang = "auto",
    maxChars = 120,
    maxDurationMs = 6500,
    softDurationMs = 3500,
    gapMs = 1000,
  } = {}
) {
  const joiner = isNoSpace(lang) ? "" : " ";
  const limit = isNoSpace(lang) ? Math.min(maxChars, 40) : maxChars;
  const result = [];
  let buffer = [],
    length = 0;
  const flush = () => {
    if (buffer.length)
      result.push({
        start: buffer[0].start,
        end: buffer[buffer.length - 1].end,
        text: buffer
          .map((word) => word.text)
          .join(joiner)
          .trim(),
      });
    buffer = [];
    length = 0;
  };
  for (const word of words) {
    if (!word?.text) continue;
    const last = buffer[buffer.length - 1];
    if (last) {
      const elapsed = word.end - buffer[0].start;
      const bare = word.text.toLowerCase().replace(/[^\p{L}']/gu, "");
      if (
        /[.?!…。？！][”’"'\])」』）]*$/.test(last.text) ||
        word.start - last.end > gapMs ||
        elapsed > maxDurationMs ||
        length + joiner.length + word.text.length > limit ||
        (elapsed > softDurationMs &&
          (PAUSE_WORDS.has(bare) || /[,;:，；：、]$/.test(last.text)))
      )
        flush();
    }
    length += (buffer.length ? joiner.length : 0) + word.text.length;
    buffer.push(word);
  }
  flush();
  return result;
}

/** 字幕片段 → 断好的句子 [{start, end, text}]。 */
export function buildLiveSubtitles(fragments = [], options = {}) {
  const lang = options.lang || "auto";
  const events = fragments.map((fragment) => ({
    tStartMs: fragment.start,
    dDurationMs: fragment.end - fragment.start,
    // 带 acAsrConf 才会按词长把整段时间分给每个词。
    segs: [{ utf8: fragment.text, acAsrConf: 0 }],
  }));
  const { flatEvents } = prepareTimedTextEvents(events, lang);
  return segmentLiveWords(flatEvents, { ...options, lang });
}

/**
 * 最后一句可能还会接上新词：等它定下来（后面有了新内容）或快播到它时才交出去，
 * 免得同一句翻两遍、屏幕上的字变来变去。
 */
export function publishableLiveSubtitles(
  subtitles = [],
  { currentTimeMs = 0, coveredUntil = 0, gapMs = 1000, leadMs = 1000 } = {}
) {
  const tail = subtitles[subtitles.length - 1];
  if (
    !tail ||
    coveredUntil - tail.end > gapMs ||
    currentTimeMs >= tail.start - leadMs
  )
    return { subtitles, pendingTail: null };
  return { subtitles: subtitles.slice(0, -1), pendingTail: tail };
}

const sameCues = (a, b) =>
  a.length === b.length &&
  a.every(
    (cue, index) =>
      cue.start === b[index].start &&
      cue.end === b[index].end &&
      cue.text === b[index].text
  );

/** 按字幕段存一个直播的字幕；换了字幕轨（itag 变了）就清空重来。 */
export class LiveCaptionBuffer {
  #segments = new Map();
  #limit;
  itag = null;
  coveredUntil = 0;

  constructor(limit = LIVE_SEGMENT_LIMIT) {
    this.#limit = limit;
  }

  get size() {
    return this.#segments.size;
  }

  add({ itag, seq, startMs, xml }) {
    let reset = false;
    if (this.itag !== null && itag !== this.itag) {
      this.#segments.clear();
      this.coveredUntil = 0;
      reset = true;
    }
    this.itag = itag;
    const key = Number.isSafeInteger(seq) ? `s${seq}` : `t${startMs}`;
    const cues = parseLiveTimedText(xml).map((cue) => ({
      start: startMs + cue.start,
      end: startMs + cue.end,
      text: cue.text,
    }));
    const previous = this.#segments.get(key);
    this.coveredUntil = Math.max(this.coveredUntil, startMs);
    if (previous?.startMs === startMs && sameCues(previous.cues, cues))
      return { changed: reset, reset };
    this.#segments.delete(key);
    this.#segments.set(key, { startMs, cues });
    while (this.#segments.size > this.#limit)
      this.#segments.delete(this.#segments.keys().next().value);
    return { changed: true, reset };
  }

  fragments() {
    return mergeLiveFragments([...this.#segments.values()]);
  }
}

/**
 * 把新算出的句子并进正在显示的数组（原地改，渲染器拿的是同一个数组）。
 * 文字相同、开头相差不到 1.5 秒的句子沿用旧对象，保住已经翻好的译文。
 *
 * @returns {Array<object>} 新加入的句子对象。
 */
export function reconcileLiveSubtitles(target, next, toleranceMs = 1500) {
  const byText = new Map();
  for (const cue of target) {
    const list = byText.get(cue.text);
    if (list) list.push(cue);
    else byText.set(cue.text, [cue]);
  }
  const added = [];
  const merged = next.map((cue) => {
    const list = byText.get(cue.text);
    const index =
      list?.findIndex(
        (previous) => Math.abs(previous.start - cue.start) <= toleranceMs
      ) ?? -1;
    if (index >= 0) {
      const previous = list.splice(index, 1)[0];
      previous.start = cue.start;
      previous.end = cue.end;
      return previous;
    }
    const created = { ...cue, translation: "" };
    added.push(created);
    return created;
  });
  target.splice(0, target.length, ...merged);
  return added;
}
