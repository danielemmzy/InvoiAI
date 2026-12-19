import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
const require = createRequire("/home/developer/invoiai-frontend-launch/frontend/package.json");
const sharp = require("sharp");
const ROOT = "/tmp/hermes-takeover/visual-evidence/hermes-takeover";
const REF_ROOT = "/home/developer/stitch-recovery";

const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const round = (v, n = 4) => Number(v.toFixed(n));

async function loadRgb(file) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height, channels: info.channels };
}
async function saveRgb(raw, width, height, out) {
  await fs.promises.mkdir(path.dirname(out), { recursive: true });
  await sharp(Buffer.from(raw), { raw: { width, height, channels: 3 } }).png().toFile(out);
}
function cropRaw(img, x, y, w, h) {
  const out = Buffer.alloc(w * h * 3);
  for (let row = 0; row < h; row++) {
    const src = ((y + row) * img.width + x) * 3;
    img.data.copy(out, row * w * 3, src, src + w * 3);
  }
  return { data: out, width: w, height: h, channels: 3 };
}
function diffStats(a, b, W, H) {
  let identity = 0, gt8 = 0, gt16 = 0, gt32 = 0, absSum = 0, maxSum = 0;
  for (let i = 0, p = 0; p < W * H; p++, i += 3) {
    const d0 = Math.abs(a[i] - b[i]), d1 = Math.abs(a[i + 1] - b[i + 1]), d2 = Math.abs(a[i + 2] - b[i + 2]);
    const m = Math.max(d0, d1, d2);
    absSum += d0 + d1 + d2; maxSum += m;
    if (m === 0) identity++; if (m > 8) gt8++; if (m > 16) gt16++; if (m > 32) gt32++;
  }
  const n = W * H;
  return {
    overlap_pixels: n,
    identical_percent: round(identity * 100 / n),
    pixels_over_8_percent: round(gt8 * 100 / n),
    pixels_over_16_percent: round(gt16 * 100 / n),
    pixels_over_32_percent: round(gt32 * 100 / n),
    mean_absolute_channel_difference: round(absSum / (3 * n)),
    mean_max_channel_difference: round(maxSum / n),
    metric_definition: "pixel delta = max(|dR|,|dG|,|dB|) on 0-255 sRGB; identity = delta 0; thresholds = delta > 8/16/32; MAD = mean of |dR|,|dG|,|dB| over all channels; no normalization, registration, resizing or interpolation",
  };
}
async function comparePair({ refPath, appPath, outDir, name, refCrop = null, appCrop = null, label, refMeta = {}, appMeta = {} }) {
  const refFull = await loadRgb(refPath);
  const appFull = await loadRgb(appPath);
  const ref = refCrop ? cropRaw(refFull, refCrop.x, refCrop.y, refCrop.w, refCrop.h) : refFull;
  const app = appCrop ? cropRaw(appFull, appCrop.x, appCrop.y, appCrop.w, appCrop.h) : appFull;
  const W = Math.min(ref.width, app.width), H = Math.min(ref.height, app.height);
  const maxW = Math.max(ref.width, app.width), maxH = Math.max(ref.height, app.height);
  const overlapA = cropRaw(ref, 0, 0, W, H), overlapB = cropRaw(app, 0, 0, W, H);
  const stats = diffStats(overlapA.data, overlapB.data, W, H);
  fs.mkdirSync(outDir, { recursive: true });
  const refArea = ref.width * ref.height, appArea = app.width * app.height, overlapArea = W * H;
  const unmatchedRef = refArea - overlapArea, unmatchedApp = appArea - overlapArea;
  const result = {
    name, label,
    reference_dimensions: [ref.width, ref.height],
    application_dimensions: [app.width, app.height],
    overlap_dimensions: [W, H],
    reference_area_px: refArea, application_area_px: appArea, overlap_area_px: overlapArea,
    unmatched_reference_px: unmatchedRef, unmatched_application_px: unmatchedApp,
    unmatched_reference_percent: round(unmatchedRef * 100 / refArea),
    unmatched_union_percent: round((unmatchedRef + unmatchedApp) * 100 / (refArea + appArea - overlapArea)),
    ...stats,
    reference: refMeta, application: appMeta,
    artifacts: {
      side_by_side: `${path.relative(ROOT, outDir)}/${name}-side-by-side.png`,
      overlay: `${path.relative(ROOT, outDir)}/${name}-overlay.png`,
      amplified_diff: `${path.relative(ROOT, outDir)}/${name}-amplified-diff.png`,
    },
  };
  // side by side (native pixels, magenta marks unmatched)
  const sbW = ref.width + app.width, sbH = maxH; const sb = Buffer.alloc(sbW * sbH * 3, 0);
  for (let i = 0; i < sb.length; i += 3) { sb[i] = 255; sb[i + 1] = 0; sb[i + 2] = 255; }
  const blit = (src, dst, dstW, ox, oy) => { for (let y = 0; y < src.height; y++) src.data.copy(dst, ((oy + y) * dstW + ox) * 3, y * src.width * 3, (y + 1) * src.width * 3); };
  blit(ref, sb, sbW, 0, 0); blit(app, sb, sbW, ref.width, 0);
  await saveRgb(sb, sbW, sbH, path.join(ROOT, result.artifacts.side_by_side));
  // overlay + amplified diff on max dims (app top-left aligned; magenta unmatched)
  const ov = Buffer.alloc(maxW * maxH * 3), df = Buffer.alloc(maxW * maxH * 3);
  for (let i = 0; i < ov.length; i += 3) { ov[i] = 255; ov[i + 1] = 0; ov[i + 2] = 255; df[i] = 255; df[i + 1] = 0; df[i + 2] = 255; }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * maxW + x) * 3, ia = (y * W + x) * 3, oa = (y * ref.width + x) * 3, ob = (y * app.width + x) * 3;
    for (let c = 0; c < 3; c++) {
      const rv = ref.data[oa + c], av = app.data[ob + c];
      ov[o + c] = Math.round((rv + av) / 2);
      df[o + c] = Math.min(255, Math.abs(rv - av) * 4);
    }
  }
  await saveRgb(ov, maxW, maxH, path.join(ROOT, result.artifacts.overlay));
  await saveRgb(df, maxW, maxH, path.join(ROOT, result.artifacts.amplified_diff));
  return result;
}

