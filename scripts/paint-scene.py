"""
Paints the app background: a sunny alpine lake as an oil painting.

Two passes:
  1. Compose the scene with flat shapes (sky, sun, clouds, mountains, pines, lake, shore, dock, boat).
  2. Repaint it with thousands of brush strokes, coarse to fine (Hertzmann-style painterly rendering),
     then add canvas weave, impasto lighting and a warm varnish.

Usage:  python3 scripts/paint-scene.py [seed]
Output: public/scene/alpine-lake.jpg (2400x1500) and alpine-lake-small.jpg (1200x750)
Needs:  pip install cairocffi numpy opencv-python-headless
"""
import math
import os
import random
import sys

import cairocffi as cairo
import cv2
import numpy as np

SEED = int(sys.argv[1]) if len(sys.argv) > 1 else 7
random.seed(SEED)
rng = np.random.default_rng(SEED)

W, H = 2400, 1500
HORIZON = int(H * 0.60)  # far shoreline / water line
OUT = os.path.join(os.path.dirname(__file__), "..", "public", "scene")


def hex2rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i : i + 2], 16) / 255 for i in (0, 2, 4))


def jitter_color(c, amt=0.04):
    return tuple(min(1, max(0, x + random.uniform(-amt, amt))) for x in c)


# ---------------------------------------------------------------- pass 1: composition
surf = cairo.ImageSurface(cairo.FORMAT_RGB24, W, H)
ctx = cairo.Context(surf)

# Sky
g = cairo.LinearGradient(0, 0, 0, HORIZON)
g.add_color_stop_rgb(0.0, *hex2rgb("#3474c4"))
g.add_color_stop_rgb(0.45, *hex2rgb("#77b2e6"))
g.add_color_stop_rgb(0.8, *hex2rgb("#c9e0ef"))
g.add_color_stop_rgb(1.0, *hex2rgb("#f6e6c2"))
ctx.set_source(g)
ctx.rectangle(0, 0, W, HORIZON + 5)
ctx.fill()

# Sun and warm glow (upper right)
SUN = (W * 0.80, H * 0.12)
glow = cairo.RadialGradient(*SUN, 10, *SUN, 700)
glow.add_color_stop_rgba(0, 1, 0.97, 0.78, 1.0)
glow.add_color_stop_rgba(0.08, 1, 0.93, 0.62, 0.8)
glow.add_color_stop_rgba(0.35, 1, 0.9, 0.65, 0.25)
glow.add_color_stop_rgba(1, 1, 0.92, 0.75, 0)
ctx.set_source(glow)
ctx.rectangle(0, 0, W, HORIZON)
ctx.fill()
ctx.set_source_rgb(1, 0.98, 0.86)
ctx.arc(*SUN, 52, 0, 2 * math.pi)
ctx.fill()

surf.flush()


def fbm(h, w, octaves, base_cells, persistence=0.55):
    out = np.zeros((h, w), np.float32)
    amp, total = 1.0, 0.0
    for o in range(octaves):
        cells = base_cells * (2 ** o)
        grid = rng.random((max(2, int(cells * h / w)), cells)).astype(np.float32)
        out += amp * cv2.resize(grid, (w, h), interpolation=cv2.INTER_CUBIC)
        total += amp
        amp *= persistence
    return out / total


# Soft cumulus clouds from noise: bright tops, blue-grey undersides
sky = np.ndarray((H, W, 4), dtype=np.uint8, buffer=surf.get_data())
n = fbm(HORIZON, W, 5, 6)
yy0 = np.arange(HORIZON, dtype=np.float32)[:, None] / HORIZON
band = np.exp(-((yy0 - 0.2) / 0.13) ** 2) + 0.6 * np.exp(-((yy0 - 0.42) / 0.07) ** 2)
alpha = np.clip((n - 0.52) * 4.0, 0, 1) * band
alpha = cv2.GaussianBlur(alpha, (0, 0), 6)
under = np.clip(cv2.Sobel(alpha, cv2.CV_32F, 0, 1, ksize=7) * -0.06, 0, 1)  # bottoms of clouds
cloud_col = np.stack([np.full_like(alpha, 252), np.full_like(alpha, 250), np.full_like(alpha, 248)], -1)
shadow_col = np.array([214, 196, 184], np.float32)  # BGR blue-grey
cc = cloud_col * (1 - under[..., None]) + shadow_col * under[..., None]
region = sky[:HORIZON, :, :3].astype(np.float32)
sky[:HORIZON, :, :3] = (region * (1 - alpha[..., None] * 0.92) + cc * alpha[..., None] * 0.92).clip(0, 255).astype(np.uint8)
surf.mark_dirty()


