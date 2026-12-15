import { TextEncoder, TextDecoder } from "util";
import { installYoutubeBridge } from "./youtubeBridge";

const url = "https://www.youtube.com/api/timedtext?v=one&lang=en&pot=token";
const body = JSON.stringify({
  events: [{ tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: "Hello" }] }],
});
let originalFetch, originalPost, originalObserver, observed, posts;
const flush = async () => {
  for (let i = 0; i < 15; i++) await Promise.resolve();
};
const request = async (action, extra = {}) => {
  window.dispatchEvent(
    new MessageEvent("message", {
      source: window,
      origin: window.location.origin,
      data: {
        protocol: "kiss-youtube-captions-v1",
        type: "request",
        requestId: action,
        videoId: "one",
        action,
        ...extra,
      },
    })
  );
  await flush();
  return posts.findLast((p) => p.type === "response" && p.requestId === action);
};

beforeEach(() => {
  window.history.replaceState({}, "", "/watch?v=one");
  global.TextEncoder = TextEncoder;
  global.TextDecoder = TextDecoder;
  originalFetch = window.fetch;
  originalPost = window.postMessage;
  originalObserver = global.PerformanceObserver;
  posts = [];
  window.postMessage = jest.fn((data) => posts.push(data));
  window.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => body,
    clone: () => ({ text: async () => body }),
  }));
  global.PerformanceObserver = class {
    constructor(callback) {
      observed = callback;
    }
    observe() {}
    disconnect() {}
  };
  document.body.innerHTML =
    '<div id="movie_player"><video></video><button class="ytp-subtitles-button" aria-pressed="true"></button></div>';
  document.querySelector("#movie_player").getPlayerResponse = () => ({
    videoDetails: { videoId: "one" },
    captions: {
      playerCaptionsTracklistRenderer: {
        captionTracks: [{ baseUrl: url, languageCode: "en" }],
      },
    },
  });
});
afterEach(() => {
  window.__kissYoutubeCaptionBridge?.dispose();
  window.fetch = originalFetch;
  window.postMessage = originalPost;
  global.PerformanceObserver = originalObserver;
});

test("audio attaches idempotently to the existing Fetch hook without a second wrapper", async () => {
  const audio = {
    prepare: jest.fn(() => "capture"),
    observe: jest.fn(),
    clear: jest.fn(),
    dispose: jest.fn(),
  };
  const factory = jest.fn(() => audio);
  installYoutubeBridge(factory);
  const hooked = window.fetch;
  installYoutubeBridge(factory);
  expect(window.fetch).toBe(hooked);
  expect(factory).toHaveBeenCalledTimes(1);
  await window.fetch("https://example.invalid/");
  expect(audio.prepare).toHaveBeenCalledTimes(1);
  expect(audio.observe).toHaveBeenCalledTimes(1);
});

test("installs once, clones Fetch responses and replays captured data in snapshots", async () => {
  installYoutubeBridge();
  const wrapper = window.fetch;
  const open = XMLHttpRequest.prototype.open;
  const send = XMLHttpRequest.prototype.send;
  installYoutubeBridge();
  expect(window.fetch).toBe(wrapper);
  expect(XMLHttpRequest.prototype.open).toBe(open);
  expect(XMLHttpRequest.prototype.send).toBe(send);
  const result = await window.fetch(url);
  expect(await result.text()).toBe(body);
  await flush();
  expect(posts.some((p) => p.type === "capture" && p.response === body)).toBe(
    true
  );
  // A later foreground fallback must preserve the early bridge's captured body.
  installYoutubeBridge();
  expect((await request("snapshot")).result.captures[0].response).toBe(body);
});

test("Resource Timing recovers URLs when the player bypasses hooks", async () => {
  installYoutubeBridge();
  observed({ getEntries: () => [{ name: url }] });
  expect((await request("snapshot")).result.captures).toEqual([
    { url, response: undefined },
  ]);
});

test("own page fetches are not re-observed as fresh player requests", async () => {
  installYoutubeBridge();
  expect((await request("fetch", { url })).result.body).toBe(body);
  observed({ getEntries: () => [{ name: url }] });
  expect(posts.filter((p) => p.type === "capture")).toHaveLength(0);
});

test("blocks arbitrary URLs and wrong-video requests", async () => {
  const fetch = window.fetch;
  installYoutubeBridge();
  expect(
    (await request("fetch", { url: "https://evil.test/api/timedtext?v=one" }))
      .code
  ).toBe("INVALID_REQUEST");
  expect(
    (await request("fetch", { url: url.replace("v=one", "v=two") })).code
  ).toBe("INVALID_REQUEST");
  expect(fetch).not.toHaveBeenCalled();
});

test("does not discard a captured body when Resource Timing later echoes its URL", async () => {
  installYoutubeBridge();
  await window.fetch(url);
  await flush();
  observed({ getEntries: () => [{ name: url }] });
  expect((await request("snapshot")).result.captures[0].response).toBe(body);
  await request("clear");
  expect((await request("snapshot")).result.captures).toEqual([]);
});

