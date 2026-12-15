import { PDFDocument, PDFPage, PDFFont, rgb, StandardFonts } from 'pdf-lib';
import { safePdfText } from '../../invoices/pdf/pdf-utils';

export interface DailyReportPayload {
  isSingleDay: boolean;
  fromDate: string;
  toDate: string;
  label: string;
  generatedAt: string;
  salesSummary: {
    invoiceCount: number;
    grossSales: number;
    totalDiscount: number;
    totalTax: number;
    returnsCount: number;
    returnsTotal: number;
    netSales: number;
    cashSales: number;
    digitalSales: number;
    creditSales: number;
  };
  cashSummary: {
    openingCash: number;
    cashIn: number;
    cashOut: number;
    expenseCash: number;
    netCashFlow: number;
    closingCash: number;
    digital: {
      upiIn: number;
      bankIn: number;
      cardIn: number;
      totalDigital: number;
    };
  };
  categoryBreakdown: Array<{
    category: string;
    qty: number;
    revenue: number;
  }>;
  productBreakdown: Array<{
    name: string;
    category: string;
    unit: string;
    qty: number;
    revenue: number;
  }>;
  salesStaff: Array<{
    rank: number;
    name: string;
    role: string;
    invoiceCount: number;
    grossSales: number;
    returnsTotal: number;
    netSales: number;
  }>;
  invoices: Array<{
    invoiceNo: string;
    date: string;
    partyName: string;
    salesmanName: string;
    paymentMode: string;
    status: string;
    total: number;
  }>;
  refunds: Array<{
    refundNo: string;
    date: string;
    partyName: string;
    originalInvoiceNo: string;
    refundMode: string;
    total: number;
  }>;
  transactions: {
    payments: Array<{
      type: string;
      mode: string;
      amount: number;
      partyName: string;
      refNo: string;
      time: string;
      notes?: string | null;
    }>;
    expenses: Array<{
      expenseNo: string;
      category: string;
      amount: number;
      paymentMode: string;
      paidTo?: string | null;
      time: string;
      notes?: string | null;
    }>;
    purchases: Array<{
      purchaseNo: string;
      supplierName: string;
      amount: number;
      paymentMode: string;
      time: string;
    }>;
  };
}

function fmtMoney(val: number): string {
  const num = Number(val || 0);
  const sign = num < 0 ? '-' : '';
  return `${sign}Rs. ${Math.abs(num).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtTime(iso: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function truncateToFit(
  text: string,
  font: PDFFont,
  size: number,
  maxWidth: number,
): string {
  const clean = safePdfText(text);
  if (font.widthOfTextAtSize(clean, size) <= maxWidth) return clean;
  let cut = clean;
  while (cut.length > 1 && font.widthOfTextAtSize(`${cut}...`, size) > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}...`;
}

