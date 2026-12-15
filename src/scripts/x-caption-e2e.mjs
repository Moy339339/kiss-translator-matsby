// 实测脚本：用一个全新的临时浏览器配置加载打包好的扩展，打开 X 的帖子，检查双语字幕是否出现。
// 用法：先 build:chrome，再 node src/scripts/x-caption-e2e.mjs <帖子网址> <跳到第几秒> <截图文件名>
// 浏览器配置和截图放在 tmp/x-caption-e2e/（已被 git 忽略）。浏览器刚启动的第一次常被 Edge 的欢迎页抢走前台、视频被 X 暂停，再跑一次即可。
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const [url, seekArg = "0", shotName = "shot.png"] = process.argv.slice(2);
const seekTo = Number(seekArg);
const PORT = 9333;
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const extensionDir = path.resolve(here, "..", "..", "build", "chrome");
const workDir = path.resolve(here, "..", "..", "tmp", "x-caption-e2e");
const profileDir = path.join(workDir, "profile");
mkdirSync(profileDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForDebugger() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (res.ok) return res.json();
    } catch {}
    await sleep(500);
  }
  throw new Error("browser debugger did not come up");
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    ws.onopen = () =>
      resolve({
        send(method, params = {}) {
          const id = nextId++;
          ws.send(JSON.stringify({ id, method, params }));
          return new Promise((res, rej) => pending.set(id, { res, rej }));
        },
        close: () => ws.close(),
      });
    ws.onerror = (e) => reject(new Error("ws error " + (e.message || "")));
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (!msg.id) return;
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.rej(new Error(msg.error.message));
      else p.res(msg.result);
    };
  });
}

let started = false;
try {
  await fetch(`http://127.0.0.1:${PORT}/json/version`);
} catch {
  spawn(
    EDGE,
    [
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${PORT}`,
      `--load-extension=${extensionDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--autoplay-policy=no-user-gesture-required",
      // 测试窗口被别的窗口盖住时，浏览器会把页面当成不可见：X 会暂停视频，计时器也会被放慢。关掉这些判定。
      "--disable-features=CalculateNativeWinOcclusion",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-background-timer-throttling",
      "--window-size=1280,1000",
      "about:blank",
    ],
    { detached: true, stdio: "ignore" }
  ).unref();
  started = true;
}
const version = await waitForDebugger();

// 扩展是异步加载的：等它的后台出现再开页面，否则内容脚本不会注入到先打开的页面里。
let extensionReady = false;
for (let i = 0; i < 40 && !extensionReady; i++) {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  extensionReady = list.some(
    (t) => t.type === "service_worker" && t.url.startsWith("chrome-extension://")
  );
  if (!extensionReady) await sleep(500);
}
if (started) await sleep(1500);

const target = await (
  await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`, {
    method: "PUT",
  })
).json();
const page = await connect(target.webSocketDebuggerUrl);
await page.send("Page.enable");
await page.send("Runtime.enable");
await page.send("Page.bringToFront");

async function evaluate(expression) {
  const { result, exceptionDetails } = await page.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (exceptionDetails) throw new Error(JSON.stringify(exceptionDetails));
  return result.value;
}

const snapshot = `(() => {
  const v = document.querySelector('video');
  if (!v) return { video: false, title: document.title };
  const win = document.querySelector('.kiss-caption-window');
  const paper = document.querySelector('.kiss-caption-paper');
  const container = document.querySelector('.kiss-caption-container');
  const vr = v.getBoundingClientRect();
  const pr = paper ? paper.getBoundingClientRect() : null;
  return {
    video: true,
    t: Math.round(v.currentTime * 10) / 10,
    paused: v.paused,
    duration: v.duration,
    active: v.hasAttribute('data-kiss-caption'),
    containerParentIsVideoParent: container ? container.parentElement === v.parentElement : null,
    lines: win ? [...win.querySelectorAll('p')].map(p => p.textContent) : null,
    paperDisplay: paper ? paper.style.display : null,
    paperBottom: paper ? paper.style.bottom : null,
    videoRect: [Math.round(vr.left), Math.round(vr.top), Math.round(vr.width), Math.round(vr.height)],
    paperRect: pr ? [Math.round(pr.left), Math.round(pr.top), Math.round(pr.width), Math.round(pr.height)] : null,
    nativeTrackMode: v.textTracks[0] ? v.textTracks[0].mode : null,
  };
})()`;

const log = [];
let state = null;
for (let i = 0; i < 40; i++) {
  await sleep(1000);
  state = await evaluate(snapshot);
  if (state.video) break;
}
log.push({ step: "video found", state });

if (state?.video) {
  await evaluate(`(async () => {
    const v = document.querySelector('video');
    v.muted = true;
    try { await v.play(); } catch (e) {}
  })()`);
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    state = await evaluate(snapshot);
    if (state.active) break;
  }
  log.push({ step: "after play", state });

  if (seekTo > 0) {
    await evaluate(`document.querySelector('video').currentTime = ${seekTo}`);
  }
  // 等译文出现（原文先显示，译文是 "..." 占位，翻译完成后替换）。
  const seen = [];
  for (let i = 0; i < 24; i++) {
    await sleep(500);
    state = await evaluate(snapshot);
    const key = JSON.stringify(state.lines);
    if (state.lines?.length && !seen.includes(key)) seen.push(key);
    if (
      state.lines?.length === 2 &&
      state.lines[1] &&
      state.lines[1] !== "..." &&
      i >= 4
    )
      break;
  }
  log.push({ step: "captions", state, seen: seen.map((s) => JSON.parse(s)) });

  await evaluate(`document.querySelector('video').pause()`);
  await sleep(300);
  state = await evaluate(snapshot);
  log.push({ step: "paused for screenshot", state });
  const shot = await page.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(path.join(workDir, shotName), Buffer.from(shot.data, "base64"));
}

console.log(
  JSON.stringify(
    { browser: version.Browser, started, extensionReady, url, log },
    null,
    1
  )
);
page.close();
