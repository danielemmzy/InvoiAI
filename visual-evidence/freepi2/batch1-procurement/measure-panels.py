"""Measure a panel's composition in reference CSS pixels.

The Premium V3 review is vector text, so every label's exact position on the
approved panel can be read from the page instead of eyeballed from a screenshot.
The desktop frame maps 1:1 onto the 1440x900 reference viewport:

    css_x = (pdf_x - frame.x0) * 1440 / frame.width
    css_y = (pdf_y - frame.y0) * 900 / frame.height

Usage:
    /tmp/pdfenv/bin/python visual-evidence/freepi2/batch1-procurement/measure-panels.py PR-01 [PR-06 ...]

Prints, per panel, the measured CSS x/y of each text block (sorted top to
bottom), so a capture can be measured with the same numbers and compared.
"""
import sys

import pymupdf

PDF = "/tmp/handoff-v3/authority/InvoiAI_V3_Premium_Screen_Review.pdf"
W, H = 1440, 900

# page -> (upper code, lower code)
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


def desktop_frame(page, upper):
    rects = []
    seen = set()
    for d in page.get_drawings():
        r = d["rect"]
        key = (round(r.x0, 2), round(r.y0, 2), round(r.x1, 2), round(r.y1, 2))
        if key in seen or r.width < 200 or r.height < 200:
            continue
        seen.add(key)
        if abs(r.width / r.height - W / H) < 0.01 and r.width > 500:
            rects.append(r)
    rects.sort(key=lambda r: r.y0)
    if len(rects) != 2:
        raise SystemExit(f"expected two desktop frames, got {len(rects)}")
    return rects[0] if upper else rects[1]


def dump(code):
    page_no, position = PANELS[code]
    doc = pymupdf.open(PDF)
    page = doc[page_no - 1]
    frame = desktop_frame(page, position == "upper")
    sx = W / frame.width
    sy = H / frame.height
    rows = []
    for b in page.get_text("blocks"):
        x0, y0, x1, y1, text = b[0], b[1], b[2], b[3], b[4].strip().replace("\n", " / ")
        if not text:
            continue
        if not (frame.x0 - 1 <= x0 <= frame.x1 + 1 and frame.y0 - 1 <= y0 <= frame.y1 + 1):
            continue
        rows.append((round((y0 - frame.y0) * sy), round((x0 - frame.x0) * sx),
                     round((x1 - frame.x0) * sx), round((y1 - frame.y0) * sy), text))
    rows.sort()
    print(f"\n=== {code}  (PDF page {page_no} {position}, frame {frame})")
    for y, x, x1, y1, text in rows:
        if x < 240:  # the rail is the shared shell, not this batch's composition
            continue
        print(f"  y={y:4} x={x:4}..{x1:4} h={y1 - y:3}  {text[:96]}")


if __name__ == "__main__":
    for code in sys.argv[1:] or sorted(PANELS):
        dump(code)
