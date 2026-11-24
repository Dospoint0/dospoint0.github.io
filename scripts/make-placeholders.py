#!/usr/bin/env python3
"""Create the clearly-marked placeholder painting and audio cues.

Replace public/images/painting.jpg with your own photo. Replace any file in
public/audio with the real cue; keep the filenames.
"""
import math, os, random, struct, wave
from PIL import Image, ImageDraw, ImageFilter

random.seed(1947)
W, H = 1348, 1000
img = Image.new('RGB', (W, H), (28, 35, 39))
d = ImageDraw.Draw(img)
# sky
for y in range(int(H * .62)):
    t = y / (H * .62)
    c = (int(38 + 190 * t), int(52 + 120 * t), int(58 + 70 * t))
    d.line([(0, y), (W, y)], fill=c)
# sun
for r in range(260, 0, -4):
    a = 1 - r / 260
    d.ellipse((W * .68 - r, H * .30 - r, W * .68 + r, H * .30 + r),
              fill=(int(214 + 30 * a), int(168 + 50 * a), int(104 + 40 * a)))
# hills
for layer, (base, col) in enumerate([(.68, (47, 66, 58)), (.76, (33, 48, 43)), (.86, (22, 33, 30))]):
    pts = [(0, H)]
    for x in range(0, W + 20, 20):
        y = base * H + math.sin(x * .003 + layer * 1.7) * (60 - layer * 8) + math.sin(x * .011) * 14
        pts.append((x, y))
    pts.append((W, H))
    d.polygon(pts, fill=col)
# ground strokes
for i in range(9000):
    x = random.random() * W
    y = random.random() * H
    if y < H * .58:
        continue
    n = int(12 + random.random() * 30)
    ang = -1.1 + random.random() * .7
    col = random.choice([(24, 32, 29), (46, 58, 50), (31, 43, 37), (58, 67, 53), (18, 26, 24)])
    d.line([(x, y), (x + math.cos(ang) * n, y + math.sin(ang) * n)],
           fill=col, width=random.randint(1, 4))
# canvas weave + grime
px = img.load()
for y in range(H):
    for x in range(0, W, 2):
        r, g, b = px[x, y]
        k = .90 + .06 * math.sin(x * .7) + .03 * math.sin(y * 2.1)
        px[x, y] = (max(0, min(255, int(r * k))), max(0, min(255, int(g * k))), max(0, min(255, int(b * k))))
img = img.filter(ImageFilter.GaussianBlur(.25))
# vignette
v = Image.new('L', (W, H), 0)
vd = ImageDraw.Draw(v)
for i in range(40):
    m = i * 12
    if W - m <= m or H - m * .7 <= m * .7:
        break
    vd.ellipse((m, m * .7, W - m, H - m * .7), fill=int(255 - i * 2.2))
v = v.filter(ImageFilter.GaussianBlur(60))
black = Image.new('RGB', (W, H), (8, 10, 10))
img = Image.composite(img, black, v)
os.makedirs('public/images', exist_ok=True)
img.save('public/images/painting.jpg', quality=88, optimize=True)

SR = 22050
os.makedirs('public/audio', exist_ok=True)

def write(name, samples, loop=False):
    peak = max(1e-5, max(abs(s) for s in samples))
    data = b''.join(struct.pack('<h', int(max(-1, min(1, s / peak * .85)) * 32767)) for s in samples)
    with wave.open(f'public/audio/{name}.wav', 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes(data)
    print(name, len(samples) / SR, 's')

def env(t, a=.005, r=.05, dur=0.1):
    return min(1, t / a) * min(1, max(0, (dur - t) / r))

# UI hover: small wooden tick
n = int(SR * .07); write('ui_hover', [math.sin(2*math.pi*2100*t/SR) * math.exp(-t/(SR*.012)) * .22 for t in range(n)])
# UI click: slightly deeper
n = int(SR * .12); write('ui_click', [(math.sin(2*math.pi*1300*t/SR) + .5*math.sin(2*math.pi*2600*t/SR)) * math.exp(-t/(SR*.03)) * .4 for t in range(n)])

# CRT power on: thump, static burst, rising whine + hum
n = int(SR * 1.35); crt = []
for t in range(n):
    s = t / SR
    thump = math.sin(2 * math.pi * (70 - 20 * min(1, s / .15)) * s) * math.exp(-s / .12) * .5
    burst = (random.random() * 2 - 1) * math.exp(-((s - .08) / .09) ** 2) * .35
    whine = math.sin(2 * math.pi * (3800 + 2600 * min(1, s / .7)) * s) * .10 * min(1, s / .2)
    hum = math.sin(2 * math.pi * 60 * s) * .06
    crt.append((thump + burst + whine + hum) * min(1, (1.35 - s) / .15))
write('crt_on', crt)

# Static: 3 s loopable band-limited noise
n = int(SR * 3); stat = []; last = 0
for t in range(n):
    white = random.random() * 2 - 1
    last = last * .82 + white * .18
    stat.append(last * .55 + (random.random() * 2 - 1) * .05)
# crossfade ends for a seamless loop
f = int(SR * .05)
for i in range(f):
    k = i / f
    stat[i] = stat[i] * k + stat[n - f + i] * (1 - k)
write('static', stat, True)

# Clock tick
n = int(SR * .06); write('tick', [(math.sin(2*math.pi*3200*t/SR) * .5 + (random.random()*2-1) * .2) * math.exp(-t/(SR*.008)) for t in range(n)])

# Tuned chime: warm bell chord
n = int(SR * 1.8); ch = []
for t in range(n):
    s = t / SR
    e = math.exp(-s / .7)
    ch.append((math.sin(2*math.pi*523.25*s) + .6*math.sin(2*math.pi*659.25*s) + .45*math.sin(2*math.pi*783.99*s) + .25*math.sin(2*math.pi*1046.5*s)) * e * .3)
write('tuned_chime', ch)
