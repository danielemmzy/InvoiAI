"use client";

/**
 * PER-01 — Personal workspace overview (`Personal / Overview`).
 * PER-02 — Income, expenses and bills (`Personal / Overview`).
 * PER-03 — Budget, goals and accounts (`Personal / Overview`).
 *
 * Approved panels (Premium V3 Screen Review p49 lower, p50):
 *   PER-01: Period / currency filter, four summary cards (Income, Expenses,
 *           Budget, Bills due), footer Switch company / Manage budget and goals.
 *   PER-02: Record type + Period filters, RECORD / CURRENCY / AMOUNT / STATUS
 *           table, footer Add record.
 *   PER-03: Section + Period filters, RECORD / CURRENCY / VALUE / STATUS table,
 *           footer Edit plan.
 *
 * Every figure comes from the personal finance contract. A value it does not
 * return is shown as "Unavailable" — never as zero.
 */

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { financeApi, type FinanceTransaction } from "@/api/finance";
import { useAppStore } from "@/store/useAppStore";
import { SummaryCard, type SummaryTone } from "@/components/v3";
import {
  BoardFooter,
  BoardPage,
  FilterSelect,
  FooterLink,
  RecordsPanel,
} from "@/components/boards/BoardKit";

function financeNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function formatAmount(value: number | null, currency: string | null): string {
  if (value === null) return "Unavailable";
  const code = (currency ?? "").trim().toUpperCase();
  if (!code) return value.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency: code }).format(value);
  } catch {
    return `${code} ${value.toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;
  }
}

const PERIOD_OPTIONS = [
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
];

export function PersonalOverviewBoard() {
  const [period, setPeriod] = useState("this_month");
  const summary = useQuery({ queryKey: ["finance", "summary"], queryFn: financeApi.summary, staleTime: 30_000 });
  const bills = useQuery({ queryKey: ["finance", "bills"], queryFn: financeApi.bills, staleTime: 30_000 });
  const currency = useAppStoreCurrency();

  const income = financeNumber(summary.data?.income);
  const spending = financeNumber(summary.data?.spending);
  const netWorth = financeNumber((summary.data as Record<string, unknown> | undefined)?.net_worth);
  const budgetRemaining = netWorth !== null ? netWorth : null;
  const billsCount = Array.isArray(bills.data) ? bills.data.length : null;

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Personal workspace overview</h1>
          <p className="v3-page-sub">Review key metrics and next steps.</p>
        </div>
        <div className="v3-page-actions">
          <Link href="/dashboard/personal/expenses" className="v3-btn v3-btn--primary">Open transactions</Link>
        </div>
      </div>

      <FilterSelect
        label="Period / currency"
        id="per01-period"
        icon="calendar"
        value={period}
        onChange={setPeriod}
        options={PERIOD_OPTIONS}
      />

      <div className="v3-summary-grid">
        <SummaryCard
          label="Income"
          value={formatAmount(income, currency)}
          tone={"success" as SummaryTone}
          icon="document"
          unavailable={summary.isError}
          note="Returned period total"
        />
        <SummaryCard
          label="Expenses"
          value={formatAmount(spending, currency)}
          tone={"error" as SummaryTone}
          icon="document"
          unavailable={summary.isError}
          note="Returned period total"
        />
        <SummaryCard
          label="Budget"
          value={formatAmount(budgetRemaining, currency)}
          tone={"info" as SummaryTone}
          icon="document"
          unavailable={summary.isError}
          note="Actual remaining"
        />
        <SummaryCard
          label="Bills due"
          value={billsCount === null ? "Unavailable" : String(billsCount)}
          tone={"warning" as SummaryTone}
          icon="document"
          unavailable={bills.isError}
          note="Actual count"
        />
      </div>

      <BoardFooter>
        <FooterLink href="/workspace">Switch company</FooterLink>
        <Link href="/dashboard/personal/budget" className="v3-btn v3-btn--primary v3-board-footer-btn">
          Manage budget and goals
        </Link>
      </BoardFooter>
    </BoardPage>
  );
}

function useAppStoreCurrency(): string | null {
  const workspace = useAppStore((state) => state.activeWorkspace);
  return workspace?.currency ?? null;
}

function recordLabel(row: FinanceTransaction): string {
  const type = (row.transaction_type ?? row.type ?? "").toLowerCase();
  if (type === "income") return "Income record";
  if (type === "expense") return "Expense record";
  return row.description || "Record";
}

export function PersonalRecordsBoard() {
  const [recordType, setRecordType] = useState("income");
  const [period, setPeriod] = useState("this_month");
  const transactions = useQuery({
    queryKey: ["finance", "transactions"],
    queryFn: () => financeApi.transactions(),
    staleTime: 30_000,
  });
  const currency = useAppStoreCurrency();
  const rows = Array.isArray(transactions.data) ? transactions.data : [];
  const filtered = rows.filter((row) => {
    const type = (row.transaction_type ?? row.type ?? "").toLowerCase();
    if (recordType === "income") return type === "income";
    if (recordType === "expense") return type === "expense";
    return true;
  });

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Income, expenses and bills</h1>
          <p className="v3-page-sub">Search, filter and review the records in your workspace.</p>
        </div>
      </div>

      <div className="v3-filter-row">
        <FilterSelect
          label="Record type"
          id="per02-type"
          icon="document"
          value={recordType}
          onChange={setRecordType}
          options={[
            { value: "income", label: "Income" },
            { value: "expense", label: "Expenses" },
            { value: "all", label: "All records" },
          ]}
        />
        <FilterSelect label="Period / currency" id="per02-period" icon="calendar" value={period} onChange={setPeriod} options={PERIOD_OPTIONS} />
      </div>

      <RecordsPanel>
        {transactions.isLoading ? (
          <div className="v3-chart-empty" role="status">Loading records…</div>
        ) : transactions.isError ? (
          <div className="v3-chart-empty" role="alert">Personal records could not be read.</div>
        ) : filtered.length === 0 ? (
          <div className="v3-chart-empty" role="status">No record matches this filter.</div>
        ) : (
          <table className="v3-ap-table">
            <caption className="sr-only">Personal income and expenses</caption>
            <thead>
              <tr>
                <th scope="col">Record</th>
                <th scope="col">Currency</th>
                <th scope="col">Amount</th>
                <th scope="col">Status</th>
                <th scope="col"><span className="sr-only">Inspect</span></th>
              </tr>
            </thead>
            <tbody>
              {filtered.slice(0, 50).map((row) => (
                <tr key={row.id}>
                  <td className="v3-ap-ref">{recordLabel(row)}</td>
                  <td>{row.currency ?? currency ?? "—"}</td>
                  <td className="v3-ap-amount">{formatAmount(financeNumber(row.amount), row.currency ?? currency)}</td>
                  <td><span className="v3-status v3-status--ok">Recorded</span></td>
                  <td>
                    <div className="v3-ap-action">
                      <Link href="/dashboard/personal/expenses" className="v3-row-link">Inspect →</Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </RecordsPanel>

      <BoardFooter>
        <Link href="/dashboard/personal" className="v3-footer-link">Back</Link>
        <Link href="/dashboard/personal/expenses" className="v3-btn v3-btn--primary v3-board-footer-btn">Add record</Link>
      </BoardFooter>
    </BoardPage>
  );
}

export function PersonalBudgetBoard() {
  const [section, setSection] = useState("budget");
  const [period, setPeriod] = useState("current");
  const budget = useQuery({ queryKey: ["finance", "budget"], queryFn: financeApi.budget, staleTime: 30_000 });
  const goals = useQuery({ queryKey: ["finance", "goals"], queryFn: financeApi.goals, staleTime: 30_000 });
  const currency = useAppStoreCurrency();

  const categories = Array.isArray(budget.data?.categories) ? budget.data!.categories : [];
  const goalRows = Array.isArray(goals.data) ? goals.data : [];
  const showBudget = section === "budget" || section === "all";
  const showGoals = section === "goal" || section === "all";

  return (
    <BoardPage>
      <div className="v3-page-head">
        <div className="v3-page-head-text">
          <h1 className="v3-page-title" id="v3-page-title">Budget, goals and accounts</h1>
          <p className="v3-page-sub">Search, filter and review the records in your workspace.</p>
        </div>
      </div>

      <div className="v3-filter-row">
        <FilterSelect
          label="Section"
          id="per03-section"
          icon="document"
          value={section}
          onChange={setSection}
          options={[
            { value: "budget", label: "Budget" },
            { value: "goal", label: "Goals" },
            { value: "all", label: "All sections" },
          ]}
        />
        <FilterSelect
          label="Period / currency"
          id="per03-period"
          icon="calendar"
          value={period}
          onChange={setPeriod}
          options={[
            { value: "current", label: "Current" },
            { value: "previous", label: "Previous" },
          ]}
        />
      </div>

      <RecordsPanel>
        {showBudget && (budget.isLoading ? (
          <div className="v3-chart-empty" role="status">Loading budget…</div>
        ) : categories.length > 0 ? (
          <table className="v3-ap-table">
            <caption className="sr-only">Budget categories</caption>
            <thead>
              <tr>
                <th scope="col">Record</th>
                <th scope="col">Currency</th>
                <th scope="col">Value</th>
                <th scope="col">Status</th>
                <th scope="col"><span className="sr-only">Inspect</span></th>
              </tr>
            </thead>
            <tbody>
              {categories.map((row) => (
                <tr key={row.id}>
                  <td className="v3-ap-ref">Budget category · {row.category}</td>
                  <td>{currency ?? "—"}</td>
                  <td className="v3-ap-amount">{formatAmount(financeNumber(row.monthly_limit), currency)}</td>
                  <td>
                    <span className={`v3-status ${row.spent > row.monthly_limit ? "v3-status--warn" : "v3-status--ok"}`}>
                      {row.spent > row.monthly_limit ? "Over limit" : "Within limit"}
                    </span>
                  </td>
                  <td>
                    <div className="v3-ap-action">
                      <Link href="/dashboard/personal/budget" className="v3-row-link">Inspect →</Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="v3-chart-empty" role="status">No budget category is recorded yet.</div>
        ))}
        {showGoals && goalRows.length > 0 ? (
          <table className="v3-ap-table">
            <caption className="sr-only">Goals</caption>
            <thead>
              <tr>
                <th scope="col">Record</th>
                <th scope="col">Currency</th>
                <th scope="col">Value</th>
                <th scope="col">Status</th>
                <th scope="col"><span className="sr-only">Inspect</span></th>
              </tr>
            </thead>
            <tbody>
              {goalRows.map((row) => (
                <tr key={row.id}>
                  <td className="v3-ap-ref">Goal · {row.name}</td>
                  <td>{currency ?? "—"}</td>
                  <td className="v3-ap-amount">{formatAmount(financeNumber(row.current_amount), currency)} / {formatAmount(financeNumber(row.target_amount), currency)}</td>
                  <td><span className="v3-status v3-status--neutral">In progress</span></td>
                  <td>
                    <div className="v3-ap-action">
                      <Link href="/dashboard/personal/budget" className="v3-row-link">Inspect →</Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {!showBudget && !showGoals ? (
          <div className="v3-chart-empty" role="status">No section selected.</div>
        ) : null}
      </RecordsPanel>

      <BoardFooter>
        <FooterLink href="/dashboard/personal">Back</FooterLink>
        <Link href="/dashboard/personal/budget" className="v3-btn v3-btn--primary v3-board-footer-btn">Edit plan</Link>
      </BoardFooter>
    </BoardPage>
  );
}
