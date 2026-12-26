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
BOARDS_DIR = os.path.join(HERE, "authority-extracts", "desktop")
CAPTURES = os.path.join(HERE, "captures")
COMPARE = os.path.join(HERE, "comparisons")

# The ten approved panels, extracted by extract-panels.py at their reference
# dimensions (1440x900). Kept in step with REFERENCE_MANIFEST.md.
PANELS = {
    "PR-01": (23, "upper"),
    "PR-02": (23, "lower"),
    "PR-03": (24, "upper"),
    "PR-04": (24, "lower"),
    "PR-06": (26, "lower"),
    "PR-07": (27, "upper"),
    "PR-07D": (27, "lower"),
    "PR-08": (28, "upper"),
    "PR-09": (28, "lower"),
    "PR-10": (29, "upper"),
}


W, H = 1440, 900

# viewport suffix -> pixel size; "desktop" is the approved reference frame,
# 390 and 320 are the responsive checks (no approved frame at 320).
VIEWPORTS = {"": (W, H), "-m390": (390, 844), "-m320": (320, 720)}



def pixmap_array(pm):
    return np.frombuffer(pm.samples, dtype=np.uint8).reshape(pm.height, pm.width, pm.n)[:, :, :3].astype(np.float32)


def to_frame(a):
    """Nearest-neighbour resize of `a` to the 1440x900 reference frame."""
    h, w, _ = a.shape
    ys = (np.arange(H) * h / H).astype(int)
    xs = (np.arange(W) * w / W).astype(int)
    return a[ys][:, xs]


PANEL_SETS = {
    "": os.path.join(HERE, "authority-extracts", "desktop"),
    "-m390": os.path.join(HERE, "authority-extracts", "mobile"),
}


def panel_frame(code, suffix=""):
    """The approved panel for `code` at the viewport `suffix`.

    Desktop compares against the approved 1440x900 desktop frame, `-m390`
    against the approved 390x844 mobile frame. There is no approved frame at
    320, so that viewport is verified for overflow/clipping only and never
    scored against a frame that does not exist.
    """
    doc = fitz.open(os.path.join(PANEL_SETS[suffix], f"{code}.png"))
    zoom = W / doc[0].rect.width
    pm = doc[0].get_pixmap(matrix=fitz.Matrix(zoom, zoom))
    return to_frame(pixmap_array(pm))


def capture_frame(code, suffix=""):
    """A captured frame. Non-desktop viewports are scaled into the shared
    measure so the same scoring geometry applies; they are labelled separately
    in the report and never compared against the desktop panel."""
    doc = fitz.open(os.path.join(CAPTURES, f"{code}{suffix}.png"))
    zoom = W / doc[0].rect.width
    pm = doc[0].get_pixmap(matrix=fitz.Matrix(zoom, zoom))
    return to_frame(pixmap_array(pm))


def save_png(path, array):
    arr = np.clip(array, 0, 255).astype(np.uint8)
    h, w, _ = arr.shape
    pm = fitz.Pixmap(fitz.csRGB, w, h, arr.tobytes(), False)
    pm.save(path)


def score(code, suffix=""):
    if suffix not in PANEL_SETS:
        raise SystemExit(f"{suffix}: no approved panel frame at this viewport")
    ref = panel_frame(code, suffix)
    cap = capture_frame(code, suffix)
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
    tag = f"{code}{suffix}"
    save_png(os.path.join(COMPARE, f"{tag}-panel.png"), ref)
    save_png(os.path.join(COMPARE, f"{tag}-capture.png"), cap)
    save_png(os.path.join(COMPARE, f"{tag}-diff.png"), 255 - np.clip(diff * 3, 0, 255))
    side = np.concatenate([ref, np.full((H, 8, 3), 80.0, dtype=np.float32), cap], axis=1)
    save_png(os.path.join(COMPARE, f"{tag}-side-by-side.png"), side)
    return {
        "board": code,
        "viewport": suffix or "-desktop",
        "exactPixel": round(exact, 4),
        "meanAbsRGB": round(mean_abs, 2),
        "contentShare": round(content_share, 4),
        "contentExact": round(content_exact, 4),
        "contentMeanAbsRGB": round(content_mean, 2),
        "normalized": round(normalized, 4),
    }


def main():
    codes = [a for a in sys.argv[1:] if not a.startswith("-")]
    # only viewports with an approved frame are scored: desktop and --mobile
    suffixed = ["", "-m390"] if "--all-viewports" in sys.argv else [""]
    codes = codes or sorted(PANELS)
    rows = []
    for suffix in suffixed:
        for code in codes:
            if suffix and not os.path.exists(os.path.join(CAPTURES, f"{code}{suffix}.png")):
                continue
            rows.append(score(code, suffix))
    out = os.path.join(HERE, "scores.json")
    with open(out, "w", encoding="utf-8") as fh:
        json.dump({"frame": [W, H], "panels": {k: v for k, v in PANELS.items()}, "rows": rows}, fh, indent=2)
    for r in rows:
        print(
            f"{r['board']:7}{r['viewport']:9}: exact {r['exactPixel']*100:6.2f}%  "
            f"content-exact {r['contentExact']*100:6.2f}%  meanAbsRGB {r['meanAbsRGB']:6.2f}  "
            f"normalized {r['normalized']*100:5.1f}%"
        )
    print(f"\nwrote {out}")


if __name__ == "__main__":
    main()