const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "raw/capture.json"), "utf8"));
const results = { generated_at: new Date().toISOString(), protocol: { native_size_only: true, resized: false, registered: false, interpolated: false, notes: "Primary full-frame comparisons use identical viewport/DPR and native pixels. Owned-content comparisons crop named content regions at native pixels; unmatched area is reported when dimensions differ. Supplemental declared-frame capture is labelled and not used as primary acceptance." } };
fs.mkdirSync(path.join(ROOT, "comparisons/desktop", raw.desktop.screen_id), { recursive: true });
fs.mkdirSync(path.join(ROOT, "comparisons/mobile", raw.mobile.screen_id), { recursive: true });
const d = raw.desktop, m = raw.mobile;
results.desktop = {
  screen_id: d.screen_id, title: d.title,
  full_frame: await comparePair({ refPath: path.join(ROOT, d.reference_image.file), appPath: path.join(ROOT, d.application_image), outDir: path.join(ROOT, "comparisons/desktop", d.screen_id), name: "full-frame", label: "primary: full 2560×2252 viewport frame (shared old DashboardLayout shell + owned content)", refMeta: { file: d.reference_image.file, sha256: d.reference_image.sha256 }, appMeta: { file: d.application_image, sha256: d.application_image_sha256 } }),
  owned_content: await comparePair({ refPath: path.join(ROOT, d.reference_image.file), appPath: path.join(ROOT, d.application_image), outDir: path.join(ROOT, "comparisons/desktop", d.screen_id), name: "owned-content", label: "owned page content (.hi-hub) aligned at element origin; dimensions differ (reference 976 CSS vs application 964 CSS from legacy shell padding)", refCrop: d.content_crop.reference, appCrop: d.content_crop.application, refMeta: { origin_css: d.content_crop.reference_origin_css, box_css: d.content_crop.reference_box_css }, appMeta: { origin_css: d.content_crop.application_origin_css, box_css: d.content_crop.application_box_css } }),
};
results.mobile = {
  screen_id: m.screen_id, title: m.title,
  full_frame: await comparePair({ refPath: path.join(ROOT, m.reference_image.file), appPath: path.join(ROOT, m.application_image), outDir: path.join(ROOT, "comparisons/mobile", m.screen_id), name: "full-frame", label: "primary: full 780×1688 actual reference frame (shared old DashboardLayout chrome + owned content + page action bar)", refMeta: { file: m.reference_image.file, sha256: m.reference_image.sha256 }, appMeta: { file: m.application_image, sha256: m.application_image_sha256 } }),
  owned_content: await comparePair({ refPath: path.join(ROOT, m.reference_image.file), appPath: path.join(ROOT, m.application_image_content), outDir: path.join(ROOT, "comparisons/mobile", m.screen_id), name: "owned-content", label: "owned content column above the fixed action bar (716×1304 native px = 358×652 CSS); app capture has the page action bar hidden to remove overlay; element geometry covers the remainder", refCrop: m.content_crop.reference, appCrop: m.content_crop.application, refMeta: { origin_css: m.content_crop.reference_origin_css, box_css: m.content_crop.reference_box_css }, appMeta: { origin_css: m.content_crop.application_origin_css, box_css: m.content_crop.application_box_css } }),
  action_bar_region: await comparePair({ refPath: path.join(ROOT, m.reference_image.file), appPath: path.join(ROOT, m.application_image), outDir: path.join(ROOT, "comparisons/mobile", m.screen_id), name: "action-bar-region", label: "page-owned fixed action bar region at viewport bottom (780×240 native px = 390×120 CSS)", refCrop: m.action_crop, appCrop: m.action_crop }),
  declared_frame_supplemental: {
    ...(await comparePair({ refPath: path.join(ROOT, m.reference_image.file), appPath: path.join(ROOT, m.application_declared_image), outDir: path.join(ROOT, "comparisons/mobile", m.screen_id), name: "declared-frame-supplemental", label: "SUPPLEMENTAL ONLY: reference manifest declares 780×1990 but shipped PNG is 780×1688 (height defect 302 px). App captured at declared 390×995 CSS / DSF 2; reference bottom 302 px do not exist and are reported unmatched.", refMeta: { actual_dimensions: [780, 1688], declared_dimensions: [780, 1990] }, appMeta: { file: m.application_declared_image, viewport_css: [390, 995], dsf: 2 } })),
    defect: { manifest_declared: [780, 1990], actual_shipped_image: [780, 1688], missing_height_px: 302, missing_reference_area_px: 780 * 302, missing_percent_of_declared_frame: round(780 * 302 * 100 / (780 * 1990)) },
  },
};

