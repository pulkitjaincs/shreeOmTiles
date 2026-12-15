import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CacheService } from '../common/cache.service';
import {
  PaymentMode,
  PaymentStatus,
  CreditType,
  CreditStatus,
  PaymentType,
  Role,
  InvoiceStatus,
  DeliveryStatus,
  Prisma,
} from '@prisma/client';
import {
  DailyReportPayload,
  generateDailyReportPdf,
} from './pdf/daily-report-pdf.generator';

interface DriverCashDeliveryItem {
  id: string;
  cashCollected: Prisma.Decimal | number | null;
  cashCollectedAt: Date | null;
  driver?: { id: string; name: string; phone: string } | null;
  invoice?: { invoiceNo: string; party?: { name: string } | null } | null;
}

interface SalesStaffItem {
  id: string;
  name: string;
  phone: string;
  role: Role;
}

interface RecentPaymentItem {
  id: string;
  invoiceId: string | null;
  mode: PaymentMode;
  type?: string;
  amount: Prisma.Decimal | number;
  status: PaymentStatus;
  paidAt: Date | null;
  createdAt: Date;
  invoice?: {
    invoiceNo: string;
    party?: { name: string } | null;
    deliveries?: Array<{
      cashHandedOver: boolean;
      driver?: { id: string; name: string } | null;
    }>;
  } | null;
  party?: { name: string } | null;
  confirmedBy?: { id: string; name: string } | null;
}

interface ReceivableLedgerItem {
  partyId: string;
  party: { id: string; name: string; phone: string | null };
  amountDue: Prisma.Decimal | number;
  dueDate: Date | null;
  invoice?: { invoiceNo: string } | null;
  status: CreditStatus;
}

