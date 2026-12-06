# Stitch reference matrix

**Source:** `docs/design/stitch/invoiai-enterprise-work-queue/` in the protected original checkout, inspected read-only because the isolated worktree does not contain the Stitch export directory. Exact top-level folder names are export slugs. `API_SCREEN_AUDIT.md` classifies 86 coded screens plus two standalone PNGs; a fresh top-level enumeration found 89 folders containing `code.html` and three folders without it, including alternate/duplicate supplier and intake exports. This count mismatch is unresolved and should be reconciled before treating “86” as the complete canonical set. The full export is also present in `project_export_all_screens/`.

No dedicated mobile Stitch reference was verified. Portrait dimensions alone do not make an export a phone design: e.g., the invoice-detail export still shows the desktop application shell and multi-column work area. Existing responsive frontend adaptations are **provisional developer-created**, not approved. No tablet designs are requested.

| Workflow / implementation surface | Exact desktop Stitch folders (under the export root) | Desktop | Mobile | Current implementation status |
|---|---|---:|---:|---|
| Work Queue invoices, exceptions, approvals, history, claim | `work_queue_invoices`; `work_queue_exceptions`; `work_queue_approvals`; `work_queue_approvals_zero_state_history`; `work_queue_approvals_history_modal`; `work_queue_approvals_overdue_escalation_queue`; `work_queue_claim_group_approval_modal` | Yes | Missing | Routes exist; Work Queue has current implementation; mobile is provisional |
| Invoice detail, coding, approval, reject, delegation, waiver, synced state | `invoice_detail_ap_processing`; `_simplified`; `_line_items_gl_coding_distribution`; `_waive_match_exception_modal`; `_tier_2_approval_audit_trail`; `_rejection_vendor_dispute_workflow`; `_reassign_delegation_drawer`; `_approved_erp_synchronized` | Yes | Missing | Document/AP processing routes exist; workflow completeness/API limits noted in gap analysis |
| Upload, OCR, duplicate, manual extraction, quarantine/security | `invoice_upload_intake_hub`; `invoice_intake_active_batch_upload_ocr_ingestion`; `_active_batch_upload_ocr_ingestion_drawer`; `_duplicate_conflict_resolution`; `_batch_ingestion_ocr_extraction_failure_parser_exception`; `_manual_key_from_image_extraction_workbench_1`; `_manual_key_from_image_extraction_workbench_2`; `_ocr_preprocessing_de_skew_repair_modal`; `_forwarding_security_settings`; `_add_whitelisted_domain_modal`; `_strict_domain_allowlist_spf`; `_rotate_email_confirmation`; `_quarantine_ingestion_exceptions_log`; `_upload_intake_hub_quarantine_log`; `_ingestion_quarantine_dead_letter_queue_dlq`; `_ingestion_rate_limit_worker_congestion_drawer`; `_batch_ingestion_paused_worker_snapshot_drawer`; `_completed_batch_ingestion_summary_hand_off_drawer` | Yes | Missing | Upload/document routes exist; worker/security management mostly unsupported by APIs |
| Suppliers and statement | `suppliers_directory`; `suppliers_directory_add_supplier_master_modal`; `suppliers_add_supplier_master_modal` (alternate); `suppliers_directory_blocked_compliance_held_vendor_profile_drawer`; `suppliers_blocked_compliance_held_profile` (alternate); `suppliers_statement_reconciliation_ledger_matching` | Yes | Missing | Directory/detail routes exist; reconciliation API absent. Dedicated vendor-credit apply/cancel dialog designs are not in the export set; current dialogs are provisional engineering UI. |
| Vendor credit apply/cancel dialogs | No exact Stitch export; related desktop patterns only: `suppliers_directory_add_supplier_master_modal`, `suppliers_directory_blocked_compliance_held_vendor_profile_drawer` | Missing | Missing | `/dashboard/vendors/[vendorId]` has provisional accessible dialogs using real APIs; needs a dedicated visual design before approval. |
| Purchase orders, receipts, matching | `purchase_orders_goods_receipts_register_grns`; `purchase_orders_record_goods_receipt_modal`; `purchase_orders_receipts_evidence`; `_1`; `_2`; `purchase_orders_matching_variance_rules`; `_tolerances` | Yes | Missing | PO list/detail and matching surfaces exist; receipt CRUD/CSV and tolerance support incomplete |
| Integrations and sync | `accounting_integrations_connect_provider_modal`; `_erp_sync_hub`; `_sync_error_bill_recovery`; `_sync_in_progress_live_logs` | Yes | Missing | Integration settings exist; sync history/retry contract is incomplete |
| Payment instructions/status | `payment_instructions_generated_batches_management`; `_manual_status_handoff`; `_record_banking_status_handoff`; `_import_remittance_csv_modal`; `_sepa_xml_export_batch_modal`; `_sepa_xml_compiling_in_progress`; `_sepa_batch_sanctions_exception`; `_banking_exceptions_blocked_beneficiaries` | Yes | Missing | Payment page exists; only allowed preparation/customer-reported status; SEPA/execution not supported |
| AP aging, insights, rules | `ap_reports_aging_insights`; `_delinquency_risk_overdue_stratification_deep_dive`; `_empty_filtered_zero_state_recovery`; `_export_aging_report_audit_snapshot`; `ap_rules_limits_settings`; `ap_rules_settings_edit_tier_threshold_modal`; `ap_rules_settings_matching_variance_tolerances`; `ap_rules_settings_test_gl_rule_simulator_drawer` | Yes | Missing | Aging/insights/settings routes exist; snapshots, delinquency risk, tolerance API, simulator absent |
| Chart of accounts | `chart_of_accounts_catalog_gl_settings`; `_add_manual_override_modal`; `_erp_sync_conflict_resolution_modal`; `_unresolved_coding_flags_drawer` | Yes | Missing | COA route exists; conflict feed/simulator not established |
| Authentication and onboarding | `enterprise_authentication`; `_mfa_verification`; `_mfa_invalid_code_error`; `_mfa_expired_retry`; `_mfa_locked_rate_limited`; `_mfa_hardware_security_key_fido2`; `_workspace_onboarding`; `invoiai_standard_login_split_brand_view`; `_enterprise_sso_gateway`; `_invalid_credentials_error`; `_forgot_password_request`; `invoiai_standard_sign_up_split_brand_view` | Yes | Missing | Auth/onboarding routes exist; FIDO2 and generic enterprise SSO unsupported |
| Team, approval configuration, workspace | `team_approval_groups_settings`; `team_settings_approval_pools_tier_authority`; `team_settings_invite_member_sod_guardrails_modal`; `team_settings_out_of_office_delegation_drawer`; `workspace_subsidiary_switcher` | Yes | Missing | Settings/workspace routes exist; no direct approval-step reassignment |
| Architecture diagrams | `invoiai_ap_operational_system_route_map_walkthrough_guide`; `invoiai_route_map_compact_graph_architecture_view`; `invoiai_route_map_node_inspection_api_telemetry_drawer`; `invoiai_route_map_reconciliation_sub_journey_filtered_view` | Yes | N/A | Reference/architecture artifacts, not product routes |
| Unclassified standalone references | `screenshot_273.png`; `screenshot_274.png`; `invoiai_ap_operational_system` (no top-level `code.html` on enumeration) | Image review needed | Unknown | Do not map to customer route until contents are inspected and canonical status established |