def jagged(p0, p1, rough, depth=7):
    """Midpoint displacement between two points (for rock outlines)."""
    pts = [p0, p1]
    for d in range(depth):
        new = [pts[0]]
        amp = rough / (1.7 ** d)
        for a, b in zip(pts, pts[1:]):
            mx, my = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
            dx, dy = b[0] - a[0], b[1] - a[1]
            L = math.hypot(dx, dy) or 1
            off = random.uniform(-amp, amp)
            new += [(mx - dy / L * off, my + dx / L * off), b]
        pts = new
    return pts


def peak(ax, ay, wl, wr, base, lit, shade, snow_lit, snow_shade, snowline, rough):
    """One mountain: shadowed left face, sunlit right face, snow above a ragged snowline."""
    rough = rough * (base - ay)
    # shoulders: put a bend partway down each side so peaks are not perfect triangles
    sl = (ax - wl * random.uniform(0.35, 0.55), ay + (base - ay) * random.uniform(0.35, 0.6))
    sr = (ax + wr * random.uniform(0.35, 0.55), ay + (base - ay) * random.uniform(0.3, 0.55))
    left = jagged((ax - wl, base), sl, rough * 0.7)[:-1] + jagged(sl, (ax, ay), rough * 0.5)
    right = jagged((ax, ay), sr, rough * 0.5)[:-1] + jagged(sr, (ax + wr, base), rough * 0.7)
    ridge_end = (ax + random.uniform(-0.25, 0.35) * wr, base)
    ridge = jagged((ax, ay), ridge_end, rough * 0.35)

    def face(outline, ridge_pts, rock, snow, lit_face):
        ctx.save()
        ctx.move_to(*outline[0])
        for p in outline[1:]:
            ctx.line_to(*p)
        for p in ridge_pts:
            ctx.line_to(*p)
        ctx.close_path()
        lg = cairo.LinearGradient(0, ay, 0, base)
        lg.add_color_stop_rgb(0, *rock)
        lg.add_color_stop_rgb(1, *[c * 0.82 for c in rock])
        ctx.set_source(lg)
        ctx.fill_preserve()
        ctx.clip()
        # snow field with a ragged lower edge
        sline = jagged((ax - wl - 20, snowline + random.uniform(-20, 20)), (ax + wr + 20, snowline + random.uniform(-20, 20)), (base - ay) * 0.12, 6)
        ctx.move_to(ax - wl - 30, ay - 50)
        ctx.line_to(ax + wr + 30, ay - 50)
        for p in reversed(sline):
            ctx.line_to(*p)
        ctx.close_path()
        ctx.set_source_rgb(*snow)
        ctx.fill()
        # rock couloirs streaking down through the snow
        ctx.set_source_rgba(*[c * 0.9 for c in rock], 0.85)
        for _ in range(int((wl + wr) / 40)):
            sx = random.uniform(ax - wl * 0.7, ax + wr * 0.7)
            sy = ay + (snowline - ay) * random.uniform(0.15, 0.7)
            ctx.set_line_width(random.uniform(3, 9))
            ctx.move_to(sx, sy)
            ctx.line_to(sx + random.uniform(-25, 25), sy + random.uniform(40, 140))
            ctx.stroke()
        ctx.restore()

    face(left, ridge, shade, snow_shade, False)
    face(right[::-1], ridge, lit, snow_lit, True)


