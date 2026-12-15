import {
  LiveCaptionBuffer,
  buildLiveSubtitles,
  decodeXmlText,
  mergeLiveFragments,
  parseLiveTimedText,
  publishableLiveSubtitles,
  reconcileLiveSubtitles,
  segmentLiveWords,
} from "./youtubeLiveCaptions";

// 2026-12-15 从 OpenAI 直播（suIHOhNhgao）的 itag 386 字幕段里取的原文。
const xml = (...ps) =>
  `<?xml version="1.0" encoding="utf-8" ?><timedtext format="3">\n<body>\n${ps.join("\n")}\n</body>\n</timedtext>\n`;
const SEG_236 = {
  itag: 386,
  seq: 236,
  startMs: 1179978,
  xml: xml(
    '<p t="0" d="3000">that clip Play it It&#39;s 36 years.\nuntil finally get to the point</p>',
    '<p t="3000" d="2005">where I was</p>'
  ),
};
const SEG_237 = {
  itag: 386,
  seq: 237,
  startMs: 1184983,
  xml: xml(
    '<p t="0" d="995">where I was</p>',
    '<p t="995" d="3000">like I I love you I</p>'
  ),
};
const SEG_238 = {
  itag: 386,
  seq: 238,
  startMs: 1189988,
  xml: xml(
    '<p t="0" d="3000">I would not have had any of the\nopportunities</p>'
  ),
};

test("decodes XML entities including numeric references", () => {
  expect(decodeXmlText("It&#39;s &amp; &lt;b&gt; &#x4e2d; &bogus;")).toBe(
    "It's & <b> 中 &bogus;"
  );
});

test("parses srv3 paragraphs relative to the segment", () => {
  expect(parseLiveTimedText(SEG_236.xml)).toEqual([
    {
      start: 0,
      end: 3000,
      text: "that clip Play it It's 36 years. until finally get to the point",
    },
    { start: 3000, end: 5005, text: "where I was" },
  ]);
  expect(
    parseLiveTimedText(
      '<p t="10" d="500"><s>Hel</s><s>lo</s><br/>world</p><p t="20" d="0">x</p>'
    )
  ).toEqual([{ start: 10, end: 510, text: "Hello world" }]);
});

test("merges the copy of a sentence repeated at the next segment boundary", () => {
  const buffer = new LiveCaptionBuffer();
  buffer.add(SEG_237);
  buffer.add(SEG_236);
  const fragments = buffer.fragments();
  expect(fragments.map((f) => f.text)).toEqual([
    "that clip Play it It's 36 years. until finally get to the point",
    "where I was",
    "like I I love you I",
  ]);
  expect(fragments[1]).toMatchObject({ start: 1182978, end: 1185978 });
});

test("keeps the longer text when a boundary copy only has a prefix", () => {
  expect(
    mergeLiveFragments([
      { cues: [{ start: 0, end: 3000, text: "would start off" }] },
      { cues: [{ start: 2900, end: 4000, text: "would start off by taking" }] },
    ])
  ).toEqual([{ start: 0, end: 4000, text: "would start off by taking" }]);
});

test("buffer reports unchanged repeats and resets when the caption track changes", () => {
  const buffer = new LiveCaptionBuffer();
  expect(buffer.add(SEG_236)).toEqual({ changed: true, reset: false });
  expect(buffer.add(SEG_236)).toEqual({ changed: false, reset: false });
  expect(buffer.coveredUntil).toBe(1179978);
  expect(buffer.add({ ...SEG_237, itag: 387 })).toEqual({
    changed: true,
    reset: true,
  });
  expect(buffer.size).toBe(1);
});

test("buffer drops the oldest segments beyond its limit", () => {
  const buffer = new LiveCaptionBuffer(2);
  buffer.add(SEG_236);
  buffer.add(SEG_237);
  buffer.add(SEG_238);
  expect(buffer.size).toBe(2);
  expect(buffer.fragments()[0].text).toBe("where I was");
});

