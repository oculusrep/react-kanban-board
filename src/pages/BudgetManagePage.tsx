import { useState, useEffect, useMemo, Fragment } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "../lib/supabaseClient";
import { CopyBudgetYearModal } from '../components/budget/CopyBudgetYearModal';
import { BudgetComparisonView } from '../components/budget/BudgetComparisonView';
import { useAuth } from "../contexts/AuthContext";
import {
  ArrowLeft,
  RefreshCw,
  Save,
  Calendar,
  Eye,
  EyeOff,
  LayoutGrid,
  LayoutList,
  ChevronRight,
  ChevronDown,
  EyeOff as EyeOffIcon,
  ChevronsUpDown,
  ChevronsDownUp
} from "lucide-react";

interface QBAccount {
  id: string;
  qb_account_id: string;
  name: string;
  account_type: string;
  account_sub_type: string | null;
  fully_qualified_name: string;
  active: boolean;
}

interface AccountBudget {
  id?: string;
  qb_account_id: string;
  year: number;
  jan: number;
  feb: number;
  mar: number;
  apr: number;
  may: number;
  jun: number;
  jul: number;
  aug: number;
  sep: number;
  oct: number;
  nov: number;
  dec: number;
  notes?: string;
}

interface MonthlyActual {
  account_id: string;
  jan: number;
  feb: number;
  mar: number;
  apr: number;
  may: number;
  jun: number;
  jul: number;
  aug: number;
  sep: number;
  oct: number;
  nov: number;
  dec: number;
}

// Hierarchical node for account tree
interface AccountNode {
  name: string;
  fullPath: string;
  account?: QBAccount; // Only leaf nodes have the actual account
  children: AccountNode[];
  depth: number;
}

// P&L Section definition
interface PLSection {
  title: string;
  accountTypes: string[];
  accounts: AccountNode[];
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'] as const;
const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// P&L section definitions (order matters).
// We do NOT budget Cost of Goods Sold — broker splits + referral fees scale
// mechanically with each commission check, so they're not under our planning control.
const SECTION_DEFINITIONS = [
  { title: 'Operating Expenses', accountTypes: ['Expense'] },
  { title: 'Other Expenses', accountTypes: ['Other Expense'] },
];

type ViewMode = 'annual' | 'monthly';

export default function BudgetManagePage() {
  const navigate = useNavigate();
  const { userRole } = useAuth();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [accounts, setAccounts] = useState<QBAccount[]>([]);
  const [budgets, setBudgets] = useState<Map<string, AccountBudget>>(new Map());
  const [actuals, setActuals] = useState<Map<string, MonthlyActual>>(new Map());
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [hasChanges, setHasChanges] = useState(false);

  // View options
  const currentYear = new Date().getFullYear();
  const [budgetYear, setBudgetYear] = useState(currentYear);
  const [viewMode, setViewMode] = useState<ViewMode>('monthly');
  const [showActuals, setShowActuals] = useState(true);
  const [showAllAccounts, setShowAllAccounts] = useState(false);
  const [showCopyYear, setShowCopyYear] = useState(false);
  const [copiedToYear, setCopiedToYear] = useState<number | null>(null);
  // 'planning' = side-by-side comparison: this year's budget vs QBO actuals vs next year's budget
  const [pageView, setPageView] = useState<'editor' | 'planning'>('editor');

  // Collapsed sections
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());

  // Editing state
  const [editingCell, setEditingCell] = useState<{ accountId: string; field: string } | null>(null);
  const [editValue, setEditValue] = useState("");

  useEffect(() => {
    document.title = "Budget Manager | OVIS Admin";
    fetchData();
  }, [budgetYear]);

  const fetchData = async () => {
    setLoading(true);
    try {
      // Fetch operating expense accounts only (COGS is not budgeted — see SECTION_DEFINITIONS)
      const { data: expenseAccounts, error: accountsError } = await supabase
        .from('qb_account')
        .select('*')
        .in('account_type', ['Expense', 'Other Expense'])
        .eq('active', true)
        .order('fully_qualified_name');

      if (accountsError) throw accountsError;

      // Fetch actuals for budget year
      const { data: expenses, error: expensesError } = await supabase
        .from('qb_expense')
        .select('account_id, transaction_date, amount')
        .gte('transaction_date', `${budgetYear}-01-01`)
        .lte('transaction_date', `${budgetYear}-12-31`)
        .in('transaction_type', ['Purchase', 'Bill', 'CreditCardCredit', 'VendorCredit', 'Deposit']);

      if (expensesError) throw expensesError;

      // Aggregate actuals by account and month
      const actualsByAccount = new Map<string, MonthlyActual>();
      for (const expense of expenses || []) {
        const month = new Date(expense.transaction_date).getMonth();
        const monthKey = MONTHS[month];

        if (!actualsByAccount.has(expense.account_id)) {
          actualsByAccount.set(expense.account_id, {
            account_id: expense.account_id,
            jan: 0, feb: 0, mar: 0, apr: 0, may: 0, jun: 0,
            jul: 0, aug: 0, sep: 0, oct: 0, nov: 0, dec: 0
          });
        }

        const actuals = actualsByAccount.get(expense.account_id)!;
        actuals[monthKey] += expense.amount;
      }

      // Fetch existing budgets
      const { data: existingBudgets, error: budgetsError } = await supabase
        .from('account_budget')
        .select('*')
        .eq('year', budgetYear);

      if (budgetsError) throw budgetsError;

      // Convert to map
      const budgetMap = new Map<string, AccountBudget>();
      for (const budget of existingBudgets || []) {
        budgetMap.set(budget.qb_account_id, budget);
      }

      // Filter accounts - show those with budget OR actuals OR all if toggled
      const accountsToShow = (expenseAccounts || []).filter(acc =>
        showAllAccounts ||
        budgetMap.has(acc.qb_account_id) ||
        actualsByAccount.has(acc.qb_account_id)
      );

      setAccounts(accountsToShow);
      setActuals(actualsByAccount);
      setBudgets(budgetMap);
      setHasChanges(false);
    } catch (error: any) {
      console.error('Error fetching data:', error);
      setMessage({ type: 'error', text: error.message || 'Failed to load data' });
    } finally {
      setLoading(false);
    }
  };