export async function generateDailyReportPdf(
  data: DailyReportPayload,
): Promise<{ pdfBytes: Uint8Array; filename: string }> {
  const doc = await PDFDocument.create();
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);

  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const LEFT = 24;
  const RIGHT = PAGE_W - 24;
  const CONTENT_W = RIGHT - LEFT;
  const BOTTOM_MARGIN = 34;

  const black = rgb(0.08, 0.09, 0.12);
  const darkGray = rgb(0.3, 0.33, 0.38);
  const mutedGray = rgb(0.52, 0.55, 0.6);
  const border = rgb(0.84, 0.86, 0.9);
  const headerBg = rgb(0.94, 0.95, 0.97);
  const accentBg = rgb(0.95, 0.98, 0.96);
  const green = rgb(0.05, 0.48, 0.3);
  const red = rgb(0.75, 0.14, 0.18);

  const companyName = 'SHREE OM TILES';
  const companyAddress =
    process.env.COMPANY_ADDRESS ||
    'Shop no 3, Ashok Vihar palam vihar Road Gurgaon';
  const companyPhone = process.env.COMPANY_PHONE || '9212953538';
  const companyEmail = process.env.COMPANY_EMAIL || 'shreeomtiles@gmail.com';

  let page: PDFPage = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - 28;

  const drawText = (
    text: string,
    x: number,
    yPos: number,
    opts: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; alignRight?: boolean } = {},
  ) => {
    const size = opts.size ?? 8.5;
    const font = opts.font ?? fontRegular;
    const clean = safePdfText(text);
    const drawX = opts.alignRight ? x - font.widthOfTextAtSize(clean, size) : x;
    page.drawText(clean, {
      x: drawX,
      y: yPos,
      size,
      font,
      color: opts.color ?? black,
    });
  };

  const ensureSpace = (needed: number, onNewPage?: () => void) => {
    if (y - needed < BOTTOM_MARGIN) {
      page = doc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - 32;
      if (onNewPage) onNewPage();
    }
  };

  const drawSectionTitle = (title: string) => {
    ensureSpace(34);
    y -= 6;
    page.drawRectangle({
      x: LEFT,
      y: y - 4,
      width: CONTENT_W,
      height: 18,
      color: headerBg,
      borderColor: border,
      borderWidth: 0.6,
    });
    drawText(title, LEFT + 8, y + 1, { size: 9, font: fontBold, color: black });
    y -= 20;
  };

  // --- Header ---
  drawText('DAILY SALES & TRANSACTIONS REPORT', LEFT, y, {
    size: 13,
    font: fontBold,
    color: black,
  });
  drawText(companyName, RIGHT, y, {
    size: 12,
    font: fontBold,
    color: black,
    alignRight: true,
  });
  y -= 14;

  drawText(`Period: ${data.label}`, LEFT, y, {
    size: 8.5,
    font: fontBold,
    color: darkGray,
  });
  drawText(companyAddress, RIGHT, y, {
    size: 7.5,
    color: darkGray,
    alignRight: true,
  });
  y -= 11;

  drawText(`Generated: ${data.generatedAt}`, LEFT, y, {
    size: 7.5,
    color: mutedGray,
  });
  drawText(`Phone: ${companyPhone} | Email: ${companyEmail}`, RIGHT, y, {
    size: 7.5,
    color: darkGray,
    alignRight: true,
  });
  y -= 10;

  page.drawLine({
    start: { x: LEFT, y },
    end: { x: RIGHT, y },
    thickness: 1,
    color: border,
  });
  y -= 14;

  // --- Summary Boxes (2 rows x 4 columns) ---
  const boxW = (CONTENT_W - 18) / 4;
  const boxH = 42;
  const drawKpiRow = (
    cards: Array<{ label: string; value: string; sub: string; highlight?: boolean; color?: ReturnType<typeof rgb> }>,
  ) => {
    ensureSpace(boxH + 8);
    cards.forEach((c, idx) => {
      const bx = LEFT + idx * (boxW + 6);
      page.drawRectangle({
        x: bx,
        y: y - boxH,
        width: boxW,
        height: boxH,
        color: c.highlight ? accentBg : rgb(0.985, 0.988, 0.992),
        borderColor: c.highlight ? green : border,
        borderWidth: c.highlight ? 1 : 0.6,
      });
      drawText(c.label.toUpperCase(), bx + 7, y - 12, {
        size: 6.5,
        font: fontBold,
        color: mutedGray,
      });
      drawText(truncateToFit(c.value, fontBold, 9.5, boxW - 14), bx + 7, y - 25, {
        size: 9.5,
        font: fontBold,
        color: c.color ?? black,
      });
      drawText(truncateToFit(c.sub, fontRegular, 6.5, boxW - 14), bx + 7, y - 36, {
        size: 6.5,
        color: darkGray,
      });
    });
    y -= boxH + 8;
  };

  const ss = data.salesSummary;
  const cs = data.cashSummary;

  drawKpiRow([
    {
      label: 'Gross Sales',
      value: fmtMoney(ss.grossSales),
      sub: `${ss.invoiceCount} invoices | Tax: ${fmtMoney(ss.totalTax)}`,
    },
    {
      label: 'Sales Returns',
      value: fmtMoney(ss.returnsTotal),
      sub: `${ss.returnsCount} credit/refund notes`,
      color: ss.returnsTotal > 0 ? red : black,
    },
    {
      label: 'Net Sales',
      value: fmtMoney(ss.netSales),
      sub: `Discounts: ${fmtMoney(ss.totalDiscount)}`,
      highlight: true,
      color: green,
    },
    {
      label: 'Sales Mix',
      value: `Cash ${fmtMoney(ss.cashSales)}`,
      sub: `Digital ${fmtMoney(ss.digitalSales)} | Credit ${fmtMoney(ss.creditSales)}`,
    },
  ]);

  if (data.isSingleDay) {
    drawKpiRow([
      {
        label: 'Opening Till Cash',
        value: fmtMoney(cs.openingCash),
        sub: 'Carry-over cash drawer',
      },
      {
        label: 'Cash Inflow / Outflow',
        value: `+${fmtMoney(cs.cashIn)}`,
        sub: `Refunds: -${fmtMoney(cs.cashOut)} | Exp: -${fmtMoney(cs.expenseCash)}`,
        color: green,
      },
      {
        label: 'Closing Till Cash',
        value: fmtMoney(cs.closingCash),
        sub: `Net flow: ${fmtMoney(cs.netCashFlow)}`,
        highlight: true,
        color: green,
      },
      {
        label: 'Digital Collections',
        value: fmtMoney(cs.digital.totalDigital),
        sub: `UPI ${fmtMoney(cs.digital.upiIn)} | Bank ${fmtMoney(cs.digital.bankIn)}`,
      },
    ]);
  } else {
    drawKpiRow([
      {
        label: 'Cash Collected',
        value: fmtMoney(cs.cashIn),
        sub: 'Confirmed cash inflows',
        color: green,
      },
      {
        label: 'Cash Outflows',
        value: fmtMoney(cs.cashOut + cs.expenseCash),
        sub: `Refunds ${fmtMoney(cs.cashOut)} | Exp ${fmtMoney(cs.expenseCash)}`,
        color: red,
      },
      {
        label: 'Net Cash Period Flow',
        value: fmtMoney(cs.netCashFlow),
        sub: 'Inflows minus cash outflows',
        highlight: true,
      },
      {
        label: 'Digital Collections',
        value: fmtMoney(cs.digital.totalDigital),
        sub: `UPI ${fmtMoney(cs.digital.upiIn)} | Bank ${fmtMoney(cs.digital.bankIn)}`,
      },
    ]);
  }

  // Generic table helper
  const drawTable = (
    columns: Array<{ header: string; width: number; alignRight?: boolean }>,
    rows: Array<Array<{ text: string; color?: ReturnType<typeof rgb>; bold?: boolean }>>,
    emptyMessage: string,
  ) => {
    const drawHeader = () => {
      page.drawRectangle({
        x: LEFT,
        y: y - 14,
        width: CONTENT_W,
        height: 16,
        color: rgb(0.96, 0.97, 0.98),
        borderColor: border,
        borderWidth: 0.5,
      });
      let cx = LEFT + 5;
      columns.forEach((col) => {
        const tx = col.alignRight ? cx + col.width - 8 : cx;
        drawText(col.header, tx, y - 9, {
          size: 7,
          font: fontBold,
          color: darkGray,
          alignRight: col.alignRight,
        });
        cx += col.width;
      });
      y -= 17;
    };

    ensureSpace(32);
    drawHeader();

    if (rows.length === 0) {
      ensureSpace(18);
      drawText(emptyMessage, LEFT + 8, y - 9, { size: 7.5, color: mutedGray });
      y -= 18;
      return;
    }

    rows.forEach((row, rIdx) => {
      ensureSpace(16, drawHeader);
      if (rIdx % 2 === 1) {
        page.drawRectangle({
          x: LEFT,
          y: y - 12,
          width: CONTENT_W,
          height: 14,
          color: rgb(0.985, 0.987, 0.99),
        });
      }
      let cx = LEFT + 5;
      columns.forEach((col, cIdx) => {
        const cell = row[cIdx] || { text: '' };
        const font = cell.bold ? fontBold : fontRegular;
        const maxW = Math.max(20, col.width - 10);
        const fit = truncateToFit(cell.text, font, 7.5, maxW);
        const tx = col.alignRight ? cx + col.width - 8 : cx;
        drawText(fit, tx, y - 8, {
          size: 7.5,
          font,
          color: cell.color ?? black,
          alignRight: col.alignRight,
        });
        cx += col.width;
      });
      page.drawLine({
        start: { x: LEFT, y: y - 13 },
        end: { x: RIGHT, y: y - 13 },
        thickness: 0.3,
        color: border,
      });
      y -= 14;
    });
    y -= 6;
  };

  // --- Section 1: Category Breakdown ---
  drawSectionTitle('1. SALES BY CATEGORY');
  drawTable(
    [
      { header: 'Category', width: CONTENT_W * 0.5 },
      { header: 'Qty Sold', width: CONTENT_W * 0.22, alignRight: true },
      { header: 'Revenue', width: CONTENT_W * 0.28, alignRight: true },
    ],
    data.categoryBreakdown.map((c) => [
      { text: c.category, bold: true },
      { text: c.qty.toLocaleString('en-IN', { maximumFractionDigits: 2 }) },
      { text: fmtMoney(c.revenue), bold: true },
    ]),
    'No category sales recorded in this period.',
  );

  // --- Section 2: Top Products Sold ---
  if (data.productBreakdown.length > 0) {
    drawSectionTitle('2. PRODUCTS SOLD BREAKDOWN');
    drawTable(
      [
        { header: 'Product', width: CONTENT_W * 0.42 },
        { header: 'Category', width: CONTENT_W * 0.2 },
        { header: 'Qty', width: CONTENT_W * 0.16, alignRight: true },
        { header: 'Revenue', width: CONTENT_W * 0.22, alignRight: true },
      ],
      data.productBreakdown.slice(0, 40).map((p) => [
        { text: p.name },
        { text: p.category, color: darkGray },
        { text: `${p.qty.toLocaleString('en-IN', { maximumFractionDigits: 2 })} ${p.unit}` },
        { text: fmtMoney(p.revenue), bold: true },
      ]),
      'No product line items recorded.',
    );
  }

  // --- Section 3: Sales Staff Ranking ---
  drawSectionTitle('3. SALES STAFF PERFORMANCE & RANKING');
  drawTable(
    [
      { header: 'Rank', width: CONTENT_W * 0.09 },
      { header: 'Staff Name', width: CONTENT_W * 0.31 },
      { header: 'Role', width: CONTENT_W * 0.14 },
      { header: 'Bills', width: CONTENT_W * 0.1, alignRight: true },
      { header: 'Returns', width: CONTENT_W * 0.16, alignRight: true },
      { header: 'Net Sales', width: CONTENT_W * 0.2, alignRight: true },
    ],
    data.salesStaff.map((s) => [
      { text: `#${s.rank}`, bold: true },
      { text: s.name, bold: true },
      { text: s.role, color: darkGray },
      { text: String(s.invoiceCount) },
      { text: fmtMoney(s.returnsTotal), color: s.returnsTotal > 0 ? red : mutedGray },
      { text: fmtMoney(s.netSales), bold: true, color: green },
    ]),
    'No sales staff activity in this period.',
  );

  // --- Section 4: Invoices Raised ---
  drawSectionTitle(`4. SALES INVOICES (${data.invoices.length})`);
  drawTable(
    [
      { header: 'Invoice #', width: CONTENT_W * 0.18 },
      { header: 'Date / Time', width: CONTENT_W * 0.18 },
      { header: 'Customer / Party', width: CONTENT_W * 0.24 },
      { header: 'Salesman', width: CONTENT_W * 0.14 },
      { header: 'Mode', width: CONTENT_W * 0.1 },
      { header: 'Total', width: CONTENT_W * 0.16, alignRight: true },
    ],
    data.invoices.map((inv) => [
      { text: inv.invoiceNo, bold: true },
      { text: fmtTime(inv.date), color: darkGray },
      { text: inv.partyName },
      { text: inv.salesmanName, color: darkGray },
      { text: inv.paymentMode || inv.status },
      { text: fmtMoney(inv.total), bold: true },
    ]),
    'No invoices raised in this period.',
  );

  // --- Section 5: Sales Returns ---
  if (data.refunds.length > 0) {
    drawSectionTitle(`5. SALES RETURNS / CREDIT NOTES (${data.refunds.length})`);
    drawTable(
      [
        { header: 'Refund #', width: CONTENT_W * 0.2 },
        { header: 'Date / Time', width: CONTENT_W * 0.2 },
        { header: 'Customer / Party', width: CONTENT_W * 0.26 },
        { header: 'Orig. Bill', width: CONTENT_W * 0.18 },
        { header: 'Amount', width: CONTENT_W * 0.16, alignRight: true },
      ],
      data.refunds.map((rf) => [
        { text: rf.refundNo, bold: true },
        { text: fmtTime(rf.date), color: darkGray },
        { text: rf.partyName },
        { text: rf.originalInvoiceNo || '-', color: darkGray },
        { text: fmtMoney(rf.total), bold: true, color: red },
      ]),
      'No returns in this period.',
    );
  }

  // --- Section 6: All Transactions Ledger ---
  const unifiedTxns: Array<{
    time: string;
    kind: string;
    party: string;
    ref: string;
    mode: string;
    amount: number;
    isInflow: boolean;
  }> = [
    ...data.transactions.payments.map((p) => ({
      time: p.time,
      kind: p.type === 'INFLOW' ? 'Payment In' : 'Payout / Refund',
      party: p.partyName,
      ref: p.refNo,
      mode: p.mode,
      amount: p.amount,
      isInflow: p.type === 'INFLOW',
    })),
    ...data.transactions.expenses.map((e) => ({
      time: e.time,
      kind: `Expense (${e.category})`,
      party: e.paidTo || '-',
      ref: e.expenseNo,
      mode: e.paymentMode,
      amount: e.amount,
      isInflow: false,
    })),
    ...data.transactions.purchases.map((pu) => ({
      time: pu.time,
      kind: 'Purchase Bill',
      party: pu.supplierName,
      ref: pu.purchaseNo,
      mode: pu.paymentMode || 'CREDIT',
      amount: pu.amount,
      isInflow: false,
    })),
  ].sort((a, b) => new Date(a.time).getTime() - new Date(b.time).getTime());

  drawSectionTitle(`6. TRANSACTIONS LEDGER (${unifiedTxns.length})`);
  drawTable(
    [
      { header: 'Time', width: CONTENT_W * 0.17 },
      { header: 'Type', width: CONTENT_W * 0.21 },
      { header: 'Party / Payee', width: CONTENT_W * 0.23 },
      { header: 'Ref #', width: CONTENT_W * 0.15 },
      { header: 'Mode', width: CONTENT_W * 0.09 },
      { header: 'Amount', width: CONTENT_W * 0.15, alignRight: true },
    ],
    unifiedTxns.map((t) => [
      { text: fmtTime(t.time), color: darkGray },
      { text: t.kind },
      { text: t.party },
      { text: t.ref, color: darkGray },
      { text: t.mode },
      {
        text: `${t.isInflow ? '+' : '-'}${fmtMoney(t.amount)}`,
        bold: true,
        color: t.isInflow ? green : red,
      },
    ]),
    'No cash, digital, expense, or purchase transactions recorded in this period.',
  );

  // Page numbers
  const pages = doc.getPages();
  pages.forEach((p, idx) => {
    const footer = safePdfText(`Page ${idx + 1} of ${pages.length} | Shree Om Tiles ERP`);
    const fw = fontRegular.widthOfTextAtSize(footer, 7);
    p.drawText(footer, {
      x: RIGHT - fw,
      y: 16,
      size: 7,
      font: fontRegular,
      color: mutedGray,
    });
  });

  const pdfBytes = await doc.save();
  const filename = data.isSingleDay
    ? `Daily-Report-${data.fromDate}.pdf`
    : `Sales-Report-${data.fromDate}-to-${data.toDate}.pdf`;

  return { pdfBytes, filename };
}
