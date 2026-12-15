import { X_FONT_SCALES } from "./xCaptionSetting.js";
import { findHostControlBar } from "./hostPlayerControls.js";

const TEXTS = {
  zh: {
    title: "字幕翻译设置",
    enabled: "字幕翻译",
    bilingual: "双语显示",
    fontSize: "字号",
    sizes: ["小", "标准", "大", "特大"],
    hoverLookup: "悬停查词",
  },
  zh_TW: {
    title: "字幕翻譯設定",
    enabled: "字幕翻譯",
    bilingual: "雙語顯示",
    fontSize: "字級",
    sizes: ["小", "標準", "大", "特大"],
    hoverLookup: "懸停查詞",
  },
  en: {
    title: "Caption translation settings",
    enabled: "Translate captions",
    bilingual: "Bilingual",
    fontSize: "Font size",
    sizes: ["S", "M", "L", "XL"],
    hoverLookup: "Hover lookup",
  },
};

// 宿主页面会把视频区域内的点击当成"暂停 / 打开帖子"，这些事件不能漏出去。
const ISOLATED_EVENTS = [
  "click",
  "dblclick",
  "mousedown",
  "mouseup",
  "pointerdown",
  "pointerup",
  "touchstart",
  "touchend",
];

const STYLE = `
  :host { all: initial; }
  * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif; }
  .toggle {
    display: block; width: 36px; height: 36px; border-radius: 50%; border: 0; padding: 0; cursor: pointer;
    background: transparent; color: #fff; font-size: 15px; font-weight: 600; line-height: 36px; text-align: center;
  }
  .toggle:hover { background: rgba(255, 255, 255, 0.12); }
  .toggle.floating { width: 28px; height: 28px; line-height: 28px; font-size: 13px; background: rgba(0, 0, 0, 0.6); }
  .toggle.floating:hover { background: rgba(0, 0, 0, 0.8); }
  .toggle.off { color: rgba(255, 255, 255, 0.45); text-decoration: line-through; }
  .panel {
    min-width: 190px; padding: 6px 10px; border-radius: 10px;
    background: rgba(20, 20, 20, 0.92); color: #fff; font-size: 13px; line-height: 1.3;
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.4);
  }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 32px; white-space: nowrap; }
  .row.dim { opacity: 0.45; }
  .switch {
    position: relative; flex: none; width: 34px; height: 18px; border-radius: 9px; border: 0; padding: 0; cursor: pointer;
    background: rgba(255, 255, 255, 0.3); transition: background 0.15s;
  }
  .switch::after {
    content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%;
    background: #fff; transition: transform 0.15s;
  }
  .switch[aria-checked="true"] { background: #1d9bf0; }
  .switch[aria-checked="true"]::after { transform: translateX(16px); }
  .sizes { display: flex; gap: 4px; }
  .size {
    border: 0; border-radius: 6px; padding: 3px 7px; cursor: pointer; font-size: 12px;
    background: rgba(255, 255, 255, 0.14); color: #fff;
  }
  .size[aria-pressed="true"] { background: #1d9bf0; }
`;

function pickTexts(uiLang) {
  const lang = String(uiLang || "");
  if (TEXTS[lang]) return TEXTS[lang];
  if (/^zh[-_](tw|hk|hant)/i.test(lang)) return TEXTS.zh_TW;
  if (/^zh/i.test(lang)) return TEXTS.zh;
  return TEXTS.en;
}

/**
 * X 视频上的字幕翻译按钮和设置面板，只在带字幕的视频上出现。
 * 按钮插在播放器控制条里字幕按钮的左边，随控制条一起显隐；
 * 认不出控制条结构时退回到视频右上角（鼠标在视频上、视频暂停或面板打开时显示）。
 *
 * @param {object} options
 * @param {HTMLElement} options.containerEl - 播放器的最外层（控制条在它里面；面板和备用位置的按钮也挂在它上面）
 * @param {HTMLVideoElement} options.videoEl
 * @param {object} options.xCaption - 当前的 X 字幕设置
 * @param {string} [options.uiLang]
 * @param {(patch: object) => void} options.onChange - 用户改了某一项
 * @returns {{ update: (xCaption: object) => void, destroy: () => void }}
 */
