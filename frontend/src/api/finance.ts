import client from "./client";

export interface FinanceAccount {
 id: string;
 name: string;
 type: string;
 account_type: string;
 currency?: string;
 current_balance?: number;
 initial_balance?: number;
}

export interface FinanceTransaction {
 id: string;
 description: string;
 amount: number;
 category?: string;
 transaction_date: string;
 type?: string;
 transaction_type?: string;
 merchant?: string;
 currency?: string;
}

export interface FinanceSummary {
 net_worth?: number;
 assets?: number;
 liabilities?: number;
 income?: number;
 spending?: number;
 cash_flow?: number;
 active_goals?: FinanceGoal[];
 spending_by_category?: Record<string, number>;
 accounts?: FinanceAccount[];
 [key: string]: unknown;
}

export interface FinanceTransactionFilters {
 account_id?: string;
 type?: string;
 start_date?: string;
 end_date?: string;
 limit?: number;
 offset?: number;
}

export interface FinanceAccountInput {
 name: string;
 account_type: string;
 currency?: string;
 initial_balance?: number;
 balance?: number;
 current_balance?: number;
}

export interface FinanceTransactionInput {
 account_id?: string;
 description: string;
 amount: number;
 category?: string;
 transaction_date?: string;
 expense_date?: string;
 received_date?: string;
 source?: string;
 type?: string;
}

export interface FinanceIncomeInput {
 description: string;
 amount: number;
 received_date?: string;
 category?: string;
 source?: string;
}

export interface FinanceExpenseInput {
 description: string;
 amount: number;
 expense_date?: string;
 date?: string;
 category?: string;
 account_id?: string;
}

export interface FinanceRecurringItem {
 id: string;
 name: string;
 description?: string;
 amount: number;
 frequency: string;
 next_due_date?: string;
 type?: string;
}

export interface FinanceBudget {
 categories: Array<{ id: string; category: string; spent: number; monthly_limit: number }>;
 [key: string]: unknown;
}

export interface FinanceGoal {
 id: string;
 name: string;
 current_amount: number;
 target_amount: number;
}

export interface FinanceAlert {
 id: string;
 title: string;
 message: string;
 type?: string;
 severity?: string;
}

export interface FinanceStatementReminder {
 due: boolean;
 days_since_import?: number | string | null;
}

export const financeApi = {
 summary: async()=> (await client.get<FinanceSummary>("/finance/summary")).data,
 accounts: async()=> (await client.get<FinanceAccount[]>("/finance/accounts")).data,
 createAccount: async(data: FinanceAccountInput)=> (await client.post<FinanceAccount>("/finance/accounts",data)).data,
 transactions: async(params?: FinanceTransactionFilters)=> (await client.get<FinanceTransaction[]>("/finance/transactions",{params})).data,
 createTransaction: async(data: FinanceTransactionInput)=> (await client.post<FinanceTransaction>("/finance/transactions",data)).data,
 income: async()=> (await client.get<FinanceTransaction[]>("/finance/income")).data,
 createIncome: async(data: FinanceIncomeInput)=> (await client.post<FinanceTransaction>("/finance/income",data)).data,
 expenses: async()=> (await client.get<FinanceTransaction[]>("/finance/expenses")).data,
 createExpense: async(data: FinanceExpenseInput)=> (await client.post<FinanceTransaction>("/finance/expenses",data)).data,
 budget: async()=> (await client.get<FinanceBudget>("/finance/budget")).data,
 goals: async()=> (await client.get<FinanceGoal[]>("/finance/goals")).data,
 bills: async()=> (await client.get<FinanceRecurringItem[]>("/finance/recurring-items")).data,
 debts: async()=> (await client.get<Array<Record<string, unknown>>>("/finance/debts")).data,
 alerts: async()=> (await client.get<FinanceAlert[]>("/finance/alerts")).data,
 netWorth: async()=> (await client.get<Record<string, unknown>>("/finance/net-worth")).data,
 statementReminder: async()=> (await client.get<FinanceStatementReminder>("/finance/statement-reminder")).data,
};