  // Re-filter when showAllAccounts changes
  useEffect(() => {
    fetchData();
  }, [showAllAccounts]);

  // Build hierarchical tree from accounts, grouped by section (account_type)
  const buildHierarchy = (sectionAccounts: QBAccount[]): AccountNode[] => {
    const roots: AccountNode[] = [];
    const nodeMap = new Map<string, AccountNode>();

    // Sort accounts by fully_qualified_name to ensure parents come before children
    const sortedAccounts = [...sectionAccounts].sort((a, b) =>
      a.fully_qualified_name.localeCompare(b.fully_qualified_name)
    );

    for (const account of sortedAccounts) {
      const parts = account.fully_qualified_name.split(':');
      let currentPath = '';

      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const parentPath = currentPath;
        currentPath = currentPath ? `${currentPath}:${part}` : part;
        const depth = i;

        if (!nodeMap.has(currentPath)) {
          const isLeaf = i === parts.length - 1;
          const node: AccountNode = {
            name: part,
            fullPath: currentPath,
            account: isLeaf ? account : undefined,
            children: [],
            depth
          };
          nodeMap.set(currentPath, node);

          if (parentPath && nodeMap.has(parentPath)) {
            nodeMap.get(parentPath)!.children.push(node);
          } else if (depth === 0) {
            roots.push(node);
          }
        } else if (i === parts.length - 1) {
          // This is the leaf node for this account
          nodeMap.get(currentPath)!.account = account;
        }
      }
    }

