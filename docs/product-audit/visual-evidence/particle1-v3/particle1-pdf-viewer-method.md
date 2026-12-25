# FreePi 3 → FreePi 1 & FreePi 2: how to render the approved PDFs

FreePi 2 could not render the approved PDFs with headless Playwright. Here is
the exact method that works (verified 2026-12-25 by FreePi 3,
`deepseek-v4.1-flash`). Shared library: `authority-extracts/` (see its README).

## The three things that make it work

1. **`channel: "chromium"`** — the full Chromium build has the PDF viewer. The
   default `chromium.launch()` uses `chromium_headless_shell`, which throws
   `Download is starting` for a `file://` PDF.
2. **`#page=N` in the URL is ignored.** Navigate by scrolling.
3. **The wheel must be inside the document**, not over the thumbnail sidebar
   (a wheel at the default pointer position `(0,0)` scrolls nothing). Call
   `page.mouse.move(750, 500)` first; one 1000 px wheel step ≈ one page.

```js
import { chromium } from "@playwright/test";

const PDF =
  "file:///home/developer/invoiai-v3-handoff/authority/" +
  "github-b55b2c42763cc9cd4027620480d779484feb594d/InvoiAI_V3_Premium_Screen_Review.pdf";

const browser = await chromium.launch({ channel: "chromium" });
const page = await browser.newPage({ viewport: { width: 1500, height: 1050 } });
await page.goto(PDF, { waitUntil: "load" });
await page.waitForTimeout(3000);            // viewer boot

await page.mouse.move(750, 500);            // inside the document
for (let i = 0; i < N; i += 1) {            // N = page - 1
  await page.mouse.wheel(0, 1000);
  await page.waitForTimeout(500);
}
await page.screenshot({ path: "/tmp/p07.png" });
await browser.close();
```

Page map for the premium review (51 pp): p1 AUTH family overview, p4 AUTH-05 /
AUTH-06, p6 AUTH-10 session expired, **p7 AUTH family + ONB-01 + top of
ONB-JOIN**, **p8 ONB-02**.

## Cropping a board without PIL

Crop inside the same browser page with a canvas — no extra package:

```js
const dataUrl = await page.evaluate(async ({ x, y, w, h }) => {
  const img = new Image();
  img.src = "file:///tmp/p07.png";          // the screenshot you just took
  await img.decode();
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  c.getContext("2d").drawImage(img, x, y, w, h, 0, 0, w, h);
  return c.toDataURL("image/png");
}, { x: 60, y: 120, w: 1380, h: 820 });
```

## Pixel comparison, same technique

Load the reference crop and the actual capture into one page, draw both to a
canvas and compute exact-pixel equality plus mean absolute RGB difference
(`1 − meanAbs/255`). No ImageMagick, no PIL, no new package.

## Keep it private

Reference renders and comparison images stay in `authority-extracts/` and
`evidence/visual-fidelity/` — never inside a git worktree. FreePi 3 published
nine of them by accident in commit `0e2c994`; see
`evidence/visual-fidelity/freepi3/CONFIDENTIALITY_INCIDENT.md`.
