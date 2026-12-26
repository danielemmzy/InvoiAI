"use client";
/**
 * Executable component reference — /dashboard/design
 *
 * Every approved canonical primitive, in every supported state, rendered by the
 * real components. This page is the contract's proof: if a primitive is
 * documented in `contracts/canonical-component-contract-v3.md` it appears here,
 * and it appears here only through `@/components/v3` — never a local copy.
 *
 * It mounts no shell of its own: `app/dashboard/layout.tsx` supplies the
 * canonical rail, header, workspace context and mobile chrome.
 */
import { useState } from "react";
import Link from "next/link";
import {
  PageHeader,
  Button,
  ButtonLink,
  StatusBadge,
  SummaryCard,
  DataTable,
  SearchField,
  Tabs,
  Pagination,
  IconButton,
  SectionHeader,
  TextField,
  TextAreaField,
  SelectField,
  Dialog,
  Drawer,
  EmptyState,
  LoadingState,
  ErrorState,
  PermissionDeniedState,
  UnavailableDataState,
  Skeleton,
  TableSkeleton,
  type Column,
} from "@/components/v3";
import { SECTIONS } from "./sections";

type BoardRow = { id: string; invoice: string; supplier: string; amount: string; status: string };

const ROWS: BoardRow[] = [
  { id: "1", invoice: "INV-1001", supplier: "Atlas Electronics", amount: "£12,000", status: "Needs review" },
  { id: "2", invoice: "INV-1002", supplier: "Meridian Supplies", amount: "£850", status: "Processing" },
  { id: "3", invoice: "INV-1003", supplier: "Nova Retail", amount: "£4,200", status: "Approved" },
];

const COLUMNS: Column<BoardRow>[] = [
  { key: "invoice", label: "Invoice", cellClassName: "v3-table-cell-strong", render: (r) => r.invoice },
  { key: "supplier", label: "Supplier", render: (r) => r.supplier },
  { key: "amount", label: "Amount", render: (r) => r.amount },
  { key: "status", label: "Status", render: (r) => <StatusBadge tone={toneFor(r.status)}>{r.status}</StatusBadge> },
  {
    key: "open",
    label: "",
    align: "end",
    render: () => (
      <ButtonLink href="/dashboard/work-queue" variant="ghost" size="sm">
        Open
      </ButtonLink>
    ),
  },
];

function toneFor(status: string) {
  if (status === "Approved") return "success" as const;
  if (status === "Processing") return "violet" as const;
  return "info" as const;
}

