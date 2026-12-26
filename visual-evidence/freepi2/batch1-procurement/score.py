"""Score a captured board frame against its approved panel.

Run with the PDF toolchain python:
  /tmp/pdfenv/bin/python visual-evidence/freepi2/batch1-procurement/score.py

Both sides are normalised to the 1440x900 reference frame before comparison, so
a stretch cannot hide a geometry error. Nothing here writes into Git: the
side-by-sides land in `comparisons/` (git-ignored).
"""
import json
import os
import sys

import numpy as np
import pymupdf as fitz

HERE = os.path.dirname(os.path.abspath(__file__))
BOARDS_DIR = "/home/developer/invoiai-v3-handoff/authority-extracts/boards-v2"
CAPTURES = os.path.join(HERE, "captures")
COMPARE = os.path.join(HERE, "comparisons")

PANELS = {
    "PR-01": (23, (36, 160, 1204, 756)),
    "PR-03": (24, (36, 160, 1204, 756)),
    "PR-07": (27, (36, 160, 1204, 756)),
    "PR-08": (28, (36, 160, 1204, 756)),
    "PR-10": (29, (36, 160, 1204, 756)),
}

W, H = 1440, 900


def pixmap_array(pm):
    return np.frombuffer(pm.samples, dtype=np.uint8).reshape(pm.height, pm.width, pm.n)[:, :, :3].astype(np.float32)


def to_frame(a):
    """Nearest-neighbour resize of `a` to the 1440x900 reference frame."""
    h, w, _ = a.shape
    ys = (np.arange(H) * h / H).astype(int)
    xs = (np.arange(W) * w / W).astype(int)
    return a[ys][:, xs]


def panel_frame(code):
    page, (x, y, w, h) = PANELS[code]
    doc = fitz.open(f"{BOARDS_DIR}/page-{page:02d}.png")
    pg = doc[0]
    s = 0.75
    clip = fitz.Rect(x * s, y * s, (x + w) * s, (y + h) * s)
    zoom = W / clip.width
    pm = pg.get_pixmap(clip=clip, matrix=fitz.Matrix(zoom, zoom))
    return to_frame(pixmap_array(pm))


def capture_frame(code):
    doc = fitz.open(os.path.join(CAPTURES, f"{code}.png"))
    zoom = W / doc[0].rect.width
    pm = doc[0].get_pixmap(matrix=fitz.Matrix(zoom, zoom))
    return to_frame(pixmap_array(pm))


def save_png(path, array):
    arr = np.clip(array, 0, 255).astype(np.uint8)
    h, w, _ = arr.shape
    pm = fitz.Pixmap(fitz.csRGB, w, h, arr.tobytes(), False)
    pm.save(path)


def score(code):
    ref = panel_frame(code)
    cap = capture_frame(code)
    diff = np.abs(ref - cap)
    exact = float((diff.max(axis=2) == 0).mean())
    mean_abs = float(diff.mean())
    # content mask: ignore near-white background so the shared page colour
    # cannot inflate the score
    ref_bg = ref.min(axis=2) > 236
    cap_bg = cap.min(axis=2) > 236
    content = ~(ref_bg & cap_bg)
    content_share = float(content.mean())
    content_exact = float((diff.max(axis=2)[content] == 0).mean()) if content.any() else 0.0
    content_mean = float(diff[content].mean()) if content.any() else 255.0
    normalized = 1.0 - content_mean / 255.0
    os.makedirs(COMPARE, exist_ok=True)
    save_png(os.path.join(COMPARE, f"{code}-panel.png"), ref)
    save_png(os.path.join(COMPARE, f"{code}-capture.png"), cap)
    save_png(os.path.join(COMPARE, f"{code}-diff.png"), 255 - np.clip(diff * 3, 0, 255))
    side = np.concatenate([ref, np.full((H, 8, 3), 80.0, dtype=np.float32), cap], axis=1)
    save_png(os.path.join(COMPARE, f"{code}-side-by-side.png"), side)
    return {
        "board": code,
        "exactPixel": round(exact, 4),
        "meanAbsRGB": round(mean_abs, 2),
        "contentShare": round(content_share, 4),
        "contentExact": round(content_exact, 4),
        "contentMeanAbsRGB": round(content_mean, 2),
        "normalized": round(normalized, 4),
    }


def main():
    codes = sys.argv[1:] or sorted(PANELS)
    rows = [score(c) for c in codes]
    out = os.path.join(HERE, "scores.json")
    with open(out, "w", encoding="utf-8") as fh:
        json.dump({"frame": [W, H], "panels": {k: v for k, v in PANELS.items()}, "rows": rows}, fh, indent=2)
    for r in rows:
        print(
            f"{r['board']}: exact {r['exactPixel']*100:.2f}%  content-exact {r['contentExact']*100:.2f}%  "
            f"meanAbsRGB {r['meanAbsRGB']}  contentMean {r['contentMeanAbsRGB']}  normalized {r['normalized']*100:.1f}%"
        )
    print(f"\nwrote {out}")


if __name__ == "__main__":
    main()
