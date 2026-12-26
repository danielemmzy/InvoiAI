#!/usr/bin/env python
"""
Extract the approved MOBILE reference panel (390x844) for a board code.

The Premium V3 Screen Review prints the mobile proof of each board in the right
column of its content page:

    top panel   rect (912, 117, 1138, 607)   → 390 x 844 CSS
    lower panel rect (912, 741, 1138, 1231)  → 390 x 844 CSS

Usage: extract-mobile-refs.py <out_dir> <CODE>:<page>:<slot> [ ... ]
  slot = top | lower
"""
import sys
import pymupdf as fitz

PDF = "/home/developer/invoiai-v3-handoff/authority/InvoiAI_V3_Premium_Screen_Review.pdf"
RECTS = {
    "top": fitz.Rect(912, 117, 1138, 607),
    "lower": fitz.Rect(912, 741, 1138, 1231),
}

out_dir = sys.argv[1]
doc = fitz.open(PDF)
for spec in sys.argv[2:]:
    code, page, slot = spec.split(":")
    rect = RECTS[slot]
    pno = int(page) - 1
    page_obj = doc[pno]
    pix = page_obj.get_pixmap(clip=rect, matrix=fitz.Matrix(390 / rect.width, 844 / rect.height))
    pix.save(f"{out_dir}/{code}-mobile.png")
    print(f"{code} page {page} {slot} -> {pix.width}x{pix.height}")
