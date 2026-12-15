'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useAuth } from '@/components/auth-provider';
import { apiRequest } from '@/lib/api';
import { Button } from '@/components/ui/button';
import {
  Trophy,
  Settings2,
  Plus,
  Trash2,
  CheckCircle2,
  Loader2,
  Package,
  Wallet,
  ChevronDown,
  ChevronUp,
  X,
} from 'lucide-react';

interface IncentiveTier {
  id: string;
  label: string;
  minSales: number;
  rewardAmount: number;
}

interface ItemBreakdown {
  productId: string;
  productName: string;
  unit: string;
  qtySold: number;
  qtyReturned: number;
  netQty: number;
  netIncentive: number;
}

interface StaffIncentiveEntry {
  rank: number;
  id: string;
  name: string;
  phone: string;
  role: string;
  invoiceCount: number;
  grossSales: number;
  returnsTotal: number;
  netSales: number;
  avgOrderValue: number;
  tierReward: number;
  matchedTier: IncentiveTier | null;
  nextTier: IncentiveTier | null;
  amountToNextTier: number;
  itemReward: number;
  itemBreakdown: ItemBreakdown[];
  totalEarned: number;
  paidAmount: number;
  balancePayable: number;
  payouts: Array<{
    id: string;
    totalAmount: number;
    paidMode: string | null;
    paidAt: string;
    notes: string | null;
  }>;
}

interface IncentivesResponse {
  month: string;
  config: {
    incentiveTiers: IncentiveTier[];
    incentiveMode: 'HIGHEST_TIER' | 'CUMULATIVE';
  };
  leaderboard?: StaffIncentiveEntry[];
  totals?: {
    totalNetSales: number;
    totalEarned: number;
    totalPaid: number;
    totalPayable: number;
  };
  mySummary?: StaffIncentiveEntry | null;
  totalStaffCount?: number;
}

const fmtINR = (val: number = 0) => `₹${Math.round(val).toLocaleString('en-IN')}`;