# Far range: tall, hazy blue-violet peaks
for ax, ay, wl, wr in [(80, 400, 520, 460), (700, 330, 560, 520), (1180, 250, 640, 600), (1750, 320, 560, 540), (2300, 380, 520, 480)]:
    peak(ax, ay, wl, wr, HORIZON - 60, hex2rgb("#a7b3d6"), hex2rgb("#7b86b3"), hex2rgb("#fbf8ee"), hex2rgb("#c0cbe6"), ay + random.uniform(110, 170), 0.09)
# Mid range: closer grey-brown rock with green lower slopes, less snow
for ax, ay, wl, wr in [(-80, 520, 460, 520), (520, 590, 420, 400), (1820, 560, 440, 420), (2420, 500, 420, 420)]:
    peak(ax, ay, wl, wr, HORIZON + 2, hex2rgb("#8f9496"), hex2rgb("#5c6470"), hex2rgb("#f8f5ea"), hex2rgb("#b6c1db"), ay + random.uniform(45, 75), 0.1)
# Tree-covered foothills fading the rock into the forest
hills = jagged((-40, HORIZON - 120), (W + 40, HORIZON - 110), 45, 8)
ctx.move_to(-40, HORIZON + 5)
for p in hills:
    ctx.line_to(*p)
ctx.line_to(W + 40, HORIZON + 5)
ctx.close_path()
hg = cairo.LinearGradient(0, HORIZON - 170, 0, HORIZON)
hg.add_color_stop_rgb(0, *hex2rgb("#4d6e4a"))
hg.add_color_stop_rgb(1, *hex2rgb("#2f4f34"))
ctx.set_source(hg)
ctx.fill()

# Forest along the far shore: many pines, denser at the sides
def pine(x, base, h, col):
    w = h * random.uniform(0.28, 0.36)
    ctx.set_source_rgb(*col)
    tiers = 4
    for k in range(tiers):
        tw = w * (1 - k / (tiers + 0.6))
        ty = base - h * (k / tiers)
        ctx.move_to(x - tw, ty)
        ctx.line_to(x, ty - h / tiers * 1.7)
        ctx.line_to(x + tw, ty)
        ctx.close_path()
        ctx.fill()


for _ in range(1100):
    x = random.uniform(-20, W + 20)
    side = min(x, W - x) / (W / 2)  # 0 at edges, 1 in the middle
    if random.random() < side * 0.75:
        continue
    base = HORIZON + random.uniform(-6, 10)
    h = random.uniform(40, 120) * (1.25 - side * 0.5)
    col = jitter_color(random.choice([hex2rgb("#1d3a2a"), hex2rgb("#24452f"), hex2rgb("#2f5638"), hex2rgb("#3b6440")]), 0.025)
    pine(x, base, h, col)

