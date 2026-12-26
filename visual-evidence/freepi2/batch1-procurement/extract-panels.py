"""Extract the ten approved Batch 1 procurement panels from the Premium V3 PDF.

The Premium V3 review (`InvoiAI_V3_Premium_Screen_Review.pdf`, 51 pages,
sha256 1feb7a49...) prints two boards per page: the upper panel and the lower
panel, each with a DESKTOP frame (1440x900 CSS) and a MOBILE frame (390x844 CSS).
Both frames are vector drawings, so the frame rectangles are read from the page
itself rather than hard-coded guesses, and the printed board code and title are
read from the text layer and written into the manifest.

Run with the PDF toolchain python:

    /tmp/pdfenv/bin/python visual-evidence/freepi2/batch1-procurement/extract-panels.py

Outputs (git-ignored):
    authority-extracts/desktop/<code>.png   1440x900
    authority-extracts/mobile/<code>.png    390x844
    authority-extracts/panels.json          codes, titles, crop rects, sha256
"""
import hashlib
import json
import os
import re
import sys

import pymupdf

PDF = "/tmp/handoff-v3/authority/InvoiAI_V3_Premium_Screen_Review.pdf"
PDF_SHA256 = "1feb7a4984bd841845194f9c733ed7ab11a121a53c48cb2b8ee3f4f9e5046fb7"
EXPECTED_PAGES = 51

DESKTOP_W, DESKTOP_H = 1440, 900
MOBILE_W, MOBILE_H = 390, 844

# page (1-based) -> the two board codes printed on it, upper then lower
PAGES = {
    23: ("PR-01", "PR-02"),
    24: ("PR-03", "PR-04"),
    26: ("PR-05B", "PR-06"),
    27: ("PR-07", "PR-07D"),
    28: ("PR-08", "PR-09"),
    29: ("PR-10", "SRI-01"),
}
# The ten boards this batch owns (PR-05B and SRI-01 are other batches).
OWNED = ["PR-01", "PR-02", "PR-03", "PR-04", "PR-06", "PR-07", "PR-07D", "PR-08", "PR-09", "PR-10"]

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "authority-extracts")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def frames(page):
    """The DESKTOP (ratio ~1.6) and MOBILE (ratio ~0.46) frame rects on a page.

    Returns (upper_desktop, upper_mobile, lower_desktop, lower_mobile), each a
    pymupdf.Rect. Frames are the outer composition boxes drawn by the generator;
    the page background and the rail sub-rectangle are filtered out by ratio.
    """
    found = {"desktop": [], "mobile": []}
    seen = set()
    for drawing in page.get_drawings():
        r = drawing["rect"]
        key = (round(r.x0, 2), round(r.y0, 2), round(r.x1, 2), round(r.y1, 2))
        if key in seen:
            continue
        seen.add(key)
        if r.width < 200 or r.height < 200:
            continue
        ratio = r.width / r.height
        if abs(ratio - DESKTOP_W / DESKTOP_H) < 0.01 and r.width > 500:
            found["desktop"].append(r)
        elif abs(ratio - MOBILE_W / MOBILE_H) < 0.01 and 150 < r.width < 300:
            found["mobile"].append(r)

    def split(items):
        items = sorted(items, key=lambda r: r.y0)
        if len(items) != 2:
            raise SystemExit(f"expected two frames, got {len(items)}: {items}")
        return items[0], items[1]

    ud, ld = split(found["desktop"])
    um, lm = split(found["mobile"])
    return ud, um, ld, lm


def header(page, upper):
    """The printed board code and title inside one panel's header strip."""
    blocks = sorted(page.get_text("blocks"), key=lambda b: (b[1], b[0]))
    lo, hi = (30, 70) if upper else (655, 695)
    title_lo, title_hi = (60, 100) if upper else (685, 725)
    code = title = None
    for b in blocks:
        text = b[4].strip()
        if lo <= b[1] <= hi and re.match(r"^[A-Z]{2,4}[A-Z0-9-]*\s+/", text):
            code = text.split("/")[0].strip()
        if title_lo <= b[1] <= title_hi and code and title is None and len(text) < 80:
            title = text
    return code, title


