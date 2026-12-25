"""Where the wave on Discover's big pictures may show: everything except the people (src/hero-cutouts.js runs this).

Reads one JSON object on stdin: {"models": dir, "out": dir, "threads": 6, "jobs": [[{"name", "path"}, ...], ...]}.
A job is one title: its pictures, best liked first. They are tried in order until one is "clean". One JSON line per
picture on stdout: {"name", "grade", "why"}. Grades: clean; scene (clean, but with nobody for the wave to pass
behind: only good enough when it is the best liked); faded (a face the cut-out missed: the wave fades out around that person);
poor (no room for a wave, or a smudgy cut-out: it shows faintly across people, never across a face it can find);
none (the picture could not be read). All but none get out/<name>.webp, whose alpha is the background.

Needs numpy, pillow, onnxruntime and opencv-python-headless, and in the models folder:
  birefnet.onnx  BiRefNet general lite (MIT)   yunet.onnx  YuNet face detector (MIT)     (links: docs/configuration.md)
"""
import json
import os
import sys

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image, ImageFilter, ImageOps

SIDE = 1024
MEAN, STD = np.array([.485, .456, .406]), np.array([.229, .224, .225])
BAND = (.12, .52)       # the part of the picture's height the wave lives in
MIN_FACE = .014         # of the picture's width: smaller ones are noise
FACE_SURE = .6
FACE_COVERED = .75      # this much of a face inside the cut-out = the wave passes behind it
MAX_SOFT = .35          # half-seen share of the cut-out: above it the edges are guesswork
MIN_ROOM = .18          # background left in the band
MIN_ROOM_FADED = .35    # the same when the wave has to fade out around someone: with less it's only scraps
MIN_SOMEONE = .03       # cut-out in the band: below it there's nobody to pass behind
POOR = .55              # how much of the wave a person hides in a poor one


def look(net, im):
    a = np.asarray(im.resize((SIDE, SIDE), Image.LANCZOS), np.float32) / 255
    a = ((a - MEAN) / STD).astype(np.float32).transpose(2, 0, 1)[None]
    m = net.run(None, {net.get_inputs()[0].name: a})[-1][0, 0]
    return 1 / (1 + np.exp(-np.clip(m, -30, 30)))


def cutout(net, im):
    """Two looks, the second in the mirror: in a crowd each misses someone the other finds."""
    return np.maximum(look(net, im), look(net, ImageOps.mirror(im))[:, ::-1])


def faces(finder, im):
    bgr = cv2.cvtColor(np.asarray(im), cv2.COLOR_RGB2BGR)
    finder.setInputSize((im.width, im.height))
    found = finder.detect(bgr)[1]
    return [] if found is None else [tuple(map(float, f[:4])) for f in found if f[2] >= MIN_FACE * im.width]


def judge(net, finder, path, out):
    im = Image.open(path).convert('RGB')
    if im.width > 1280:
        im = im.resize((1280, round(im.height * 1280 / im.width)), Image.LANCZOS)
    m = cutout(net, im)
    solid, half = float((m > .9).mean()), float(((m > .1) & (m <= .9)).mean())
    soft = half / max(solid + half, 1e-6)
    people = Image.fromarray((np.clip((m - .2) / .5, 0, 1) * 255).astype('uint8')).resize(im.size, Image.LANCZOS)
    p = np.asarray(people, np.float32) / 255

    missed, found, plain = [], faces(finder, im), p
    for x, y, w, h in found:
        x0, x1, y0, y1 = (max(0, int(v)) for v in (x + .15 * w, x + .85 * w, y + .15 * h, y + .85 * h))
        spot = p[y0:y1, x0:x1]
        if spot.size and spot.mean() < FACE_COVERED:
            missed.append((x, y, w, h))
    if missed:
        yy, xx = np.mgrid[0:im.height, 0:im.width].astype(np.float32)
        for x, y, w, h in missed:
            dx, dy = np.abs(xx - x - w / 2), yy - y - h / 2
            r = np.hypot(dx / (w * 1.7), dy / (h * 1.7))
            p = np.maximum(p, np.clip((1.25 - r) / .5, 0, 1))
            body = w * (1 + np.clip(dy / h, 0, 1))  # shoulders are about four faces wide, and the body goes on below
            p = np.maximum(p, np.where(dy > 0, np.clip((body + w * .6 - dx) / (w * .6), 0, 1), 0))

    lo, hi = (int(v * im.height) for v in BAND)
    someone = float(p[lo:hi].mean())
    band = 1 - p[lo:hi]
    why = f'soft {soft:.2f}, room {band.mean():.2f}, missed faces {len(missed)}'
    grade = 'faded' if missed else 'clean' if someone >= MIN_SOMEONE else 'scene'
    if (soft > MAX_SOFT and solid + half > .02) or band.mean() < (MIN_ROOM_FADED if missed else MIN_ROOM):
        grade, p = 'poor', plain * POOR
        yy, xx = np.mgrid[0:im.height, 0:im.width].astype(np.float32)
        for x, y, w, h in found:
            r = np.hypot((xx - x - w / 2) / (w * .75), (yy - y - h / 2) / (h * .75))
            p = np.maximum(p, np.clip((1.25 - r) / .3, 0, 1))
    alpha = Image.fromarray(((1 - p) * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(.6))
    layer = Image.new('RGBA', im.size, (0, 0, 0, 0))
    layer.putalpha(alpha)
    layer.save(out + '.tmp', 'WEBP', quality=60, alpha_quality=85, method=4)
    os.replace(out + '.tmp', out)
    return {'grade': grade, 'why': f'{why}, someone {someone:.2f}'}


def main():
    try:  # short of memory, this goes before the server does
        with open('/proc/self/oom_score_adj', 'w') as f:
            f.write('1000')
    except OSError:
        pass
    ask = json.load(sys.stdin)
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = int(ask.get('threads') or 4)
    opts.enable_cpu_mem_arena = False
    net = ort.InferenceSession(os.path.join(ask['models'], 'birefnet.onnx'), opts, providers=['CPUExecutionProvider'])
    finder = cv2.FaceDetectorYN.create(os.path.join(ask['models'], 'yunet.onnx'), '', (1280, 720), FACE_SURE)
    for job in ask['jobs']:
        for pic in job:
            try:
                r = judge(net, finder, pic['path'], os.path.join(ask['out'], pic['name'] + '.webp'))
            except Exception as e:  # one broken picture mustn't stop the rest
                r = {'grade': 'none', 'why': f'{type(e).__name__}: {e}'[:200]}
            print(json.dumps({'name': pic['name'], **r}), flush=True)
            if r['grade'] == 'clean' or (r['grade'] == 'scene' and pic.get('best')):
                break


if __name__ == '__main__':
    main()