test("splits live words at sentence ends, pauses and the duration limit", () => {
  const words = (text, start, step = 300) =>
    text.split(" ").map((word, i) => ({
      text: word,
      start: start + i * step,
      end: start + (i + 1) * step,
    }));
  // Sentence end.
  expect(
    segmentLiveWords(words("safety team. I'm Hansen", 0)).map((s) => s.text)
  ).toEqual(["safety team.", "I'm Hansen"]);
  // Silence longer than a second.
  expect(
    segmentLiveWords([...words("one two", 0), ...words("three", 2000)]).map(
      (s) => s.text
    )
  ).toEqual(["one two", "three"]);
  // After 3.5s a pause word starts a new line; before that it does not.
  const long = words(
    "in prior versions of chat GPT uh computer use was all turnbased so you would start",
    0
  );
  expect(segmentLiveWords(long).map((s) => s.text)).toEqual([
    "in prior versions of chat GPT uh computer use was all turnbased",
    "so you would start",
  ]);
  // Hard limit without any pause word.
  const plain = words(
    Array.from({ length: 30 }, (_, i) => `w${i}`).join(" "),
    0
  );
  const parts = segmentLiveWords(plain);
  expect(parts.length).toBeGreaterThan(1);
  for (const part of parts)
    expect(part.end - part.start).toBeLessThanOrEqual(6600);
});

test("joins no-space languages without spaces", () => {
  expect(
    segmentLiveWords(
      [
        { text: "我们", start: 0, end: 300 },
        { text: "开始吧。", start: 300, end: 600 },
        { text: "好", start: 700, end: 900 },
      ],
      { lang: "zh-CN" }
    ).map((s) => s.text)
  ).toEqual(["我们开始吧。", "好"]);
});

test("builds sentences from real segments on the video timeline", () => {
  const buffer = new LiveCaptionBuffer();
  [SEG_236, SEG_237, SEG_238].forEach((s) => buffer.add(s));
  const subtitles = buildLiveSubtitles(buffer.fragments(), { lang: "en" });
  expect(subtitles[0]).toMatchObject({
    start: 1179978,
    text: "that clip Play it It's 36 years.",
  });
  expect(subtitles.map((s) => s.text).join(" ")).toBe(
    "that clip Play it It's 36 years. until finally get to the point where I was like I I love you I I would not have had any of the opportunities"
  );
  for (let i = 1; i < subtitles.length; i++)
    expect(subtitles[i].start).toBeGreaterThanOrEqual(subtitles[i - 1].end);
});

test("earlier sentences stay the same when later captions arrive", () => {
  const early = new LiveCaptionBuffer();
  [SEG_236, SEG_237].forEach((s) => early.add(s));
  const late = new LiveCaptionBuffer();
  [SEG_236, SEG_237, SEG_238].forEach((s) => late.add(s));
  const before = buildLiveSubtitles(early.fragments(), { lang: "en" });
  const after = buildLiveSubtitles(late.fragments(), { lang: "en" });
  expect(after.slice(0, before.length - 1)).toEqual(before.slice(0, -1));
});

test("holds back the last sentence until it is settled or about to play", () => {
  const subtitles = [
    { start: 0, end: 2000, text: "a" },
    { start: 2000, end: 5000, text: "b" },
  ];
  expect(
    publishableLiveSubtitles(subtitles, {
      currentTimeMs: 0,
      coveredUntil: 5000,
    })
  ).toEqual({ subtitles: subtitles.slice(0, 1), pendingTail: subtitles[1] });
  expect(
    publishableLiveSubtitles(subtitles, {
      currentTimeMs: 1000,
      coveredUntil: 5000,
    }).pendingTail
  ).toBeNull();
  expect(
    publishableLiveSubtitles(subtitles, {
      currentTimeMs: 0,
      coveredUntil: 6500,
    }).pendingTail
  ).toBeNull();
});

test("reconciles in place and keeps translated cue objects", () => {
  const target = [];
  const first = reconcileLiveSubtitles(target, [
    { start: 0, end: 1000, text: "a" },
    { start: 1000, end: 2000, text: "b" },
  ]);
  expect(first).toHaveLength(2);
  target[0].translation = "甲";
  const kept = target[0];
  const ref = target;
  const added = reconcileLiveSubtitles(target, [
    { start: 40, end: 1000, text: "a" },
    { start: 1000, end: 2500, text: "b c" },
  ]);
  expect(ref).toBe(target);
  expect(target[0]).toBe(kept);
  expect(target[0]).toMatchObject({ start: 40, translation: "甲" });
  expect(added).toEqual([
    { start: 1000, end: 2500, text: "b c", translation: "" },
  ]);
  expect(target.map((cue) => cue.text)).toEqual(["a", "b c"]);
});
