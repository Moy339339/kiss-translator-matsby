# 生成改造版（Matsby）的图标：深灰圆角方块 + 金色 M。
# 用法：python src/scripts/make-icons.py   （需要 Pillow；字体用 Windows 自带的 Arial Bold）
# 输出：public/images/logo{16,32,48,128,192}[_active].png、public/favicon.ico、src/components/Logo/icon.base64.js
import base64
import io
import os

from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
FONT = r"C:\Windows\Fonts\arialbd.ttf"
SCALE = 8  # 先画大图再缩小，边缘更平滑
TOP = (55, 65, 81)  # 深灰渐变：上
BOTTOM = (17, 24, 39)  # 深灰渐变：下
LETTER = (251, 191, 36)  # 金色 M
GREEN = (34, 197, 94)


def base_icon(size):
    big = size * SCALE
    gradient = Image.new("RGB", (1, big))
    for y in range(big):
        t = y / max(1, big - 1)
        gradient.putpixel(
            (0, y), tuple(round(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3))
        )
    gradient = gradient.resize((big, big))
    mask = Image.new("L", (big, big), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        (0, 0, big - 1, big - 1), radius=round(big * 0.2), fill=255
    )
    icon = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    icon.paste(gradient, (0, 0), mask)

    draw = ImageDraw.Draw(icon)
    font = ImageFont.truetype(FONT, round(big * 0.78))
    left, top, right, bottom = draw.textbbox((0, 0), "M", font=font)
    x = (big - (right - left)) / 2 - left
    y = (big - (bottom - top)) / 2 - top
    draw.text((x, y), "M", font=font, fill=LETTER + (255,))
    return icon


def add_active_badge(icon):
    big = icon.size[0]
    draw = ImageDraw.Draw(icon)
    cx, cy, r = big * 0.72, big * 0.72, big * 0.27
    draw.ellipse((cx - r, cy - r, cx + r, cy + r), fill=(255, 255, 255, 255))
    r2 = r * 0.84
    draw.ellipse((cx - r2, cy - r2, cx + r2, cy + r2), fill=GREEN + (255,))
    points = [
        (cx - r2 * 0.48, cy + r2 * 0.02),
        (cx - r2 * 0.12, cy + r2 * 0.38),
        (cx + r2 * 0.5, cy - r2 * 0.32),
    ]
    draw.line(points, fill=(255, 255, 255, 255), width=round(r2 * 0.3), joint="curve")
    return icon


def render(size, active=False):
    icon = base_icon(size)
    if active:
        icon = add_active_badge(icon)
    return icon.resize((size, size), Image.Resampling.LANCZOS)


images_dir = os.path.join(ROOT, "public", "images")
for size in (16, 32, 48, 128, 192):
    render(size).save(os.path.join(images_dir, f"logo{size}.png"))
    render(size, active=True).save(os.path.join(images_dir, f"logo{size}_active.png"))

ico_sizes = [(48, 48), (32, 32), (16, 16)]
ico_buffer = io.BytesIO()
render(48).save(ico_buffer, format="ICO", sizes=ico_sizes)
with open(os.path.join(ROOT, "public", "favicon.ico"), "wb") as f:
    f.write(ico_buffer.getvalue())

encoded = base64.b64encode(ico_buffer.getvalue()).decode("ascii")
with open(
    os.path.join(ROOT, "src", "components", "Logo", "icon.base64.js"),
    "w",
    encoding="utf-8",
    newline="\n",
) as f:
    f.write(
        "// 核心图标的 Base64 编码数据。\n"
        "// 用于插件在各种环境下的默认 Favicon 或图标展示。\n"
        "// 由 src/scripts/make-icons.py 生成，不要手改。\n"
        "export const FAVICON_BASE64 =\n"
        f'  "data:image/x-icon;base64,{encoded}";\n'
    )
print("icons written")