test("balanced initialization JSON handles braces inside strings without using stale video data", async () => {
  document.querySelector("#movie_player").getPlayerResponse = () => ({
    videoDetails: { videoId: "old" },
  });
  const script = document.createElement("script");
  script.textContent =
    'var ytInitialPlayerResponse = {"videoDetails":{"videoId":"one","shortDescription":"a } brace"},"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[]}}};';
  document.body.appendChild(script);
  installYoutubeBridge();
  const response = (await request("snapshot")).result;
  expect(response.fullDescription).toBe("a } brace");
  expect(response.ready).toBe(false);
});

test("reloads an enabled CC track without toggling CC, and tolerates unavailable private APIs", async () => {
  const player = document.querySelector("#movie_player");
  const cc = player.querySelector(".ytp-subtitles-button");
  const click = jest.spyOn(cc, "click");
  player.setOption = jest.fn(() => {
    throw new Error("not ready");
  });
  installYoutubeBridge();
  expect((await request("refresh")).result.videoId).toBe("one");
  expect(player.setOption).toHaveBeenCalledWith("captions", "reload", true);
  expect(click).not.toHaveBeenCalled();
});

// UMP: part type and size use YouTube's prefix-length integers; MediaHeader is protobuf.
const umpInt = (n) =>
  n < 128
    ? [n]
    : n < 16384
      ? [128 | (n & 63), n >> 6]
      : [240, n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
const varint = (n) => {
  const out = [];
  do {
    const byte = n % 128;
    n = Math.floor(n / 128);
    out.push(byte + (n ? 128 : 0));
  } while (n);
  return out;
};
const part = (type, data) => [...umpInt(type), ...umpInt(data.length), ...data];
const mediaHeader = ({ id, itag, seq, startMs }) => [
  ...varint(1 << 3),
  ...varint(id),
  ...[(2 << 3) | 2, 3, 111, 110, 101], // video_id "one" (ignored)
  ...varint(3 << 3),
  ...varint(itag),
  ...varint(9 << 3),
  ...varint(seq),
  ...varint(11 << 3),
  ...varint(startMs),
];
const srv3 =
  '<?xml version="1.0" encoding="utf-8" ?><timedtext format="3">\n<body>\n<p t="0" d="3000">It&#39;s live</p>\n</body>\n</timedtext>\n';
const liveResponse = () => {
  const text = Array.from(new TextEncoder().encode(srv3));
  const box = [0, 0, 0, 8, 109, 100, 97, 116]; // "mdat" box header bytes
  return new Uint8Array([
    ...part(20, mediaHeader({ id: 1, itag: 136, seq: 9, startMs: 45000 })),
    ...part(21, [1, 0, 1, 2, 3]),
    ...part(22, [1]),
    ...part(20, mediaHeader({ id: 2, itag: 386, seq: 9, startMs: 45000 })),
    ...part(21, [2, ...box, ...text.slice(0, 40)]),
    ...part(21, [2, ...text.slice(40)]),
    ...part(22, [2]),
  ]);
};
const sabrUrl =
  "https://rr1---sn-abc.googlevideo.com/videoplayback?sabr=1&live=1&expire=1";
const livePlayer = (isLive = true) => {
  const player = document.querySelector("#movie_player");
  player.getPlayerResponse = () => ({
    videoDetails: { videoId: "one", isLive },
    streamingData: {
      adaptiveFormats: [
        { itag: 136, mimeType: 'video/mp4; codecs="avc1.4D401F"' },
        { itag: 386, mimeType: 'text/mp4; codecs="unknown"' },
        { itag: 387, mimeType: 'text/mp4; codecs="unknown"' },
      ],
    },
  });
  player.getOption = () => ({ id: "386;abc", languageCode: "en", kind: "asr" });
  player.getProgressState = () => ({ offset: 40.5 });
};
const mockSabr = (bytes) => {
  window.fetch = jest.fn(async () => ({
    ok: true,
    status: 200,
    clone: () => ({ arrayBuffer: async () => bytes.buffer }),
  }));
};

test("extracts live captions from SABR media responses", async () => {
  livePlayer();
  mockSabr(liveResponse());
  installYoutubeBridge();
  await window.fetch(sabrUrl, { method: "POST" });
  await new Promise((r) => setTimeout(r, 20));
  const live = posts.filter((p) => p.type === "live");
  expect(live).toEqual([
    expect.objectContaining({
      type: "live",
      videoId: "one",
      itag: 386,
      seq: 9,
      startMs: 45000,
      offsetMs: 40500,
      lang: "en",
      kind: "asr",
      xml: expect.stringContaining('<p t="0" d="3000">It&#39;s live</p>'),
    }),
  ]);
  expect(live[0].xml.startsWith("<timedtext")).toBe(true);
  expect((await request("snapshot")).result).toMatchObject({
    isLive: true,
    liveCaptions: true,
  });
});

test("ignores SABR responses for regular videos and other caption tracks", async () => {
  livePlayer(false);
  mockSabr(liveResponse());
  installYoutubeBridge();
  await window.fetch(sabrUrl, { method: "POST" });
  await flush();
  expect(posts.filter((p) => p.type === "live")).toEqual([]);

  livePlayer();
  document.querySelector("#movie_player").getOption = () => ({
    id: "387;abc",
    languageCode: "es",
  });
  await window.fetch(sabrUrl, { method: "POST" });
  await flush();
  expect(posts.filter((p) => p.type === "live")).toEqual([]);
});
