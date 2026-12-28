"""Draws the PNG icons (same shape as icons/icon.svg). Needs Pillow. Run from the project root."""
from PIL import Image, ImageDraw

S = 4  # supersampling
BLUE, WHITE = "#1b55b0", "#ffffff"


def draw(size, rounded, scale=1.0):
    n = 512 * S
    img = Image.new("RGBA", (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    d.rounded_rectangle((0, 0, n - 1, n - 1), 112 * S if rounded else 0, fill=BLUE)
    p = lambda *v: tuple((256 + (x - 256) * scale) * S for x in v)
    d.rectangle(p(180, 114, 232, 398), fill=WHITE)
    d.rounded_rectangle(p(180, 114, 378, 318), 102 * scale * S, outline=WHITE, width=int(52 * scale * S), corners=(False, True, True, False))
    for y in (192, 240):
        d.rounded_rectangle(p(130, y - 12, 394, y + 12), 12 * scale * S, fill=WHITE)
    return img.resize((size, size), Image.LANCZOS)


draw(192, True).save("icons/icon-192.png")
draw(512, True).save("icons/icon-512.png")
draw(512, False, 0.8).save("icons/maskable-512.png")
draw(180, False, 0.9).convert("RGB").save("icons/apple-touch-icon.png")