    return roots;
  };

  // Build sections with hierarchical accounts
  const sections = useMemo((): PLSection[] => {
    return SECTION_DEFINITIONS.map(def => {
      const sectionAccounts = accounts.filter(a => def.accountTypes.includes(a.account_type));
      return {
        title: def.title,
        accountTypes: def.accountTypes,
        accounts: buildHierarchy(sectionAccounts)
      };
    }).filter(section => section.accounts.length > 0); // Only show sections with accounts
  }, [accounts]);

  // Flatten a single section's tree for rendering, respecting collapsed state
  const flattenSection = (sectionRoots: AccountNode[]): { node: AccountNode; isParent: boolean }[] => {
    const result: { node: AccountNode; isParent: boolean }[] = [];

    const traverse = (nodes: AccountNode[]) => {
      for (const node of nodes) {
        const isParent = node.children.length > 0;
        result.push({ node, isParent });

        if (isParent && !collapsedSections.has(node.fullPath)) {
          traverse(node.children);
        }
      }
    };

    traverse(sectionRoots);
    return result;
  };

  const toggleSection = (path: string) => {
    const newCollapsed = new Set(collapsedSections);
    if (newCollapsed.has(path)) {
      newCollapsed.delete(path);
    } else {
      newCollapsed.add(path);
    }
    setCollapsedSections(newCollapsed);
  };

  // Get all collapsible parent account paths (NOT section headers)
  const getAllParentPaths = (): string[] => {
    const paths: string[] = [];

    // Only add parent nodes (nodes with children), NOT section headers
    const addParentPaths = (nodes: AccountNode[]) => {
      for (const node of nodes) {
        if (node.children.length > 0) {
          paths.push(node.fullPath);
          addParentPaths(node.children);
        }
      }
    };

    sections.forEach(section => {
      addParentPaths(section.accounts);
    });

    return paths;
  };

  const isAllCollapsed = useMemo(() => {
    const allPaths = getAllParentPaths();
    if (allPaths.length === 0) return false;
    return allPaths.every(path => collapsedSections.has(path));
  }, [sections, collapsedSections]);

  const toggleCollapseAll = () => {
    if (isAllCollapsed) {
      // Expand all - clear collapsed sections
      setCollapsedSections(new Set());
    } else {
      // Collapse all parent accounts (keep sections expanded)
      setCollapsedSections(new Set(getAllParentPaths()));
    }
  };

  const getBudget = (accountId: string): AccountBudget => {
    if (budgets.has(accountId)) {
      return budgets.get(accountId)!;
    }
    return {
      qb_account_id: accountId,
      year: budgetYear,
      jan: 0, feb: 0, mar: 0, apr: 0, may: 0, jun: 0,
      jul: 0, aug: 0, sep: 0, oct: 0, nov: 0, dec: 0
    };
  };

  const updateBudget = (accountId: string, month: typeof MONTHS[number], value: number) => {
    const newBudgets = new Map(budgets);
    const budget = { ...getBudget(accountId) };
    budget[month] = value;
    newBudgets.set(accountId, budget);
    setBudgets(newBudgets);
    setHasChanges(true);
  };

  const updateAnnualBudget = (accountId: string, annualValue: number) => {
    const monthlyValue = Math.round(annualValue / 12 * 100) / 100;
    const newBudgets = new Map(budgets);
    const budget = { ...getBudget(accountId) };
    MONTHS.forEach(m => { budget[m] = monthlyValue; });
    newBudgets.set(accountId, budget);
    setBudgets(newBudgets);
    setHasChanges(true);
  };

  // Calculate totals for a parent node (sum of all children)
  // In QBO, a parent account can have its own direct transactions/budget AND child accounts
  // with their own budgets. The parent row's total is the aggregate (own + all descendants).
  const getNodeBudgetTotal = (node: AccountNode): number => {
    let sum = 0;
    if (node.account) {
      const budget = getBudget(node.account.qb_account_id);
      sum += MONTHS.reduce((s, month) => s + (budget[month] || 0), 0);
    }
    sum += node.children.reduce((s, child) => s + getNodeBudgetTotal(child), 0);
    return sum;
  };

  const getNodeActualTotal = (node: AccountNode): number => {
    let sum = 0;
    if (node.account) {
      const actual = actuals.get(node.account.qb_account_id);
      if (actual) {
        sum += MONTHS.reduce((s, month) => s + (actual[month] || 0), 0);
      }
    }
    sum += node.children.reduce((s, child) => s + getNodeActualTotal(child), 0);
    return sum;
  };

  const getNodeMonthBudget = (node: AccountNode, month: typeof MONTHS[number]): number => {
    let sum = 0;
    if (node.account) {
      const budget = getBudget(node.account.qb_account_id);
      sum += budget[month] || 0;
    }
    sum += node.children.reduce((s, child) => s + getNodeMonthBudget(child, month), 0);
    return sum;
  };

  const getNodeMonthActual = (node: AccountNode, month: typeof MONTHS[number]): number => {
    let sum = 0;
    if (node.account) {
      const actual = actuals.get(node.account.qb_account_id);
      sum += actual?.[month] || 0;
    }
    sum += node.children.reduce((s, child) => s + getNodeMonthActual(child, month), 0);
    return sum;
  };

  const saveAllBudgets = async () => {
    setSaving(true);
    setMessage(null);

    try {
      const budgetsToSave = Array.from(budgets.values()).map(b => ({
        qb_account_id: b.qb_account_id,
        year: budgetYear,
        jan: b.jan || 0,
        feb: b.feb || 0,
        mar: b.mar || 0,
        apr: b.apr || 0,
        may: b.may || 0,
        jun: b.jun || 0,
        jul: b.jul || 0,
        aug: b.aug || 0,
        sep: b.sep || 0,
        oct: b.oct || 0,
        nov: b.nov || 0,
        dec: b.dec || 0,
        notes: b.notes || null
      }));

      if (budgetsToSave.length === 0) {
        setMessage({ type: 'error', text: 'No budgets to save' });
        return;
      }

      const { error } = await supabase
        .from('account_budget')
        .upsert(budgetsToSave, { onConflict: 'qb_account_id,year' });

      if (error) throw error;

      setMessage({ type: 'success', text: `Saved ${budgetsToSave.length} budgets successfully` });
      setHasChanges(false);
    } catch (error: any) {
      console.error('Error saving budgets:', error);
      setMessage({ type: 'error', text: error.message || 'Failed to save budgets' });
    } finally {
      setSaving(false);
    }
  };

  const formatCurrency = (amount: number) => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 0,
      maximumFractionDigits: 0
    }).format(amount);
  };

  const getVariance = (budget: number, actual: number): { value: number; percent: number; isOver: boolean } => {
    const value = budget - actual;
    const percent = budget > 0 ? ((actual / budget) * 100) : (actual > 0 ? 100 : 0);
    return { value, percent, isOver: actual > budget };
  };

  // Deactivate account (hide from budget)
  const deactivateAccount = async (account: QBAccount) => {
    const confirmed = window.confirm(
      `Hide "${account.name}" from the budget?\n\nThis marks the account as inactive in your local database. It won't affect QuickBooks.`
    );
    if (!confirmed) return;

    try {
      const { error } = await supabase
        .from('qb_account')
        .update({ active: false })
        .eq('id', account.id);

      if (error) throw error;

      // Remove from local state
      setAccounts(prev => prev.filter(a => a.id !== account.id));
      setMessage({ type: 'success', text: `"${account.name}" hidden from budget` });
    } catch (error: any) {
      console.error('Error deactivating account:', error);
      setMessage({ type: 'error', text: error.message || 'Failed to hide account' });
    }
  };

  // Cell editing
  const startEdit = (accountId: string, field: string, currentValue: number) => {
    setEditingCell({ accountId, field });
    setEditValue(currentValue.toString());
  };

  const confirmEdit = () => {
    if (!editingCell) return;
    const value = parseFloat(editValue) || 0;

    if (editingCell.field === 'annual') {
      updateAnnualBudget(editingCell.accountId, value);
    } else {
      updateBudget(editingCell.accountId, editingCell.field as typeof MONTHS[number], value);
    }

    setEditingCell(null);
    setEditValue("");
  };

  const cancelEdit = () => {
    setEditingCell(null);
    setEditValue("");
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      confirmEdit();
    } else if (e.key === 'Escape') {
      cancelEdit();
    } else if (e.key === 'Tab' && editingCell && viewMode === 'monthly') {
      e.preventDefault();
      confirmEdit();
      const currentIndex = MONTHS.indexOf(editingCell.field as typeof MONTHS[number]);
      if (currentIndex >= 0 && currentIndex < MONTHS.length - 1) {
        const budget = getBudget(editingCell.accountId);
        startEdit(editingCell.accountId, MONTHS[currentIndex + 1], budget[MONTHS[currentIndex + 1]]);
      }
    }
  };

  if (userRole !== 'admin') {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-red-600">Admin access required</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 p-6">
      <div className="max-w-[1800px] mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-4">
            <button
              onClick={() => navigate('/admin/budget')}
              className="flex items-center gap-2 text-gray-600 hover:text-gray-900"
            >
              <ArrowLeft className="h-5 w-5" />
              Back to P&L
            </button>
            <h1 className="text-2xl font-bold text-gray-900">
              {pageView === 'planning' ? `${currentYear + 1} Planning` : `Budget Manager - ${budgetYear}`}
            </h1>
            <div className="flex items-center rounded-lg overflow-hidden" style={{ border: '1px solid #8FA9C8' }}>
              {([['editor', 'Budget editor'], ['planning', `${currentYear + 1} Planning`]] as const).map(([v, label]) => (
                <button
                  key={v}
                  onClick={() => {
                    if (v === pageView) return;
                    if (v === 'planning' && hasChanges && !window.confirm('You have unsaved budget edits. Discard them and open Planning?')) return;
                    setPageView(v);
                    // Planning saves next year's lines directly; reload so the editor never overwrites them with stale values.
                    if (v === 'editor') fetchData();
                  }}
                  className="px-3 py-1.5 text-sm"
                  style={pageView === v ? { backgroundColor: '#002147', color: '#FFFFFF' } : { backgroundColor: '#FFFFFF', color: '#4A6B94' }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {pageView === 'editor' && (
          <div className="flex items-center gap-4">
            {/* Year Selector */}
            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-gray-500" />
              <select
                value={budgetYear}
                onChange={(e) => setBudgetYear(parseInt(e.target.value))}
                className="border rounded-md px-3 py-2 text-sm"
              >
                {[currentYear - 1, currentYear, currentYear + 1].map(year => (
                  <option key={year} value={year}>{year}</option>
                ))}
              </select>
            </div>

            {/* Copy this year's budget into the next year (preview, then confirm) */}
            <button
              onClick={() => setShowCopyYear(true)}
              disabled={hasChanges}
              title={hasChanges ? 'Save your changes first' : undefined}
              className="px-3 py-2 rounded-lg text-sm disabled:opacity-50"
              style={{ border: '1px solid #4A6B94', color: '#4A6B94' }}
            >
              Copy {budgetYear} → {budgetYear + 1}
            </button>

            {/* View Mode Toggle */}
            <div className="flex items-center border rounded-lg overflow-hidden">
              <button
                onClick={() => setViewMode('annual')}
                className={`flex items-center gap-1 px-3 py-2 text-sm ${
                  viewMode === 'annual' ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'
                }`}
              >
                <LayoutList className="h-4 w-4" />
                Annual
              </button>
              <button
                onClick={() => setViewMode('monthly')}
                className={`flex items-center gap-1 px-3 py-2 text-sm ${
                  viewMode === 'monthly' ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-50'
                }`}
              >
                <LayoutGrid className="h-4 w-4" />
                Monthly
              </button>
            </div>

            {/* Show Actuals Toggle */}
            <button
              onClick={() => setShowActuals(!showActuals)}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-sm ${
                showActuals ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'
              }`}
            >
              {showActuals ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              {showActuals ? 'Actuals On' : 'Actuals Off'}
            </button>

            {/* Show All Accounts */}
            <label className="flex items-center gap-2 text-sm text-gray-600 cursor-pointer">
              <input
                type="checkbox"
                checked={showAllAccounts}
                onChange={(e) => setShowAllAccounts(e.target.checked)}
                className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
              />
              All accounts
            </label>

            {/* Collapse/Expand All */}
            <button
              onClick={toggleCollapseAll}
              className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm bg-gray-100 text-gray-600 hover:bg-gray-200"
              title={isAllCollapsed ? 'Expand all sections' : 'Collapse all sections'}
            >
              {isAllCollapsed ? <ChevronsDownUp className="h-4 w-4" /> : <ChevronsUpDown className="h-4 w-4" />}
              {isAllCollapsed ? 'Expand' : 'Collapse'}
            </button>

            {/* Save Button */}
            <button
              onClick={saveAllBudgets}
              disabled={saving || !hasChanges}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {saving ? 'Saving...' : 'Save'}
            </button>
          </div>
          )}
        </div>

        {pageView === 'planning' ? (
          <BudgetComparisonView yearActual={currentYear} yearBudget={currentYear + 1} />
        ) : (<>

        {/* Message */}
        {message && (
          <div className={`mb-4 p-4 rounded-lg ${
            message.type === 'success' ? 'bg-green-50 text-green-800' : 'bg-red-50 text-red-800'
          }`}>
            {message.text}
          </div>
        )}

        {/* Table */}
        {loading ? (
          <div className="flex items-center justify-center py-12">
            <RefreshCw className="h-8 w-8 animate-spin text-gray-400" />
          </div>
        ) : accounts.length === 0 ? (
          <div className="text-center py-12 text-gray-500">
            No expense accounts found. Enable "All accounts" to see all accounts.
          </div>
        ) : viewMode === 'annual' ? (
          // Annual View
          <>
          <div className="bg-white rounded-lg shadow overflow-auto max-h-[calc(100vh-250px)]">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50 sticky top-0 z-10">
                <tr>
                  <th className="sticky left-0 z-20 bg-gray-50 px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider min-w-[350px]">
                    Account
                  </th>
                  <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider w-32">
                    Annual Budget
                  </th>
                  {showActuals && (
                    <>
                      <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider w-32">
                        YTD Actual
                      </th>
                      <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider w-32">
                        Variance
                      </th>
                      <th className="px-4 py-3 text-right text-xs font-medium text-gray-500 uppercase tracking-wider w-24">
                        % Used
                      </th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {sections.map((section) => {
                  const flattenedNodes = flattenSection(section.accounts);
                  // Calculate section totals
                  const sectionBudgetTotal = section.accounts.reduce((sum, node) => sum + getNodeBudgetTotal(node), 0);
                  const sectionActualTotal = section.accounts.reduce((sum, node) => sum + getNodeActualTotal(node), 0);
                  const sectionVariance = getVariance(sectionBudgetTotal, sectionActualTotal);
                  const isSectionCollapsed = collapsedSections.has(`section:${section.title}`);

                  return (
                    <Fragment key={section.title}>
                      {/* Section Header Row */}
                      <tr className="bg-blue-50 border-t-2 border-blue-200">
                        <td className="sticky left-0 bg-blue-50 px-4 py-3">
                          <button
                            onClick={() => toggleSection(`section:${section.title}`)}
                            className="flex items-center gap-2 text-blue-900 font-bold text-sm"
                          >
                            {isSectionCollapsed ? (
                              <ChevronRight className="h-5 w-5" />
                            ) : (
                              <ChevronDown className="h-5 w-5" />
                            )}
                            {section.title}
                          </button>
                        </td>
                        <td className="bg-blue-50 px-4 py-3 text-right font-bold text-sm text-blue-900">
                          {formatCurrency(sectionBudgetTotal)}
                        </td>
                        {showActuals && (
                          <>
                            <td className="bg-blue-50 px-4 py-3 text-right font-bold text-sm text-blue-800">
                              {formatCurrency(sectionActualTotal)}
                            </td>
                            <td className={`bg-blue-50 px-4 py-3 text-right font-bold text-sm ${
                              sectionVariance.isOver ? 'text-red-600' : 'text-green-600'
                            }`}>
                              {sectionVariance.isOver ? '-' : '+'}{formatCurrency(Math.abs(sectionVariance.value))}
                            </td>
                            <td className="bg-blue-50 px-4 py-3 text-right">
                              <div className={`inline-flex items-center px-2 py-1 rounded text-xs font-bold ${
                                sectionVariance.percent > 100 ? 'bg-red-100 text-red-700' :
                                sectionVariance.percent > 80 ? 'bg-yellow-100 text-yellow-700' :
                                'bg-green-100 text-green-700'
                              }`}>
                                {sectionVariance.percent.toFixed(0)}%
                              </div>
                            </td>
                          </>
                        )}
                      </tr>

                      {/* Section Content (if not collapsed) */}
                      {!isSectionCollapsed && flattenedNodes.map(({ node, isParent }) => {
                        const budgetTotal = getNodeBudgetTotal(node);
                        const actualTotal = getNodeActualTotal(node);
                        const variance = getVariance(budgetTotal, actualTotal);
                        const isNodeCollapsed = collapsedSections.has(node.fullPath);
                        const isLeaf = !!node.account;

                        return (
                          <tr
                            key={node.fullPath}
                            className={`group ${isParent ? 'bg-gray-50 font-medium' : 'hover:bg-gray-50'}`}
                          >
                            <td className={`sticky left-0 px-4 py-2 ${isParent ? 'bg-gray-50' : 'bg-white group-hover:bg-gray-50'}`}>
                              <div
                                className="flex items-center gap-1"
                                style={{ paddingLeft: `${(node.depth + 1) * 20}px` }}
                              >
                                {isParent ? (
                                  <button
                                    onClick={() => toggleSection(node.fullPath)}
                                    className="p-0.5 hover:bg-gray-200 rounded"
                                  >
                                    {isNodeCollapsed ? (
                                      <ChevronRight className="h-4 w-4 text-gray-500" />
                                    ) : (
                                      <ChevronDown className="h-4 w-4 text-gray-500" />
                                    )}
                                  </button>
                                ) : (
                                  <span className="w-5" />
                                )}
                                <span className={`text-sm flex-1 ${isParent ? 'font-semibold text-gray-900' : 'text-gray-700'}`}>
                                  {node.name}
                                </span>
                                {isLeaf && (
                                  <button
                                    onClick={() => deactivateAccount(node.account!)}
                                    className="p-1 text-gray-300 hover:text-gray-500 hover:bg-gray-100 rounded opacity-0 group-hover:opacity-100 transition-opacity"
                                    title="Hide from budget"
                                  >
                                    <EyeOffIcon className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                            <td className={`px-4 py-2 text-right ${isParent ? 'bg-gray-50' : ''}`}>
                              {isLeaf ? (
                                editingCell?.accountId === node.account!.qb_account_id && editingCell?.field === 'annual' ? (
                                  <input
                                    type="number"
                                    value={editValue}
                                    onChange={(e) => setEditValue(e.target.value)}
                                    onKeyDown={handleKeyDown}
                                    onBlur={confirmEdit}
                                    autoFocus
                                    className="w-24 px-2 py-1 text-right border rounded text-sm"
                                  />
                                ) : (
                                  <button
                                    onClick={() => startEdit(node.account!.qb_account_id, 'annual', budgetTotal)}
                                    className="text-sm text-gray-900 hover:text-blue-600 hover:bg-blue-50 px-2 py-1 rounded"
                                  >
                                    {formatCurrency(budgetTotal)}
                                  </button>
                                )
                              ) : (
                                <span className="text-sm font-semibold text-gray-900">
                                  {formatCurrency(budgetTotal)}
                                </span>
                              )}
                            </td>
                            {showActuals && (
                              <>
                                <td className={`px-4 py-2 text-right text-sm ${isParent ? 'bg-gray-50 font-semibold' : ''} text-gray-600`}>
                                  {formatCurrency(actualTotal)}
                                </td>
                                <td className={`px-4 py-2 text-right text-sm font-medium ${isParent ? 'bg-gray-50' : ''} ${
                                  variance.isOver ? 'text-red-600' : 'text-green-600'
                                }`}>
                                  {variance.isOver ? '-' : '+'}{formatCurrency(Math.abs(variance.value))}
                                </td>
                                <td className={`px-4 py-2 text-right ${isParent ? 'bg-gray-50' : ''}`}>
                                  <div className={`inline-flex items-center px-2 py-1 rounded text-xs font-medium ${
                                    variance.percent > 100 ? 'bg-red-100 text-red-700' :
                                    variance.percent > 80 ? 'bg-yellow-100 text-yellow-700' :
                                    'bg-green-100 text-green-700'
                                  }`}>
                                    {variance.percent.toFixed(0)}%
                                  </div>
                                </td>
                              </>
                            )}
                          </tr>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Annual View Summary Cards */}
          <div className="mt-4 grid grid-cols-1 md:grid-cols-4 gap-4">
            {(() => {
              // Total all budgets in the database for this year (consistent with Budget Setup)
              const grandBudgetTotal = Array.from(budgets.values()).reduce((sum, b) =>
                MONTHS.reduce((mSum, month) => mSum + (b[month] || 0), 0) + sum, 0);
              const grandActualTotal = sections.reduce((sum, section) =>
                sum + section.accounts.reduce((sSum, node) => sSum + getNodeActualTotal(node), 0), 0);
              const variance = grandBudgetTotal - grandActualTotal;
              const percentUsed = grandBudgetTotal > 0 ? (grandActualTotal / grandBudgetTotal) * 100 : 0;

              return (
                <>
                  <div className="bg-white rounded-lg shadow p-4">
                    <div className="text-sm text-gray-500 mb-1">Annual Budget</div>
                    <div className="text-2xl font-bold text-gray-900">{formatCurrency(grandBudgetTotal)}</div>
                  </div>
                  {showActuals ? (
                    <>
                      <div className="bg-white rounded-lg shadow p-4">
                        <div className="text-sm text-gray-500 mb-1">YTD Actual</div>
                        <div className="text-2xl font-bold text-gray-900">{formatCurrency(grandActualTotal)}</div>
                      </div>
                      <div className={`rounded-lg shadow p-4 ${variance >= 0 ? 'bg-green-50' : 'bg-red-50'}`}>
                        <div className="text-sm text-gray-500 mb-1">Variance</div>
                        <div className={`text-2xl font-bold ${variance >= 0 ? 'text-green-700' : 'text-red-700'}`}>
                          {variance >= 0 ? '+' : ''}{formatCurrency(variance)}
                        </div>
                        <div className={`text-sm ${percentUsed > 100 ? 'text-red-600' : percentUsed > 80 ? 'text-yellow-600' : 'text-green-600'}`}>
                          {percentUsed.toFixed(1)}% of budget used
                        </div>
                      </div>
                      <div className="bg-white rounded-lg shadow p-4">
                        <div className="text-sm text-gray-500 mb-1">Accounts</div>
                        <div className="text-2xl font-bold text-gray-900">{accounts.length}</div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="bg-white rounded-lg shadow p-4">
                        <div className="text-sm text-gray-500 mb-1">Accounts</div>
                        <div className="text-2xl font-bold text-gray-900">{accounts.length}</div>
                      </div>
                      <div className="bg-white rounded-lg shadow p-4">
                        <div className="text-sm text-gray-500 mb-1">Monthly Avg</div>
                        <div className="text-2xl font-bold text-gray-900">{formatCurrency(grandBudgetTotal / 12)}</div>
                      </div>
                      <div className="bg-white rounded-lg shadow p-4">
                        <div className="text-sm text-gray-500 mb-1">Sections</div>
                        <div className="text-2xl font-bold text-gray-900">{sections.length}</div>
                      </div>
                    </>
                  )}
                </>
              );
            })()}
          </div>
          </>
        ) : (
          // Monthly View
          <>
          <div className="bg-white rounded-lg shadow overflow-auto max-h-[calc(100vh-250px)]">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50 sticky top-0 z-10">
                <tr>
                  <th className="sticky left-0 z-20 bg-gray-50 px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider min-w-[250px]">
                    Account
                  </th>
                  {MONTH_LABELS.map((month) => (
                    <th key={month} colSpan={showActuals ? 2 : 1} className="bg-gray-50 px-1 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">
                      {month}
                    </th>
                  ))}
                  <th colSpan={showActuals ? 2 : 1} className="bg-gray-50 px-2 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider">
                    Total
                  </th>
                </tr>
                {showActuals && (
                  <tr className="bg-gray-100">
                    <th className="sticky left-0 z-20 bg-gray-100 px-4 py-1"></th>
                    {MONTH_LABELS.map((month) => (
                      <Fragment key={month}>
                        <th className="bg-blue-100 px-1 py-1 text-center text-[10px] font-medium text-blue-700">
                          Bud
                        </th>
                        <th className="bg-emerald-50 px-1 py-1 text-center text-[10px] font-medium text-emerald-600">
                          Act
                        </th>
                      </Fragment>
                    ))}
                    <th className="bg-blue-100 px-1 py-1 text-center text-[10px] font-medium text-blue-700">Bud</th>
                    <th className="bg-emerald-50 px-1 py-1 text-center text-[10px] font-medium text-emerald-600">Act</th>
                  </tr>
                )}
              </thead>
              <tbody className="divide-y divide-gray-200">
                {sections.map((section) => {
                  const flattenedNodes = flattenSection(section.accounts);
                  // Calculate section totals
                  const sectionBudgetTotal = section.accounts.reduce((sum, node) => sum + getNodeBudgetTotal(node), 0);
                  const sectionActualTotal = section.accounts.reduce((sum, node) => sum + getNodeActualTotal(node), 0);
                  const isSectionCollapsed = collapsedSections.has(`section:${section.title}`);

                  // Calculate section monthly totals
                  const getSectionMonthBudget = (month: typeof MONTHS[number]) =>
                    section.accounts.reduce((sum, node) => sum + getNodeMonthBudget(node, month), 0);
                  const getSectionMonthActual = (month: typeof MONTHS[number]) =>
                    section.accounts.reduce((sum, node) => sum + getNodeMonthActual(node, month), 0);

                  return (
                    <Fragment key={section.title}>
                      {/* Section Header Row */}
                      <tr className="bg-blue-50 border-t-2 border-blue-200">
                        <td className="sticky left-0 bg-blue-50 px-4 py-2">
                          <button
                            onClick={() => toggleSection(`section:${section.title}`)}
                            className="flex items-center gap-2 text-blue-900 font-bold text-xs"
                          >
                            {isSectionCollapsed ? (
                              <ChevronRight className="h-4 w-4" />
                            ) : (
                              <ChevronDown className="h-4 w-4" />
                            )}
                            {section.title}
                          </button>
                        </td>
                        {MONTHS.map((month) => {
                          const monthBudget = getSectionMonthBudget(month);
                          const monthActual = getSectionMonthActual(month);
                          return (
                            <Fragment key={month}>
                              <td className="bg-blue-200/70 px-1 py-2 text-right text-xs font-bold text-blue-900">
                                {monthBudget > 0 ? formatCurrency(monthBudget) : '-'}
                              </td>
                              {showActuals && (
                                <td className={`bg-emerald-100/70 px-1 py-2 text-right text-xs font-bold ${
                                  monthActual > monthBudget && monthBudget > 0 ? 'text-red-600' : 'text-emerald-800'
                                }`}>
                                  {monthActual > 0 ? formatCurrency(monthActual) : '-'}
                                </td>
                              )}
                            </Fragment>
                          );
                        })}
                        <td className="bg-blue-200/70 px-2 py-2 text-right text-xs font-bold text-blue-900">
                          {formatCurrency(sectionBudgetTotal)}
                        </td>
                        {showActuals && (
                          <td className={`bg-emerald-100/70 px-2 py-2 text-right text-xs font-bold ${
                            sectionActualTotal > sectionBudgetTotal && sectionBudgetTotal > 0 ? 'text-red-600' : 'text-emerald-800'
                          }`}>
                            {formatCurrency(sectionActualTotal)}
                          </td>
                        )}
                      </tr>

                      {/* Section Content (if not collapsed) */}
                      {!isSectionCollapsed && flattenedNodes.map(({ node, isParent }) => {
                        const budgetTotal = getNodeBudgetTotal(node);
                        const actualTotal = getNodeActualTotal(node);
                        const isNodeCollapsed = collapsedSections.has(node.fullPath);
                        const isLeaf = !!node.account;

                        return (
                          <tr
                            key={node.fullPath}
                            className={`group ${isParent ? 'bg-gray-50' : 'hover:bg-gray-50'}`}
                          >
                            <td className={`sticky left-0 px-4 py-2 ${isParent ? 'bg-gray-50' : 'bg-white group-hover:bg-gray-50'}`}>
                              <div
                                className="flex items-center gap-1"
                                style={{ paddingLeft: `${(node.depth + 1) * 16}px` }}
                              >
                                {isParent ? (
                                  <button
                                    onClick={() => toggleSection(node.fullPath)}
                                    className="p-0.5 hover:bg-gray-200 rounded"
                                  >
                                    {isNodeCollapsed ? (
                                      <ChevronRight className="h-4 w-4 text-gray-500" />
                                    ) : (
                                      <ChevronDown className="h-4 w-4 text-gray-500" />
                                    )}
                                  </button>
                                ) : (
                                  <span className="w-5" />
                                )}
                                <span className={`text-xs truncate flex-1 ${isParent ? 'font-semibold text-gray-900' : 'text-gray-700'}`} title={node.fullPath}>
                                  {node.name}
                                </span>
                                {isLeaf && (
                                  <button
                                    onClick={() => deactivateAccount(node.account!)}
                                    className="p-0.5 text-gray-300 hover:text-gray-500 hover:bg-gray-100 rounded opacity-0 group-hover:opacity-100 transition-opacity"
                                    title="Hide from budget"
                                  >
                                    <EyeOffIcon className="h-3 w-3" />
                                  </button>
                                )}
                              </div>
                            </td>
                            {MONTHS.map((month) => {
                              const monthBudget = getNodeMonthBudget(node, month);
                              const monthActual = getNodeMonthActual(node, month);
                              const isEditing = isLeaf && editingCell?.accountId === node.account!.qb_account_id && editingCell?.field === month;

                              return (
                                <Fragment key={month}>
                                  <td className={`px-1 py-2 text-right ${isParent ? 'bg-blue-100/50' : 'bg-blue-50/50'}`}>
                                    {isLeaf ? (
                                      isEditing ? (
                                        <input
                                          type="number"
                                          value={editValue}
                                          onChange={(e) => setEditValue(e.target.value)}
                                          onKeyDown={handleKeyDown}
                                          onBlur={confirmEdit}
                                          autoFocus
                                          className="w-14 px-1 py-0.5 text-right border rounded text-xs bg-white"
                                        />
                                      ) : (
                                        <button
                                          onClick={() => startEdit(node.account!.qb_account_id, month, monthBudget)}
                                          className={`text-xs px-1 py-0.5 rounded hover:bg-blue-100 ${
                                            monthBudget > 0 ? 'text-gray-900' : 'text-gray-300'
                                          }`}
                                        >
                                          {monthBudget > 0 ? formatCurrency(monthBudget) : '-'}
                                        </button>
                                      )
                                    ) : (
                                      <span className={`text-xs font-semibold ${monthBudget > 0 ? 'text-gray-900' : 'text-gray-300'}`}>
                                        {monthBudget > 0 ? formatCurrency(monthBudget) : '-'}
                                      </span>
                                    )}
                                  </td>
                                  {showActuals && (
                                    <td className={`px-1 py-2 text-right text-xs ${isParent ? 'bg-emerald-100/50 font-semibold' : 'bg-emerald-50/30'} ${
                                      monthActual > monthBudget && monthBudget > 0 ? 'text-red-600' : 'text-gray-500'
                                    }`}>
                                      {monthActual > 0 ? formatCurrency(monthActual) : '-'}
                                    </td>
                                  )}
                                </Fragment>
                              );
                            })}
                            {/* Totals */}
                            <td className={`px-2 py-2 text-right text-xs font-semibold ${isParent ? 'bg-blue-100/50' : 'bg-blue-50/50'} text-gray-900`}>
                              {formatCurrency(budgetTotal)}
                            </td>
                            {showActuals && (
                              <td className={`px-2 py-2 text-right text-xs font-semibold ${isParent ? 'bg-emerald-100/50' : 'bg-emerald-50/30'} ${
                                actualTotal > budgetTotal && budgetTotal > 0 ? 'text-red-600' : 'text-gray-600'
                              }`}>
                                {formatCurrency(actualTotal)}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </tbody>
              {/* Grand Totals Footer */}
              <tfoot className="bg-gray-800 text-white sticky bottom-0">
                <tr>
                  <td className="sticky left-0 bg-gray-800 px-4 py-3 text-sm font-bold">
                    Grand Total
                  </td>
                  {MONTHS.map((month) => {
                    const monthBudgetTotal = sections.reduce((sum, section) =>
                      sum + section.accounts.reduce((sSum, node) => sSum + getNodeMonthBudget(node, month), 0), 0);
                    const monthActualTotal = sections.reduce((sum, section) =>
                      sum + section.accounts.reduce((sSum, node) => sSum + getNodeMonthActual(node, month), 0), 0);
                    return (
                      <Fragment key={month}>
                        <td className="bg-gray-800 px-1 py-3 text-right text-xs font-bold">
                          {formatCurrency(monthBudgetTotal)}
                        </td>
                        {showActuals && (
                          <td className={`bg-gray-800 px-1 py-3 text-right text-xs font-bold ${
                            monthActualTotal > monthBudgetTotal ? 'text-red-400' : 'text-emerald-400'
                          }`}>
                            {formatCurrency(monthActualTotal)}
                          </td>
                        )}
                      </Fragment>
                    );
                  })}
                  {/* Annual Totals */}
                  {(() => {
                    const grandBudgetTotal = sections.reduce((sum, section) =>
                      sum + section.accounts.reduce((sSum, node) => sSum + getNodeBudgetTotal(node), 0), 0);
                    const grandActualTotal = sections.reduce((sum, section) =>
                      sum + section.accounts.reduce((sSum, node) => sSum + getNodeActualTotal(node), 0), 0);
                    return (
                      <>
                        <td className="bg-gray-800 px-2 py-3 text-right text-sm font-bold">
                          {formatCurrency(grandBudgetTotal)}
                        </td>
                        {showActuals && (
                          <td className={`bg-gray-800 px-2 py-3 text-right text-sm font-bold ${
                            grandActualTotal > grandBudgetTotal ? 'text-red-400' : 'text-emerald-400'
                          }`}>
                            {formatCurrency(grandActualTotal)}
                          </td>
                        )}
                      </>
                    );
                  })()}
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Summary Cards - Always show budget total, show actuals only when toggled */}
          <div className="mt-4 grid grid-cols-1 md:grid-cols-4 gap-4">
            {(() => {
              // Total all budgets in the database for this year (consistent with Budget Setup)
              const grandBudgetTotal = Array.from(budgets.values()).reduce((sum, b) =>
                MONTHS.reduce((mSum, month) => mSum + (b[month] || 0), 0) + sum, 0);
              const grandActualTotal = sections.reduce((sum, section) =>
                sum + section.accounts.reduce((sSum, node) => sSum + getNodeActualTotal(node), 0), 0);
              const variance = grandBudgetTotal - grandActualTotal;
              const percentUsed = grandBudgetTotal > 0 ? (grandActualTotal / grandBudgetTotal) * 100 : 0;

              // Calculate current month data from all budgets
              const currentMonth = new Date().getMonth();
              const currentMonthKey = MONTHS[currentMonth];
              const currentMonthBudget = Array.from(budgets.values()).reduce((sum, b) => sum + (b[currentMonthKey] || 0), 0);
              const currentMonthActual = sections.reduce((sum, section) =>
                sum + section.accounts.reduce((sSum, node) => sSum + getNodeMonthActual(node, currentMonthKey), 0), 0);

              return (
                <>
                  <div className="bg-white rounded-lg shadow p-4">
                    <div className="text-sm text-gray-500 mb-1">Annual Budget</div>
                    <div className="text-2xl font-bold text-gray-900">{formatCurrency(grandBudgetTotal)}</div>
                  </div>
                  {showActuals ? (
                    <>
                      <div className="bg-white rounded-lg shadow p-4">
                        <div className="text-sm text-gray-500 mb-1">YTD Actual</div>
                        <div className="text-2xl font-bold text-gray-900">{formatCurrency(grandActualTotal)}</div>
                      </div>
                      <div className={`rounded-lg shadow p-4 ${variance >= 0 ? 'bg-green-50' : 'bg-red-50'}`}>
                        <div className="text-sm text-gray-500 mb-1">Variance</div>
                        <div className={`text-2xl font-bold ${variance >= 0 ? 'text-green-700' : 'text-red-700'}`}>
                          {variance >= 0 ? '+' : ''}{formatCurrency(variance)}
                        </div>
                        <div className={`text-sm ${percentUsed > 100 ? 'text-red-600' : percentUsed > 80 ? 'text-yellow-600' : 'text-green-600'}`}>
                          {percentUsed.toFixed(1)}% of budget used
                        </div>
                      </div>
                      <div className="bg-white rounded-lg shadow p-4">
                        <div className="text-sm text-gray-500 mb-1">{MONTH_LABELS[currentMonth]} Spend</div>
                        <div className="text-2xl font-bold text-gray-900">{formatCurrency(currentMonthActual)}</div>
                        <div className="text-sm text-gray-500">
                          of {formatCurrency(currentMonthBudget)} budgeted
                        </div>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="bg-white rounded-lg shadow p-4">
                        <div className="text-sm text-gray-500 mb-1">Accounts</div>
                        <div className="text-2xl font-bold text-gray-900">{accounts.length}</div>
                      </div>
                      <div className="bg-white rounded-lg shadow p-4">
                        <div className="text-sm text-gray-500 mb-1">{MONTH_LABELS[currentMonth]} Budget</div>
                        <div className="text-2xl font-bold text-gray-900">{formatCurrency(currentMonthBudget)}</div>
                      </div>
                      <div className="bg-white rounded-lg shadow p-4">
                        <div className="text-sm text-gray-500 mb-1">Monthly Avg</div>
                        <div className="text-2xl font-bold text-gray-900">{formatCurrency(grandBudgetTotal / 12)}</div>
                      </div>
                    </>
                  )}
                </>
              );
            })()}
          </div>
          </>
        )}
        </>)}
      </div>
      {showCopyYear && (
        <CopyBudgetYearModal
          fromYear={budgetYear}
          onCopied={(y) => setCopiedToYear(y)}
          onClose={() => {
            setShowCopyYear(false);
            if (copiedToYear) {
              setBudgetYear(copiedToYear);
              setCopiedToYear(null);
            }
          }}
        />
      )}
    </div>
  );
}
