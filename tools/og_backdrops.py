#!/usr/bin/env python3
"""Generate warm per-theme 1200x630 backdrops for the auto cover (img/og/bg/<theme>.jpg).
Keep palettes in step with THEMES in index.html. Run once; commit the JPGs."""
import math, random
from PIL import Image, ImageDraw, ImageFilter

W, H = 1200, 630
OUT = "/home/claude/framilyfun.github.io/img/og/bg"
import os; os.makedirs(OUT, exist_ok=True)

def hexc(h, a=255):
    h = h.lstrip('#'); return (int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a)

def gradient(c1, c2, diag=True):
    im = Image.new("RGBA", (W, H), c1)
    px = im.load()
    for y in range(H):
        for x in range(0, W, 1):
            t = ((x / W) * 0.55 + (y / H) * 0.45) if diag else (y / H)
            px[x, y] = tuple(int(c1[i] + (c2[i] - c1[i]) * t) for i in range(3)) + (255,)
    return im

def vignette(im, strength=0.55):
    mask = Image.new("L", (W, H), 0)
    d = ImageDraw.Draw(mask)
    d.ellipse((-W * 0.25, -H * 0.55, W * 1.25, H * 1.55), fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(160))
    dark = Image.new("RGBA", (W, H), (0, 0, 0, int(255 * strength)))
    dark.putalpha(Image.eval(mask, lambda v: int((255 - v) * strength)))
    return Image.alpha_composite(im, dark)

def flecks(im, color, n=140, rmin=1, rmax=4, seed=1, glow=True):
    random.seed(seed)
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
    for _ in range(n):
        x, y, r = random.random() * W, random.random() * H, random.uniform(rmin, rmax)
        a = random.randint(90, 220)
        d.ellipse((x - r, y - r, x + r, y + r), fill=color[:3] + (a,))
    if glow:
        g = layer.filter(ImageFilter.GaussianBlur(6))
        layer = Image.alpha_composite(g, layer)
    return Image.alpha_composite(im, calm_left(layer))

def stars(im, color, n=26, seed=3):
    random.seed(seed)
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
    for _ in range(n):
        x, y, s = random.random() * W, random.random() * H, random.uniform(6, 16)
        a = random.randint(120, 230)
        pts = []
        for k in range(8):
            ang = k * math.pi / 4; rr = s if k % 2 == 0 else s * 0.28
            pts.append((x + math.cos(ang) * rr, y + math.sin(ang) * rr))
        d.polygon(pts, fill=color[:3] + (a,))
    return Image.alpha_composite(im, calm_left(layer.filter(ImageFilter.GaussianBlur(0.6))))

def confetti(im, colors, n=160, seed=5):
    random.seed(seed)
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    for _ in range(n):
        x, y = random.random() * W, random.random() * H
        w, h = random.uniform(8, 22), random.uniform(4, 9)
        piece = Image.new("RGBA", (int(w) + 2, int(h) + 2), (0, 0, 0, 0))
        ImageDraw.Draw(piece).rounded_rectangle((0, 0, w, h), radius=2, fill=random.choice(colors)[:3] + (random.randint(150, 235),))
        piece = piece.rotate(random.uniform(0, 180), expand=True, resample=Image.BICUBIC)
        layer.alpha_composite(piece, (int(x), int(y)))
    return Image.alpha_composite(im, calm_left(layer))

def tartan(im, c1, c2, c3):
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
    step = 110
    for i in range(-2, 14):
        x = i * step
        d.rectangle((x, 0, x + 34, H), fill=c1[:3] + (70,))
        d.rectangle((x + 52, 0, x + 60, H), fill=c3[:3] + (90,))
    for j in range(-1, 8):
        y = j * step
        d.rectangle((0, y, W, y + 34), fill=c2[:3] + (70,))
        d.rectangle((0, y + 52, W, y + 60), fill=c3[:3] + (90,))
    return Image.alpha_composite(im, layer)

def glow_orbs(im, colors, n=6, seed=7):
    random.seed(seed)
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    for i in range(n):
        c = colors[i % len(colors)]
        x, y, r = random.random() * W, random.random() * H, random.uniform(120, 260)
        orb = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ImageDraw.Draw(orb).ellipse((x - r, y - r, x + r, y + r), fill=c[:3] + (110,))
        layer = Image.alpha_composite(layer, orb.filter(ImageFilter.GaussianBlur(90)))
    return Image.alpha_composite(im, layer)

def rays(im, color, cx=1020, cy=-80, n=18):
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
    for k in range(n):
        a0 = math.radians(95 + k * (120 / n)); a1 = a0 + math.radians(120 / n * 0.5)
        pts = [(cx, cy), (cx + math.cos(a0) * 1800, cy + math.sin(a0) * 1800), (cx + math.cos(a1) * 1800, cy + math.sin(a1) * 1800)]
        d.polygon(pts, fill=color[:3] + (28,))
    return Image.alpha_composite(im, layer.filter(ImageFilter.GaussianBlur(3)))

