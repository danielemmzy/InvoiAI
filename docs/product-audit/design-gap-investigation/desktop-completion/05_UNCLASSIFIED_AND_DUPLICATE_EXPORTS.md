# Unclassified and duplicate Stitch exports

## Reconciled counts

The export root inspected read-only was `C:\Users\SAMSUNG\Documents\invoiai\docs\design\stitch\invoiai-enterprise-work-queue\`. Enumeration found **92 top-level folders**: **89 folders with `code.html`**, **two screenshot-only folders**, and **one design-system note folder**. The API audit names **86 canonical coded screen concepts**. Comparing full `code.html` contents found **86 unique coded HTML artifacts**: 3 folders are byte-identical duplicate exports. Thus “89 coded folders” and “86 canonical designs” are both accurate under different counting rules.

## Exact duplicate folders

| Extra folder | Canonical folder | Evidence | Classification |
|---|---|---|---|
| `suppliers_add_supplier_master_modal` | `suppliers_directory_add_supplier_master_modal` | `code.html` bytes identical | Duplicate export; preserve both source folders |
| `suppliers_blocked_compliance_held_profile` | `suppliers_directory_blocked_compliance_held_vendor_profile_drawer` | `code.html` bytes identical; screenshot capture/viewport differs | Duplicate HTML with alternate capture, not an independent design |
| `purchase_orders_receipts_evidence` | `purchase_orders_goods_receipts_register_grns` | `code.html` bytes identical | Duplicate export; preserve both source folders |

## Historical slug aliases

The 86-name audit uses seven older slugs; current folder names are retained here and in the canonical inventory. These are aliases, not additional screens.

| Historical audit slug | Current export folder |
|---|---|
| `ap_rules_settings_matching_variance_tolerances` | `purchase_orders_matching_variance_rules` |
| `invoice_intake_duplicate_conflict_resolution_drawer` | `invoice_intake_duplicate_conflict_resolution` |
| `invoice_intake_forwarding_security_settings_modal` | `invoice_intake_forwarding_security_settings` |
| `invoice_intake_quarantine_ingestion_exceptions_log` | `invoice_upload_intake_hub_quarantine_log` |
| `invoice_intake_rotate_email_address_confirmation` | `invoice_intake_rotate_email_confirmation` |
| `invoice_intake_strict_domain_allowlist_spf_security` | `invoice_intake_strict_domain_allowlist_spf` |
| `suppliers_directory_statement_reconciliation_ledger_matching` | `suppliers_statement_reconciliation_ledger_matching` |

## Non-coded folders and architecture artifacts

| Exact item | Observed contents | Classification |
|---|---|---|
| `screenshot_273.png` folder | `screen.png`; screenshot shows InvoiAI login in a browser | Standalone browser capture, not an additional Stitch-coded design |
| `screenshot_274.png` folder | `screen.png`; screenshot shows InvoiAI signup in a browser | Standalone browser capture, not an additional Stitch-coded design |
| `invoiai_ap_operational_system` | `DESIGN.md` | Design-system documentation (tokens/components), not a screen or architecture diagram |
| `invoiai_ap_operational_system_route_map_walkthrough_guide`, `invoiai_route_map_*` | HTML and screenshots | Route-map/architecture reference artifacts, not customer workflow routes; excluded from product-screen canonical count |
| `project_export_all_screens/` | Full export bundle | Container/export bundle, not another design |

## Visual inspection method and limit

All top-level coded screen screenshots and standalone captures were reviewed in six contact sheets; selected duplicate pairs and the two standalone captures were opened in detail. HTML headings and the source audit were used to classify content. Contact sheets establish broad desktop composition, not pixel-level inspection of every control. This is why states are marked partial unless the export visibly represents that state and supports the relevant workflow. No export was renamed, changed, or removed.
