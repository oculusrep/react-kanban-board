/**
 * Finance Hub Page
 *
 * Central dashboard for all financial tools and resources.
 * Provides quick access to CFO Agent, Bookkeeper, Budget & P/L,
 * Cash Flow, QuickBooks, and Payments.
 */

import { useNavigate } from 'react-router-dom';
import { CashPositionCard } from '../components/cashflow/CashPositionCard';
import { useIsOwner } from '../components/OwnerRoute';
import {
  TrendingUp,
  BookOpen,
  DollarSign,
  LineChart,
  CreditCard,
  Wallet,
  ArrowRight,
  Brain,
  Calculator,
  Receipt,
  PiggyBank,
  BarChart3,
  Settings,
} from 'lucide-react';

interface FinanceToolCard {
  title: string;
  description: string;
  icon: React.ReactNode;
  path: string;
  color: string;
  bgColor: string;
  borderColor: string;
}

export default function FinanceHubPage() {
  const navigate = useNavigate();
  const { isOwner } = useIsOwner();

  const aiTools: FinanceToolCard[] = [
    {
      title: 'CFO Agent',
      description: 'AI-powered financial analysis, forecasting, and strategic advice. Ask questions about cash flow, revenue projections, and budget variance.',
      icon: <Brain className="h-8 w-8" />,
      path: '/admin/cfo',
      color: 'text-blue-600',
      bgColor: 'bg-blue-50',
      borderColor: 'border-blue-200',
    },
    {
      title: 'Bookkeeper',
      description: 'AI assistant for QuickBooks accounting questions, journal entry construction, and proper expense categorization.',
      icon: <BookOpen className="h-8 w-8" />,
      path: '/admin/bookkeeper',
      color: 'text-emerald-600',
      bgColor: 'bg-emerald-50',
      borderColor: 'border-emerald-200',
    },
  ];

  const financeTools: FinanceToolCard[] = [
    {
      title: 'Budget & P/L',
      description: 'View profit & loss statements, track budget vs actual spending, and manage account budgets by month.',
      icon: <BarChart3 className="h-8 w-8" />,
      path: '/admin/budget',
      color: 'text-purple-600',
      bgColor: 'bg-purple-50',
      borderColor: 'border-purple-200',
    },
    {
      title: 'Profit Forecast',
      description: 'Monthly house net vs budgeted operating expenses for the year. For cash in the bank, see Cash Position above.',
      icon: <LineChart className="h-8 w-8" />,
      path: '/admin/budget/forecast?tab=profit',
      color: 'text-cyan-600',
      bgColor: 'bg-cyan-50',
      borderColor: 'border-cyan-200',
    },
    {
      title: 'Broker Forecast',
      description: 'Broker income projections, pipeline audit, inline date editing, and missing data detection.',
      icon: <TrendingUp className="h-8 w-8" />,
      path: '/admin/broker-forecast',
      color: 'text-violet-600',
      bgColor: 'bg-violet-50',
      borderColor: 'border-violet-200',
    },
    {
      title: 'QuickBooks',
      description: 'Manage QuickBooks connection, sync accounts, expenses, and configure commission mappings.',
      icon: <Calculator className="h-8 w-8" />,
      path: '/admin/quickbooks',
      color: 'text-green-600',
      bgColor: 'bg-green-50',
      borderColor: 'border-green-200',
    },
    {
      title: 'Payments',
      description: 'Track deal payments, manage invoicing, and monitor payment status across all deals.',
      icon: <CreditCard className="h-8 w-8" />,
      path: '/payments',
      color: 'text-orange-600',
      bgColor: 'bg-orange-50',
      borderColor: 'border-orange-200',
    },
  ];

  const dataQualityTools: FinanceToolCard[] = [
    {
      title: 'Missing Est. Dates',
      description: 'Payments without estimated dates that need to be filled in for cash flow forecasting.',
      icon: <Receipt className="h-8 w-8" />,
      path: '/payments?dataQuality=missing_dates',
      color: 'text-amber-600',
      bgColor: 'bg-amber-50',
      borderColor: 'border-amber-200',
    },
    {
      title: 'Overdue Payments',
      description: 'Payments past their estimated date that have not been received yet.',
      icon: <CreditCard className="h-8 w-8" />,
      path: '/payments?dataQuality=overdue',
      color: 'text-red-600',
      bgColor: 'bg-red-50',
      borderColor: 'border-red-200',
    },
    {
      title: 'Deals: No Payments',
      description: 'Active deals that should have payment records but none have been created.',
      icon: <Wallet className="h-8 w-8" />,
      path: '/payments?dataQuality=no_payments',
      color: 'text-rose-600',
      bgColor: 'bg-rose-50',
      borderColor: 'border-rose-200',
    },
  ];

  // Owner-only card: hidden from every other user (see OwnerRoute).
  const ownerReports: FinanceToolCard[] = isOwner
    ? [
        {
          title: 'Owner Cash',
          description: 'Private: your commission vs. company house split, take-home, held back and LOC by week and month.',
          icon: <Wallet className="h-8 w-8" />,
          path: '/admin/owner-cash',
          color: 'text-slate-700',
          bgColor: 'bg-slate-50',
          borderColor: 'border-slate-300',
        },
        {
          title: 'Will it pay? — Cash plan',
          description: 'Private: Base / Upside / Downside by deal (In or Not sure, no probability), loan needed and owner pay supported.',
          icon: <Wallet className="h-8 w-8" />,
          path: '/admin/cash-plan',
          color: 'text-slate-700',
          bgColor: 'bg-slate-50',
          borderColor: 'border-slate-300',
        },
      ]
    : [];

  const reports: FinanceToolCard[] = [
    {
      title: "Arty's Statement",
      description: 'Draw Bills for each payday, what Arty is owed, and his year so far.',
      icon: <Receipt className="h-8 w-8" />,
      path: '/reports/arty-statement',
      color: 'text-indigo-600',
      bgColor: 'bg-indigo-50',
      borderColor: 'border-indigo-200',
    },
    {
      title: 'Arty Draw Report',
      description: 'Track commission draws and balances for Arty.',
      icon: <Receipt className="h-8 w-8" />,
      path: '/reports/arty-draw',
      color: 'text-indigo-600',
      bgColor: 'bg-indigo-50',
      borderColor: 'border-indigo-200',
    },
    {
      title: 'Mike Is Owed',
      description: 'View outstanding amounts owed to Mike from deals.',
      icon: <Wallet className="h-8 w-8" />,
      path: '/reports/mike-is-owed',
      color: 'text-amber-600',
      bgColor: 'bg-amber-50',
      borderColor: 'border-amber-200',
    },
    {
      title: 'Unpaid Referral Fees',
      description: 'Track referral fees that have not yet been paid out.',
      icon: <PiggyBank className="h-8 w-8" />,
      path: '/reports/unpaid-referral-fees',
      color: 'text-rose-600',
      bgColor: 'bg-rose-50',
      borderColor: 'border-rose-200',
    },
  ];

  const renderToolCard = (tool: FinanceToolCard) => (
    <button
      key={tool.path}
      onClick={() => navigate(tool.path)}
      className={`${tool.bgColor} ${tool.borderColor} border-2 rounded-xl p-6 text-left hover:shadow-lg transition-all duration-200 hover:scale-[1.02] group`}
    >
      <div className="flex items-start justify-between">
        <div className={`${tool.color} mb-4`}>{tool.icon}</div>
        <ArrowRight className={`h-5 w-5 ${tool.color} opacity-0 group-hover:opacity-100 transition-opacity`} />
      </div>
      <h3 className={`text-lg font-semibold ${tool.color} mb-2`}>{tool.title}</h3>
      <p className="text-sm text-gray-600 leading-relaxed">{tool.description}</p>
    </button>
  );

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-4">
              <div className="p-3 bg-gradient-to-br from-blue-500 to-purple-600 rounded-xl">
                <DollarSign className="h-8 w-8 text-white" />
              </div>
              <div>
                <h1 className="text-2xl font-bold text-gray-900">Finance</h1>
                <p className="text-gray-500">Financial tools, reports, and AI assistants</p>
              </div>
            </div>
            <button
              onClick={() => navigate('/admin/finance/settings')}
              className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
              title="Finance Settings"
            >
              <Settings className="h-6 w-6 text-gray-500" />
            </button>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {/* Cash Position — first thing on the page */}
        <div className="mb-10">
          <CashPositionCard />
        </div>

        {/* AI Assistants Section */}
        <div className="mb-10">
          <div className="flex items-center gap-2 mb-4">
            <Brain className="h-5 w-5 text-gray-400" />
            <h2 className="text-lg font-semibold text-gray-900">AI Assistants</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {aiTools.map(renderToolCard)}
          </div>
        </div>

        {/* Financial Tools Section */}
        <div className="mb-10">
          <div className="flex items-center gap-2 mb-4">
            <TrendingUp className="h-5 w-5 text-gray-400" />
            <h2 className="text-lg font-semibold text-gray-900">Financial Tools</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            {financeTools.map(renderToolCard)}
          </div>
        </div>

        {/* Data Quality Section */}
        <div className="mb-10">
          <div className="flex items-center gap-2 mb-4">
            <Receipt className="h-5 w-5 text-gray-400" />
            <h2 className="text-lg font-semibold text-gray-900">Data Quality</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {dataQualityTools.map(renderToolCard)}
          </div>
        </div>

        {/* Reports Section */}
        <div>
          <div className="flex items-center gap-2 mb-4">
            <BarChart3 className="h-5 w-5 text-gray-400" />
            <h2 className="text-lg font-semibold text-gray-900">Financial Reports</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[...ownerReports, ...reports].map(renderToolCard)}
          </div>
        </div>
      </div>
    </div>
  );
}
