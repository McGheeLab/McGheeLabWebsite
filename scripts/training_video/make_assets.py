"""The made-up results the Lab Notebook training video loads: two stills and a short time-lapse of a scratch closing.

Nothing here is real data. The pictures are drawn from random numbers so the video can show a student loading
"results" without showing anyone's. Run again only to change them:

    python3 scripts/training_video/make_assets.py

Needs numpy, Pillow and ffmpeg (TV_FFMPEG, or on the PATH). Writes assets/scratch_0h.jpg, scratch_24h.jpg and
scratch_timelapse.mp4 (the committed copies are what record.mjs uses).
"""
import os, subprocess, sys, tempfile
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'assets')
FFMPEG = os.environ.get('TV_FFMPEG', 'ffmpeg')
W, H, SS = 800, 600, 2          # picture size, and how much larger it is drawn before it is shrunk
GAP0, GAP1 = 0.30, 0.07         # the scratch's width at 0 h and at 24 h, as a share of the picture


def font(size):
    for f in ('/System/Library/Fonts/Helvetica.ttc', '/System/Library/Fonts/Supplemental/Arial.ttf', 'C:/Windows/Fonts/arial.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'):
        if os.path.exists(f):
            return ImageFont.truetype(f, size)
    return ImageFont.load_default()


def cells(seed=7):
    """Cells on both sides of the scratch: where each sits at 0 h, its shape, and how far from the edge it is."""
    r = np.random.default_rng(seed)
    out = []
    step = 34
    for side in (-1, 1):
        edge = 0.5 + side * GAP0 / 2
        for gx in np.arange(0, 0.5 - GAP0 / 2 + 0.04, step / W):
            for gy in np.arange(-0.02, 1.04, step / H):
                x = edge + side * gx + r.normal(0, 0.008)
                y = gy + r.normal(0, 0.010) + (0.5 * step / H if int(round(gx * W / step)) % 2 else 0)
                out.append(dict(side=side, x=x, y=y, depth=gx, a=r.uniform(15, 21), b=r.uniform(11, 16), th=r.uniform(0, np.pi),
                                jx=r.normal(0, 1), jy=r.normal(0, 1), ph=r.uniform(0, 6.28)))
    return out


def frame(C, t, label):
    """The picture at time t (0 = just scratched, 1 = 24 h later), in the look of phase contrast."""
    w, h = W * SS, H * SS
    body = Image.new('L', (w, h), 0)
    nuc = Image.new('L', (w, h), 0)
    db, dn = ImageDraw.Draw(body), ImageDraw.Draw(nuc)
    shift = (GAP0 - GAP1) / 2 * t
    for c in C:
        lead = np.exp(-c['depth'] / 0.16)                      # cells at the edge move furthest
        x = (c['x'] - c['side'] * shift * (0.25 + 0.75 * lead) + 0.004 * t * c['jx'] + 0.002 * np.sin(c['ph'] + 9 * t)) * w
        y = (c['y'] + 0.006 * t * c['jy'] + 0.002 * np.cos(c['ph'] + 7 * t)) * h
        stretch = 1 + 0.35 * t * lead                           # and spread out as they go
        a, b = c['a'] * SS * stretch, c['b'] * SS
        box = Image.new('L', (int(a * 3), int(a * 3)), 0)
        ImageDraw.Draw(box).ellipse([a * 1.5 - a, a * 1.5 - b, a * 1.5 + a, a * 1.5 + b], fill=255)
        box = box.rotate(np.degrees(c['th'] * (1 - 0.6 * t * lead)))
        body.paste(255, (int(x - a * 1.5), int(y - a * 1.5)), box)
        dn.ellipse([x - 5 * SS, y - 4 * SS, x + 5 * SS, y + 4 * SS], fill=255)
    body = np.asarray(body.filter(ImageFilter.GaussianBlur(2.2 * SS)), dtype=np.float32) / 255
    halo = np.asarray(Image.fromarray((body * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(5 * SS)), dtype=np.float32) / 255
    nuc = np.asarray(nuc.filter(ImageFilter.GaussianBlur(1.6 * SS)), dtype=np.float32) / 255
    edge = np.abs(body - halo)                                  # bright rims where a cell ends
    r = np.random.default_rng(int(t * 1000) + 3)
    img = 128 + 150 * edge - 34 * body * (1 - edge * 2).clip(0, 1) - 40 * nuc + r.normal(0, 5.5, (h, w))
    yy, xx = np.mgrid[0:h, 0:w]
    img += 10 * np.sin(xx / w * 2.2 + 0.6) + 8 * (yy / h - 0.5)  # uneven illumination
    im = Image.fromarray(img.clip(0, 255).astype(np.uint8)).resize((W, H), Image.LANCZOS)
    d = ImageDraw.Draw(im)
    d.rectangle([W - 150, H - 34, W - 30, H - 28], fill=255)     # scale bar
    d.text((W - 150, H - 58), '200 µm', fill=255, font=font(18))
    d.text((18, 14), label, fill=255, font=font(24), stroke_width=2, stroke_fill=40)
    return im


def main():
    os.makedirs(OUT, exist_ok=True)
    C = cells()
    frame(C, 0, '0 h').save(os.path.join(OUT, 'scratch_0h.jpg'), quality=88)
    frame(C, 1, '24 h').save(os.path.join(OUT, 'scratch_24h.jpg'), quality=88)
    n = 49                                                       # a frame every half hour
    with tempfile.TemporaryDirectory() as tmp:
        for i in range(n):
            t = i / (n - 1)
            frame(C, t, '%d h' % round(24 * t)).resize((640, 480), Image.LANCZOS).save(os.path.join(tmp, 'f%03d.png' % i))
        mp4 = os.path.join(OUT, 'scratch_timelapse.mp4')
        r = subprocess.run([FFMPEG, '-hide_banner', '-loglevel', 'error', '-y', '-framerate', '8', '-i', os.path.join(tmp, 'f%03d.png'),
                            '-vf', 'format=yuv420p', '-c:v', 'libx264', '-crf', '26', '-preset', 'veryslow', '-movflags', '+faststart', '-an', mp4])
        if r.returncode:
            sys.exit('ffmpeg failed (TV_FFMPEG=%s)' % FFMPEG)
    for f in sorted(os.listdir(OUT)):
        print('%8d  assets/%s' % (os.path.getsize(os.path.join(OUT, f)), f))


if __name__ == '__main__':
    main()