## Export discrepancies and design status

- `API_SCREEN_AUDIT.md` says 86 coded exports and 2 standalone screenshots; current top-level folder enumeration found 89 `code.html` files and 3 non-coded folders. Supplier add/blocked variants and intake quarantine appear as additional/alternate slugs. Canonical/duplicate status needs reconciliation; do not generate replacement designs.
- Audit states these are HTML prototypes without API calls. A reference is not evidence that its actions, data, or backend capability exists.
- Existing desktop screens remain locked. No existing export should be regenerated to fill a mobile gap.
- Mobile design inventory is missing across all workflow families; dedicated phone Stitch designs are required before any mobile redesign/adaptation can be approved.

## Exact top-level export paths

The following table records every top-level folder exactly as enumerated; folders with a `code.html` file are coded exports, not necessarily distinct product screens. The audit’s 86-screen grouping and this folder list differ as noted above.

| Exact export folder | Coded export | Dedicated mobile reference |
|---|---|---|
| `docs/design/stitch/invoiai-enterprise-work-queue/accounting_integrations_connect_provider_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/accounting_integrations_erp_sync_hub` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/accounting_integrations_sync_error_bill_recovery` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/accounting_integrations_sync_in_progress_live_logs` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/ap_reports_aging_insights` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/ap_reports_delinquency_risk_overdue_stratification_deep_dive` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/ap_reports_empty_filtered_zero_state_recovery` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/ap_reports_export_aging_report_audit_snapshot` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/ap_rules_limits_settings` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/ap_rules_settings_edit_tier_threshold_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/ap_rules_settings_test_gl_rule_simulator_drawer` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/chart_of_accounts_add_manual_override_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/chart_of_accounts_catalog_gl_settings` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/chart_of_accounts_erp_sync_conflict_resolution_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/chart_of_accounts_unresolved_coding_flags_drawer` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/enterprise_authentication` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/enterprise_authentication_mfa_expired_retry` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/enterprise_authentication_mfa_hardware_security_key_fido2` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/enterprise_authentication_mfa_invalid_code_error` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/enterprise_authentication_mfa_locked_rate_limited` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/enterprise_authentication_mfa_verification` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/enterprise_authentication_workspace_onboarding` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoiai_ap_operational_system` | No (no top-level code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoiai_ap_operational_system_route_map_walkthrough_guide` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoiai_route_map_compact_graph_architecture_view` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoiai_route_map_node_inspection_api_telemetry_drawer` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoiai_route_map_reconciliation_sub_journey_filtered_view` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoiai_standard_login_enterprise_sso_gateway` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoiai_standard_login_forgot_password_request` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoiai_standard_login_invalid_credentials_error` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoiai_standard_login_split_brand_view` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoiai_standard_sign_up_split_brand_view` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_detail_ap_processing` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_detail_ap_processing_simplified` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_detail_approved_erp_synchronized` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_detail_line_items_gl_coding_distribution` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_detail_reassign_delegation_drawer` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_detail_rejection_vendor_dispute_workflow` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_detail_tier_2_approval_audit_trail` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_detail_waive_match_exception_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_active_batch_upload_ocr_ingestion` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_active_batch_upload_ocr_ingestion_drawer` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_add_whitelisted_domain_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_batch_ingestion_ocr_extraction_failure_parser_exception` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_batch_ingestion_paused_worker_snapshot_drawer` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_completed_batch_ingestion_summary_hand_off_drawer` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_duplicate_conflict_resolution` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_forwarding_security_settings` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_ingestion_quarantine_dead_letter_queue_dlq` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_ingestion_rate_limit_worker_congestion_drawer` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_manual_key_from_image_extraction_workbench_1` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_manual_key_from_image_extraction_workbench_2` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_ocr_preprocessing_de_skew_repair_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_rotate_email_confirmation` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_intake_strict_domain_allowlist_spf` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_upload_intake_hub` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/invoice_upload_intake_hub_quarantine_log` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/payment_instructions_banking_exceptions_blocked_beneficiaries` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/payment_instructions_generated_batches_management` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/payment_instructions_import_remittance_csv_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/payment_instructions_manual_status_handoff` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/payment_instructions_record_banking_status_handoff` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/payment_instructions_sepa_batch_sanctions_exception` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/payment_instructions_sepa_xml_compiling_in_progress` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/payment_instructions_sepa_xml_export_batch_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/purchase_orders_goods_receipts_register_grns` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/purchase_orders_matching_variance_rules` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/purchase_orders_matching_variance_rules_tolerances` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/purchase_orders_receipts_evidence` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/purchase_orders_receipts_evidence_1` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/purchase_orders_receipts_evidence_2` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/purchase_orders_record_goods_receipt_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/screenshot_273.png` | No (no top-level code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/screenshot_274.png` | No (no top-level code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/suppliers_add_supplier_master_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/suppliers_blocked_compliance_held_profile` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/suppliers_directory` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/suppliers_directory_add_supplier_master_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/suppliers_directory_blocked_compliance_held_vendor_profile_drawer` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/suppliers_statement_reconciliation_ledger_matching` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/team_approval_groups_settings` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/team_settings_approval_pools_tier_authority` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/team_settings_invite_member_sod_guardrails_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/team_settings_out_of_office_delegation_drawer` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/work_queue_approvals` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/work_queue_approvals_history_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/work_queue_approvals_overdue_escalation_queue` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/work_queue_approvals_zero_state_history` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/work_queue_claim_group_approval_modal` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/work_queue_exceptions` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/work_queue_invoices` | Yes (code.html) | No dedicated mobile reference verified |
| `docs/design/stitch/invoiai-enterprise-work-queue/workspace_subsidiary_switcher` | Yes (code.html) | No dedicated mobile reference verified |
