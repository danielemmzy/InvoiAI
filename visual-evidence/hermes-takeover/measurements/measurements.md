# Hermes takeover — native-size visual measurements

Generated: 2026-12-19T07:11:35.597Z

Metric definition: pixel delta = max(|dR|,|dG|,|dB|) on 0-255 sRGB; identity = delta 0; thresholds = delta > 8/16/32; MAD = mean of |dR|,|dG|,|dB| over all channels; no normalization, registration, resizing or interpolation.

No resizing, stretching, normalization, registration or interpolation was applied. Primary measurements use the shipped reference PNG bytes with verified SHA-256 and an identical viewport/DPR production capture. Owned-content measurements crop named regions at native pixels and report any unmatched area.

| Measurement | Ref px | App px | Identical | >8 | >16 | >32 | MAD | Unmatched ref / app px |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| primary: full 2560×2252 viewport frame (shared old DashboardLayout shell + owned content) | 2560×2252 | 2560×2252 | 56.3023% | 20.5635% | 13.1469% | 9.7289% | 14.501 | 0 / 0 |
| owned page content (.hi-hub) aligned at element origin; dimensions differ (reference 976 CSS vs application 964 CSS from legacy shell padding) | 1952×1902 | 1928×1902 | 50.5477% | 22.4542% | 15.5033% | 11.9139% | 17.6358 | 45648 / 0 |
| primary: full 780×1688 actual reference frame (shared old DashboardLayout chrome + owned content + page action bar) | 780×1688 | 780×1688 | 54.6292% | 20.7807% | 14.9172% | 10.5804% | 14.2984 | 0 / 0 |
| owned content column above the fixed action bar (716×1304 native px = 358×652 CSS); app capture has the page action bar hidden to remove overlay; element geometry covers the remainder | 716×1304 | 716×1304 | 83.5965% | 8.0618% | 6.2166% | 5.092% | 5.0512 | 0 / 0 |
| page-owned fixed action bar region at viewport bottom (780×240 native px = 390×120 CSS) | 780×240 | 780×240 | 87.5801% | 6.6303% | 3.054% | 0.9866% | 1.7436 | 0 / 0 |
| SUPPLEMENTAL ONLY: reference manifest declares 780×1990 but shipped PNG is 780×1688 (height defect 302 px). App captured at declared 390×995 CSS / DSF 2; reference bottom 302 px do not exist and are reported unmatched. | 780×1688 | 780×1990 | 47.6455% | 26.2627% | 20.6196% | 15.9599% | 20.8016 | 0 / 235560 |

Low MAD is not treated as proof of identical design; element-level geometry and computed-style diffs are published separately in `measurements/measurements.json`.