export function createXCaptionControls({
  containerEl,
  videoEl,
  xCaption,
  uiLang,
  onChange,
}) {
  const texts = pickTexts(uiLang);
  let current = xCaption;
  let hovered = false;
  let open = false;
  let docked = false;
  let controlsHeight = 0;
  let hoverRafId = null;
  let soonTimer = null;
  let settleTimer = null;

  const createHost = (className) => {
    const host = document.createElement("div");
    host.className = `${className} notranslate`;
    const root = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    root.appendChild(style);
    for (const type of ISOLATED_EVENTS) {
      host.addEventListener(type, (event) => {
        event.stopPropagation();
        if (type === "click") event.preventDefault();
      });
    }
    return { host, root };
  };

  // 按钮和面板分开放：按钮在控制条里，面板挂在视频容器上（控制条的层级比字幕低，面板放里面会被字幕盖住）。
  const button = createHost("kiss-x-caption-controls");
  const panelBox = createHost("kiss-x-caption-panel");
  Object.assign(panelBox.host.style, {
    position: "absolute",
    right: "8px",
    zIndex: "60",
    display: "none",
  });

  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "toggle";
  toggle.textContent = "译";
  toggle.title = texts.title;
  toggle.setAttribute("aria-label", texts.title);
  toggle.setAttribute("aria-expanded", "false");
  button.root.appendChild(toggle);

  const panel = document.createElement("div");
  panel.className = "panel";
  panelBox.root.appendChild(panel);

  const addRow = (label, control) => {
    const row = document.createElement("div");
    row.className = "row";
    const text = document.createElement("span");
    text.textContent = label;
    row.append(text, control);
    panel.appendChild(row);
    return row;
  };

  const addSwitch = (key, label) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "switch";
    el.setAttribute("role", "switch");
    el.setAttribute("aria-label", label);
    el.dataset.key = key;
    el.addEventListener("click", () => onChange({ [key]: !current[key] }));
    return { el, row: addRow(label, el) };
  };

  const enabledSwitch = addSwitch("enabled", texts.enabled);
  const bilingualSwitch = addSwitch("bilingual", texts.bilingual);

  const sizes = document.createElement("div");
  sizes.className = "sizes";
  const sizeButtons = X_FONT_SCALES.map((scale, index) => {
    const el = document.createElement("button");
    el.type = "button";
    el.className = "size";
    el.textContent = texts.sizes[index];
    el.dataset.scale = String(scale);
    el.addEventListener("click", () => onChange({ fontScale: scale }));
    sizes.appendChild(el);
    return el;
  });
  const sizeRow = addRow(texts.fontSize, sizes);
  const hoverSwitch = addSwitch("hoverLookup", texts.hoverLookup);

  const render = () => {
    toggle.classList.toggle("off", !current.enabled);
    enabledSwitch.el.setAttribute("aria-checked", String(current.enabled));
    bilingualSwitch.el.setAttribute("aria-checked", String(current.bilingual));
    hoverSwitch.el.setAttribute("aria-checked", String(current.hoverLookup));
    sizeButtons.forEach((el) =>
      el.setAttribute(
        "aria-pressed",
        String(Number(el.dataset.scale) === current.fontScale)
      )
    );
    // 关掉翻译后，其余几项暂时不起作用
    for (const row of [bilingualSwitch.row, sizeRow, hoverSwitch.row]) {
      row.classList.toggle("dim", !current.enabled);
    }
  };

  const syncVisibility = () => {
    const style = button.host.style;
    const visible = docked || hovered || open || videoEl.paused;
    style.opacity = visible ? "1" : "0";
    style.pointerEvents = visible ? "auto" : "none";
  };

  const syncPanel = () => {
    const style = panelBox.host.style;
    style.display = open ? "block" : "none";
    if (!open) return;
    if (controlsHeight) {
      // 面板贴在控制条上方
      style.top = "";
      style.bottom = `${controlsHeight + 4}px`;
    } else {
      style.bottom = "";
      style.top = "42px";
    }
  };

  // 把按钮放到该在的位置：控制条在就插进按钮排的最前面，不在就浮在右上角。
  const place = () => {
    const found = findHostControlBar(
      containerEl,
      (el) =>
        button.host.contains(el) ||
        panelBox.host.contains(el) ||
        Boolean(el.closest(".kiss-caption-container"))
    );
    if (found) controlsHeight = found.height;
    if (found?.row) {
      if (
        !docked ||
        button.host.parentElement !== found.row ||
        button.host.nextElementSibling !== found.anchor
      ) {
        docked = true;
        button.host.style.cssText = "display:flex;flex:none;";
        toggle.classList.remove("floating");
        found.row.insertBefore(button.host, found.anchor);
      }
    } else if (docked || !button.host.isConnected) {
      docked = false;
      button.host.style.cssText =
        "position:absolute;top:8px;right:8px;z-index:60;transition:opacity 0.15s;";
      toggle.classList.add("floating");
      containerEl.appendChild(button.host);
    }
    syncVisibility();
    syncPanel();
  };

  // 控制条常常是先插进页面、再淡入：变动后很快查一次，等淡入结束再补查一次。
  const schedulePlace = () => {
    if (soonTimer === null) {
      soonTimer = setTimeout(() => {
        soonTimer = null;
        place();
      }, 100);
    }
    clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = null;
      place();
    }, 400);
  };

  const setOpen = (value) => {
    open = value;
    toggle.setAttribute("aria-expanded", String(open));
    syncVisibility();
    syncPanel();
  };

  toggle.addEventListener("click", () => setOpen(!open));

  // X 在视频上方盖着自己的透明操作层，容器本身收不到 pointerenter，所以按坐标判断鼠标是否在视频范围内。
  const onPointerMove = (event) => {
    if (docked || hoverRafId !== null) return;
    const { clientX, clientY } = event;
    hoverRafId = requestAnimationFrame(() => {
      hoverRafId = null;
      const rect = containerEl.getBoundingClientRect();
      const inside =
        clientX >= rect.left &&
        clientX <= rect.right &&
        clientY >= rect.top &&
        clientY <= rect.bottom;
      if (inside !== hovered) {
        hovered = inside;
        syncVisibility();
      }
    });
  };
  const onPointerLeaveDocument = () => {
    if (!hovered) return;
    hovered = false;
    syncVisibility();
  };
  const onOutsidePointerDown = (event) => {
    if (!open) return;
    const path = event.composedPath();
    if (!path.includes(button.host) && !path.includes(panelBox.host)) {
      setOpen(false);
    }
  };

  // 控制条在播放时会被整个移除、暂停或鼠标移入时重建：节点增删后重新摆放按钮。
  const isOwnNode = (node) => node === button.host || node === panelBox.host;
  const isOwnRecord = (record) =>
    isOwnNode(record.target) ||
    Boolean(record.target.closest?.(".kiss-caption-container")) ||
    (record.type === "childList" &&
      [...record.addedNodes, ...record.removedNodes].every(isOwnNode));
  const observer = new MutationObserver((records) => {
    if (!records.every(isOwnRecord)) schedulePlace();
  });
  observer.observe(containerEl, {
    attributes: true,
    attributeFilter: ["class", "style", "hidden"],
    childList: true,
    subtree: true,
  });
  // 淡入淡出结束时没有节点变动，靠这个事件补查
  containerEl.addEventListener("transitionend", schedulePlace, true);

  document.addEventListener("pointermove", onPointerMove, { passive: true });
  document.documentElement.addEventListener(
    "pointerleave",
    onPointerLeaveDocument
  );
  document.addEventListener("pointerdown", onOutsidePointerDown, true);
  videoEl.addEventListener("pause", schedulePlace);
  videoEl.addEventListener("play", schedulePlace);

  render();
  containerEl.appendChild(panelBox.host);
  place();

  return {
    update(next) {
      current = next;
      render();
    },
    destroy() {
      observer.disconnect();
      if (hoverRafId !== null) cancelAnimationFrame(hoverRafId);
      clearTimeout(soonTimer);
      clearTimeout(settleTimer);
      containerEl.removeEventListener("transitionend", schedulePlace, true);
      hoverRafId = null;
      document.removeEventListener("pointermove", onPointerMove);
      document.documentElement.removeEventListener(
        "pointerleave",
        onPointerLeaveDocument
      );
      document.removeEventListener("pointerdown", onOutsidePointerDown, true);
      videoEl.removeEventListener("pause", schedulePlace);
      videoEl.removeEventListener("play", schedulePlace);
      button.host.remove();
      panelBox.host.remove();
    },
  };
}