# Lake: reflection of everything above the waterline, tinted and rippled
img = np.ndarray((H, W, 4), dtype=np.uint8, buffer=surf.get_data())[:, :, :3].copy()  # BGR order (cairo is BGRA)
LAKE_BOTTOM = int(H * 0.88)
lake_h = LAKE_BOTTOM - HORIZON
src = img[HORIZON - int(lake_h * 0.9) : HORIZON, :, :][::-1]
refl = cv2.resize(src, (W, lake_h), interpolation=cv2.INTER_LINEAR)
ys = np.arange(lake_h)[:, None]
shift = (np.sin(ys / 3.1 + rng.uniform(0, 6)) * 3 + np.sin(ys / 11.0) * 5).astype(np.float32)
mapx = (np.tile(np.arange(W, dtype=np.float32), (lake_h, 1)) + shift).astype(np.float32)
mapy = np.tile(np.arange(lake_h, dtype=np.float32)[:, None], (1, W))
refl = cv2.remap(refl, mapx, mapy, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
water = np.empty_like(refl)
t = (ys / lake_h).astype(np.float32)[:, :, None]
deep = np.array([0x5a, 0x55, 0x1f], np.float32)  # BGR of #1f555a (deep teal)
shallow = np.array([0x9a, 0x9d, 0x4f], np.float32)  # BGR of #4f9d9a
tint = deep * (1 - t) + shallow * t
water = (refl.astype(np.float32) * (0.55 - 0.25 * t) + tint * (0.45 + 0.25 * t)).clip(0, 255).astype(np.uint8)
img[HORIZON:LAKE_BOTTOM] = water
img[LAKE_BOTTOM:] = water[-1:, :, :]

# Sun glitter on the water below the sun
for _ in range(900):
    x = int(SUN[0] + rng.normal(0, 70 + rng.uniform(0, 90)))
    y = int(HORIZON + abs(rng.normal(0, lake_h * 0.45)))
    if HORIZON + 4 < y < LAKE_BOTTOM - 4 and 0 < x < W:
        L = int(rng.uniform(8, 34))
        cv2.line(img, (x - L, y), (x + L, y), (215, 245, 255), 2, cv2.LINE_AA)

# back into cairo for the foreground
data = np.zeros((H, W, 4), np.uint8)
data[:, :, :3] = img
data[:, :, 3] = 255
surf = cairo.ImageSurface.create_for_data(memoryview(data.reshape(-1)), cairo.FORMAT_RGB24, W, H)
ctx = cairo.Context(surf)

# Rowboat on the lake (left of center)
bx, by = W * 0.30, HORIZON + lake_h * 0.38
ctx.set_source_rgba(0.08, 0.15, 0.17, 0.5)
ctx.save(); ctx.translate(bx, by + 22); ctx.scale(1, 0.22); ctx.arc(0, 0, 120, 0, 2 * math.pi); ctx.restore(); ctx.fill()
ctx.set_source_rgb(*hex2rgb("#b5452c"))
ctx.move_to(bx - 110, by - 8); ctx.line_to(bx + 115, by - 12)
ctx.curve_to(bx + 90, by + 18, bx - 80, by + 22, bx - 110, by - 8); ctx.close_path(); ctx.fill()
ctx.set_source_rgb(*hex2rgb("#e9dcc0"))
ctx.set_line_width(5); ctx.move_to(bx - 110, by - 8); ctx.line_to(bx + 115, by - 12); ctx.stroke()
# angler and rod
ctx.set_source_rgb(*hex2rgb("#2d3b4f"))
ctx.rectangle(bx + 10, by - 52, 22, 44); ctx.fill()
ctx.set_source_rgb(*hex2rgb("#c9a27a"))
ctx.arc(bx + 21, by - 62, 11, 0, 2 * math.pi); ctx.fill()
ctx.set_source_rgb(*hex2rgb("#d8b46a"))
ctx.move_to(bx + 2, by - 82); ctx.line_to(bx + 70, by - 80); ctx.line_to(bx + 70, by - 74); ctx.line_to(bx + 2, by - 74); ctx.fill()
ctx.set_source_rgb(*hex2rgb("#3a2a1a")); ctx.set_line_width(3)
ctx.move_to(bx + 30, by - 30); ctx.line_to(bx + 190, by - 150); ctx.stroke()
ctx.set_source_rgba(0.9, 0.9, 0.9, 0.7); ctx.set_line_width(1.2)
ctx.move_to(bx + 190, by - 150); ctx.curve_to(bx + 230, by - 120, bx + 250, by - 30, bx + 260, by + 30); ctx.stroke()

# Dock from the right shore into the lake
def plank_poly(x0, y0, x1, y1, w0, w1):
    ctx.move_to(x0 - w0, y0); ctx.line_to(x1 - w1, y1); ctx.line_to(x1 + w1, y1); ctx.line_to(x0 + w0, y0); ctx.close_path()


ctx.set_source_rgb(*hex2rgb("#6b4a2e"))
plank_poly(W * 0.93, H * 1.02, W * 0.80, HORIZON + lake_h * 0.55, 210, 70); ctx.fill()
for i in range(14):
    f = i / 14
    y = H * 1.02 + (HORIZON + lake_h * 0.55 - H * 1.02) * f
    x = W * 0.93 + (W * 0.80 - W * 0.93) * f
    w = 210 + (70 - 210) * f
    ctx.set_source_rgb(*jitter_color(hex2rgb("#8a6440"), 0.05))
    ctx.rectangle(x - w, y - 3, 2 * w, 3 + 9 * (1 - f)); ctx.fill()
for f in [0.25, 0.6, 0.95]:
    y = H * 1.02 + (HORIZON + lake_h * 0.55 - H * 1.02) * f
    x = W * 0.93 + (W * 0.80 - W * 0.93) * f
    w = 210 + (70 - 210) * f
    ctx.set_source_rgb(*hex2rgb("#4a321f"))
    for sx in (x - w, x + w):
        ctx.rectangle(sx - 8 * (1 - f * 0.6), y, 16 * (1 - f * 0.6), 60 * (1 - f * 0.5)); ctx.fill()

# Near shore: grass, pebbles, rocks, wildflowers
shore_top = LAKE_BOTTOM - 10
ctx.move_to(0, H)
x = 0
while x <= W:
    ctx.line_to(x, shore_top + 30 * math.sin(x / 260) + random.uniform(-8, 8))
    x += 20
ctx.line_to(W, H); ctx.close_path()
sg = cairo.LinearGradient(0, shore_top, 0, H)
sg.add_color_stop_rgb(0, *hex2rgb("#c9b37a"))
sg.add_color_stop_rgb(0.25, *hex2rgb("#7f9a4a"))
sg.add_color_stop_rgb(1, *hex2rgb("#4d6a32"))
ctx.set_source(sg); ctx.fill()
for _ in range(220):
    rx, ry = random.uniform(0, W), random.uniform(shore_top + 10, H)
    r = random.uniform(4, 16) * (0.6 + (ry - shore_top) / (H - shore_top))
    ctx.set_source_rgb(*jitter_color(random.choice([hex2rgb("#9c9a92"), hex2rgb("#b9b2a2"), hex2rgb("#7d7a74")]), 0.04))
    ctx.save(); ctx.translate(rx, ry); ctx.scale(1, 0.6); ctx.arc(0, 0, r, 0, 2 * math.pi); ctx.restore(); ctx.fill()
for bxx, byy, rr in [(140, H - 40, 120), (330, H - 10, 80), (2050, H - 20, 70)]:
    bg = cairo.RadialGradient(bxx + rr * 0.3, byy - rr * 0.5, rr * 0.1, bxx, byy, rr)
    bg.add_color_stop_rgb(0, *hex2rgb("#c7c2b6")); bg.add_color_stop_rgb(1, *hex2rgb("#5f5c57"))
    ctx.set_source(bg)
    ctx.save(); ctx.translate(bxx, byy); ctx.scale(1.3, 0.8); ctx.arc(0, 0, rr, math.pi, 2 * math.pi); ctx.restore(); ctx.fill()
for _ in range(260):
    fx, fy = random.uniform(0, W), random.uniform(shore_top + 30, H)
    ctx.set_source_rgb(*random.choice([hex2rgb("#f2d24b"), hex2rgb("#f5f1e6"), hex2rgb("#c96bb0"), hex2rgb("#e0793a")]))
    ctx.arc(fx, fy, random.uniform(2, 5), 0, 2 * math.pi); ctx.fill()

surf.flush()
base = np.ndarray((H, W, 4), dtype=np.uint8, buffer=surf.get_data())[:, :, :3].copy()  # BGR

# ---------------------------------------------------------------- pass 2: brush strokes
gray = cv2.cvtColor(cv2.GaussianBlur(base, (0, 0), 3), cv2.COLOR_BGR2GRAY).astype(np.float32)
gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=5)
gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=5)
# smooth the orientation field so strokes flow
gxx = cv2.GaussianBlur(gx * gx - gy * gy, (0, 0), 12)
gxy = cv2.GaussianBlur(2 * gx * gy, (0, 0), 12)
edge_angle = 0.5 * np.arctan2(gxy, gxx) + math.pi / 2  # along edges
mag = cv2.GaussianBlur(np.sqrt(gx * gx + gy * gy), (0, 0), 6)

