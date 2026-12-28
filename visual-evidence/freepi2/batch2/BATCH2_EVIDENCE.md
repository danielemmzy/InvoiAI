# Batch 2 — FreePi 2 evidence register (31 boards)

Source SHA: `002fed29a805240f0ce4df31621270e2a16c8186` + working tree (implementation dirty: true) · build `kVeBCw5lPzo38pmKB0r2R`

Method: deterministic fixture lane (`visual-evidence/freepi2/batch2/capture.mjs`), real components, BFF mocked in the browser; desktop 1440x900, mobile 390x844, narrow 320x720, DPR 1.
Frames: 93 (31 boards x 3 viewports). All HTTP 200, zero horizontal overflow.

Correction pass (this pass): AP-04/AP-05 approved boards completed by the lead; AP-06 approved batch board implemented; AP-07/AP-08 split into distinct processing and review states; AP-10/AP-11/AP-12/AP-13/AP-14 fixtures restored (exceptions, edits, status, approvals); AP-15 partial-history shape fixed; PR-05 USD card and missing-currency review row; SRI-03 real advance arithmetic preserved. No shared kit file was changed.

| Board | Title | Route | Desktop h1 | 390 | 320 | overflow | dependency |
|---|---|---|---|---|---|---|---|
| AP-04 | Documents · intake history | `/dashboard/history` | Documents · intake history | Documents · intake history | Documents · intake history | 0 | mounted |
| AP-05 | Upload and capture | `/dashboard/upload` | Upload and capture | Upload and capture | Upload and capture | 0 | mounted |
| AP-05M | Mobile capture review | `/dashboard/upload/capture` | Mobile capture review | Mobile capture review | Mobile capture review | 0 | mounted |
| AP-06 | Batch ingestion and diagnostics | `/dashboard/upload/batch?ids=doc-b1,doc-b2,doc-b3,doc-b4&name=B-001` | Batch ingestion and diagnostics | Batch ingestion and diagnostics | Batch ingestion and diagnostics | 0 | mounted (documents read; approved board) |
| AP-07 | Processing / OCR wait | `/dashboard/document/doc-2` | Processing / OCR wait | doc-2 capture review | doc-2 capture review | 0 | mounted |
| AP-08C | Confirm document classification | `/dashboard/document/doc-1/classify` | Confirm document classification | Confirm document classification | Confirm document classification | 0 | not mounted (version-bound confirmation) |
| AP-08 | Document workbench · review | `/dashboard/document/doc-1` | Document workbench · review | doc-1 capture review | doc-1 capture review | 0 | mounted |
| AP-09 | Manual keying / correction | `/dashboard/document/doc-1/manual` | Manual keying / correction | Manual keying / correction | Manual keying / correction | 0 | mounted |
| AP-10 | Match invoice to PO / receipt | `/dashboard/document/doc-1/ap-processing?step=matching` | Match invoice to PO / receipt | Match invoice to PO / receipt | Match invoice to PO / receipt | 0 | mounted |
| AP-11 | GL coding and allocation | `/dashboard/document/doc-1/ap-processing?step=coding` | GL coding and allocation | GL coding and allocation | GL coding and allocation | 0 | mounted |
| AP-12 | Exception resolution | `/dashboard/ap/exceptions` | Exception resolution | Exception resolution | Exception resolution | 0 | mounted |
| AP-13 | Review and submit to approval | `/dashboard/document/doc-1/ap-processing?step=approval` | Review and submit to approval | Review and submit to approval | Review and submit to approval | 0 | mounted |
| AP-14 | Approval decision | `/dashboard/approvals` | Approval decision | Approval decision | Approval decision | 0 | mounted |
| AP-15 | Approval history | `/dashboard/document/doc-1/approval-history` | Approval history | Approval history | Approval history | 0 | partly mounted (history array read) |
| PR-05 | Supplier credits register | `/dashboard/vendors/ven-101/credits` | Supplier credits register | Supplier credits register | Supplier credits register | 0 | mounted |
| PR-05A | Record confirmed supplier credit | `/dashboard/vendors/ven-101/credits/new` | Record confirmed supplier credit | Record confirmed supplier credit | Record confirmed supplier credit | 0 | mounted |
| PR-05B | Apply credit / history | `/dashboard/vendors/ven-101/credits/cr-1` | Apply credit / history | Apply credit / history | Apply credit / history | 0 | mounted |
| SRI-01 | Supplier reconciliation overview | `/dashboard/ap/reconciliation` | Supplier reconciliation overview | Supplier reconciliation overview | Supplier reconciliation overview | 0 | mounted |
| SRI-01Q | All reconciliation cases | `/dashboard/ap/reconciliation/cases` | All reconciliation cases | All reconciliation cases | All reconciliation cases | 0 | mounted |
| SRI-02 | Advances & pro forma requests | `/dashboard/ap/reconciliation/advances` | Advances & pro forma requests | Advances & pro forma requests | Advances & pro forma requests | 0 | mounted |
| SRI-02R | Review deposit request / record advance | `/dashboard/ap/reconciliation/advances/request/adv-001-atlas` | Review deposit request / record advance | Review deposit request / record advance | Review deposit request / record advance | 0 | frozen, not mounted |
| SRI-03 | Advance allocation case | `/dashboard/ap/reconciliation/advances/adv-001-atlas` | Advance allocation case | Advance allocation case | Advance allocation case | 0 | frozen, not mounted |
| SRI-04 | Expected credits & refunds | `/dashboard/ap/reconciliation/credits` | Expected credits & refunds | Expected credits & refunds | Expected credits & refunds | 0 | partly mounted (read only) |
| SRI-05A | Record a supplier claim | `/dashboard/ap/reconciliation/credits/new` | Record a supplier claim | Record a supplier claim | Record a supplier claim | 0 | frozen, not mounted |
| SRI-05 | Expected credit / refund case | `/dashboard/ap/reconciliation/credits/cr-exp-02-meridian` | Expected credit / refund case | Expected credit / refund case | Expected credit / refund case | 0 | frozen, not mounted |
| SRI-06 | Delivery versus invoicing | `/dashboard/ap/reconciliation/delivery` | Delivery versus invoicing | Delivery versus invoicing | Delivery versus invoicing | 0 | mounted |
| SRI-07 | Delivery / invoice discrepancy case | `/dashboard/ap/reconciliation/delivery/grni-03-nova` | Delivery / invoice discrepancy case | Delivery / invoice discrepancy case | Delivery / invoice discrepancy case | 0 | partly mounted |
| SRI-08 | Supplier statements | `/dashboard/ap/reconciliation/statements` | Supplier statements | Supplier statements | Supplier statements | 0 | read unavailable |
| SRI-09 | Statement comparison case | `/dashboard/ap/reconciliation/statements/syn-stmt-atlas` | Statement comparison case | Statement comparison case | Statement comparison case | 0 | not mounted |
| SRI-10 | Month-end close checklist | `/dashboard/ap/reconciliation/close` | Month-end close checklist | Month-end close checklist | Month-end close checklist | 0 | read only |
| SRI-11 | Import reconciliation evidence | `/dashboard/ap/reconciliation/import` | Import reconciliation evidence | Import reconciliation evidence | Import reconciliation evidence | 0 | no contract |