interface SalesmanRecentInvoiceItem {
  id: string;
  invoiceNo: string;
  party: { name: string; phone: string };
  total: Prisma.Decimal | number;
  status: InvoiceStatus;
  paymentMode: PaymentMode | null;
  invoiceDate?: Date;
  createdAt: Date;
}

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cacheService: CacheService,
  ) {}

  async getSummary() {
    // Executive summary cache: 30 minutes (1800 seconds)
    return this.cacheService.wrap('analytics:summary', 1800, async () => {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const todayEnd = new Date();
      todayEnd.setHours(23, 59, 59, 999);

      const [
        revenueAgg,
        todayInvoices,
        totalInvoices,
        upiAgg,
        creditAgg,
        driverCashDeliveries,
        confirmedInflowsAgg,
        confirmedOutflowsAgg,
        refundAgg,
        productCount,
        partyCount,
      ] = await Promise.all([
        // 1. Total Revenue (excl cancelled/draft)
        this.prisma.invoice.aggregate({
          where: {
            status: { notIn: [InvoiceStatus.CANCELLED, InvoiceStatus.DRAFT] },
          },
          _sum: { total: true },
        }),
        // Today Invoices
        this.prisma.invoice.count({
          where: {
            invoiceDate: { gte: today, lte: todayEnd },
            status: { notIn: [InvoiceStatus.CANCELLED, InvoiceStatus.DRAFT] },
          },
        }),
        // Total Invoices
        this.prisma.invoice.count({
          where: {
            status: { notIn: [InvoiceStatus.CANCELLED, InvoiceStatus.DRAFT] },
          },
        }),
        // 2. Pending UPI
        this.prisma.payment.aggregate({
          where: { mode: PaymentMode.UPI, status: PaymentStatus.PENDING },
          _sum: { amount: true },
        }),
        // 3. Outstanding Credit (RECEIVABLES ONLY)
        this.prisma.creditLedger.aggregate({
          where: {
            type: CreditType.RECEIVABLE,
            status: { in: ['UNPAID', 'PARTIAL', 'OVERDUE'] },
          },
          _sum: { amountDue: true },
        }),
        // 4. Cash to be collected from drivers (driver collected from customer, not yet handed over to owner)
        this.prisma.delivery.findMany({
          where: {
            cashHandedOver: false,
            cashCollected: { gt: 0 },
            status: DeliveryStatus.DELIVERED,
          },
          include: {
            driver: { select: { id: true, name: true, phone: true } },
            invoice: {
              select: { invoiceNo: true, party: { select: { name: true } } },
            },
          },
        }),
        // 5. Total Actual Transactions (Confirmed Inflow Payments)
        this.prisma.payment.aggregate({
          where: {
            status: PaymentStatus.CONFIRMED,
            type: PaymentType.INFLOW,
            mode: { not: PaymentMode.CREDIT },
            NOT: { notes: { contains: 'Store Credit', mode: 'insensitive' } },
          },
          _sum: { amount: true },
          _count: { id: true },
        }),
        // Confirmed Outflow Payments (Refunds / Payouts)
        this.prisma.payment.aggregate({
          where: {
            status: PaymentStatus.CONFIRMED,
            type: PaymentType.OUTFLOW,
            mode: { not: PaymentMode.CREDIT },
            NOT: { notes: { contains: 'Store Credit', mode: 'insensitive' } },
          },
          _sum: { amount: true },
        }),
        // Total Refunds (Credit Notes)
        this.prisma.refundInvoice.aggregate({
          _sum: { total: true },
        }),
        // 6. Total Products & Total Parties
        this.prisma.product.count(),
        this.prisma.party.count(),
      ]);

      const totalRevenue = Math.max(
        0,
        Number(revenueAgg._sum.total || 0) - Number(refundAgg._sum.total || 0),
      );
      const pendingUpi = Number(upiAgg._sum.amount || 0);
      const outstandingCredit = Number(creditAgg._sum.amountDue || 0);
      const cashToBeCollectedFromDrivers = driverCashDeliveries.reduce(
        (sum, d) => sum + Number(d.cashCollected || 0),
        0,
      );
      const actualTransactionsTotal = Math.max(
        0,
        Number(confirmedInflowsAgg._sum.amount || 0) -
          Number(confirmedOutflowsAgg._sum.amount || 0),
      );
      const actualTransactionsCount = confirmedInflowsAgg._count.id;

      return {
        totalRevenue,
        todayInvoices,
        totalInvoices,
        pendingUpi,
        outstandingCredit,
        cashToBeCollectedFromDrivers,
        pendingDriverDeliveries: driverCashDeliveries.map((d) => ({
          id: d.id,
          invoiceNo: d.invoice.invoiceNo,
          partyName: d.invoice.party.name,
          driverName: d.driver?.name || 'Driver',
          amount: Number(d.cashCollected || 0),
          cashCollectedAt: d.cashCollectedAt,
        })),
        actualTransactionsTotal,
        actualTransactionsCount,
        productCount,
        partyCount,
      };
    });
  }

  async getRecentTransactions(limit = 15) {
    const payments = await this.prisma.payment.findMany({
      where: {
        status: PaymentStatus.CONFIRMED,
        mode: { not: PaymentMode.CREDIT },
        NOT: { notes: { contains: 'Store Credit', mode: 'insensitive' } },
      },
      orderBy: { paidAt: 'desc' },
      take: limit,
      include: {
        invoice: {
          include: {
            party: true,
            deliveries: {
              where: { cashHandedOver: true },
              include: {
                driver: { select: { id: true, name: true, phone: true } },
              },
            },
          },
        },
        confirmedBy: { select: { id: true, name: true, role: true } },
      },
    });

    return payments.map((p) => {
      const deliveryWithDriver = p.invoice?.deliveries?.find(
        (d) => d.cashHandedOver,
      );
      return {
        id: p.id,
        invoiceId: p.invoiceId,
        invoiceNo: p.invoice?.invoiceNo || 'N/A',
        partyName: p.invoice?.party?.name || 'Customer',
        mode: p.mode,
        amount: Number(p.amount),
        status: p.status,
        paidAt: p.paidAt || p.createdAt,
        driverName: deliveryWithDriver?.driver?.name || null,
        confirmedByName: p.confirmedBy?.name || 'Owner / Cashier',
      };
    });
  }

  async getCategorySplit() {
    return this.prisma.$queryRaw<Array<{ name: string; value: number }>>`
      SELECT 
        COALESCE(p.category, 'Other') AS name, 
        ROUND(COALESCE(SUM(
          CASE 
            WHEN inv.subtotal > 0 THEN (ii.total / inv.subtotal) * inv.total
            ELSE ii.total 
          END
        ), 0))::int AS value
      FROM "InvoiceItem" ii
      LEFT JOIN "Product" p ON ii."productId" = p.id
      JOIN "Invoice" inv ON ii."invoiceId" = inv.id
      WHERE inv.status NOT IN ('CANCELLED', 'DRAFT')
      GROUP BY COALESCE(p.category, 'Other')
      ORDER BY value DESC
    `;
  }

  async getPaymentSplit() {
    const payments = await this.prisma.payment.findMany({
      where: {
        status: PaymentStatus.CONFIRMED,
        type: PaymentType.INFLOW,
        mode: { not: PaymentMode.CREDIT },
        NOT: { notes: { contains: 'Store Credit', mode: 'insensitive' } },
      },
      select: { mode: true, amount: true, invoiceId: true },
    });

    const splitMap = new Map<
      string,
      { value: number; invoiceIds: Set<string> }
    >();
    for (const payment of payments) {
      const current = splitMap.get(payment.mode) || {
        value: 0,
        invoiceIds: new Set<string>(),
      };
      current.value += Number(payment.amount);
      if (payment.invoiceId) current.invoiceIds.add(payment.invoiceId);
      splitMap.set(payment.mode, current);
    }

    return Array.from(splitMap.entries()).map(([name, data]) => ({
      name,
      value: Math.round(data.value),
      count: data.invoiceIds.size,
    }));
  }

  async getSalesmanPerformance() {
    const staff = await this.prisma.user.findMany({
      where: {
        role: { in: [Role.SALESMAN, Role.ADMIN, Role.OWNER] },
        isActive: true,
      },
      select: { id: true, name: true, role: true },
    });

    const salesByStaff = await this.prisma.$queryRaw<
      Array<{ salesmanId: string; count: number; total: number }>
    >`
      SELECT 
        "salesmanId", 
        COUNT(id)::int AS count, 
        ROUND(COALESCE(SUM(total), 0))::int AS total
      FROM "Invoice"
      WHERE "status" NOT IN ('CANCELLED', 'DRAFT')
      GROUP BY "salesmanId"
    `;

    const map = new Map<string, { count: number; total: number }>();
    for (const s of salesByStaff) {
      map.set(s.salesmanId, { count: s.count, total: s.total });
    }

    return staff
      .map((u) => {
        const stats = map.get(u.id) || { count: 0, total: 0 };
        return {
          id: u.id,
          name: u.name,
          role: u.role,
          invoiceCount: stats.count,
          totalSales: stats.total,
        };
      })
      .filter((u) => u.invoiceCount > 0 || u.role === Role.SALESMAN)
      .sort((a, b) => b.totalSales - a.totalSales);
  }

  async getDashboard(
    query: { from?: string; to?: string; preset?: string; month?: string },
    user?: { id: string; role: Role },
  ) {
    const cacheKey = `analytics:dashboard:${user?.id || 'ALL'}:${JSON.stringify(query || {})}`;
    // Executive dashboard cache: 30 minutes (1800 seconds)
    return this.cacheService.wrap(cacheKey, 1800, async () => {
      const isSalesman = user?.role === Role.SALESMAN;
      const salesmanId = user?.id;
      const salesmanScope =
        isSalesman && salesmanId ? { salesmanId } : undefined;

      const now = new Date();
      let startDate: Date | undefined;
      let endDate: Date | undefined;
      const preset = query.preset || (query.from ? 'custom' : 'all');

      if (preset === 'today') {
        startDate = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate(),
          0,
          0,
          0,
          0,
        );
        endDate = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate(),
          23,
          59,
          59,
          999,
        );
      } else if (preset === '7d') {
        startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        endDate = now;
      } else if (preset === '30d') {
        startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        endDate = now;
      } else if (preset === 'month') {
        if (query.month && /^\d{4}-\d{2}$/.test(query.month)) {
          const [yStr, mStr] = query.month.split('-');
          const yNum = parseInt(yStr, 10);
          const mIdx = parseInt(mStr, 10) - 1;
          const lastDay = new Date(Date.UTC(yNum, mIdx + 1, 0)).getUTCDate();
          startDate = new Date(`${query.month}-01T00:00:00.000+05:30`);
          endDate = new Date(
            `${query.month}-${String(lastDay).padStart(2, '0')}T23:59:59.999+05:30`,
          );
        } else {
          startDate = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
          endDate = now;
        }
      } else if (query.from && query.to) {
        startDate = new Date(query.from);
        endDate = new Date(query.to);
        endDate.setHours(23, 59, 59, 999);
      }

      const dateFilter =
        startDate && endDate ? { gte: startDate, lte: endDate } : undefined;

      // Previous period for delta calculation if date range is bounded
      let prevStartDate: Date | undefined;
      let prevEndDate: Date | undefined;
      if (startDate && endDate) {
        const spanMs = endDate.getTime() - startDate.getTime();
        prevEndDate = new Date(startDate.getTime() - 1);
        prevStartDate = new Date(prevEndDate.getTime() - spanMs);
      }
      const prevDateFilter =
        prevStartDate && prevEndDate
          ? { gte: prevStartDate, lte: prevEndDate }
          : undefined;

      const todayStart = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        0,
        0,
        0,
        0,
      );
      const todayEnd = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate(),
        23,
        59,
        59,
        999,
      );

      // Trend bounds: for 'all' or long spans, default to last 14 days
      const trendDays =
        preset === 'today'
          ? 1
          : preset === '7d'
            ? 7
            : preset === '30d'
              ? 30
              : 14;
      const trendStart =
        startDate || new Date(now.getTime() - trendDays * 24 * 60 * 60 * 1000);
      const trendEnd = endDate || now;

      // Dynamic SQL conditions for PostgreSQL query plan optimization (avoids $1 IS NULL index invalidation)
      const salesmanSalesConditions: Prisma.Sql[] = [
        Prisma.sql`"status" NOT IN ('CANCELLED', 'DRAFT')`,
      ];
      if (startDate) {
        salesmanSalesConditions.push(Prisma.sql`"invoiceDate" >= ${startDate}`);
      }
      if (endDate) {
        salesmanSalesConditions.push(Prisma.sql`"invoiceDate" <= ${endDate}`);
      }
      const salesmanSalesWhere =
        salesmanSalesConditions.length > 0
          ? Prisma.sql`WHERE ${Prisma.join(salesmanSalesConditions, ' AND ')}`
          : Prisma.empty;

      const categorySplitConditions: Prisma.Sql[] = [
        Prisma.sql`inv."status" NOT IN ('CANCELLED', 'DRAFT')`,
      ];
      if (startDate) {
        categorySplitConditions.push(
          Prisma.sql`inv."invoiceDate" >= ${startDate}`,
        );
      }
      if (endDate) {
        categorySplitConditions.push(
          Prisma.sql`inv."invoiceDate" <= ${endDate}`,
        );
      }
      if (salesmanScope?.salesmanId) {
        categorySplitConditions.push(
          Prisma.sql`inv."salesmanId" = ${salesmanScope.salesmanId}`,
        );
      }
      const categorySplitWhere =
        categorySplitConditions.length > 0
          ? Prisma.sql`WHERE ${Prisma.join(categorySplitConditions, ' AND ')}`
          : Prisma.empty;

      const trendInvoicesConditions: Prisma.Sql[] = [
        Prisma.sql`"invoiceDate" >= ${trendStart}`,
        Prisma.sql`"invoiceDate" <= ${trendEnd}`,
        Prisma.sql`status NOT IN ('CANCELLED', 'DRAFT')`,
      ];
      if (salesmanScope?.salesmanId) {
        trendInvoicesConditions.push(
          Prisma.sql`"salesmanId" = ${salesmanScope.salesmanId}`,
        );
      }
      const trendInvoicesWhere = Prisma.sql`WHERE ${Prisma.join(trendInvoicesConditions, ' AND ')}`;

      const [
        revenueAgg,
        prevRevenueAgg,
        periodRefundAgg,
        todayInvoicesCount,
        totalInvoicesCount,
        confirmedInflowsAgg,
        confirmedOutflowsAgg,
        receivablesAgg,
        payablesAgg,
        pendingUpiAgg,
        driverCashDeliveries,
        productCount,
        partyCount,
        salesmanSalesRaw,
        allSalesStaff,
        paymentSplitPayments,
        categorySplitRaw,
        recentPayments,
        topReceivablesLedgers,
        creditStatusRaw,
        trendInvoicesRaw,
        trendPaymentsRaw,
        trendCreditsRaw,
        salesmanRecentInvoices,
      ] = await Promise.all([
        // Current Period Invoiced Revenue & Count
        this.prisma.invoice.aggregate({
          where: {
            status: { notIn: [InvoiceStatus.CANCELLED, InvoiceStatus.DRAFT] },
            ...(salesmanScope || {}),
            ...(dateFilter ? { invoiceDate: dateFilter } : {}),
          },
          _sum: { total: true },
          _count: { id: true },
        }),
        // Previous Period Revenue & Count (for delta)
        prevDateFilter
          ? this.prisma.invoice.aggregate({
              where: {
                status: {
                  notIn: [InvoiceStatus.CANCELLED, InvoiceStatus.DRAFT],
                },
                ...(salesmanScope || {}),
                invoiceDate: prevDateFilter,
              },
              _sum: { total: true },
              _count: { id: true },
            })
          : Promise.resolve({ _sum: { total: null }, _count: { id: 0 } }),
        // Period Refunds (Credit Notes)
        this.prisma.refundInvoice.aggregate({
          where: {
            ...(dateFilter ? { createdAt: dateFilter } : {}),
            ...(salesmanScope
              ? { originalInvoice: { salesmanId: salesmanScope.salesmanId } }
              : {}),
          },
          _sum: { total: true },
        }),
        // Invoices Created Today
        this.prisma.invoice.count({
          where: {
            status: { notIn: [InvoiceStatus.CANCELLED, InvoiceStatus.DRAFT] },
            ...(salesmanScope || {}),
            invoiceDate: { gte: todayStart, lte: todayEnd },
          },
        }),
        // All-Time Invoices Count
        this.prisma.invoice.count({
          where: {
            status: { notIn: [InvoiceStatus.CANCELLED, InvoiceStatus.DRAFT] },
            ...(salesmanScope || {}),
          },
        }),
        // Confirmed Inflow Collections
        isSalesman
          ? Promise.resolve({ _sum: { amount: null }, _count: { id: 0 } })
          : this.prisma.payment.aggregate({
              where: {
                status: PaymentStatus.CONFIRMED,
                type: PaymentType.INFLOW,
                mode: { not: PaymentMode.CREDIT },
                NOT: {
                  notes: { contains: 'Store Credit', mode: 'insensitive' },
                },
                ...(dateFilter ? { paidAt: dateFilter } : {}),
              },
              _sum: { amount: true },
              _count: { id: true },
            }),
        // Confirmed Outflow Collections (Refunds / Payouts)
        isSalesman
          ? Promise.resolve({ _sum: { amount: null } })
          : this.prisma.payment.aggregate({
              where: {
                status: PaymentStatus.CONFIRMED,
                type: PaymentType.OUTFLOW,
                mode: { not: PaymentMode.CREDIT },
                NOT: {
                  notes: { contains: 'Store Credit', mode: 'insensitive' },
                },
                ...(dateFilter ? { paidAt: dateFilter } : {}),
              },
              _sum: { amount: true },
            }),
        // Customer Receivables (Dues to Store) - only for Owner/Admin
        isSalesman
          ? Promise.resolve({ _sum: { amountDue: null }, _count: { id: 0 } })
          : this.prisma.creditLedger.aggregate({
              where: {
                type: CreditType.RECEIVABLE,
                status: {
                  in: [
                    CreditStatus.UNPAID,
                    CreditStatus.PARTIAL,
                    CreditStatus.OVERDUE,
                  ],
                },
              },
              _sum: { amountDue: true },
              _count: { id: true },
            }),
        // Store Payables (Dues we owe to Parties) - only for Owner/Admin
        isSalesman
          ? Promise.resolve({ _sum: { amountDue: null }, _count: { id: 0 } })
          : this.prisma.creditLedger.aggregate({
              where: {
                type: CreditType.PAYABLE,
                status: {
                  in: [
                    CreditStatus.UNPAID,
                    CreditStatus.PARTIAL,
                    CreditStatus.OVERDUE,
                  ],
                },
              },
              _sum: { amountDue: true },
              _count: { id: true },
            }),
        // Pending UPI payments
        isSalesman
          ? Promise.resolve({ _sum: { amount: null } })
          : this.prisma.payment.aggregate({
              where: { mode: PaymentMode.UPI, status: PaymentStatus.PENDING },
              _sum: { amount: true },
            }),
        // Real-time Cash with drivers - only for Owner/Admin
        isSalesman
          ? Promise.resolve<DriverCashDeliveryItem[]>([])
          : this.prisma.delivery.findMany({
              where: {
                cashHandedOver: false,
                cashCollected: { gt: 0 },
              },
              include: {
                driver: { select: { id: true, name: true, phone: true } },
                invoice: {
                  select: {
                    invoiceNo: true,
                    party: { select: { name: true } },
                  },
                },
              },
            }),
        // Product & Party directory count
        this.prisma.product.count(),
        this.prisma.party.count(),
        // Salesman breakdown via SQL GROUP BY (Zero in-memory array allocation)
        isSalesman
          ? Promise.resolve<
              Array<{ salesmanId: string; count: number; total: number }>
            >([])
          : this.prisma.$queryRaw<
              Array<{ salesmanId: string; count: number; total: number }>
            >`
            SELECT "salesmanId", COUNT(id)::int AS count, ROUND(COALESCE(SUM(total), 0))::int AS total
            FROM "Invoice"
            ${salesmanSalesWhere}
            GROUP BY "salesmanId"
          `,
        // All sales staff (Salesman, Admin, Owner)
        isSalesman
          ? Promise.resolve<SalesStaffItem[]>([])
          : this.prisma.user.findMany({
              where: {
                role: { in: [Role.SALESMAN, Role.ADMIN, Role.OWNER] },
                isActive: true,
              },
              select: { id: true, name: true, phone: true, role: true },
              orderBy: { name: 'asc' },
            }),
        // Payment mode split
        this.prisma.payment.findMany({
          where: {
            status: PaymentStatus.CONFIRMED,
            type: PaymentType.INFLOW,
            mode: { not: PaymentMode.CREDIT },
            NOT: { notes: { contains: 'Store Credit', mode: 'insensitive' } },
            ...(dateFilter ? { paidAt: dateFilter } : {}),
            ...(salesmanScope
              ? { invoice: { salesmanId: salesmanScope.salesmanId } }
              : {}),
          },
          select: { mode: true, amount: true, invoiceId: true },
          take: 500,
        }),
        // Category split via SQL GROUP BY (Zero full table scan)
        this.prisma.$queryRaw<Array<{ name: string; value: number }>>`
        SELECT 
          COALESCE(p.category, 'General') AS name, 
          ROUND(COALESCE(SUM(
            CASE 
              WHEN inv.subtotal > 0 THEN (ii.total / inv.subtotal) * inv.total
              ELSE ii.total 
            END
          ), 0))::int AS value
        FROM "InvoiceItem" ii
        LEFT JOIN "Product" p ON ii."productId" = p.id
        JOIN "Invoice" inv ON ii."invoiceId" = inv.id
        ${categorySplitWhere}
        GROUP BY COALESCE(p.category, 'General')
        ORDER BY value DESC
      `,
        // Recent confirmed payments - only for Owner/Admin
        isSalesman
          ? Promise.resolve<RecentPaymentItem[]>([])
          : this.prisma.payment.findMany({
              where: {
                status: PaymentStatus.CONFIRMED,
                mode: { not: PaymentMode.CREDIT },
                NOT: {
                  notes: { contains: 'Store Credit', mode: 'insensitive' },
                },
              },
              orderBy: { paidAt: 'desc' },
              take: 12,
              include: {
                invoice: {
                  include: {
                    party: true,
                    deliveries: {
                      where: { cashHandedOver: true },
                      include: { driver: { select: { id: true, name: true } } },
                    },
                  },
                },
                party: true,
                confirmedBy: { select: { id: true, name: true } },
              },
            }),
        // Top pending receivables - only for Owner/Admin
        isSalesman
          ? Promise.resolve<ReceivableLedgerItem[]>([])
          : this.prisma.creditLedger.findMany({
              where: {
                type: CreditType.RECEIVABLE,
                status: {
                  in: [
                    CreditStatus.UNPAID,
                    CreditStatus.PARTIAL,
                    CreditStatus.OVERDUE,
                  ],
                },
              },
              orderBy: { amountDue: 'desc' },
              take: 6,
              include: {
                party: { select: { id: true, name: true, phone: true } },
                invoice: { select: { invoiceNo: true } },
              },
            }),
        // Credit status breakdown combined into 1 SQL GROUP BY query (Replaces 3 individual queries)
        isSalesman
          ? Promise.resolve<
              Array<{ status: string; count: number; total: number }>
            >([])
          : this.prisma.$queryRaw<
              Array<{ status: string; count: number; total: number }>
            >`
            SELECT status, COUNT(id)::int AS count, ROUND(COALESCE(SUM("amountDue"), 0))::int AS total
            FROM "CreditLedger"
            WHERE type = 'RECEIVABLE' AND status IN ('UNPAID', 'PARTIAL', 'OVERDUE')
            GROUP BY status
          `,
        // Trend: Invoices in trend window aggregated by day (Zero in-memory array loops)
        this.prisma.$queryRaw<Array<{ day: string; total: number }>>`
        SELECT 
          TO_CHAR("invoiceDate", 'YYYY-MM-DD') AS day,
          ROUND(COALESCE(SUM(total), 0))::int AS total
        FROM "Invoice"
        ${trendInvoicesWhere}
        GROUP BY TO_CHAR("invoiceDate", 'YYYY-MM-DD')
      `,
        // Trend: Confirmed Net Payments in trend window aggregated by day
        isSalesman
          ? Promise.resolve<Array<{ day: string; amount: number }>>([])
          : this.prisma.$queryRaw<Array<{ day: string; amount: number }>>`
            SELECT 
              TO_CHAR("paidAt", 'YYYY-MM-DD') AS day,
              ROUND(COALESCE(SUM(CASE WHEN type = 'INFLOW' THEN amount ELSE -amount END), 0))::int AS amount
            FROM "Payment"
            WHERE status = 'CONFIRMED'
              AND mode != 'CREDIT'
              AND (notes IS NULL OR notes NOT ILIKE '%Store Credit%')
              AND "paidAt" >= ${trendStart} AND "paidAt" <= ${trendEnd}
            GROUP BY TO_CHAR("paidAt", 'YYYY-MM-DD')
          `,
        // Trend: Credits given in trend window aggregated by day
        isSalesman
          ? Promise.resolve<Array<{ day: string; amountDue: number }>>([])
          : this.prisma.$queryRaw<Array<{ day: string; amountDue: number }>>`
            SELECT 
              TO_CHAR("createdAt", 'YYYY-MM-DD') AS day,
              ROUND(COALESCE(SUM("amountDue"), 0))::int AS "amountDue"
            FROM "CreditLedger"
            WHERE type = 'RECEIVABLE'
              AND "createdAt" >= ${trendStart} AND "createdAt" <= ${trendEnd}
            GROUP BY TO_CHAR("createdAt", 'YYYY-MM-DD')
          `,
        // Salesman's recent invoices
        isSalesman && salesmanId
          ? (this.prisma.invoice.findMany({
              where: {
                salesmanId,
                status: {
                  notIn: [InvoiceStatus.CANCELLED, InvoiceStatus.DRAFT],
                },
                ...(dateFilter ? { invoiceDate: dateFilter } : {}),
              },
              orderBy: [{ invoiceDate: 'desc' }, { createdAt: 'desc' }],
              take: 10,
              include: { party: { select: { name: true, phone: true } } },
            }) as unknown as Promise<SalesmanRecentInvoiceItem[]>)
          : Promise.resolve<SalesmanRecentInvoiceItem[]>([]),
      ]);

      // Extract consolidated counts
      const periodInvoicesCount: number = Number(revenueAgg?._count?.id ?? 0);
      const prevInvoicesCount: number = Number(prevRevenueAgg?._count?.id ?? 0);
      const receivablesCount: number = Number(receivablesAgg?._count?.id ?? 0);
      const payablesCount: number = Number(payablesAgg?._count?.id ?? 0);

      // Format driver cash
      const cashToBeCollectedFromDrivers = driverCashDeliveries.reduce(
        (sum: number, d) => sum + Number(d.cashCollected || 0),
        0,
      );

      // Salesmen sales computation using direct SQL aggregated counts & totals
      const salesmanSalesMap = new Map<
        string,
        { count: number; total: number }
      >();
      for (const stat of salesmanSalesRaw) {
        salesmanSalesMap.set(stat.salesmanId, {
          count: stat.count,
          total: stat.total,
        });
      }

      const salesmenPerformanceRaw = allSalesStaff
        .map((u) => {
          const stats = salesmanSalesMap.get(u.id) || { count: 0, total: 0 };
          return {
            id: u.id,
            name: u.name,
            phone: u.phone,
            role: u.role,
            invoiceCount: stats.count,
            totalSales: Math.round(stats.total),
            avgOrderValue:
              stats.count > 0 ? Math.round(stats.total / stats.count) : 0,
          };
        })
        .filter((u) => u.invoiceCount > 0 || u.role === Role.SALESMAN)
        .sort((a, b) => b.totalSales - a.totalSales || b.invoiceCount - a.invoiceCount);

      const salesmenPerformance = salesmenPerformanceRaw.map((u, idx) => ({
        ...u,
        rank: idx + 1,
      }));

      // Calculate deltas
      const currentRevenue = isSalesman
        ? Number(revenueAgg._sum.total || 0)
        : Math.max(
            0,
            Number(revenueAgg._sum.total || 0) -
              Number(periodRefundAgg?._sum?.total || 0),
          );
      const prevRevenue = Number(prevRevenueAgg._sum.total || 0);
      let deltaRevenue: number | null = null;
      if (prevDateFilter && prevRevenue > 0) {
        deltaRevenue = Math.round(
          ((currentRevenue - prevRevenue) / prevRevenue) * 100,
        );
      }

      let deltaInvoices: number | null = null;
      if (prevDateFilter && prevInvoicesCount > 0) {
        deltaInvoices = Math.round(
          ((periodInvoicesCount - prevInvoicesCount) / prevInvoicesCount) * 100,
        );
      }

      // Category breakdown directly from SQL query
      const categorySplit = categorySplitRaw;

      // Payment split
      const paymentSplitMap = new Map<
        string,
        { value: number; invoiceIds: Set<string> }
      >();
      for (const payment of paymentSplitPayments) {
        const current = paymentSplitMap.get(payment.mode) || {
          value: 0,
          invoiceIds: new Set<string>(),
        };
        current.value += Number(payment.amount);
        if (payment.invoiceId) current.invoiceIds.add(payment.invoiceId);
        paymentSplitMap.set(payment.mode, current);
      }
      const paymentSplit = Array.from(paymentSplitMap.entries()).map(
        ([name, data]) => ({
          name,
          value: Math.round(data.value),
          count: data.invoiceIds.size,
        }),
      );

      // Credit status breakdown map from consolidated query
      const creditStatusMap = new Map<
        string,
        { count: number; total: number }
      >();
      for (const c of creditStatusRaw) {
        creditStatusMap.set(c.status, { count: c.count, total: c.total });
      }

      // Revenue Trend daily buckets (populated via direct O(1) key lookups)
      const bucketMap = new Map<
        string,
        {
          date: string;
          label: string;
          invoiced: number;
          collected: number;
          credit: number;
        }
      >();
      const curCursor = new Date(trendStart);
      curCursor.setHours(0, 0, 0, 0);
      const endCursor = new Date(trendEnd);
      endCursor.setHours(23, 59, 59, 999);

      while (curCursor <= endCursor) {
        const key = curCursor.toISOString().slice(0, 10);
        const label = curCursor.toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'short',
        });
        bucketMap.set(key, {
          date: key,
          label,
          invoiced: 0,
          collected: 0,
          credit: 0,
        });
        curCursor.setDate(curCursor.getDate() + 1);
      }

      for (const inv of trendInvoicesRaw) {
        const bucket = bucketMap.get(inv.day);
        if (bucket) {
          bucket.invoiced = inv.total;
        }
      }

      for (const p of trendPaymentsRaw) {
        const bucket = bucketMap.get(p.day);
        if (bucket) {
          bucket.collected = p.amount;
        }
      }

      for (const c of trendCreditsRaw) {
        const bucket = bucketMap.get(c.day);
        if (bucket) {
          bucket.credit = c.amountDue;
        }
      }

      const revenueTrend = Array.from(bucketMap.values());

      return {
        role: user?.role || Role.OWNER,
        filter: {
          preset,
          from: startDate?.toISOString() || null,
          to: endDate?.toISOString() || null,
        },
        kpi: {
          totalRevenue: currentRevenue,
          deltaRevenue,
          periodInvoices: periodInvoicesCount,
          deltaInvoices,
          todayInvoices: todayInvoicesCount,
          totalInvoices: totalInvoicesCount,
          totalCollected: Math.max(
            0,
            Number(confirmedInflowsAgg._sum?.amount || 0) -
              Number(confirmedOutflowsAgg?._sum?.amount || 0),
          ),
          totalCollectedCount: confirmedInflowsAgg._count?.id || 0,
          cashToBeCollectedFromDrivers,
          pendingDriverDeliveriesCount: driverCashDeliveries.length,
          receivablesTotal: Number(receivablesAgg._sum?.amountDue || 0),
          receivablesCount,
          payablesTotal: Number(payablesAgg._sum?.amountDue || 0),
          payablesCount,
          pendingUpi: Number(pendingUpiAgg._sum?.amount || 0),
          productCount,
          partyCount,
        },
        pendingDriverDeliveries: driverCashDeliveries.map((d) => ({
          id: d.id,
          invoiceNo: d.invoice?.invoiceNo || 'N/A',
          partyName: d.invoice?.party?.name || 'Customer',
          driverName: d.driver?.name || 'Driver',
          amount: Number(d.cashCollected || 0),
          cashCollectedAt: d.cashCollectedAt,
        })),
        revenueTrend,
        paymentSplit,
        categorySplit,
        salesmenPerformance,
        receivablesHealth: {
          unpaid: creditStatusMap.get('UNPAID') || { count: 0, total: 0 },
          partial: creditStatusMap.get('PARTIAL') || { count: 0, total: 0 },
          overdue: creditStatusMap.get('OVERDUE') || { count: 0, total: 0 },
          topPending: topReceivablesLedgers.map((l: ReceivableLedgerItem) => ({
            partyId: l.partyId,
            partyName: l.party.name,
            phone: l.party.phone,
            amountDue: Number(l.amountDue),
            dueDate: l.dueDate,
            invoiceNo: l.invoice?.invoiceNo || null,
            status: l.status,
          })),
        },
        recentTransactions: recentPayments.map((p) => {
          const deliveryWithDriver = p.invoice?.deliveries?.find(
            (d) => d.cashHandedOver,
          );
          return {
            id: p.id,
            invoiceId: p.invoiceId,
            invoiceNo: p.invoice?.invoiceNo || 'Direct',
            partyName:
              p.invoice?.party?.name || p.party?.name || 'Party / Vendor',
            mode: p.mode,
            type: p.type,
            amount: Number(p.amount),
            status: p.status,
            paidAt: p.paidAt || p.createdAt,
            driverName: deliveryWithDriver?.driver?.name || null,
            confirmedByName: p.confirmedBy?.name || 'Director / Cashier',
          };
        }),
        salesmanRecentInvoices: salesmanRecentInvoices.map((inv) => ({
          id: inv.id,
          invoiceNo: inv.invoiceNo,
          partyName: inv.party.name,
          partyPhone: inv.party.phone,
          total: Number(inv.total),
          status: inv.status,
          paymentMode: inv.paymentMode,
          invoiceDate: inv.invoiceDate || inv.createdAt,
          createdAt: inv.createdAt,
        })),
      };
    });
  }

  private getIstDateStr(d: Date = new Date()): string {
    const ist = new Date(d.getTime() + 330 * 60 * 1000);
    return ist.toISOString().slice(0, 10);
  }

  private getIstDayBounds(dateStr?: string): {
    dateKey: string;
    startOfDay: Date;
    endOfDay: Date;
  } {
    const dateKey =
      dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
        ? dateStr
        : this.getIstDateStr();
    return {
      dateKey,
      startOfDay: new Date(`${dateKey}T00:00:00.000+05:30`),
      endOfDay: new Date(`${dateKey}T23:59:59.999+05:30`),
    };
  }

  async getDayBook(dateStr?: string) {
    // Day Book cache: 30 minutes (1800 seconds)
    return this.cacheService.wrap(
      `analytics:day-book:${dateStr || 'today'}`,
      1800,
      async () => {
        const { dateKey, startOfDay, endOfDay } = this.getIstDayBounds(dateStr);

        // 1. Calculate opening cash in hand before this day
        const [prevCashIn, prevCashOut, prevExpenses] = await Promise.all([
          this.prisma.payment.aggregate({
            where: {
              mode: PaymentMode.CASH,
              status: PaymentStatus.CONFIRMED,
              type: PaymentType.INFLOW,
              NOT: { notes: { contains: 'Store Credit', mode: 'insensitive' } },
              OR: [
                { paidAt: { lt: startOfDay } },
                { paidAt: null, createdAt: { lt: startOfDay } },
              ],
            },
            _sum: { amount: true },
          }),
          this.prisma.payment.aggregate({
            where: {
              mode: PaymentMode.CASH,
              status: PaymentStatus.CONFIRMED,
              type: PaymentType.OUTFLOW,
              NOT: { notes: { contains: 'Store Credit', mode: 'insensitive' } },
              OR: [
                { paidAt: { lt: startOfDay } },
                { paidAt: null, createdAt: { lt: startOfDay } },
              ],
            },
            _sum: { amount: true },
          }),
          this.prisma.expense.aggregate({
            where: {
              paymentMode: PaymentMode.CASH,
              expenseDate: { lt: startOfDay },
            },
            _sum: { amount: true },
          }),
        ]);

        const openingCash =
          Number(prevCashIn._sum.amount || 0) -
          Number(prevCashOut._sum.amount || 0) -
          Number(prevExpenses._sum.amount || 0);

        // 2. Today's Transactions
        const [todayPayments, todayExpenses, todayPurchases] =
          await Promise.all([
            this.prisma.payment.findMany({
              where: {
                status: PaymentStatus.CONFIRMED,
                mode: { not: PaymentMode.CREDIT },
                NOT: {
                  notes: { contains: 'Store Credit', mode: 'insensitive' },
                },
                OR: [
                  { paidAt: { gte: startOfDay, lte: endOfDay } },
                  {
                    paidAt: null,
                    createdAt: { gte: startOfDay, lte: endOfDay },
                  },
                ],
              },
              include: {
                invoice: { include: { party: true } },
                party: true,
                confirmedBy: { select: { id: true, name: true } },
              },
              orderBy: { createdAt: 'asc' },
            }),
            this.prisma.expense.findMany({
              where: {
                expenseDate: { gte: startOfDay, lte: endOfDay },
              },
              include: {
                createdBy: { select: { id: true, name: true } },
              },
              orderBy: { expenseDate: 'asc' },
            }),
            this.prisma.purchase.findMany({
              where: {
                createdAt: { gte: startOfDay, lte: endOfDay },
              },
              include: {
                party: true,
              },
              orderBy: { createdAt: 'asc' },
            }),
          ]);

        let cashIn = 0;
        let cashOut = 0;
        let upiIn = 0;
        let upiOut = 0;
        let bankIn = 0;
        let bankOut = 0;
        let cardIn = 0;
        let cardOut = 0;
        let expenseCash = 0;

        for (const p of todayPayments) {
          if (
            p.mode === PaymentMode.CREDIT ||
            p.notes?.toLowerCase().includes('store credit')
          ) {
            continue;
          }
          const amt = Number(p.amount);
          if (p.mode === PaymentMode.CASH) {
            if (p.type === PaymentType.INFLOW) {
              cashIn += amt;
            } else {
              cashOut += amt;
            }
          } else if (p.mode === PaymentMode.UPI) {
            if (p.type === PaymentType.INFLOW) upiIn += amt;
            else upiOut += amt;
          } else if (p.mode === PaymentMode.BANK_TRANSFER) {
            if (p.type === PaymentType.INFLOW) bankIn += amt;
            else bankOut += amt;
          } else if (p.mode === PaymentMode.CARD) {
            if (p.type === PaymentType.INFLOW) cardIn += amt;
            else cardOut += amt;
          }
        }

        for (const exp of todayExpenses) {
          const amt = Number(exp.amount);
          if (exp.paymentMode === PaymentMode.CASH) {
            expenseCash += amt;
          }
        }

        const netCashFlow = cashIn - (cashOut + expenseCash);
        const closingCash = openingCash + netCashFlow;

        return {
          date: dateKey,
          summary: {
            openingCash,
            cashIn,
            cashOut,
            expenseCash,
            netCashFlow,
            closingCash,
            digital: {
              upiIn,
              bankIn,
              cardIn,
              totalDigital: Math.max(
                0,
                upiIn + bankIn + cardIn - (upiOut + bankOut + cardOut),
              ),
            },
          },
          transactions: {
            payments: todayPayments.map((p) => ({
              id: p.id,
              type: p.type,
              mode: p.mode,
              amount: Number(p.amount),
              partyName: p.invoice?.party?.name || p.party?.name || 'Customer',
              refNo: p.invoice?.invoiceNo || p.upiTxnRef || 'Direct',
              time: p.paidAt || p.createdAt,
              notes: p.notes,
            })),
            expenses: todayExpenses.map((e) => ({
              id: e.id,
              expenseNo: e.expenseNo,
              category: e.category,
              amount: Number(e.amount),
              paymentMode: e.paymentMode,
              paidTo: e.paidTo,
              time: e.expenseDate,
              notes: e.notes,
            })),
            purchases: todayPurchases.map((pu) => ({
              id: pu.id,
              purchaseNo: pu.purchaseNo,
              supplierName: pu.party?.name,
              amount: Number(pu.total),
              paymentMode: pu.paymentMode,
              time: pu.createdAt,
            })),
          },
        };
      },
    );
  }

  async getGstReports(month?: number, year?: number) {
    const now = new Date();
    const targetYear = year || now.getFullYear();
    const targetMonth = month ? month - 1 : now.getMonth();

    const startOfMonth = new Date(targetYear, targetMonth, 1);
    const endOfMonth = new Date(
      targetYear,
      targetMonth + 1,
      0,
      23,
      59,
      59,
      999,
    );

    const [invoices, purchases] = await Promise.all([
      this.prisma.invoice.findMany({
        where: {
          invoiceDate: { gte: startOfMonth, lte: endOfMonth },
          status: { not: InvoiceStatus.CANCELLED },
        },
        include: { party: true },
      }),
      this.prisma.purchase.findMany({
        where: {
          createdAt: { gte: startOfMonth, lte: endOfMonth },
        },
        include: { party: true },
      }),
    ]);

    let b2bTaxable = 0;
    let b2bTax = 0;
    let b2cTaxable = 0;
    let b2cTax = 0;

    let totalCgst = 0;
    let totalSgst = 0;
    let totalIgst = 0;

    for (const inv of invoices) {
      const taxable = Number(inv.subtotal) + Number(inv.transportCost);
      const tax = Number(inv.tax);
      const tb =
        (inv.taxBreakup as {
          cgst?: number;
          sgst?: number;
          igst?: number;
        } | null) || {};

      if (inv.party?.gstin && inv.party.gstin.trim().length >= 10) {
        b2bTaxable += taxable;
        b2bTax += tax;
      } else {
        b2cTaxable += taxable;
        b2cTax += tax;
      }

      totalCgst += Number(tb.cgst || 0);
      totalSgst += Number(tb.sgst || 0);
      totalIgst += Number(tb.igst || 0);
    }

    let purchaseTaxable = 0;
    let purchaseTax = 0;
    for (const pu of purchases) {
      purchaseTaxable += Number(pu.subtotal);
      purchaseTax += Number(pu.tax);
    }

    const netTaxPayable = Math.max(0, b2bTax + b2cTax - purchaseTax);

    return {
      period: {
        month: targetMonth + 1,
        year: targetYear,
        startDate: startOfMonth.toISOString().slice(0, 10),
        endDate: endOfMonth.toISOString().slice(0, 10),
      },
      gstr1: {
        b2b: {
          count: invoices.filter((i) => i.party?.gstin).length,
          taxableValue: b2bTaxable,
          taxAmount: b2bTax,
        },
        b2c: {
          count: invoices.filter((i) => !i.party?.gstin).length,
          taxableValue: b2cTaxable,
          taxAmount: b2cTax,
        },
        totalTaxable: b2bTaxable + b2cTaxable,
        totalTax: b2bTax + b2cTax,
        taxBreakup: {
          cgst: totalCgst,
          sgst: totalSgst,
          igst: totalIgst,
        },
      },
      gstr3b: {
        outwardTaxableSupplies: b2bTaxable + b2cTaxable,
        outwardTax: b2bTax + b2cTax,
        inwardTaxable: purchaseTaxable,
        inwardEligibleItc: purchaseTax,
        netTaxPayable,
      },
    };
  }

  async getDailyReportData(params: {
    date?: string;
    from?: string;
    to?: string;
  }): Promise<DailyReportPayload> {
    const fromKey =
      params.from && /^\d{4}-\d{2}-\d{2}$/.test(params.from)
        ? params.from
        : params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)
          ? params.date
          : this.getIstDateStr();
    const toKey =
      params.to && /^\d{4}-\d{2}-\d{2}$/.test(params.to)
        ? params.to
        : fromKey;
    const [normFrom, normTo] = fromKey <= toKey ? [fromKey, toKey] : [toKey, fromKey];
    const isSingleDay = normFrom === normTo;

    const startDate = new Date(`${normFrom}T00:00:00.000+05:30`);
    const endDate = new Date(`${normTo}T23:59:59.999+05:30`);

    const [
      dayBookBase,
      periodPayments,
      periodExpenses,
      periodPurchases,
      invoices,
      refunds,
    ] = await Promise.all([
      isSingleDay ? this.getDayBook(normFrom) : Promise.resolve(null),
      isSingleDay
        ? Promise.resolve([])
        : this.prisma.payment.findMany({
            where: {
              status: PaymentStatus.CONFIRMED,
              mode: { not: PaymentMode.CREDIT },
              NOT: { notes: { contains: 'Store Credit', mode: 'insensitive' } },
              OR: [
                { paidAt: { gte: startDate, lte: endDate } },
                { paidAt: null, createdAt: { gte: startDate, lte: endDate } },
              ],
            },
            include: {
              invoice: { include: { party: true } },
              party: true,
            },
            orderBy: { createdAt: 'asc' },
          }),
      isSingleDay
        ? Promise.resolve([])
        : this.prisma.expense.findMany({
            where: { expenseDate: { gte: startDate, lte: endDate } },
            orderBy: { expenseDate: 'asc' },
          }),
      isSingleDay
        ? Promise.resolve([])
        : this.prisma.purchase.findMany({
            where: { createdAt: { gte: startDate, lte: endDate } },
            include: { party: true },
            orderBy: { createdAt: 'asc' },
          }),
      this.prisma.invoice.findMany({
        where: {
          status: { notIn: [InvoiceStatus.CANCELLED, InvoiceStatus.DRAFT] },
          invoiceDate: { gte: startDate, lte: endDate },
        },
        include: {
          party: { select: { name: true } },
          salesman: { select: { id: true, name: true, role: true } },
          items: {
            include: {
              product: { select: { id: true, name: true, category: true, unit: true } },
            },
          },
        },
        orderBy: { invoiceDate: 'asc' },
      }),
      this.prisma.refundInvoice.findMany({
        where: { createdAt: { gte: startDate, lte: endDate } },
        include: {
          party: { select: { name: true } },
          originalInvoice: {
            select: {
              invoiceNo: true,
              salesmanId: true,
              salesman: { select: { id: true, name: true, role: true } },
            },
          },
          createdBy: { select: { id: true, name: true, role: true } },
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    // Sales & Category/Product aggregation
    let grossSales = 0;
    let totalDiscount = 0;
    let totalTax = 0;
    let cashSales = 0;
    let digitalSales = 0;
    let creditSales = 0;

    const categoryMap = new Map<string, { qty: number; revenue: number }>();
    const productMap = new Map<
      string,
      { name: string; category: string; unit: string; qty: number; revenue: number }
    >();
    const staffMap = new Map<
      string,
      { name: string; role: string; invoiceCount: number; grossSales: number; returnsTotal: number }
    >();

    for (const inv of invoices) {
      const invTotal = Number(inv.total || 0);
      grossSales += invTotal;
      totalDiscount += Number(inv.discountAmount || 0);
      totalTax += Number(inv.tax || 0);

      if (inv.paymentMode === PaymentMode.CASH) cashSales += invTotal;
      else if (
        inv.paymentMode === PaymentMode.UPI ||
        inv.paymentMode === PaymentMode.BANK_TRANSFER ||
        inv.paymentMode === PaymentMode.CARD
      ) {
        digitalSales += invTotal;
      } else {
        creditSales += invTotal;
      }

      if (inv.salesman) {
        const s = staffMap.get(inv.salesman.id) || {
          name: inv.salesman.name,
          role: inv.salesman.role,
          invoiceCount: 0,
          grossSales: 0,
          returnsTotal: 0,
        };
        s.invoiceCount += 1;
        s.grossSales += invTotal;
        staffMap.set(inv.salesman.id, s);
      }

      const invSub = Number(inv.subtotal || 0);
      for (const it of inv.items) {
        const qty = Number(it.qty || 0);
        const rawLine = Number(it.total || 0);
        const lineRev = invSub > 0 ? (rawLine / invSub) * invTotal : rawLine;
        const cat = it.product?.category || 'General';
        const catAcc = categoryMap.get(cat) || { qty: 0, revenue: 0 };
        catAcc.qty += qty;
        catAcc.revenue += lineRev;
        categoryMap.set(cat, catAcc);

        const prodKey = it.product?.id || it.product?.name || 'Custom';
        const prodAcc = productMap.get(prodKey) || {
          name: it.product?.name || 'Custom Item',
          category: cat,
          unit: it.product?.unit || 'unit',
          qty: 0,
          revenue: 0,
        };
        prodAcc.qty += qty;
        prodAcc.revenue += lineRev;
        productMap.set(prodKey, prodAcc);
      }
    }

    let returnsTotal = 0;
    for (const rf of refunds) {
      const rfTot = Number(rf.total || 0);
      returnsTotal += rfTot;
      const targetSalesman = rf.originalInvoice?.salesman || rf.createdBy;
      if (targetSalesman) {
        const s = staffMap.get(targetSalesman.id) || {
          name: targetSalesman.name,
          role: targetSalesman.role,
          invoiceCount: 0,
          grossSales: 0,
          returnsTotal: 0,
        };
        s.returnsTotal += rfTot;
        staffMap.set(targetSalesman.id, s);
      }
    }

    // Cash & Digital summary
    let cashSummary: DailyReportPayload['cashSummary'];
    let txns: DailyReportPayload['transactions'];

    if (isSingleDay && dayBookBase) {
      cashSummary = {
        openingCash: dayBookBase.summary.openingCash,
        cashIn: dayBookBase.summary.cashIn,
        cashOut: dayBookBase.summary.cashOut,
        expenseCash: dayBookBase.summary.expenseCash,
        netCashFlow: dayBookBase.summary.netCashFlow,
        closingCash: dayBookBase.summary.closingCash,
        digital: {
          upiIn: dayBookBase.summary.digital.upiIn,
          bankIn: dayBookBase.summary.digital.bankIn,
          cardIn: dayBookBase.summary.digital.cardIn || 0,
          totalDigital: dayBookBase.summary.digital.totalDigital,
        },
      };
      txns = {
        payments: dayBookBase.transactions.payments.map((p) => ({
          type: p.type,
          mode: p.mode,
          amount: p.amount,
          partyName: p.partyName,
          refNo: p.refNo,
          time: new Date(p.time).toISOString(),
          notes: p.notes,
        })),
        expenses: dayBookBase.transactions.expenses.map((e) => ({
          expenseNo: e.expenseNo || '-',
          category: e.category,
          amount: e.amount,
          paymentMode: e.paymentMode,
          paidTo: e.paidTo,
          time: new Date(e.time).toISOString(),
          notes: e.notes,
        })),
        purchases: dayBookBase.transactions.purchases.map((pu) => ({
          purchaseNo: pu.purchaseNo,
          supplierName: pu.supplierName || 'Supplier',
          amount: pu.amount,
          paymentMode: pu.paymentMode || 'CREDIT',
          time: new Date(pu.time).toISOString(),
        })),
      };
    } else {
      let cashIn = 0;
      let cashOut = 0;
      let upiIn = 0;
      let upiOut = 0;
      let bankIn = 0;
      let bankOut = 0;
      let cardIn = 0;
      let cardOut = 0;
      let expenseCash = 0;

      for (const p of periodPayments) {
        const amt = Number(p.amount);
        if (p.mode === PaymentMode.CASH) {
          if (p.type === PaymentType.INFLOW) cashIn += amt;
          else cashOut += amt;
        } else if (p.mode === PaymentMode.UPI) {
          if (p.type === PaymentType.INFLOW) upiIn += amt;
          else upiOut += amt;
        } else if (p.mode === PaymentMode.BANK_TRANSFER) {
          if (p.type === PaymentType.INFLOW) bankIn += amt;
          else bankOut += amt;
        } else if (p.mode === PaymentMode.CARD) {
          if (p.type === PaymentType.INFLOW) cardIn += amt;
          else cardOut += amt;
        }
      }
      for (const exp of periodExpenses) {
        if (exp.paymentMode === PaymentMode.CASH) {
          expenseCash += Number(exp.amount);
        }
      }
      const netCashFlow = cashIn - (cashOut + expenseCash);
      cashSummary = {
        openingCash: 0,
        cashIn,
        cashOut,
        expenseCash,
        netCashFlow,
        closingCash: netCashFlow,
        digital: {
          upiIn,
          bankIn,
          cardIn,
          totalDigital: Math.max(0, upiIn + bankIn + cardIn - (upiOut + bankOut + cardOut)),
        },
      };
      txns = {
        payments: periodPayments.map((p) => ({
          type: p.type,
          mode: p.mode,
          amount: Number(p.amount),
          partyName: p.invoice?.party?.name || p.party?.name || 'Customer',
          refNo: p.invoice?.invoiceNo || p.upiTxnRef || 'Direct',
          time: (p.paidAt || p.createdAt).toISOString(),
          notes: p.notes,
        })),
        expenses: periodExpenses.map((e) => ({
          expenseNo: e.expenseNo,
          category: e.category,
          amount: Number(e.amount),
          paymentMode: e.paymentMode,
          paidTo: e.paidTo,
          time: e.expenseDate.toISOString(),
          notes: e.notes,
        })),
        purchases: periodPurchases.map((pu) => ({
          purchaseNo: pu.purchaseNo,
          supplierName: pu.party?.name || 'Supplier',
          amount: Number(pu.total),
          paymentMode: pu.paymentMode || 'CREDIT',
          time: pu.createdAt.toISOString(),
        })),
      };
    }

    const salesStaff = Array.from(staffMap.values())
      .map((s) => ({
        rank: 0,
        name: s.name,
        role: s.role,
        invoiceCount: s.invoiceCount,
        grossSales: Math.round(s.grossSales),
        returnsTotal: Math.round(s.returnsTotal),
        netSales: Math.max(0, Math.round(s.grossSales - s.returnsTotal)),
      }))
      .sort((a, b) => b.netSales - a.netSales || b.invoiceCount - a.invoiceCount)
      .map((s, idx) => ({ ...s, rank: idx + 1 }));

    return {
      isSingleDay,
      fromDate: normFrom,
      toDate: normTo,
      label: isSingleDay ? normFrom : `${normFrom} to ${normTo}`,
      generatedAt: new Date().toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        dateStyle: 'medium',
        timeStyle: 'short',
      }),
      salesSummary: {
        invoiceCount: invoices.length,
        grossSales: Math.round(grossSales),
        totalDiscount: Math.round(totalDiscount),
        totalTax: Math.round(totalTax),
        returnsCount: refunds.length,
        returnsTotal: Math.round(returnsTotal),
        netSales: Math.max(0, Math.round(grossSales - returnsTotal)),
        cashSales: Math.round(cashSales),
        digitalSales: Math.round(digitalSales),
        creditSales: Math.round(creditSales),
      },
      cashSummary,
      categoryBreakdown: Array.from(categoryMap.entries())
        .map(([category, v]) => ({
          category,
          qty: Number(v.qty.toFixed(2)),
          revenue: Math.round(v.revenue),
        }))
        .sort((a, b) => b.revenue - a.revenue),
      productBreakdown: Array.from(productMap.values())
        .map((p) => ({
          ...p,
          qty: Number(p.qty.toFixed(2)),
          revenue: Math.round(p.revenue),
        }))
        .sort((a, b) => b.revenue - a.revenue),
      salesStaff,
      invoices: invoices.map((inv) => ({
        invoiceNo: inv.invoiceNo,
        date: inv.invoiceDate.toISOString(),
        partyName: inv.party?.name || 'Walk-in',
        salesmanName: inv.salesman?.name || '-',
        paymentMode: inv.paymentMode || inv.status,
        status: inv.status,
        total: Number(inv.total || 0),
      })),
      refunds: refunds.map((rf) => ({
        refundNo: rf.refundNo,
        date: rf.createdAt.toISOString(),
        partyName: rf.party?.name || 'Customer',
        originalInvoiceNo: rf.originalInvoice?.invoiceNo || '-',
        refundMode: rf.refundMode,
        total: Number(rf.total || 0),
      })),
      transactions: txns,
    };
  }

  async generateDailyReportPdf(params: {
    date?: string;
    from?: string;
    to?: string;
  }) {
    const payload = await this.getDailyReportData(params);
    return generateDailyReportPdf(payload);
  }
}