export default function IncentivesPage() {
  const { user } = useAuth();
  const isSalesman = user?.role === 'SALESMAN';
  const canConfigure = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const canPayout = user?.role === 'OWNER' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';

  const [month, setMonth] = useState(() => {
    const ist = new Date(Date.now() + 330 * 60 * 1000);
    return ist.toISOString().slice(0, 7);
  });
  const [data, setData] = useState<IncentivesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [sortBy, setSortBy] = useState<'amount' | 'count'>('amount');
  const [expandedStaffId, setExpandedStaffId] = useState<string | null>(null);

  // Rules Config Drawer State
  const [showConfig, setShowConfig] = useState(false);
  const [tiers, setTiers] = useState<IncentiveTier[]>([]);
  const [incentiveMode, setIncentiveMode] = useState<'HIGHEST_TIER' | 'CUMULATIVE'>('HIGHEST_TIER');
  const [savingConfig, setSavingConfig] = useState(false);

  // Payout Modal State
  const [payingStaff, setPayingStaff] = useState<StaffIncentiveEntry | null>(null);
  const [payoutAmount, setPayoutAmount] = useState('');
  const [payoutMode, setPayoutMode] = useState<'CASH' | 'UPI' | 'BANK_TRANSFER'>('CASH');
  const [recordExpense, setRecordExpense] = useState(true);
  const [payoutNotes, setPayoutNotes] = useState('');
  const [submittingPayout, setSubmittingPayout] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<IncentivesResponse>(`/incentives/summary?month=${encodeURIComponent(month)}`);
      setData(res);
      setTiers(res.config?.incentiveTiers || []);
      setIncentiveMode(res.config?.incentiveMode || 'HIGHEST_TIER');
    } catch (err) {
      console.error('Failed to load incentives:', err);
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const sortedLeaderboard = useMemo(() => {
    const list = data?.leaderboard || [];
    const sorted = [...list].sort((a, b) =>
      sortBy === 'count'
        ? b.invoiceCount - a.invoiceCount || b.netSales - a.netSales
        : b.netSales - a.netSales || b.invoiceCount - a.invoiceCount,
    );
    return sorted.map((item, idx) => ({ ...item, displayRank: idx + 1 }));
  }, [data?.leaderboard, sortBy]);

  const handleSaveConfig = async () => {
    setSavingConfig(true);
    try {
      await apiRequest('/incentives/config', {
        method: 'PUT',
        body: JSON.stringify({
          incentiveTiers: tiers.map((t, idx) => ({
            id: t.id || `tier_${idx + 1}`,
            label: t.label || `Target ${fmtINR(t.minSales)}`,
            minSales: Number(t.minSales || 0),
            rewardAmount: Number(t.rewardAmount || 0),
          })),
          incentiveMode,
        }),
      });
      setShowConfig(false);
      await loadData();
    } catch (err: unknown) {
      alert((err as Error).message || 'Failed to save incentive rules');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleOpenPayout = (staff: StaffIncentiveEntry) => {
    setPayingStaff(staff);
    setPayoutAmount(String(staff.balancePayable > 0 ? staff.balancePayable : staff.totalEarned));
    setPayoutMode('CASH');
    setRecordExpense(true);
    setPayoutNotes('');
  };

  const handleSubmitPayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingStaff || submittingPayout) return;
    const amt = Number(payoutAmount);
    if (!amt || amt <= 0) {
      alert('Enter a valid payout amount');
      return;
    }
    setSubmittingPayout(true);
    try {
      await apiRequest('/incentives/payout', {
        method: 'POST',
        body: JSON.stringify({
          salesmanId: payingStaff.id,
          month,
          tierReward: payingStaff.tierReward,
          itemReward: payingStaff.itemReward,
          totalAmount: amt,
          netSalesSnapshot: payingStaff.netSales,
          invoiceCountSnapshot: payingStaff.invoiceCount,
          paidMode: payoutMode,
          recordExpense,
          notes: payoutNotes.trim() || undefined,
        }),
      });
      setPayingStaff(null);
      await loadData();
    } catch (err: unknown) {
      alert((err as Error).message || 'Failed to record payout');
    } finally {
      setSubmittingPayout(false);
    }
  };

  const mySummary = data?.mySummary;

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-14 text-foreground">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-border/80 pb-5">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight flex items-center gap-2.5">
            <Trophy className="h-6 w-6 text-amber-500" />
            {isSalesman ? 'My Sales Rank & Incentives' : 'Sales Staff Ranking & Incentives'}
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            Monthly sales leaderboard, milestone target rewards, and per-item product incentives.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="px-3 py-1.5 rounded-xl bg-card border border-border text-xs font-semibold text-foreground focus:outline-none focus:border-primary"
          />
          {canConfigure && (
            <Button
              variant="outline"
              onClick={() => setShowConfig((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-xs font-bold rounded-xl"
            >
              <Settings2 className="h-3.5 w-3.5 text-primary" />
              {showConfig ? 'Close Rules' : 'Configure Rules'}
            </Button>
          )}
        </div>
      </div>

      {/* Rules Configuration Panel (Owner/Admin) */}
      {canConfigure && showConfig && (
        <div className="p-5 rounded-2xl border border-primary/30 bg-card shadow-md space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/60 pb-3">
            <div>
              <h2 className="text-sm font-bold text-foreground">Monthly Sales Target Slabs</h2>
              <p className="text-xs text-muted-foreground">
                Example: Crossing ₹1,00,000 net sales awards ₹500. Per-item incentives are configured per product in{' '}
                <Link href="/dashboard/products" className="text-primary font-semibold hover:underline">
                  Products
                </Link>
                .
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-muted-foreground">Slab Mode:</span>
              <select
                value={incentiveMode}
                onChange={(e) => setIncentiveMode(e.target.value as 'HIGHEST_TIER' | 'CUMULATIVE')}
                className="px-2.5 py-1 rounded-lg border border-border bg-background text-xs font-semibold"
              >
                <option value="HIGHEST_TIER">Highest Reached Tier Only</option>
                <option value="CUMULATIVE">Cumulative (Add All Crossed Tiers)</option>
              </select>
            </div>
          </div>

          <div className="space-y-2.5">
            {tiers.map((tier, idx) => (
              <div key={tier.id || idx} className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center bg-muted/30 p-2.5 rounded-xl border border-border/60">
                <div className="sm:col-span-4">
                  <label className="block text-[10px] font-semibold text-muted-foreground mb-0.5">Slab Label</label>
                  <input
                    type="text"
                    value={tier.label}
                    onChange={(e) => {
                      const next = [...tiers];
                      next[idx] = { ...next[idx], label: e.target.value };
                      setTiers(next);
                    }}
                    placeholder="e.g. 1L Target"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-input bg-background text-xs"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="block text-[10px] font-semibold text-muted-foreground mb-0.5">Min Net Sales (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={tier.minSales}
                    onChange={(e) => {
                      const next = [...tiers];
                      next[idx] = { ...next[idx], minSales: Number(e.target.value) };
                      setTiers(next);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-input bg-background text-xs font-mono"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[10px] font-semibold text-muted-foreground mb-0.5">Reward (₹)</label>
                  <input
                    type="number"
                    min="0"
                    value={tier.rewardAmount}
                    onChange={(e) => {
                      const next = [...tiers];
                      next[idx] = { ...next[idx], rewardAmount: Number(e.target.value) };
                      setTiers(next);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-input bg-background text-xs font-mono"
                  />
                </div>
                <div className="sm:col-span-1 flex justify-end pt-3 sm:pt-4">
                  <button
                    type="button"
                    onClick={() => setTiers(tiers.filter((_, i) => i !== idx))}
                    className="p-1.5 text-rose-500 hover:bg-rose-500/10 rounded-lg transition"
                    title="Remove slab"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setTiers([
                    ...tiers,
                    { id: `tier_${Date.now()}`, label: 'New Slab', minSales: 100000, rewardAmount: 500 },
                  ])
                }
                className="text-xs font-semibold rounded-xl"
              >
                <Plus className="h-3.5 w-3.5 mr-1" />
                Add Target Slab
              </Button>
              <Button
                type="button"
                onClick={handleSaveConfig}
                disabled={savingConfig}
                className="text-xs font-bold rounded-xl"
              >
                {savingConfig && <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />}
                Save Incentive Rules
              </Button>
            </div>
          </div>
        </div>
      )}

      {loading ? (
        <div className="py-20 flex flex-col items-center justify-center gap-2 text-muted-foreground">
          <Loader2 className="h-7 w-7 animate-spin text-primary" />
          <span className="text-xs">Calculating sales rankings & incentives...</span>
        </div>
      ) : isSalesman ? (
        /* SALESMAN PERSONAL VIEW */
        mySummary ? (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 rounded-2xl border border-amber-500/30 bg-amber-500/5">
                <span className="text-[11px] font-bold uppercase text-amber-600 dark:text-amber-400">Your Rank</span>
                <div className="text-2xl font-black font-mono mt-1">
                  #{mySummary.rank} <span className="text-xs font-normal text-muted-foreground">of {data?.totalStaffCount || 1}</span>
                </div>
                <span className="text-[11px] text-muted-foreground">{mySummary.invoiceCount} invoices raised</span>
              </div>

              <div className="p-4 rounded-2xl border border-border bg-card">
                <span className="text-[11px] font-bold uppercase text-muted-foreground">Net Sales ({month})</span>
                <div className="text-2xl font-black font-mono mt-1">{fmtINR(mySummary.netSales)}</div>
                <span className="text-[11px] text-muted-foreground">
                  {mySummary.returnsTotal > 0 ? `Returns: -${fmtINR(mySummary.returnsTotal)}` : 'No returns'}
                </span>
              </div>

              <div className="p-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/5">
                <span className="text-[11px] font-bold uppercase text-emerald-600 dark:text-emerald-400">Total Earned</span>
                <div className="text-2xl font-black font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                  {fmtINR(mySummary.totalEarned)}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Target: {fmtINR(mySummary.tierReward)} • Items: {fmtINR(mySummary.itemReward)}
                </span>
              </div>

              <div className="p-4 rounded-2xl border border-border bg-card">
                <span className="text-[11px] font-bold uppercase text-muted-foreground">Payout Status</span>
                <div className="text-2xl font-black font-mono mt-1">{fmtINR(mySummary.paidAmount)}</div>
                <span className="text-[11px] text-muted-foreground">
                  Balance payable: {fmtINR(mySummary.balancePayable)}
                </span>
              </div>
            </div>

            {/* Next Milestone Progress */}
            {mySummary.nextTier && (
              <div className="p-4 rounded-2xl border border-border bg-card space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>Next Target: {mySummary.nextTier.label} ({fmtINR(mySummary.nextTier.minSales)})</span>
                  <span className="text-primary font-bold">Reward: {fmtINR(mySummary.nextTier.rewardAmount)}</span>
                </div>
                <div className="w-full h-2.5 bg-muted rounded-full overflow-hidden">
                  <div
                    className="h-full bg-primary rounded-full transition-all"
                    style={{
                      width: `${Math.min(100, Math.round((mySummary.netSales / Math.max(1, mySummary.nextTier.minSales)) * 100))}%`,
                    }}
                  />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {fmtINR(mySummary.amountToNextTier)} more net sales needed to unlock this slab.
                </p>
              </div>
            )}

            {/* Itemized Incentives */}
            <div className="rounded-2xl border border-border bg-card overflow-hidden">
              <div className="p-4 border-b border-border/60 flex items-center justify-between">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Package className="h-4 w-4 text-primary" />
                  Per-Item Incentives Earned ({month})
                </h3>
                <span className="text-xs font-mono font-bold text-emerald-600 dark:text-emerald-400">
                  {fmtINR(mySummary.itemReward)}
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-muted/40 text-muted-foreground uppercase text-[10px]">
                    <tr>
                      <th className="py-2.5 px-4">Product</th>
                      <th className="py-2.5 px-4 text-right">Sold</th>
                      <th className="py-2.5 px-4 text-right">Returned</th>
                      <th className="py-2.5 px-4 text-right">Net Qty</th>
                      <th className="py-2.5 px-4 text-right">Incentive Earned</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60">
                    {mySummary.itemBreakdown.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-muted-foreground">
                          No incentivized items sold in {month}.
                        </td>
                      </tr>
                    ) : (
                      mySummary.itemBreakdown.map((item) => (
                        <tr key={item.productId}>
                          <td className="py-2.5 px-4 font-semibold">{item.productName}</td>
                          <td className="py-2.5 px-4 text-right font-mono">{item.qtySold} {item.unit}</td>
                          <td className="py-2.5 px-4 text-right font-mono text-rose-500">{item.qtyReturned}</td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold">{item.netQty} {item.unit}</td>
                          <td className="py-2.5 px-4 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
                            {fmtINR(item.netIncentive)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : (
          <div className="p-8 rounded-2xl border border-border bg-card text-center text-xs text-muted-foreground">
            No sales data recorded for {month}.
          </div>
        )
      ) : (
        /* OWNER / ADMIN / ACCOUNTANT LEADERBOARD VIEW */
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-2xl border border-border bg-card">
              <span className="text-[11px] font-bold uppercase text-muted-foreground">Total Staff Net Sales</span>
              <div className="text-2xl font-black font-mono mt-1">{fmtINR(data?.totals?.totalNetSales)}</div>
            </div>
            <div className="p-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/5">
              <span className="text-[11px] font-bold uppercase text-emerald-600 dark:text-emerald-400">Total Earned</span>
              <div className="text-2xl font-black font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                {fmtINR(data?.totals?.totalEarned)}
              </div>
            </div>
            <div className="p-4 rounded-2xl border border-border bg-card">
              <span className="text-[11px] font-bold uppercase text-muted-foreground">Total Paid Out</span>
              <div className="text-2xl font-black font-mono mt-1">{fmtINR(data?.totals?.totalPaid)}</div>
            </div>
            <div className="p-4 rounded-2xl border border-amber-500/30 bg-amber-500/5">
              <span className="text-[11px] font-bold uppercase text-amber-600 dark:text-amber-400">Balance Payable</span>
              <div className="text-2xl font-black font-mono text-amber-600 dark:text-amber-400 mt-1">
                {fmtINR(data?.totals?.totalPayable)}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-xs">
            <div className="p-4 border-b border-border/60 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-foreground">Leaderboard & Payouts ({month})</h2>
                <p className="text-xs text-muted-foreground">
                  Ranks Salesmen, Admins, and Owners by net sales or invoice count.
                </p>
              </div>
              <div className="flex items-center p-0.5 rounded-xl bg-muted/60 border border-border text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setSortBy('amount')}
                  className={`px-3 py-1 rounded-lg transition ${sortBy === 'amount' ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground'}`}
                >
                  Rank by Sales ₹
                </button>
                <button
                  type="button"
                  onClick={() => setSortBy('count')}
                  className={`px-3 py-1 rounded-lg transition ${sortBy === 'count' ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground'}`}
                >
                  Rank by No. of Sales
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 text-muted-foreground uppercase text-[10px] border-b border-border/60">
                  <tr>
                    <th className="py-3 px-4">Rank</th>
                    <th className="py-3 px-4">Staff</th>
                    <th className="py-3 px-4 text-center">Invoices</th>
                    <th className="py-3 px-4 text-right">Net Sales</th>
                    <th className="py-3 px-4 text-right">Slab Bonus</th>
                    <th className="py-3 px-4 text-right">Item Bonus</th>
                    <th className="py-3 px-4 text-right">Total Earned</th>
                    <th className="py-3 px-4 text-right">Paid / Due</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {sortedLeaderboard.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-muted-foreground">
                        No sales staff activity found for {month}.
                      </td>
                    </tr>
                  ) : (
                    sortedLeaderboard.map((s) => {
                      const isExpanded = expandedStaffId === s.id;
                      return (
                        <React.Fragment key={s.id}>
                          <tr className="hover:bg-muted/30 transition">
                            <td className="py-3 px-4 font-mono font-bold">#{s.displayRank}</td>
                            <td className="py-3 px-4">
                              <div className="font-semibold text-foreground">{s.name}</div>
                              <div className="text-[10px] text-muted-foreground">{s.role} • {s.phone}</div>
                            </td>
                            <td className="py-3 px-4 text-center font-mono font-semibold">{s.invoiceCount}</td>
                            <td className="py-3 px-4 text-right font-mono font-bold">
                              {fmtINR(s.netSales)}
                              {s.matchedTier && (
                                <div className="text-[10px] font-normal text-emerald-600 dark:text-emerald-400">
                                  {s.matchedTier.label}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right font-mono">{fmtINR(s.tierReward)}</td>
                            <td className="py-3 px-4 text-right font-mono">
                              <button
                                type="button"
                                onClick={() => setExpandedStaffId(isExpanded ? null : s.id)}
                                className="inline-flex items-center gap-1 text-primary hover:underline font-semibold"
                              >
                                {fmtINR(s.itemReward)}
                                {s.itemBreakdown.length > 0 && (isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />)}
                              </button>
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
                              {fmtINR(s.totalEarned)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono">
                              <div>Paid: {fmtINR(s.paidAmount)}</div>
                              {s.balancePayable > 0 && (
                                <div className="text-[10px] text-amber-600 dark:text-amber-400 font-bold">
                                  Due: {fmtINR(s.balancePayable)}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {canPayout && (
                                <Button
                                  size="sm"
                                  variant={s.balancePayable > 0 ? 'default' : 'outline'}
                                  onClick={() => handleOpenPayout(s)}
                                  className="text-[11px] h-7 px-2.5 rounded-lg"
                                >
                                  <Wallet className="h-3 w-3 mr-1" />
                                  {s.balancePayable > 0 ? 'Pay' : 'Bonus'}
                                </Button>
                              )}
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-muted/20">
                              <td colSpan={9} className="px-6 py-3">
                                <div className="text-[11px] font-bold text-muted-foreground mb-1.5">
                                  Per-Item Incentives Breakdown ({s.name})
                                </div>
                                {s.itemBreakdown.length === 0 ? (
                                  <div className="text-xs text-muted-foreground">No incentivized items sold.</div>
                                ) : (
                                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                    {s.itemBreakdown.map((it) => (
                                      <div key={it.productId} className="p-2 rounded-lg border border-border/60 bg-card flex items-center justify-between text-xs">
                                        <div>
                                          <div className="font-semibold">{it.productName}</div>
                                          <div className="text-[10px] text-muted-foreground">
                                            Net {it.netQty} {it.unit} (Sold {it.qtySold}, Ret {it.qtyReturned})
                                          </div>
                                        </div>
                                        <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                                          {fmtINR(it.netIncentive)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Record Incentive Payout Modal */}
      {payingStaff && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-card border border-border rounded-2xl shadow-xl w-full max-w-md p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-border/60 pb-3">
              <div>
                <h3 className="text-sm font-bold">Pay Sales Incentive</h3>
                <p className="text-xs text-muted-foreground">{payingStaff.name} • {month}</p>
              </div>
              <button onClick={() => setPayingStaff(null)} className="p-1 rounded-lg hover:bg-muted">
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitPayout} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Payout Amount (₹)</label>
                <input
                  type="number"
                  min="1"
                  step="any"
                  required
                  value={payoutAmount}
                  onChange={(e) => setPayoutAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-input bg-background text-sm font-mono font-bold"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Payment Mode</label>
                <select
                  value={payoutMode}
                  onChange={(e) => setPayoutMode(e.target.value as 'CASH' | 'UPI' | 'BANK_TRANSFER')}
                  className="w-full px-3 py-2 rounded-xl border border-input bg-background text-sm"
                >
                  <option value="CASH">Cash (Deducts from Till)</option>
                  <option value="UPI">UPI</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                </select>
              </div>

              <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={recordExpense}
                  onChange={(e) => setRecordExpense(e.target.checked)}
                />
                Also record as Salary/Advance Expense in Day Book
              </label>

              <div>
                <label className="block text-xs font-semibold mb-1">Notes (optional)</label>
                <input
                  type="text"
                  value={payoutNotes}
                  onChange={(e) => setPayoutNotes(e.target.value)}
                  placeholder="e.g. Monthly target bonus"
                  className="w-full px-3 py-2 rounded-xl border border-input bg-background text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => setPayingStaff(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={submittingPayout}>
                  {submittingPayout ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : <CheckCircle2 className="h-4 w-4 mr-1" />}
                  Confirm Payout
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