## Frame hashes

- `AP-04.png` `d889bcd8830004707324d3489a2f38404b549d1bc9974b56be182b3f216ed9db`
- `AP-04-m390.png` `f01d7f6b0b276128e4cda19e5af90e6aaf44cfb7f57f49ea571c31f96f1349d6`
- `AP-04-m320.png` `bda96d581de83cb76b5755c82b38c3bddbfcda6e286d152131e6353ce3f3cab1`
- `AP-05.png` `64836373768a2f08390c8767d27928206c8578b7d264ca4f241e5b0bf11f8fcf`
- `AP-05-m390.png` `bc564731b13164b7852bb043dc2118bc5a3834122f75125e132613d8415e95d0`
- `AP-05-m320.png` `12247dee1d967f27da0f7afa3c0576e2d6e27cdd83c57351814d9a1ea1fd15a3`
- `AP-05M.png` `e9804f5b74b62d2f82e8106af7a89bde0ce7b719a8fe306a0b75a594cb679fce`
- `AP-05M-m390.png` `4f8e07b028734038a545a0f55f57a41f9f0295ce90ce53fb87da876cdbcf2ca6`
- `AP-05M-m320.png` `c3cdd36df9f403f663d0c9585bc667bd5e8b5f0945718cbbd4423c5973686f68`
- `AP-06.png` `12c29228298004a74ea34c59210a515e8c9c262619631728e25b84d67453e4c0`
- `AP-06-m390.png` `0d378c4571c0c11e1e7a058b65abafa1029c80afdfa9ed196b4ebee6c69d3479`
- `AP-06-m320.png` `7de5da9378a8e7d8258b4ee7bfde200e7e9ddc419a404d1923d631043e35a4e8`
- `AP-07.png` `a3f70483ce06218216615a29104bda76ef8c83c0f5c1cf58370697c8492b57eb`
- `AP-07-m390.png` `4ee823884373dd389f41a83590548c364a9ee864085a3c989ea1df8e831e7594`
- `AP-07-m320.png` `b783ad7323debbf678ae6b706681b3e1c53f0fd077ac67252087fd382d605865`
- `AP-08C.png` `d8722e2bc425da784ea0eeed5abec72c1b0ccd37a5f6dc5f1edb02dc8cf040c3`
- `AP-08C-m390.png` `757d424e4d6b82e7c20c0e0245efe1813c25301cff25caf85066506a38f28ec4`
- `AP-08C-m320.png` `d414347089fba684db6d3811e90d95e389772dc3f4e34fbb355a21dca6a28711`
- `AP-08.png` `022d4c94e566d03ce84bd732da16e07213719afcca5c9d479d7ddfda23d4fc7c`
- `AP-08-m390.png` `2f14c0855120d856b85581a0a02df91e82b8d1014446ed1764d77fc5a14e8dc1`
- `AP-08-m320.png` `b31c01b443f48342a81d9df71eef1368ecd38aee2f1ff94f06d816d7aeb61bcd`
- `AP-09.png` `93e566bb2e328659e6ec8ef5344caeeaac5cdcd50cde339c79b27420ad41c9e5`
- `AP-09-m390.png` `4a54b11fa7b74ff55976d9aae3653e7258c31af849749b42564b9e571b576547`
- `AP-09-m320.png` `7d943b34cee2c859bb3a3ff3bfa1a6a7a262eff8190ff227bd913f63c9b3f239`
- `AP-10.png` `080b019bb7a46b8b81f77f8e3f08f515463bc82d5e1d41e209c005398b09f1de`
- `AP-10-m390.png` `7ebb2c36969229f1d7fece641aec6b7e9e61c23bd678e2ce3af5c111863d4dcf`
- `AP-10-m320.png` `83ac0b3abbfb73d6c423878c939301d66f08bb207f593ef8b7b452edaf299cd2`
- `AP-11.png` `66457229e4d21b1b0702c0eb5d4f03430f96ad7c09541e8aa7dfa7777ce12b83`
- `AP-11-m390.png` `07329b15954baefac28392f8ec83a65b646b196e0041b34a9c5b0fc08529eaf5`
- `AP-11-m320.png` `cdf9e2afd5646f9d4bf8ce505ef4ac94c6be58fb28e2e724cf86ab452cce9ce5`
- `AP-12.png` `959b8a68d6c7677ca28945d83b46ac9e522fb87f5320dc539f84bdff7f634544`
- `AP-12-m390.png` `00a7777bfbe58c090f49dd0d4c5fb2f1203eb16bcf9b9d54d5b7fa61924b8830`
- `AP-12-m320.png` `6d6ef47a32a1c3cf09c42e67918d0a3507fe75aa3d8dafe8e34adebea3d1f7d2`
- `AP-13.png` `badb7e7b5e3c5f970482ff8c460f7d59172f0ef060d410021637195cd4febf60`
- `AP-13-m390.png` `a5428e151af8786b1335b5436690b7851ed147e486daecaa52600feb4ebad545`
- `AP-13-m320.png` `f34486599aea72c52e09c5ee2986e38de325293596185147eeab019c450a682a`
- `AP-14.png` `e50b7efb1439b228d63d420efb0bfa3710ce31a075c2cf6057ad09269c7f6b2c`
- `AP-14-m390.png` `58e6ed7f41188d9e2cbd7f9a772bcbc7e1269c12fe995e55b98fe3225a878910`
- `AP-14-m320.png` `3a96c5d8aefae458462f1a2f4ef0d727dd11a51fbae7b07b3730859a6dd939fc`
- `AP-15.png` `998d3b530b09514037700c49c5b7d05f3c763d4d1bf29d1c5ec7fdff21e16550`
- `AP-15-m390.png` `e951761f9f825b9641de1d94f7aa6a5ca49de2717a2034b379019cfd70114a12`
- `AP-15-m320.png` `a8cdc85028f164b6d228ec74ff67295861b3563d4da2a814a7bf8ef93c6c966b`
- `PR-05.png` `c0bff3742416a242221f1289e2e03a89c48b16d4fc2480264da5b3e27b5c824f`
- `PR-05-m390.png` `09f3bdd4dfbf6df000637c7fd367b27c8e09438ead8519a19bbbfbd0a8ea5701`
- `PR-05-m320.png` `ddba47c7e8f87e77f17bc4fad4ebe8752b84ccad34378d66206dbde98ef15c5d`
- `PR-05A.png` `55dada8a87bfbe7344049366e3ca0e27a528264d355adb1197a830c881d7655e`
- `PR-05A-m390.png` `82c261ab42b4b6c556e4690ea4840d24f44b96fc77be1738cbddae7159f26951`
- `PR-05A-m320.png` `19ff1e308da7fce87ee586c9cd33cabd0e31361dae6f6572b1d2b6ef9e64ea24`
- `PR-05B.png` `b787068c02d444bf55fe353ca4758bb90b723e349428e989bae6f2f77e64a619`
- `PR-05B-m390.png` `c811bcb6ff803ca03bbf2c1edf23c7573dd7f5db0dbe5d4d791ec5e44993303e`
- `PR-05B-m320.png` `b9b2fbaaeffdbb87f91e243363b0807d4c13ae19cc522e1e91f87b197637026d`
- `SRI-01.png` `c18b16db92b61e3da7e78ed4f3140df4fa68ddf00c18ad1649e35bda0f6e0bb1`
- `SRI-01-m390.png` `555f7ba792d3775e27d5e249bce53604f55ff0f214da3dc464cbe4b279f21d7b`
- `SRI-01-m320.png` `bf7aa18b0a0d0ad564f7c12a96bbaeab913aef3bc2ab7748be04eb5e98328a3f`
- `SRI-01Q.png` `3763c21711e2887ac04b9fa6a96fcdfdf02768dfa06a58d05c54acb682470ae3`
- `SRI-01Q-m390.png` `425f0b3cd5945c0dc284468ef74a0874dd87d1faee2250a09dfefc3e14597914`
- `SRI-01Q-m320.png` `e8f354e43f4dcc8f65a2279b923cccf90fc7402468bf2f8c885039abc4a970f7`
- `SRI-02.png` `a3aabde796366b82ab15d8b3ceb2d40c47b9b668915f5b9d7e337928996ca68d`
- `SRI-02-m390.png` `7f21ef9a45389e5d899921aa1aaee448b269ffe2930f711220f108d09984a00d`
- `SRI-02-m320.png` `47a51abb4322c561ccaa382f8276f4139a0a0a864cae90237008a181626286ab`
- `SRI-02R.png` `87865c7092953bd9fb621536e8887e8d30fef255ae7509f8e81fbe42bae01021`
- `SRI-02R-m390.png` `f7cb473c92e7b22d820286dd77b7a89a2be35088d5ebb6428914788ca10d026f`
- `SRI-02R-m320.png` `eb68825c00b62fa02a5860f3ae295feb72a1b593f5d4d6709c0095f3cb1ff48f`
- `SRI-03.png` `6f5a50f51bfca0d286648d229c67e1dbc12a29d24d01d3cce2fbac3522b972bb`
- `SRI-03-m390.png` `5886d2c962c35cb824b0f51949151d97f488969b3eaa3e2ffddc7e54bc1c4e77`
- `SRI-03-m320.png` `71acab1bafa8b4bb236b10680c56209efbbcf6fdc12e8fb1da44d1684b5d76f3`
- `SRI-04.png` `a02124c7f160bc765dee02830ddb3188e5b05c29763c6d303eb9b17aed05b2fd`
- `SRI-04-m390.png` `f5a9eb0ffcdb929be0e16bfaa48e62775d83ffbb8fd42806d230b8cb9a75e44d`
- `SRI-04-m320.png` `063b63d35398a24b27fed054b7500102e4a8785a9d46c73336a2f2b406a7b656`
- `SRI-05A.png` `5fc87cd2ebd4e8ffc27aa471a8bc46ce919958f0962262c769b022de90409037`
- `SRI-05A-m390.png` `95f14b50ae4ea2349a58f5011df82675b391bd116ffb1a7dce7b96a4aa18e428`
- `SRI-05A-m320.png` `e4807ddbd532506688108997350d7e4b6c822fe6a63577a56257b60f58afd838`
- `SRI-05.png` `9f8ce15dec119055663e97337201fed33138ed743f45a589f527496baa9902fc`
- `SRI-05-m390.png` `b459b10262a6fa2feb514062175e136c09edbfa515436dee685d3eef63c2cfd4`
- `SRI-05-m320.png` `d3333f985942970af72f03bc2e3d6088950118b08847e5d094f82dc076054714`
- `SRI-06.png` `0b6584dd46f9205f3d5afef82a4e08b595c818c11fb669b8014dc3ae93a3dac3`
- `SRI-06-m390.png` `69bbabfe3a63999f5d4a1f7ca49fdee7e16cd92ad104916ea2e36e7e45e4d1a2`
- `SRI-06-m320.png` `cf40fcd6798a6dfb81e9323dc2e0f2a46987e16dc8eff875ad4a7b6c640e7ae9`
- `SRI-07.png` `b756542999db9a6be6e057292ea30d3e15959c0ffdf53876910002372d71a75f`
- `SRI-07-m390.png` `b748d698e56f9db14d18caf258abcaf3263b447e8dcdd66e6075a1494af75ddf`
- `SRI-07-m320.png` `f33d83ed90473afdc91c910cc74a06e32d4cc62b96fb3ec9c69de2429577d7bd`
- `SRI-08.png` `c01b68ea57d800bba37adc4cbfe433a4cd45ee3bbdd001f8bbb8400d3286ab4d`
- `SRI-08-m390.png` `487d7ea202d69a3060872df27acdf8bf54bef17241909bec37cc7675b544aa67`
- `SRI-08-m320.png` `396c45483ae6f90f7078b204bc61492ff6b7dedddcf849b78b48300247f70cb0`
- `SRI-09.png` `3c2f3a8288e55c4482601f9b8319075069e7f8a283f74cc4afa815492003c02d`
- `SRI-09-m390.png` `ea8f75d7bbbfb7863bf2bc8f4ec735e1931789faf46cdf58e17d93e5af04718c`
- `SRI-09-m320.png` `5477a1ec32299dcc1df1b41f0ff059356eaa057ff0cff47690a1039ebfa4b7d6`
- `SRI-10.png` `0d1cc34a091bb2ab2c3dc5e7e93a53d54bb0afad4b45ccb7baf468715b49e456`
- `SRI-10-m390.png` `23cfa1aa9b8f6d994e2f50faaa49387256b940600a2d7b1d15fd0ca2806ccb72`
- `SRI-10-m320.png` `f5ddf1fd8978a3921acbb562799e0c9eca4fb0a92bcadd394579be523d65e51f`
- `SRI-11.png` `0997ed56e8e00187cf803a3efc9c47e87ac1662cbbcb41f3314d4bb4dcaa3f0f`
- `SRI-11-m390.png` `0f462cc444a50d4c6fb43f45f25f9685214251c8cb1955825645268a822ce1ee`
- `SRI-11-m320.png` `431436f665e1915b10395b26b8ba6e94b4e8a1e61c5f62b5cc6ad7a99054219d`