def crop(page, rect, width, height, path):
    zoom = width / rect.width
    pm = page.get_pixmap(clip=rect, matrix=pymupdf.Matrix(zoom, zoom))
    # the clip is expanded to whole device pixels, so the result can be one pixel
    # larger than the reference frame; trim to the exact reference dimensions
    if pm.width >= width and pm.height >= height and (pm.width, pm.height) != (width, height):
        pm = pymupdf.Pixmap(pm, width, height, None)
    if (pm.width, pm.height) != (width, height):
        raise SystemExit(f"crop {path}: got {pm.width}x{pm.height}, want {width}x{height}")
    pm.save(path)
    return pm.width, pm.height


def main():
    actual = sha256(PDF)
    if actual != PDF_SHA256:
        raise SystemExit(f"wrong PDF revision: {actual}")
    doc = pymupdf.open(PDF)
    if doc.page_count != EXPECTED_PAGES:
        raise SystemExit(f"expected {EXPECTED_PAGES} pages, got {doc.page_count}")

    for sub in ("desktop", "mobile"):
        os.makedirs(os.path.join(OUT, sub), exist_ok=True)

    manifest = {
        "source_pdf": os.path.basename(PDF),
        "source_pdf_sha256": actual,
        "source_pages": doc.page_count,
        "desktop_frame": {"width": DESKTOP_W, "height": DESKTOP_H, "dpr": 1},
        "mobile_frame": {"width": MOBILE_W, "height": MOBILE_H, "dpr": 1},
        "panels": {},
    }
    seen_codes = []
    for page_no in sorted(PAGES):
        page = doc[page_no - 1]
        ud, um, ld, lm = frames(page)
        for upper, (drect, mrect) in ((True, (ud, um)), (False, (ld, lm))):
            code, title = header(page, upper)
            if not code:
                raise SystemExit(f"no printed board code on page {page_no}")
            expected_upper, expected_lower = PAGES[page_no]
            if code != (expected_upper if upper else expected_lower):
                raise SystemExit(
                    f"page {page_no} {'upper' if upper else 'lower'}: printed {code}, expected "
                    f"{expected_upper if upper else expected_lower}"
                )
            seen_codes.append(code)
            dpath = os.path.join(OUT, "desktop", f"{code}.png")
            mpath = os.path.join(OUT, "mobile", f"{code}.png")
            dw, dh = crop(page, drect, DESKTOP_W, DESKTOP_H, dpath)
            mw, mh = crop(page, mrect, MOBILE_W, MOBILE_H, mpath)
            manifest["panels"][code] = {
                "printed_code": code,
                "printed_title": title,
                "page": page_no,
                "position": "upper" if upper else "lower",
                "desktop": {
                    "rect_pt": [round(v, 2) for v in (drect.x0, drect.y0, drect.x1, drect.y1)],
                    "file": f"desktop/{code}.png",
                    "dimensions": [dw, dh],
                    "sha256": sha256(dpath),
                },
                "mobile": {
                    "rect_pt": [round(v, 2) for v in (mrect.x0, mrect.y0, mrect.x1, mrect.y1)],
                    "file": f"mobile/{code}.png",
                    "dimensions": [mw, mh],
                    "sha256": sha256(mpath),
                },
                "owned_by_batch1": code in OWNED,
            }

    missing = [c for c in OWNED if c not in seen_codes]
    if missing:
        raise SystemExit(f"owned boards not extracted: {missing}")

    with open(os.path.join(OUT, "panels.json"), "w") as fh:
        json.dump(manifest, fh, indent=2)
    for code in OWNED:
        p = manifest["panels"][code]
        print(
            f"{code:7} p{p['page']} {p['position']:5} {p['printed_title']!r:45} "
            f"desktop {p['desktop']['dimensions']} mobile {p['mobile']['dimensions']}"
        )
    print(f"\nwrote {len(seen_codes)} panels to {OUT}")


if __name__ == "__main__":
    sys.exit(main())
