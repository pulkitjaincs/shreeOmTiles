import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CacheService } from '../common/cache.service';
import {
  ExpenseCategory,
  InvoiceStatus,
  PaymentMode,
  Prisma,
  Role,
} from '@prisma/client';
import { UpdateIncentiveConfigDto } from './dto/incentive-config.dto';
import { RecordIncentivePayoutDto } from './dto/record-payout.dto';

export interface IncentiveTier {
  id: string;
  label: string;
  minSales: number;
  rewardAmount: number;
}

export interface ItemIncentiveBreakdown {
  productId: string;
  productName: string;
  unit: string;
  qtySold: number;
  qtyReturned: number;
  netQty: number;
  netIncentive: number;
}

export interface StaffIncentiveEntry {
  rank: number;
  id: string;
  name: string;
  phone: string;
  role: Role;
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
  itemBreakdown: ItemIncentiveBreakdown[];
  totalEarned: number;
  paidAmount: number;
  balancePayable: number;
  payouts: Array<{
    id: string;
    totalAmount: number;
    paidMode: PaymentMode | null;
    paidAt: Date;
    notes: string | null;
  }>;
}

@Injectable()
export class IncentivesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cacheService: CacheService,
  ) {}

  private getCurrentIstMonth(): string {
    const nowIst = new Date(Date.now() + 330 * 60 * 1000);
    return nowIst.toISOString().slice(0, 7);
  }

  private getIstMonthBounds(monthStr: string): {
    month: string;
    startDate: Date;
    endDate: Date;
  } {
    const clean = /^\d{4}-\d{2}$/.test(monthStr || '')
      ? monthStr
      : this.getCurrentIstMonth();
    const [yearStr, mStr] = clean.split('-');
    const year = parseInt(yearStr, 10);
    const monthIdx = parseInt(mStr, 10) - 1;
    const lastDay = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    const startDate = new Date(`${clean}-01T00:00:00.000+05:30`);
    const endDate = new Date(
      `${clean}-${String(lastDay).padStart(2, '0')}T23:59:59.999+05:30`,
    );
    return { month: clean, startDate, endDate };
  }

  private parseTiers(raw: unknown): IncentiveTier[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
      .map((t, idx) => ({
        id:
          typeof t.id === 'string' && t.id.trim()
            ? t.id.trim()
            : `tier_${idx + 1}`,
        label:
          typeof t.label === 'string' && t.label.trim()
            ? t.label.trim()
            : `Target ₹${Number(t.minSales || 0).toLocaleString('en-IN')}`,
        minSales: Math.max(0, Number(t.minSales || 0)),
        rewardAmount: Math.max(0, Number(t.rewardAmount || 0)),
      }))
      .filter((t) => t.minSales > 0 && t.rewardAmount > 0)
      .sort((a, b) => a.minSales - b.minSales);
  }

  private computeTierReward(
    netSales: number,
    tiers: IncentiveTier[],
    mode: string,
  ): {
    tierReward: number;
    matchedTier: IncentiveTier | null;
    nextTier: IncentiveTier | null;
    amountToNextTier: number;
  } {
    if (tiers.length === 0) {
      return {
        tierReward: 0,
        matchedTier: null,
        nextTier: null,
        amountToNextTier: 0,
      };
    }

    let matchedTier: IncentiveTier | null = null;
    let nextTier: IncentiveTier | null = null;
    let cumulative = 0;

    for (const tier of tiers) {
      if (netSales >= tier.minSales) {
        matchedTier = tier;
        cumulative += tier.rewardAmount;
      } else if (!nextTier) {
        nextTier = tier;
      }
    }

    const tierReward =
      mode === 'CUMULATIVE'
        ? cumulative
        : matchedTier
          ? matchedTier.rewardAmount
          : 0;

    return {
      tierReward,
      matchedTier,
      nextTier,
      amountToNextTier: nextTier ? Math.max(0, nextTier.minSales - netSales) : 0,
    };
  }

  private getIstTodayStr(): string {
    const nowIst = new Date(Date.now() + 330 * 60 * 1000);
    return nowIst.toISOString().slice(0, 10);
  }

  private resolvePeriod(query?: {
    month?: string;
    preset?: string;
    from?: string;
    to?: string;
  }): {
    preset: string;
    month: string;
    periodLabel: string;
    fromDate: string | null;
    toDate: string | null;
    startDate?: Date;
    endDate?: Date;
  } {
    const currentMonth = this.getCurrentIstMonth();
    const todayStr = this.getIstTodayStr();
    const preset =
      query?.preset ||
      (query?.from && query?.to ? 'custom' : 'month');

    if (preset === 'all') {
      return {
        preset: 'all',
        month: currentMonth,
        periodLabel: 'All Time',
        fromDate: null,
        toDate: null,
      };
    }

    if (preset === 'today') {
      return {
        preset: 'today',
        month: todayStr.slice(0, 7),
        periodLabel: `Today (${todayStr})`,
        fromDate: todayStr,
        toDate: todayStr,
        startDate: new Date(`${todayStr}T00:00:00.000+05:30`),
        endDate: new Date(`${todayStr}T23:59:59.999+05:30`),
      };
    }

    if (preset === '7d' || preset === '30d') {
      const days = preset === '7d' ? 6 : 29;
      const fromIst = new Date(Date.now() + 330 * 60 * 1000 - days * 86400000)
        .toISOString()
        .slice(0, 10);
      return {
        preset,
        month: todayStr.slice(0, 7),
        periodLabel: `${fromIst} to ${todayStr}`,
        fromDate: fromIst,
        toDate: todayStr,
        startDate: new Date(`${fromIst}T00:00:00.000+05:30`),
        endDate: new Date(`${todayStr}T23:59:59.999+05:30`),
      };
    }

    if (preset === 'custom' && query?.from && query?.to) {
      const f = /^\d{4}-\d{2}-\d{2}$/.test(query.from) ? query.from : todayStr;
      const t = /^\d{4}-\d{2}-\d{2}$/.test(query.to) ? query.to : f;
      const [normFrom, normTo] = f <= t ? [f, t] : [t, f];
      return {
        preset: 'custom',
        month: normTo.slice(0, 7),
        periodLabel: normFrom === normTo ? normFrom : `${normFrom} to ${normTo}`,
        fromDate: normFrom,
        toDate: normTo,
        startDate: new Date(`${normFrom}T00:00:00.000+05:30`),
        endDate: new Date(`${normTo}T23:59:59.999+05:30`),
      };
    }

    const bounds = this.getIstMonthBounds(query?.month || currentMonth);
    return {
      preset: 'month',
      month: bounds.month,
      periodLabel: bounds.month,
      fromDate: `${bounds.month}-01`,
      toDate: bounds.endDate.toISOString().slice(0, 10),
      startDate: bounds.startDate,
      endDate: bounds.endDate,
    };
  }

  async getSummary(
    query?: {
      month?: string;
      preset?: string;
      from?: string;
      to?: string;
    },
    user?: { id: string; role: Role },
  ) {
    const period = this.resolvePeriod(query);
    const { preset, month, periodLabel, fromDate, toDate, startDate, endDate } =
      period;
    const dateRangeFilter =
      startDate && endDate ? { gte: startDate, lte: endDate } : undefined;

    const [setting, staff, invoices, refunds, payouts] = await Promise.all([
      this.prisma.companySetting.findUnique({ where: { id: 'default' } }),
      this.prisma.user.findMany({
        where: {
          role: { in: [Role.SALESMAN, Role.ADMIN, Role.OWNER] },
          isActive: true,
        },
        select: { id: true, name: true, phone: true, role: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.invoice.findMany({
        where: {
          status: { notIn: [InvoiceStatus.CANCELLED, InvoiceStatus.DRAFT] },
          ...(dateRangeFilter ? { invoiceDate: dateRangeFilter } : {}),
        },
        select: {
          id: true,
          salesmanId: true,
          subtotal: true,
          total: true,
          items: {
            select: {
              productId: true,
              qty: true,
              total: true,
              incentiveAmount: true,
              product: {
                select: {
                  id: true,
                  name: true,
                  unit: true,
                  category: true,
                  incentivePerUnit: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.refundInvoice.findMany({
        where: {
          ...(dateRangeFilter ? { createdAt: dateRangeFilter } : {}),
        },
        select: {
          id: true,
          total: true,
          originalInvoice: { select: { salesmanId: true } },
          createdById: true,
          items: {
            select: {
              productId: true,
              qty: true,
              total: true,
              incentiveDeducted: true,
              product: {
                select: {
                  id: true,
                  name: true,
                  unit: true,
                  category: true,
                  incentivePerUnit: true,
                },
              },
            },
          },
        },
      }),
      this.prisma.incentivePayout.findMany({
        where:
          preset === 'month'
            ? { month }
            : dateRangeFilter
              ? { paidAt: dateRangeFilter }
              : undefined,
        orderBy: { paidAt: 'desc' },
      }),
    ]);

    const tiers = this.parseTiers(setting?.incentiveTiers);
    const incentiveMode =
      setting?.incentiveMode === 'CUMULATIVE' ? 'CUMULATIVE' : 'HIGHEST_TIER';

    const staffAcc = new Map<
      string,
      {
        invoiceCount: number;
        grossSales: number;
        returnsTotal: number;
        tilesGrossSales: number;
        tilesReturnsTotal: number;
        itemMap: Map<string, ItemIncentiveBreakdown>;
      }
    >();

    const ensureAcc = (id: string) => {
      let acc = staffAcc.get(id);
      if (!acc) {
        acc = {
          invoiceCount: 0,
          grossSales: 0,
          returnsTotal: 0,
          tilesGrossSales: 0,
          tilesReturnsTotal: 0,
          itemMap: new Map(),
        };
        staffAcc.set(id, acc);
      }
      return acc;
    };

    const isTileCategory = (cat?: string | null) =>
      Boolean(cat && cat.trim().toLowerCase().includes('tile'));

    for (const inv of invoices) {
      const acc = ensureAcc(inv.salesmanId);
      acc.invoiceCount += 1;
      const invTotal = Number(inv.total || 0);
      const invSub = Number(inv.subtotal || 0);
      acc.grossSales += invTotal;

      for (const it of inv.items) {
        if (isTileCategory(it.product?.category)) {
          const lineRaw = Number(it.total || 0);
          acc.tilesGrossSales += invSub > 0 ? (lineRaw / invSub) * invTotal : lineRaw;
        }
        const snapInc = Number(it.incentiveAmount || 0);
        const fallbackInc =
          Number(it.qty || 0) * Number(it.product?.incentivePerUnit || 0);
        const inc = snapInc > 0 ? snapInc : fallbackInc;
        if (!it.productId || inc <= 0) continue;
        const existing = acc.itemMap.get(it.productId) || {
          productId: it.productId,
          productName: it.product?.name || 'Product',
          unit: it.product?.unit || 'unit',
          qtySold: 0,
          qtyReturned: 0,
          netQty: 0,
          netIncentive: 0,
        };
        existing.qtySold += Number(it.qty || 0);
        existing.netQty += Number(it.qty || 0);
        existing.netIncentive += inc;
        acc.itemMap.set(it.productId, existing);
      }
    }

    for (const rf of refunds) {
      const targetSalesmanId = rf.originalInvoice?.salesmanId || rf.createdById;
      if (!targetSalesmanId) continue;
      const acc = ensureAcc(targetSalesmanId);
      acc.returnsTotal += Number(rf.total || 0);

      for (const it of rf.items) {
        if (isTileCategory(it.product?.category)) {
          acc.tilesReturnsTotal += Number(it.total || 0);
        }
        const snapDed = Number(it.incentiveDeducted || 0);
        const fallbackDed =
          Number(it.qty || 0) * Number(it.product?.incentivePerUnit || 0);
        const ded = snapDed > 0 ? snapDed : fallbackDed;
        if (!it.productId || ded <= 0) continue;
        const existing = acc.itemMap.get(it.productId) || {
          productId: it.productId,
          productName: it.product?.name || 'Product',
          unit: it.product?.unit || 'unit',
          qtySold: 0,
          qtyReturned: 0,
          netQty: 0,
          netIncentive: 0,
        };
        existing.qtyReturned += Number(it.qty || 0);
        existing.netQty = Math.max(0, existing.netQty - Number(it.qty || 0));
        existing.netIncentive = Math.max(0, existing.netIncentive - ded);
        acc.itemMap.set(it.productId, existing);
      }
    }

    const payoutsByStaff = new Map<string, typeof payouts>();
    for (const p of payouts) {
      const list = payoutsByStaff.get(p.salesmanId) || [];
      list.push(p);
      payoutsByStaff.set(p.salesmanId, list);
    }

    const rawEntries = staff
      .map((u) => {
        const acc = staffAcc.get(u.id) || {
          invoiceCount: 0,
          grossSales: 0,
          returnsTotal: 0,
          tilesGrossSales: 0,
          tilesReturnsTotal: 0,
          itemMap: new Map(),
        };
        const netSales = Math.max(0, Math.round(acc.grossSales - acc.returnsTotal));
        const tilesNetSales = Math.max(
          0,
          Math.round(acc.tilesGrossSales - acc.tilesReturnsTotal),
        );
        const tilesReward = Math.floor(tilesNetSales / 100000) * 500;
        const remainderTiles = tilesNetSales % 100000;
        const amountToNextTilesSlab = 100000 - remainderTiles;

        const tierInfo = this.computeTierReward(tilesNetSales, tiers, incentiveMode);
        const itemBreakdown = Array.from(acc.itemMap.values()).sort(
          (a, b) => b.netIncentive - a.netIncentive,
        );
        const itemReward = Math.round(
          itemBreakdown.reduce((s, item) => s + item.netIncentive, 0),
        );
        const combinedTierReward = tilesReward + tierInfo.tierReward;
        const totalEarned = combinedTierReward + itemReward;
        const staffPayouts = payoutsByStaff.get(u.id) || [];
        const paidAmount = Math.round(
          staffPayouts.reduce((s, p) => s + Number(p.totalAmount || 0), 0),
        );

        return {
          rank: 0,
          id: u.id,
          name: u.name,
          phone: u.phone,
          role: u.role,
          invoiceCount: acc.invoiceCount,
          grossSales: Math.round(acc.grossSales),
          returnsTotal: Math.round(acc.returnsTotal),
          netSales,
          tilesNetSales,
          tilesReward,
          amountToNextTilesSlab,
          avgOrderValue:
            acc.invoiceCount > 0 ? Math.round(netSales / acc.invoiceCount) : 0,
          tierReward: combinedTierReward,
          matchedTier: tierInfo.matchedTier,
          nextTier: tierInfo.nextTier,
          amountToNextTier: Math.round(tierInfo.amountToNextTier),
          itemReward,
          itemBreakdown,
          totalEarned,
          paidAmount,
          balancePayable: Math.max(0, totalEarned - paidAmount),
          payouts: staffPayouts.map((p) => ({
            id: p.id,
            totalAmount: Number(p.totalAmount),
            paidMode: p.paidMode,
            paidAt: p.paidAt,
            notes: p.notes,
          })),
        } satisfies StaffIncentiveEntry;
      })
      .filter((u) => u.invoiceCount > 0 || u.role === Role.SALESMAN || u.paidAmount > 0)
      .sort((a, b) => b.netSales - a.netSales || b.invoiceCount - a.invoiceCount);

    rawEntries.forEach((entry, idx) => {
      entry.rank = idx + 1;
    });

    if (user?.role === Role.SALESMAN) {
      const myEntry = rawEntries.find((e) => e.id === user.id) || null;
      return {
        month,
        preset,
        periodLabel,
        fromDate,
        toDate,
        config: { incentiveTiers: tiers, incentiveMode },
        mySummary: myEntry,
        totalStaffCount: rawEntries.length,
      };
    }

    const totals = rawEntries.reduce(
      (acc, e) => {
        acc.totalGrossSales += e.grossSales;
        acc.totalReturns += e.returnsTotal;
        acc.totalNetSales += e.netSales;
        acc.totalTilesNetSales += e.tilesNetSales;
        acc.totalTierReward += e.tierReward;
        acc.totalItemReward += e.itemReward;
        acc.totalEarned += e.totalEarned;
        acc.totalPaid += e.paidAmount;
        acc.totalPayable += e.balancePayable;
        return acc;
      },
      {
        totalGrossSales: 0,
        totalReturns: 0,
        totalNetSales: 0,
        totalTilesNetSales: 0,
        totalTierReward: 0,
        totalItemReward: 0,
        totalEarned: 0,
        totalPaid: 0,
        totalPayable: 0,
      },
    );

    return {
      month,
      preset,
      periodLabel,
      fromDate,
      toDate,
      config: { incentiveTiers: tiers, incentiveMode },
      leaderboard: rawEntries,
      totals,
    };
  }

  async updateConfig(dto: UpdateIncentiveConfigDto) {
    const normalizedTiers = dto.incentiveTiers
      .map((t, idx) => ({
        id: t.id?.trim() || `tier_${idx + 1}`,
        label: t.label.trim() || `Target ₹${t.minSales.toLocaleString('en-IN')}`,
        minSales: Number(t.minSales),
        rewardAmount: Number(t.rewardAmount),
      }))
      .sort((a, b) => a.minSales - b.minSales);

    const mode =
      dto.incentiveMode === 'CUMULATIVE' ? 'CUMULATIVE' : 'HIGHEST_TIER';

    const updated = await this.prisma.companySetting.upsert({
      where: { id: 'default' },
      create: {
        id: 'default',
        incentiveTiers: normalizedTiers as unknown as Prisma.InputJsonValue,
        incentiveMode: mode,
      },
      update: {
        incentiveTiers: normalizedTiers as unknown as Prisma.InputJsonValue,
        incentiveMode: mode,
      },
    });

    this.cacheService.invalidatePrefix('settings:');
    this.cacheService.invalidatePrefix('incentives:');

    return {
      incentiveTiers: this.parseTiers(updated.incentiveTiers),
      incentiveMode: updated.incentiveMode,
    };
  }

  private getFinancialYear(date: Date = new Date()): string {
    const year = date.getFullYear();
    const month = date.getMonth();
    const startYear = month >= 3 ? year : year - 1;
    const endYear = startYear + 1;
    return `${String(startYear).slice(-2)}${String(endYear).slice(-2)}`;
  }

  async recordPayout(dto: RecordIncentivePayoutDto, actorId: string) {
    const salesman = await this.prisma.user.findUnique({
      where: { id: dto.salesmanId },
      select: { id: true, name: true },
    });
    if (!salesman) {
      throw new NotFoundException(`Salesman ${dto.salesmanId} not found`);
    }
    if (dto.totalAmount <= 0) {
      throw new BadRequestException('Payout amount must be greater than zero');
    }

    const payout = await this.prisma.$transaction(async (tx) => {
      let expenseId: string | null = null;
      if (dto.recordExpense !== false) {
        const now = new Date();
        const fy = this.getFinancialYear(now);
        const seq = await tx.expenseSequence.upsert({
          where: { financialYear: fy },
          update: { lastNumber: { increment: 1 } },
          create: { financialYear: fy, lastNumber: 1 },
        });
        const expenseNo = `EXP-${fy}-${String(seq.lastNumber).padStart(4, '0')}`;
        const exp = await tx.expense.create({
          data: {
            expenseNo,
            category: ExpenseCategory.SALARY_ADVANCE,
            amount: new Prisma.Decimal(dto.totalAmount.toFixed(2)),
            paymentMode: dto.paidMode || PaymentMode.CASH,
            paidTo: salesman.name,
            notes: `Sales Incentive (${dto.month})${dto.notes ? ` - ${dto.notes}` : ''}`,
            expenseDate: now,
            createdById: actorId,
          },
        });
        expenseId = exp.id;
      }

      return tx.incentivePayout.create({
        data: {
          salesmanId: dto.salesmanId,
          month: dto.month,
          tierReward: new Prisma.Decimal((dto.tierReward || 0).toFixed(2)),
          itemReward: new Prisma.Decimal((dto.itemReward || 0).toFixed(2)),
          totalAmount: new Prisma.Decimal(dto.totalAmount.toFixed(2)),
          netSalesSnapshot: new Prisma.Decimal(
            (dto.netSalesSnapshot || 0).toFixed(2),
          ),
          invoiceCountSnapshot: dto.invoiceCountSnapshot || 0,
          status: 'PAID',
          paidMode: dto.paidMode || PaymentMode.CASH,
          expenseId,
          paidById: actorId,
          notes: dto.notes || null,
        },
      });
    });

    this.cacheService.invalidatePrefix('incentives:');
    this.cacheService.invalidatePrefix('analytics:');
    this.cacheService.invalidatePrefix('expenses:');
    this.cacheService.invalidatePrefix('payments:');

    return payout;
  }
}