## Board-level comparison

See `visual-evidence/freepi2/batch2/BOARD_COMPARISON.md` and `.json`. The reference is the approved Premium V3 Screen Review PDF (sha256 `1feb7a4984bd841845194f9c733ed7ab11a121a53c48cb2b8ee3f4f9e5046fb7`); cropped panels live in the git-ignored `refs/` folder and in the private handoff package.

Known differences: SRI-01 dark hero (needs a shared `BoardKit`/`v3` dark hero variant); dependency notices on unmounted contracts; read-driven values differ from the illustrative reference figures where the mounted contract cannot supply them; AP-06 is now on `/dashboard/upload/batch?ids=...&name=B-001` (legacy telemetry console remains at `?view=telemetry`; diagnostics route unchanged).

## Focused regression receipts (this pass)

- `npm test` — 647/647 pass.
- `npx tsc --noEmit` — clean.
- `npx eslint` on changed files — 0 errors (3 pre-existing warnings in ap-processing page).
- `npm run build` — exit 0, BUILD_ID `kVeBCw5lPzo38pmKB0r2R`.
- Previously reported focused cohorts re-run against the production build: `reconciliation-inbox` 3/3, `shell-resilience` 3/3, `supplier-credits-mobile` 9/9, `procurement-mobile-composition` 47/47, `mobile-shell` 12/12, `sri-boards` 6/6 — all pass after the SRI-03 arithmetic correction.
- Known unaligned legacy e2e cohorts (pre-existing after the approved AP board replacements, not caused by this pass): `hermes-capture.spec.ts` (10), `ap-action-permissions.spec.ts` (4), `approvals-authority.spec.ts` (3). They target the replaced queue/workbench surfaces and need selector/scenario alignment by FreePi 1 / the next pass.
