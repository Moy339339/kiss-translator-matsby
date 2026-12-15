// 在别人的播放器（X 等）里找控制条。只看布局，不依赖类名和 data-testid。
// X 有两套界面（2026-11-10 核对）：未登录时是新版，登录后是旧版；两套的节点结构完全不同，但都满足这里用到的布局特征：
// 控制条显示时，播放器底部有一排按钮——左边是播放键，右半边是字幕、设置、全屏等；播放中控制条隐藏，只剩一两个角标。

const BUTTON_MIN_SIZE = 24;
const STRIP_MAX_FROM_BOTTOM = 70; // 按钮排的中线离播放器底边不超过这么多像素
const SEEK_BAR_ALLOWANCE = 26; // 按钮排上方进度条占的高度
const SIZE_TOLERANCE = 4;

const isVisible = (el) =>
  typeof el.checkVisibility !== "function" ||
  el.checkVisibility({ opacityProperty: true, visibilityProperty: true });

const sameBox = (a, b) =>
  Math.abs(a.width - b.width) <= SIZE_TOLERANCE &&
  Math.abs(a.height - b.height) <= SIZE_TOLERANCE;

/**
 * 播放器的最外层：从 video 往上，尺寸一直和 video 相同的那些包裹层里最外面的一个。
 * 旧版 X 的控制条不在 video 的直接父节点里，而在往上好几层的地方，所以要找到这一层再去搜。
 */
export function findPlayerRoot(video) {
  const videoRect = video.getBoundingClientRect();
  let root = video.parentElement;
  if (!root) return null;
  // 量不出尺寸（还没布局）时不往上找，免得一路走到页面根部
  if (!videoRect.width || !videoRect.height) return root;
  for (let depth = 0; depth < 10; depth++) {
    const parent = root.parentElement;
    if (!parent || parent === document.body) break;
    if (!sameBox(parent.getBoundingClientRect(), videoRect)) break;
    root = parent;
  }
  return root;
}

/**
 * 找播放器当前显示着的控制条。
 * @param {HTMLElement} root - 播放器最外层
 * @param {(el: Element) => boolean} [isOurs] - 判断某个节点是不是我们自己插进去的
 * @returns {null | { height: number, row: HTMLElement, anchor: HTMLElement }}
 *   height: 控制条占的高度；row: 右侧那排按钮的父节点；anchor: 这排里最左边的那个（字幕按钮），新按钮插在它前面。
 *   控制条没显示时返回 null；认不出右侧按钮排时 row / anchor 为 null。
 */
export function findHostControlBar(root, isOurs = () => false) {
  const box = root.getBoundingClientRect();
  if (!box.width || !box.height) return null;

  const strip = [];
  for (const el of root.querySelectorAll("button")) {
    if (isOurs(el)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < BUTTON_MIN_SIZE || rect.height < BUTTON_MIN_SIZE) continue;
    const fromBottom = box.bottom - (rect.top + rect.height / 2);
    if (fromBottom < 0 || fromBottom > STRIP_MAX_FROM_BOTTOM) continue;
    if (fromBottom > box.height / 2 || !isVisible(el)) continue;
    strip.push({ el, rect, center: rect.left + rect.width / 2 });
  }
  const middle = box.left + box.width / 2;
  const left = strip.filter((item) => item.center < box.left + box.width / 3);
  const right = strip
    .filter((item) => item.center > middle)
    .sort((a, b) => a.rect.left - b.rect.left);
  // 左边有播放键、右边至少两个按钮，才算完整的控制条（播放中只剩角标，不算）
  if (!left.length || right.length < 2) return null;

  const top = Math.min(...strip.map((item) => item.rect.top));
  const height = Math.round(box.bottom - top) + SEEK_BAR_ALLOWANCE;

  const containsAll = (el) => right.every((item) => el.contains(item.el));
  let row = right[0].el.parentElement;
  while (row && row !== root && !containsAll(row)) row = row.parentElement;
  // 公共父节点把左边的播放键也包进去了，说明没有单独的右侧按钮排
  if (!row || row === root || left.some((item) => row.contains(item.el))) {
    return { height, row: null, anchor: null };
  }
  let anchor = right[0].el;
  while (anchor.parentElement !== row) anchor = anchor.parentElement;
  return { height, row, anchor };
}