// Element-level geometry and computed-style diffs
function rel(rect, origin) { return rect && { x: round(rect.x - origin.x, 2), y: round(rect.y - origin.y, 2), w: round(rect.w, 2), h: round(rect.h, 2) }; }
function delta(a, b) { if (!a || !b) return null; return { dx: round(b.x - a.x, 2), dy: round(b.y - a.y, 2), dw: round(b.w - a.w, 2), dh: round(b.h - a.h, 2) }; }
const styleKeys = ["fontFamily","fontSize","lineHeight","fontWeight","letterSpacing","color","backgroundColor","borderRadius","padding","borderTopWidth","borderBottomWidth","borderLeftWidth","borderRightWidth","borderColor","boxShadow","textAlign"];
function normalizeStyle(key, value) {
  if (value === null || value === undefined) return value;
  if (key === "fontFamily") return String(value).split(",")[0].replace(/["']/g, "").trim();
  if (key === "boxShadow") {
    return String(value).split(/,(?![^(]*\))/).map((part) => part.trim()).filter((part) => part && !part.startsWith("rgba(0, 0, 0, 0)") && part !== "none").join(", ").replace(/\s+/g, " ");
  }
  if (key === "textAlign") return String(value) === "start" ? "left" : String(value);
  return value;
}
function styleDiff(ra, rb) {
  if (!ra || !rb) return null; const out = {};
  for (const k of styleKeys) {
    if (k === "borderColor") {
      const sides = ["Top", "Bottom", "Left", "Right"];
      const refVisible = sides.filter((side) => parseFloat(ra.computed?.[`border${side}Width`] ?? "0") > 0);
      const appVisible = sides.filter((side) => parseFloat(rb.computed?.[`border${side}Width`] ?? "0") > 0);
      if (!refVisible.length && !appVisible.length) continue;
    }
    const a = normalizeStyle(k, ra.computed?.[k] ?? null), b = normalizeStyle(k, rb.computed?.[k] ?? null);
    if (a !== b) out[k] = { reference: ra.computed?.[k] ?? null, application: rb.computed?.[k] ?? null };
  }
  return out;
}
function elementDiffs(group) {
  const refOrigin = { x: raw[group].geometry.reference_root.x, y: raw[group].geometry.reference_root.y };
  const appOrigin = { x: raw[group].geometry.application_root.x, y: raw[group].geometry.application_root.y };
  const entries = [];
  for (const [name, refRect, appRect] of raw[group].geometry.elements) {
    const fixed = group === "mobile" && ["actions", "saveBtn", "continueBtn"].includes(name);
    const rr = refRect ? (fixed ? { x: refRect.x, y: refRect.y, w: refRect.w, h: refRect.h } : rel(refRect, refOrigin)) : null;
    const ar = appRect ? (fixed ? { x: appRect.x, y: appRect.y, w: appRect.w, h: appRect.h } : rel(appRect, appOrigin)) : null;
    const d = delta(rr, ar);
    entries.push({
      element: name,
      coordinate_space: fixed ? "viewport (position: fixed page action bar)" : "relative to owned content origin",
      reference_viewport: refRect, application_viewport: appRect,
      reference_relative_to_root: rr, application_relative_to_root: ar,
      delta_relative_to_root: d,
      delta: d,
      geometry_matches: rr && ar ? Math.abs(rr.x - ar.x) <= 1 && Math.abs(rr.y - ar.y) <= 1 && Math.abs(rr.w - ar.w) <= 1 && Math.abs(rr.h - ar.h) <= 1 : false,
      computed_style_differences: styleDiff(refRect, appRect) ?? {},
    });
  }
  return { root_origin: { reference_viewport: refOrigin, application_viewport: appOrigin }, shell_delta: { dx: round(appOrigin.x - refOrigin.x, 2), dy: round(appOrigin.y - refOrigin.y, 2) }, elements: entries };
}
results.desktop.element_geometry = elementDiffs("desktop");
results.mobile.element_geometry = elementDiffs("mobile");
fs.mkdirSync(path.join(ROOT, "measurements"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "measurements/measurements.json"), JSON.stringify(results, null, 2) + "\n");
const fmt = (r) => `| ${r.label} | ${r.reference_dimensions.join("×")} | ${r.application_dimensions.join("×")} | ${r.identical_percent}% | ${r.pixels_over_8_percent}% | ${r.pixels_over_16_percent}% | ${r.pixels_over_32_percent}% | ${r.mean_absolute_channel_difference} | ${r.unmatched_reference_px} / ${r.unmatched_application_px} |`;
const md = [
  "# Hermes takeover — native-size visual measurements", "",
  `Generated: ${results.generated_at}`, "",
  "Metric definition: " + results.desktop.full_frame.metric_definition + ".", "",
  "No resizing, stretching, normalization, registration or interpolation was applied. Primary measurements use the shipped reference PNG bytes with verified SHA-256 and an identical viewport/DPR production capture. Owned-content measurements crop named regions at native pixels and report any unmatched area.", "",
  "| Measurement | Ref px | App px | Identical | >8 | >16 | >32 | MAD | Unmatched ref / app px |", "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  fmt(results.desktop.full_frame), fmt(results.desktop.owned_content),
  fmt(results.mobile.full_frame), fmt(results.mobile.owned_content), fmt(results.mobile.action_bar_region), fmt(results.mobile.declared_frame_supplemental),
  "", "Low MAD is not treated as proof of identical design; element-level geometry and computed-style diffs are published separately in `measurements/measurements.json`.", "",
].join("\n");
fs.writeFileSync(path.join(ROOT, "measurements/measurements.md"), md);
console.log(md);
