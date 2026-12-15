'use client';

import React, { useState, useEffect, useCallback } from 'react';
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
  Calendar,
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
  id: string;
  name: string;
  phone: string;
  role: string;
  invoiceCount: number;
  grossSales: number;
  returnsTotal: number;
  netSales: number;
  tilesNetSales: number;
  tilesReward: number;
  amountToNextTilesSlab: number;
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
  preset: string;
  periodLabel: string;
  fromDate: string | null;
  toDate: string | null;
  config: {
    incentiveTiers: IncentiveTier[];
    incentiveMode: 'HIGHEST_TIER' | 'CUMULATIVE';
  };
  leaderboard?: StaffIncentiveEntry[];
  totals?: {
    totalGrossSales: number;
    totalReturns: number;
    totalNetSales: number;
    totalTilesNetSales: number;
    totalTierReward: number;
    totalItemReward: number;
    totalEarned: number;
    totalPaid: number;
    totalPayable: number;
  };
  mySummary?: StaffIncentiveEntry | null;
}

type IncentivePreset = 'today' | '7d' | '30d' | 'month' | 'all' | 'custom';

const fmtINR = (val: number = 0) => `₹${Math.round(val).toLocaleString('en-IN')}`;

export default function IncentivesPage() {
  const { user } = useAuth();
  const isSalesman = user?.role === 'SALESMAN';
  const canConfigure = user?.role === 'OWNER' || user?.role === 'ADMIN';
  const canPayout = user?.role === 'OWNER' || user?.role === 'ADMIN' || user?.role === 'ACCOUNTANT';

  const [preset, setPreset] = useState<IncentivePreset>('month');
  const [month, setMonth] = useState(() => {
    const ist = new Date(Date.now() + 330 * 60 * 1000);
    return ist.toISOString().slice(0, 7);
  });
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [appliedFrom, setAppliedFrom] = useState('');
  const [appliedTo, setAppliedTo] = useState('');

  const [data, setData] = useState<IncentivesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [expandedStaffId, setExpandedStaffId] = useState<string | null>(null);

  // Rules Config State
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
    if (preset === 'custom' && (!appliedFrom || !appliedTo)) {
      return;
    }
    setLoading(true);
    try {
      const q = new URLSearchParams();
      q.set('preset', preset);
      if (preset === 'month') {
        q.set('month', month);
      } else if (preset === 'custom') {
        q.set('from', appliedFrom);
        q.set('to', appliedTo);
      }
      const res = await apiRequest<IncentivesResponse>(`/incentives/summary?${q.toString()}`);
      setData(res);
      setTiers(res.config?.incentiveTiers || []);
      setIncentiveMode(res.config?.incentiveMode || 'HIGHEST_TIER');
    } catch (err) {
      console.error('Failed to load incentives:', err);
    } finally {
      setLoading(false);
    }
  }, [preset, month, appliedFrom, appliedTo]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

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
          month: data?.month || month,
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
  const staffList = data?.leaderboard || [];
  const periodLabel = data?.periodLabel || month;

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-14 text-foreground">
      {/* Header */}
      <div className="space-y-4 border-b border-border/80 pb-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight flex items-center gap-2.5">
              <Trophy className="h-6 w-6 text-amber-500" />
              {isSalesman ? 'My Sales Incentives' : 'Sales Incentives & Payouts'}
            </h1>
            <p className="text-xs text-muted-foreground mt-1">
              Guaranteed ₹500 per ₹1,00,000 net Tiles sales + per-item product rewards across any timeframe.
            </p>
          </div>

          {canConfigure && (
            <Button
              variant="outline"
              onClick={() => setShowConfig((prev) => !prev)}
              className="inline-flex items-center gap-1.5 text-xs font-bold rounded-xl shrink-0"
            >
              <Settings2 className="h-3.5 w-3.5 text-primary" />
              {showConfig ? 'Close Rules' : 'Extra Target Slabs'}
            </Button>
          )}
        </div>

        {/* Date Filter Toolbar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center p-1 bg-muted/60 border border-border/80 rounded-2xl shadow-xs">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: '7d', label: '7 Days' },
                { id: '30d', label: '30 Days' },
                { id: 'month', label: 'Month' },
                { id: 'all', label: 'All Time' },
              ] as const
            ).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                  preset === p.id
                    ? 'bg-card text-foreground shadow-xs font-bold'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                }`}
              >
                {p.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPreset('custom')}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition flex items-center gap-1 ${
                preset === 'custom'
                  ? 'bg-card text-foreground shadow-xs font-bold'
                  : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
              }`}
            >
              <Calendar className="h-3 w-3" />
              Custom
            </button>
          </div>

          {preset === 'month' && (
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-card border border-border text-xs font-semibold text-foreground focus:outline-none focus:border-primary"
            />
          )}

          {preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="date"
                value={customFrom}
                onChange={(e) => setCustomFrom(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-card border border-border text-xs text-foreground focus:outline-none focus:border-primary"
              />
              <span className="text-xs text-muted-foreground">to</span>
              <input
                type="date"
                value={customTo}
                onChange={(e) => setCustomTo(e.target.value)}
                className="px-2.5 py-1.5 rounded-xl bg-card border border-border text-xs text-foreground focus:outline-none focus:border-primary"
              />
              <Button
                size="sm"
                onClick={() => {
                  if (!customFrom || !customTo) {
                    alert('Select both From and To dates');
                    return;
                  }
                  setAppliedFrom(customFrom);
                  setAppliedTo(customTo);
                }}
                className="text-xs font-bold rounded-xl"
              >
                Apply
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Rules Configuration Panel (Owner/Admin) */}
      {canConfigure && showConfig && (
        <div className="p-5 rounded-2xl border border-primary/30 bg-card shadow-md space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border/60 pb-3">
            <div>
              <h2 className="text-sm font-bold text-foreground">Optional Extra Tiles Target Slabs</h2>
              <p className="text-xs text-muted-foreground">
                ₹500 per ₹1,00,000 Tiles sales is always active. Per-item incentives are configured on each product in{' '}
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
                    placeholder="e.g. Bonus Slab"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-input bg-background text-xs"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="block text-[10px] font-semibold text-muted-foreground mb-0.5">Min Tiles Net Sales (₹)</label>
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
                  <label className="block text-[10px] font-semibold text-muted-foreground mb-0.5">Extra Reward (₹)</label>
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
                    { id: `tier_${Date.now()}`, label: 'Extra Slab', minSales: 200000, rewardAmount: 500 },
                  ])
                }
                className="text-xs font-semibold rounded-xl"
              >
                <Plus className="h-3.5 w-3.5 mr-1" />
                Add Extra Slab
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
          <span className="text-xs">Calculating incentives for {periodLabel}...</span>
        </div>
      ) : isSalesman ? (
        /* SALESMAN PERSONAL HOLISTIC VIEW */
        mySummary ? (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 rounded-2xl border border-border bg-card">
                <span className="text-[11px] font-bold uppercase text-muted-foreground">Net Sales ({periodLabel})</span>
                <div className="text-2xl font-black font-mono mt-1">{fmtINR(mySummary.netSales)}</div>
                <span className="text-[11px] text-muted-foreground">
                  {mySummary.invoiceCount} bills {mySummary.returnsTotal > 0 ? `• Returns: -${fmtINR(mySummary.returnsTotal)}` : ''}
                </span>
              </div>

              <div className="p-4 rounded-2xl border border-border bg-card">
                <span className="text-[11px] font-bold uppercase text-muted-foreground">Tiles Net Sales</span>
                <div className="text-2xl font-black font-mono mt-1">{fmtINR(mySummary.tilesNetSales)}</div>
                <span className="text-[11px] text-muted-foreground">
                  Tiles Slab (₹500/1L): {fmtINR(mySummary.tilesReward)}
                </span>
              </div>

              <div className="p-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/5">
                <span className="text-[11px] font-bold uppercase text-emerald-600 dark:text-emerald-400">Total Earned</span>
                <div className="text-2xl font-black font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                  {fmtINR(mySummary.totalEarned)}
                </div>
                <span className="text-[11px] text-muted-foreground">
                  Tiles: {fmtINR(mySummary.tierReward)} • Items: {fmtINR(mySummary.itemReward)}
                </span>
              </div>

              <div className="p-4 rounded-2xl border border-border bg-card">
                <span className="text-[11px] font-bold uppercase text-muted-foreground">Paid / Balance</span>
                <div className="text-2xl font-black font-mono mt-1">{fmtINR(mySummary.paidAmount)}</div>
                <span className="text-[11px] text-muted-foreground">
                  Balance payable: {fmtINR(mySummary.balancePayable)}
                </span>
              </div>
            </div>

            {/* Next Tiles ₹1,00,000 Milestone Progress */}
            <div className="p-4 rounded-2xl border border-border bg-card space-y-2">
              <div className="flex items-center justify-between text-xs font-semibold">
                <span>Tiles Sales Progress (₹500 per ₹1,00,000 Tiles)</span>
                <span className="text-primary font-bold">
                  Next Slab: {fmtINR((Math.floor(mySummary.tilesNetSales / 100000) + 1) * 100000)}
                </span>
              </div>
              <div className="w-full h-2.5 bg-muted rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary rounded-full transition-all"
                  style={{
                    width: `${Math.min(100, Math.round(((mySummary.tilesNetSales % 100000) / 100000) * 100))}%`,
                  }}
                />
              </div>
              <p className="text-[11px] text-muted-foreground">
                {fmtINR(mySummary.amountToNextTilesSlab)} more net Tiles sales needed to unlock the next ₹500 slab.
              </p>
            </div>

            {/* Itemized Incentives */}
            <div className="rounded-2xl border border-border bg-card overflow-hidden">
              <div className="p-4 border-b border-border/60 flex items-center justify-between">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Package className="h-4 w-4 text-primary" />
                  Per-Item Incentives Earned ({periodLabel})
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
                          No incentivized items sold in {periodLabel}.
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
            No sales data recorded for {periodLabel}.
          </div>
        )
      ) : (
        /* OWNER / ADMIN / ACCOUNTANT HOLISTIC VIEW */
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3.5">
            <div className="p-4 rounded-2xl border border-border bg-card">
              <span className="text-[10px] font-bold uppercase text-muted-foreground">Net Sales</span>
              <div className="text-xl font-black font-mono mt-1">{fmtINR(data?.totals?.totalNetSales)}</div>
              <span className="text-[10px] text-muted-foreground">
                Returns: -{fmtINR(data?.totals?.totalReturns)}
              </span>
            </div>
            <div className="p-4 rounded-2xl border border-border bg-card">
              <span className="text-[10px] font-bold uppercase text-muted-foreground">Tiles Net Sales</span>
              <div className="text-xl font-black font-mono mt-1">{fmtINR(data?.totals?.totalTilesNetSales)}</div>
              <span className="text-[10px] text-muted-foreground">Qualifies for ₹500/1L</span>
            </div>
            <div className="p-4 rounded-2xl border border-border bg-card">
              <span className="text-[10px] font-bold uppercase text-muted-foreground">Tiles Slab Bonus</span>
              <div className="text-xl font-black font-mono mt-1">{fmtINR(data?.totals?.totalTierReward)}</div>
              <span className="text-[10px] text-muted-foreground">Per ₹1L Tiles</span>
            </div>
            <div className="p-4 rounded-2xl border border-border bg-card">
              <span className="text-[10px] font-bold uppercase text-muted-foreground">Item Bonus</span>
              <div className="text-xl font-black font-mono mt-1">{fmtINR(data?.totals?.totalItemReward)}</div>
              <span className="text-[10px] text-muted-foreground">Per-unit rewards</span>
            </div>
            <div className="p-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/5">
              <span className="text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">Total Earned</span>
              <div className="text-xl font-black font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                {fmtINR(data?.totals?.totalEarned)}
              </div>
              <span className="text-[10px] text-muted-foreground">Paid: {fmtINR(data?.totals?.totalPaid)}</span>
            </div>
            <div className="p-4 rounded-2xl border border-amber-500/30 bg-amber-500/5">
              <span className="text-[10px] font-bold uppercase text-amber-600 dark:text-amber-400">Balance Payable</span>
              <div className="text-xl font-black font-mono text-amber-600 dark:text-amber-400 mt-1">
                {fmtINR(data?.totals?.totalPayable)}
              </div>
              <span className="text-[10px] text-muted-foreground">{periodLabel}</span>
            </div>
          </div>

          <div className="rounded-2xl border border-border bg-card overflow-hidden shadow-xs">
            <div className="p-4 border-b border-border/60 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-foreground">Staff Incentives Breakdown ({periodLabel})</h2>
                <p className="text-xs text-muted-foreground">
                  Includes Tiles slab incentives, per-item rewards (including earlier unsnapshotted invoices), and payouts.
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-muted/40 text-muted-foreground uppercase text-[10px] border-b border-border/60">
                  <tr>
                    <th className="py-3 px-4">Staff</th>
                    <th className="py-3 px-4 text-center">Invoices</th>
                    <th className="py-3 px-4 text-right">Net Sales (Tiles)</th>
                    <th className="py-3 px-4 text-right">Tiles Slab (₹500/1L)</th>
                    <th className="py-3 px-4 text-right">Item Bonus</th>
                    <th className="py-3 px-4 text-right">Total Earned</th>
                    <th className="py-3 px-4 text-right">Paid / Due</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {staffList.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-muted-foreground">
                        No sales staff activity found for {periodLabel}.
                      </td>
                    </tr>
                  ) : (
                    staffList.map((s) => {
                      const isExpanded = expandedStaffId === s.id;
                      return (
                        <React.Fragment key={s.id}>
                          <tr className="hover:bg-muted/30 transition">
                            <td className="py-3 px-4">
                              <div className="font-semibold text-foreground">{s.name}</div>
                              <div className="text-[10px] text-muted-foreground">{s.role} • {s.phone}</div>
                            </td>
                            <td className="py-3 px-4 text-center font-mono font-semibold">{s.invoiceCount}</td>
                            <td className="py-3 px-4 text-right font-mono font-bold">
                              {fmtINR(s.netSales)}
                              <div className="text-[10px] font-normal text-primary">
                                Tiles: {fmtINR(s.tilesNetSales)}
                              </div>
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
                              <td colSpan={8} className="px-6 py-3">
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
                <p className="text-xs text-muted-foreground">{payingStaff.name} • {periodLabel}</p>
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
                  placeholder="e.g. Sales target bonus"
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