canvas_arr = np.zeros((H, W, 4), np.uint8)
canvas_arr[:, :, :3] = cv2.GaussianBlur(base, (0, 0), 25)
canvas_arr[:, :, 3] = 255
canvas = cairo.ImageSurface.create_for_data(memoryview(canvas_arr.reshape(-1)), cairo.FORMAT_RGB24, W, H)
pc = cairo.Context(canvas)
pc.set_line_cap(cairo.LINE_CAP_ROUND)
pc.set_line_join(cairo.LINE_JOIN_ROUND)


def stroke_angle(x, y):
    a = float(edge_angle[y, x])
    if mag[y, x] < 6:  # flat areas: sky and water get horizontal-ish strokes
        a = random.uniform(-0.25, 0.25) if (y < HORIZON - 250 or HORIZON < y < LAKE_BOTTOM) else random.uniform(-1.2, 1.2)
    if HORIZON + 4 < y < LAKE_BOTTOM:  # water is always painted horizontally
        a = random.uniform(-0.08, 0.08)
    return a


strokes_total = 0
for r in (24, 12, 6, 3.4):
    ref = cv2.GaussianBlur(base, (0, 0), max(1.0, r * 0.6))
    canvas.flush()
    cur = canvas_arr[:, :, :3]
    err = np.abs(cur.astype(np.int16) - ref.astype(np.int16)).sum(axis=2).astype(np.float32)
    step = max(2, int(r * 1.1))
    thresh = 0 if r > 15 else (18 if r > 4 else 26)
    pts = []
    for y in range(step // 2, H, step):
        for x in range(step // 2, W, step):
            cell = err[y - step // 2 : y + step // 2 + 1, x - step // 2 : x + step // 2 + 1]
            if cell.mean() >= thresh:
                pts.append((min(W - 1, x + random.randint(-step // 2, step // 2)), min(H - 1, y + random.randint(-step // 2, step // 2))))
    random.shuffle(pts)
    for x, y in pts:
        b, g_, r_ = ref[y, x] / 255.0
        col = jitter_color((r_, g_, b), 0.05)
        a = stroke_angle(x, y)
        L = r * random.uniform(2.0, 4.5)
        dx, dy = math.cos(a) * L / 2, math.sin(a) * L / 2
        bend = random.uniform(-0.35, 0.35) * L
        nx, ny = -math.sin(a) * bend, math.cos(a) * bend
        pc.set_source_rgba(*col, random.uniform(0.82, 0.96))
        pc.set_line_width(r * random.uniform(1.4, 2.0))
        pc.move_to(x - dx, y - dy)
        pc.curve_to(x - dx / 3 + nx, y - dy / 3 + ny, x + dx / 3 + nx, y + dy / 3 + ny, x + dx, y + dy)
        pc.stroke()
    strokes_total += len(pts)
    print(f"brush {r}: {len(pts)} strokes", flush=True)

canvas.flush()
painted = canvas_arr[:, :, :3].astype(np.float32)

# ---------------------------------------------------------------- finishing: impasto, canvas weave, varnish
lum = cv2.cvtColor(canvas_arr[:, :, :3], cv2.COLOR_BGR2GRAY).astype(np.float32)
height = lum - cv2.GaussianBlur(lum, (0, 0), 3)
emboss = cv2.filter2D(height, -1, np.array([[-1, -1, 0], [-1, 0, 1], [0, 1, 1]], np.float32))
painted += np.clip(emboss, -50, 50)[:, :, None] * 0.55

yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
weave = (np.sin(xx * 1.9) * np.sin(yy * 1.9)) * 4.0 + rng.normal(0, 2.0, (H, W)).astype(np.float32)
painted += weave[:, :, None]

warm = np.array([0.93, 0.99, 1.04], np.float32)  # BGR multipliers: a touch of golden varnish
painted *= warm
vig = 1 - 0.12 * (((xx - W / 2) / (W / 2)) ** 2 + ((yy - H / 2) / (H / 2)) ** 2)
painted *= vig[:, :, None]
final = painted.clip(0, 255).astype(np.uint8)

os.makedirs(OUT, exist_ok=True)
cv2.imwrite(os.path.join(OUT, "alpine-lake.jpg"), final, [cv2.IMWRITE_JPEG_QUALITY, 84, cv2.IMWRITE_JPEG_PROGRESSIVE, 1])
cv2.imwrite(os.path.join(OUT, "alpine-lake-small.jpg"), cv2.resize(final, (1200, 750), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 82])
print(f"done: {strokes_total} strokes")