def dots(im, color, spacing=38, r=2.2, a=38):
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(layer)
    for y in range(0, H + spacing, spacing):
        for x in range(0, W + spacing, spacing):
            xx = x + (spacing / 2 if (y // spacing) % 2 else 0)
            d.ellipse((xx - r, y - r, xx + r, y + r), fill=color[:3] + (a,))
    return Image.alpha_composite(im, layer)

def leaves(im, color, n=70, seed=11):
    random.seed(seed)
    layer = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    for _ in range(n):
        s = random.uniform(9, 20)
        leaf = Image.new("RGBA", (int(s * 2), int(s * 2)), (0, 0, 0, 0)); dd = ImageDraw.Draw(leaf)
        dd.ellipse((s * 0.5, 0, s * 1.5, s * 2), fill=color[:3] + (random.randint(35, 70),))
        leaf = leaf.rotate(random.uniform(0, 360), expand=True, resample=Image.BICUBIC)
        layer.alpha_composite(leaf, (int(random.random() * W), int(random.random() * H)))
    return Image.alpha_composite(im, calm_left(layer.filter(ImageFilter.GaussianBlur(0.8)), 0.1, 0.75))

def calm_left(layer, start=0.18, end=0.62):
    """Fade a decoration layer's alpha from 25% at the left edge to 100% past `end` so the text well stays quiet."""
    a = layer.getchannel("A"); px = a.load(); w, h = a.size
    col = [max(0.25, min(1.0, 0.25 + 0.75 * ((x / w) - start) / (end - start))) for x in range(w)]
    for y in range(h):
        for x in range(w):
            v = px[x, y]
            if v: px[x, y] = int(v * col[x])
    layer.putalpha(a); return layer

def save(name, im):
    im.convert("RGB").save(f"{OUT}/{name}.jpg", quality=86, optimize=True)
    print(name)

# moody — deep green, gold flecks + a few stars, candlelit vignette
im = gradient(hexc("#1D3B27"), hexc("#0F2317")); im = flecks(im, hexc("#D9B56C"), 150, 1, 3.5, seed=1); im = stars(im, hexc("#D9B56C"), 14); save("moody", vignette(im, .45))
# harvest — warm linen with soft leaves
im = gradient(hexc("#EEDFC8"), hexc("#DCC6A6")); im = leaves(im, hexc("#8A5A2B"), 90); im = flecks(im, hexc("#C98E4A"), 50, 1, 2.5, seed=2, glow=False); save("harvest", vignette(im, .18))
# tartan — plaid in red, green, gold
im = gradient(hexc("#962020"), hexc("#7A1515")); im = tartan(im, hexc("#1E6B3A"), hexc("#1E6B3A"), hexc("#F2C02B")); im = flecks(im, hexc("#F4ECDC"), 70, 1, 2.5, seed=4); save("tartan", vignette(im, .4))
# gameshow — dark stage, rays + gold bulbs
im = gradient(hexc("#332C1C"), hexc("#1E1A10")); im = rays(im, hexc("#D4AF37")); im = flecks(im, hexc("#F3E2A8"), 120, 2, 5, seed=6); save("gameshow", vignette(im, .5))
# neon — midnight with coral/teal glow orbs
im = gradient(hexc("#1A1636"), hexc("#0F0C22")); im = glow_orbs(im, [hexc("#FF5A5F"), hexc("#5EE6C3"), hexc("#FF5A5F")], 6); im = dots(im, hexc("#F6EBD9"), 34, 1.6, 30); save("neon", vignette(im, .35))
# summer — sand to sky, sun rays, light bokeh
im = gradient(hexc("#FBEFD2"), hexc("#BFE3E6"), diag=True); im = rays(im, hexc("#E8743B"), cx=1050, cy=-40); im = flecks(im, hexc("#FFFFFF"), 60, 3, 9, seed=8); save("summer", vignette(im, .12))
# brunch — blush with soft dots and petals
im = gradient(hexc("#FCF3EE"), hexc("#F6E2E7")); im = dots(im, hexc("#D98BA0"), 40, 2.4, 55); im = leaves(im, hexc("#8FB8A8"), 40, seed=12); save("brunch", vignette(im, .1))
# confetti — indigo with bright confetti
im = gradient(hexc("#23204A"), hexc("#17152F")); im = confetti(im, [hexc("#FF6B6B"), hexc("#4ECDC4"), hexc("#FFE66D"), hexc("#FFF7E6")], 170); save("confetti", vignette(im, .4))