export default function ComponentReferencePage() {
  const [tab, setTab] = useState("Invoices");
  const [query, setQuery] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [page, setPage] = useState(1);

  return (
    <>
      <PageHeader
        title="Component reference"
        subtitle="Every approved canonical primitive and its supported states."
        actions={
          <ButtonLink href="/dashboard" variant="secondary" icon="arrow_back">
            Back to Overview
          </ButtonLink>
        }
      />

      <nav className="v3-ref-index" aria-label="Reference sections">
        {SECTIONS.map((s) => (
          <a key={s.id} href={`#${s.id}`} className="v3-ref-index-link">
            {s.label}
          </a>
        ))}
      </nav>

      <section id="tokens" className="v3-ref-section">
        <SectionHeader title="Tokens" />
        <div className="v3-ref-grid">
          {[
            ["--v3-bg-page", "page background"],
            ["--v3-bg-surface", "cards, tables, header"],
            ["--v3-bg-table-head", "table header band"],
            ["--v3-bg-selected", "selected tab, pill, icon tile"],
            ["--v3-bg-field", "inputs, search field"],
            ["--v3-rail", "rail surface"],
            ["--v3-primary", "primary action"],
            ["--v3-border", "hairlines"],
          ].map(([token, use]) => (
            <div key={token} className="v3-ref-token">
              <span className="v3-ref-swatch" style={{ background: `var(${token})` }} aria-hidden="true" />
              <code>{token}</code>
              <span className="v3-ref-note">{use}</span>
            </div>
          ))}
        </div>
      </section>

      <section id="page-header" className="v3-ref-section">
        <SectionHeader title="PageHeader" />
        <div className="v3-ref-demo">
          <PageHeader title="Work Queue · Invoices" subtitle="Review invoices and track their approval progress." />
        </div>
        <p className="v3-ref-note">Title 30/38 · subtitle 16/24 · the route&apos;s single h1.</p>
      </section>

      <section id="buttons" className="v3-ref-section">
        <SectionHeader title="Button" />
        <div className="v3-ref-row">
          <Button variant="primary">Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
        </div>
        <div className="v3-ref-row">
          <Button size="sm">Small</Button>
          <Button size="md">Medium</Button>
          <Button size="lg">Large</Button>
          <Button icon="add">With icon</Button>
          <Button busy>Busy</Button>
          <Button disabled>Disabled</Button>
        </div>
      </section>

      <section id="status-badge" className="v3-ref-section">
        <SectionHeader title="StatusBadge" />
        <div className="v3-ref-row">
          <StatusBadge tone="neutral">Draft</StatusBadge>
          <StatusBadge tone="info">Needs review</StatusBadge>
          <StatusBadge tone="success">Approved</StatusBadge>
          <StatusBadge tone="warning">Awaiting approval</StatusBadge>
          <StatusBadge tone="error">Exception</StatusBadge>
          <StatusBadge tone="violet">Processing</StatusBadge>
        </div>
      </section>

      <section id="summary-card" className="v3-ref-section">
        <SectionHeader title="SummaryCard" />
        <div className="v3-summary-grid">
          <SummaryCard label="Review required" value="12 / £14,250" tone="info" icon="description" href="/dashboard/work-queue" />
          <SummaryCard label="Exceptions" value="4 / £2,450" tone="error" icon="warning" href="/dashboard/ap/exceptions" />
          <SummaryCard label="Awaiting approval" value="8 / £18,450" tone="warning" icon="schedule" href="/dashboard/approvals" />
        </div>
        <div className="v3-summary-grid">
          <SummaryCard label="Active" value="42" tone="success" icon="verified" />
          <SummaryCard label="Processing" value="7" tone="violet" icon="autorenew" />
          <SummaryCard label="Open AP balance" unavailable icon="account_balance" note="Value could not be read" />
        </div>
        <p className="v3-ref-note">An unreadable figure renders “—” and never a zero.</p>
      </section>

      <section id="data-table" className="v3-ref-section">
        <SectionHeader title="DataTable" />
        <DataTable columns={COLUMNS} rows={ROWS} rowKey={(r) => r.id} caption="Reference invoices" />
        <p className="v3-ref-note">Empty collection renders the caller&apos;s state, never a placeholder row.</p>
        <DataTable
          columns={COLUMNS}
          rows={[] as BoardRow[]}
          rowKey={(r) => r.id}
          caption="Empty reference invoices"
          emptyState={<EmptyState title="No invoices yet" body="Upload an invoice to start a work queue." />}
        />
      </section>

      <section id="controls" className="v3-ref-section">
        <SectionHeader title="Controls" />
        <Tabs
          label="Reference tabs"
          items={["Invoices", "Exceptions", "Approvals"].map((label) => ({
            label,
            active: tab === label,
            onClick: () => setTab(label),
          }))}
        />
        <div className="v3-ref-row">
          <SearchField
            label="Search"
            value={query}
            onChange={setQuery}
            placeholder="Invoice no., supplier"
            onSubmit={() => undefined}
          />
          <IconButton icon="notifications" label="Alerts" />
          <IconButton icon="search" label="Search" quiet />
        </div>
        <Pagination
          page={page}
          pageCount={3}
          onPrevious={() => setPage((p) => Math.max(1, p - 1))}
          onNext={() => setPage((p) => Math.min(3, p + 1))}
        />
      </section>

      <section id="fields" className="v3-ref-section">
        <SectionHeader title="Fields" />
        <div className="v3-ref-grid">
          <TextField label="Supplier" defaultValue="Atlas Electronics" />
          <TextField label="Invoice number" hint="As printed on the document." />
          <TextField label="Amount" error="Enter an amount greater than zero." defaultValue="" />
          <SelectField
            label="Currency"
            defaultValue="GBP"
            options={[
              { value: "GBP", label: "GBP (£)" },
              { value: "USD", label: "USD ($)" },
              { value: "EUR", label: "EUR (€)" },
            ]}
          />
          <TextAreaField label="Review note" hint="Visible to the approver." />
        </div>
      </section>

      <section id="overlays" className="v3-ref-section">
        <SectionHeader title="Overlays" />
        <div className="v3-ref-row">
          <Button variant="secondary" onClick={() => setDialogOpen(true)}>
            Open dialog
          </Button>
          <Button variant="secondary" onClick={() => setDrawerOpen(true)}>
            Open drawer
          </Button>
        </div>
        <Dialog
          open={dialogOpen}
          title="Confirm approval"
          onClose={() => setDialogOpen(false)}
          footer={<Button onClick={() => setDialogOpen(false)}>Approve invoice</Button>}
        >
          <p>This decision is recorded against the invoice and cannot be undone here.</p>
        </Dialog>
        <Drawer open={drawerOpen} title="Supplier detail" onClose={() => setDrawerOpen(false)}>
          <p>Drawer contents.</p>
        </Drawer>
      </section>

      <section id="states" className="v3-ref-section">
        <SectionHeader title="States" />
        <p className="v3-ref-note">Five distinct surfaces — a screen renders the state it actually observed.</p>
        <div className="v3-ref-grid">
          <EmptyState title="No invoices yet" body="Upload an invoice to start a work queue." />
          <LoadingState title="Loading invoices" body="Reading the current work queue." />
          <ErrorState title="Work queue could not be loaded" body="Try again in a moment." />
          <PermissionDeniedState body="Your role cannot read this queue." />
          <UnavailableDataState title="Totals unavailable" body="The amount could not be read for this period." />
          <div>
            <Skeleton height={16} width="60%" />
            <Skeleton height={52} radius={10} />
            <TableSkeleton rows={3} label="Loading reference rows" />
          </div>
        </div>
      </section>

      <section id="shell" className="v3-ref-section">
        <SectionHeader title="Shell" />
        <p className="v3-ref-note">
          This page is inside the canonical shell. Rail 248px · header 68px · content gutter 32 / 36 ·
          one open group · <Link href="/dashboard">Overview</Link> is the same shell family.
        </p>
      </section>
    </>
  );
}
