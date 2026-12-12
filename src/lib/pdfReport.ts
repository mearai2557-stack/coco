import { jsPDF } from 'jspdf';
import type {
  CocoaGrade,
  DashboardSummary,
  Farmer,
  FreshPurchase,
  LedgerTxType,
  ProcessingBatch,
  SalesDispatch,
  StockLedgerEntry,
} from '../types';
import { formatDateThai, formatKg, formatThb, todayIso } from './format';

type Orientation = 'portrait' | 'landscape';
type Tone = 'default' | 'green' | 'red' | 'amber';

interface PdfColumn<T> {
  header: string;
  width: number; // proportional weight or fixed logical px (will be scaled to contentWidth)
  align?: 'left' | 'right' | 'center';
  mono?: boolean;
  bold?: boolean;
  value: (row: T) => string;
  color?: string | ((row: T) => string);
}

interface KpiBox {
  label: string;
  value: string;
  sub?: string;
  tone?: Tone;
}

const FONT_SANS = '"Noto Sans Thai", "Plus Jakarta Sans", "Tahoma", sans-serif';
const FONT_MONO = '"IBM Plex Mono", "Noto Sans Thai", monospace';

const TONE_COLOR: Record<Tone, string> = {
  default: '#1C1917',
  green: '#15803D',
  red: '#DC2626',
  amber: '#B45309',
};

const LEDGER_TYPE_LABELS: Record<LedgerTxType, string> = {
  PURCHASE_FRESH: 'รับซื้อผลสด',
  START_FERMENT: 'ตัดเข้าหมัก',
  COMPLETE_DRYING: 'ตากแห้งคัดเกรด',
  BULK_LOSS: 'Bulk สูญเสีย',
  DISPATCH_SALE: 'จ่ายสินค้าออก',
  VOID_REVERSAL: 'ยกเลิกรายการ',
};

function nowDateTimeLabel(): string {
  const d = new Date();
  const dateStr = formatDateThai(todayIso());
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${dateStr} เวลา ${hh}:${mm} น.`;
}

function diffDays(startIso: string | null | undefined, endIso: string | null | undefined): number | null {
  if (!startIso || !endIso) return null;
  const s = new Date(`${startIso.slice(0, 10)}T00:00:00Z`).getTime();
  const e = new Date(`${endIso.slice(0, 10)}T00:00:00Z`).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e)) return null;
  return Math.max(0, Math.round((e - s) / 86400000));
}

function wrapText(ctx: CanvasRenderingContext2D, rawText: string, maxWidth: number): string[] {
  const text = String(rawText ?? '').trim();
  if (!text) return ['-'];

  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    const tokens = para.split(/(\s+)/);
    let current = '';

    const pushCharWrapped = (word: string) => {
      for (const ch of Array.from(word)) {
        const next = current + ch;
        if (ctx.measureText(next).width > maxWidth && current) {
          lines.push(current);
          current = ch;
        } else {
          current = next;
        }
      }
    };

    for (const token of tokens) {
      if (!token) continue;
      const candidate = current + token;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else if (!current) {
        pushCharWrapped(token);
      } else if (/^\s+$/.test(token)) {
        lines.push(current.trimEnd());
        current = '';
      } else {
        lines.push(current.trimEnd());
        current = '';
        if (ctx.measureText(token).width <= maxWidth) {
          current = token;
        } else {
          pushCharWrapped(token);
        }
      }
    }
    if (current.trimEnd()) {
      lines.push(current.trimEnd());
    }
  }

  return lines.length > 0 ? lines : ['-'];
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill?: string,
  stroke?: string
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}

class PdfDocumentBuilder {
  private readonly orientation: Orientation;
  private readonly widthMm: number;
  private readonly heightMm: number;
  private readonly pageWidth: number;
  private readonly pageHeight: number;
  private readonly scale = 2;
  private readonly margin = 34;
  private readonly footerHeight = 32;
  private readonly contentWidth: number;
  private readonly pages: HTMLCanvasElement[] = [];
  private ctx!: CanvasRenderingContext2D;
  private y = 0;
  private readonly docTitle: string;
  private readonly exportedAt: string;

  constructor(orientation: Orientation, docTitle: string) {
    this.orientation = orientation;
    this.docTitle = docTitle;
    this.exportedAt = nowDateTimeLabel();

    if (orientation === 'landscape') {
      this.widthMm = 297;
      this.heightMm = 210;
      this.pageWidth = 1123;
      this.pageHeight = 794;
    } else {
      this.widthMm = 210;
      this.heightMm = 297;
      this.pageWidth = 794;
      this.pageHeight = 1123;
    }
    this.contentWidth = this.pageWidth - this.margin * 2;
    this.addPage(true);
  }

  private get pageBottom(): number {
    return this.pageHeight - this.margin - this.footerHeight;
  }

  private addPage(isFirst = false): void {
    const canvas = document.createElement('canvas');
    canvas.width = this.pageWidth * this.scale;
    canvas.height = this.pageHeight * this.scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('ไม่สามารถสร้าง Canvas สำหรับไฟล์ PDF ได้');
    ctx.scale(this.scale, this.scale);
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, this.pageWidth, this.pageHeight);
    ctx.textBaseline = 'top';
    this.pages.push(canvas);
    this.ctx = ctx;

    if (isFirst) {
      this.y = this.margin;
    } else {
      // Compact continuation header on page 2+
      this.ctx.font = `600 10px ${FONT_SANS}`;
      this.ctx.fillStyle = '#78716C';
      this.ctx.textAlign = 'left';
      this.ctx.fillText(`CacaoFlow · ${this.docTitle} (ต่อ)`, this.margin, this.margin - 12);
      this.ctx.textAlign = 'right';
      this.ctx.fillText(`ออกรายงาน ${this.exportedAt}`, this.pageWidth - this.margin, this.margin - 12);
      this.ctx.textAlign = 'left';
      this.ctx.strokeStyle = '#E5E5E0';
      this.ctx.lineWidth = 1;
      this.ctx.beginPath();
      this.ctx.moveTo(this.margin, this.margin + 4);
      this.ctx.lineTo(this.pageWidth - this.margin, this.margin + 4);
      this.ctx.stroke();
      this.y = this.margin + 14;
    }
  }

  ensureSpace(neededHeight: number): void {
    if (this.y + neededHeight > this.pageBottom) {
      this.addPage(false);
    }
  }

  drawDocumentHeader(title: string, subtitle: string): void {
    const ctx = this.ctx;
    const x = this.margin;

    // Top cocoa accent bar
    ctx.fillStyle = '#9A4A18';
    ctx.fillRect(x, this.y, this.contentWidth, 3);
    this.y += 12;

    // CF monogram + brand + title
    drawRoundedRect(ctx, x, this.y, 32, 32, 7, '#291D16');
    ctx.font = `700 13px ${FONT_SANS}`;
    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.fillText('CF', x + 16, this.y + 9);

    ctx.textAlign = 'left';
    ctx.font = `700 16px ${FONT_SANS}`;
    ctx.fillStyle = '#1C1917';
    ctx.fillText(title, x + 42, this.y);

    ctx.font = `400 11px ${FONT_SANS}`;
    ctx.fillStyle = '#57534E';
    ctx.fillText(subtitle, x + 42, this.y + 20);

    // Right metadata
    ctx.textAlign = 'right';
    ctx.font = `600 10px ${FONT_SANS}`;
    ctx.fillStyle = '#9A4A18';
    ctx.fillText('CacaoFlow · โรงงานแปรรูปโกโก้', this.pageWidth - this.margin, this.y + 2);
    ctx.font = `400 10px ${FONT_SANS}`;
    ctx.fillStyle = '#78716C';
    ctx.fillText(`ออกรายงานเมื่อ ${this.exportedAt}`, this.pageWidth - this.margin, this.y + 18);
    ctx.textAlign = 'left';

    this.y += 42;
    ctx.strokeStyle = '#E5E5E0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, this.y);
    ctx.lineTo(this.pageWidth - this.margin, this.y);
    ctx.stroke();
    this.y += 14;
  }

  drawSectionTitle(title: string, subtitle?: string): void {
    const needed = subtitle ? 44 : 28;
    this.ensureSpace(needed + 40);
    const ctx = this.ctx;
    ctx.font = `700 13px ${FONT_SANS}`;
    ctx.fillStyle = '#1C1917';
    ctx.fillText(title, this.margin, this.y);
    this.y += 18;
    if (subtitle) {
      ctx.font = `400 10.5px ${FONT_SANS}`;
      ctx.fillStyle = '#57534E';
      ctx.fillText(subtitle, this.margin, this.y);
      this.y += 16;
    } else {
      this.y += 4;
    }
  }

  drawKpiGrid(items: KpiBox[], columns = 4): void {
    const gap = 10;
    const rows = Math.ceil(items.length / columns);
    const boxHeight = 64;
    const totalHeight = rows * boxHeight + (rows - 1) * gap;
    this.ensureSpace(totalHeight + 8);

    const ctx = this.ctx;
    const colW = (this.contentWidth - gap * (columns - 1)) / columns;

    items.forEach((item, idx) => {
      const r = Math.floor(idx / columns);
      const c = idx % columns;
      const bx = this.margin + c * (colW + gap);
      const by = this.y + r * (boxHeight + gap);

      const isRed = item.tone === 'red';
      drawRoundedRect(
        ctx,
        bx,
        by,
        colW,
        boxHeight,
        8,
        isRed ? '#FEF2F2' : '#FAFAF8',
        isRed ? '#FECACA' : '#E5E5E0'
      );

      ctx.font = `500 10px ${FONT_SANS}`;
      ctx.fillStyle = '#57534E';
      const labelLines = wrapText(ctx, item.label, colW - 20);
      ctx.fillText(labelLines[0], bx + 10, by + 9);

      ctx.font = `700 15px ${FONT_SANS}`;
      ctx.fillStyle = TONE_COLOR[item.tone ?? 'default'];
      const valLines = wrapText(ctx, item.value, colW - 20);
      ctx.fillText(valLines[0], bx + 10, by + 26);

      if (item.sub) {
        ctx.font = `400 9.5px ${FONT_SANS}`;
        ctx.fillStyle = '#78716C';
        const subLines = wrapText(ctx, item.sub, colW - 20);
        ctx.fillText(subLines[0], bx + 10, by + 46);
      }
    });

    this.y += totalHeight + 16;
  }

  drawTable<T>(config: {
    columns: PdfColumn<T>[];
    rows: T[];
    summaryCells?: Array<{ text: string; align?: 'left' | 'right' | 'center'; color?: string }>;
    emptyText?: string;
    fontSize?: number;
  }): void {
    const { columns, rows, summaryCells, emptyText = 'ไม่มีข้อมูลสำหรับแสดงในรายงานนี้', fontSize = 10 } = config;
    const ctx = this.ctx;
    const totalWeight = columns.reduce((acc, c) => acc + c.width, 0);
    const colWidths = columns.map((c) => (c.width / totalWeight) * this.contentWidth);
    const padX = 7;
    const padY = 6;
    const lineHeight = fontSize + 4;
    const headerHeight = 28;

    const drawHeader = () => {
      drawRoundedRect(ctx, this.margin, this.y, this.contentWidth, headerHeight, 4, '#F3F3EE', '#E5E5E0');
      let cx = this.margin;
      ctx.font = `700 ${fontSize}px ${FONT_SANS}`;
      ctx.fillStyle = '#44403C';
      columns.forEach((col, i) => {
        const w = colWidths[i];
        const align = col.align ?? 'left';
        const headerLines = wrapText(ctx, col.header, w - padX * 2);
        ctx.textAlign = align;
        const tx = align === 'right' ? cx + w - padX : align === 'center' ? cx + w / 2 : cx + padX;
        ctx.fillText(headerLines[0], tx, this.y + (headerHeight - fontSize) / 2 - 1);
        cx += w;
      });
      ctx.textAlign = 'left';
      this.y += headerHeight;
    };

    this.ensureSpace(headerHeight + 36);
    drawHeader();

    if (rows.length === 0) {
      drawRoundedRect(ctx, this.margin, this.y, this.contentWidth, 40, 0, '#FFFFFF', '#E5E5E0');
      ctx.font = `400 11px ${FONT_SANS}`;
      ctx.fillStyle = '#78716C';
      ctx.textAlign = 'center';
      ctx.fillText(emptyText, this.margin + this.contentWidth / 2, this.y + 14);
      ctx.textAlign = 'left';
      this.y += 40 + 14;
      return;
    }

    rows.forEach((row, rowIdx) => {
      const wrappedCols = columns.map((col, i) => {
        ctx.font = `${col.bold ? '600' : '400'} ${fontSize}px ${col.mono ? FONT_MONO : FONT_SANS}`;
        return wrapText(ctx, col.value(row), colWidths[i] - padX * 2);
      });
      const maxLines = Math.max(...wrappedCols.map((l) => l.length));
      const rowHeight = Math.max(26, maxLines * lineHeight + padY * 2);

      if (this.y + rowHeight > this.pageBottom) {
        this.addPage(false);
        drawHeader();
      }

      const bg = rowIdx % 2 === 1 ? '#FAFAF8' : '#FFFFFF';
      ctx.fillStyle = bg;
      ctx.fillRect(this.margin, this.y, this.contentWidth, rowHeight);

      // Subtle bottom hairline + outer left/right border
      ctx.strokeStyle = '#E5E5E0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(this.margin, this.y + rowHeight);
      ctx.lineTo(this.margin + this.contentWidth, this.y + rowHeight);
      ctx.moveTo(this.margin, this.y);
      ctx.lineTo(this.margin, this.y + rowHeight);
      ctx.moveTo(this.margin + this.contentWidth, this.y);
      ctx.lineTo(this.margin + this.contentWidth, this.y + rowHeight);
      ctx.stroke();

      let cx = this.margin;
      columns.forEach((col, i) => {
        const w = colWidths[i];
        const align = col.align ?? 'left';
        const lines = wrappedCols[i];
        ctx.font = `${col.bold ? '600' : '400'} ${fontSize}px ${col.mono ? FONT_MONO : FONT_SANS}`;
        ctx.fillStyle =
          typeof col.color === 'function' ? col.color(row) : col.color ?? '#1C1917';
        ctx.textAlign = align;
        const tx = align === 'right' ? cx + w - padX : align === 'center' ? cx + w / 2 : cx + padX;
        lines.forEach((line, lineIdx) => {
          ctx.fillText(line, tx, this.y + padY + lineIdx * lineHeight);
        });
        cx += w;
      });
      ctx.textAlign = 'left';
      this.y += rowHeight;
    });

    if (summaryCells && summaryCells.length === columns.length) {
      const sumHeight = 30;
      if (this.y + sumHeight > this.pageBottom) {
        this.addPage(false);
        drawHeader();
      }
      ctx.fillStyle = '#F3F3EE';
      ctx.fillRect(this.margin, this.y, this.contentWidth, sumHeight);
      ctx.strokeStyle = '#1C1917';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(this.margin, this.y);
      ctx.lineTo(this.margin + this.contentWidth, this.y);
      ctx.stroke();

      ctx.strokeStyle = '#E5E5E0';
      ctx.strokeRect(this.margin, this.y, this.contentWidth, sumHeight);

      let cx = this.margin;
      columns.forEach((col, i) => {
        const w = colWidths[i];
        const cell = summaryCells[i];
        const align = cell.align ?? col.align ?? 'left';
        ctx.font = `700 ${fontSize}px ${FONT_SANS}`;
        ctx.fillStyle = cell.color ?? '#1C1917';
        ctx.textAlign = align;
        const tx = align === 'right' ? cx + w - padX : align === 'center' ? cx + w / 2 : cx + padX;
        const lines = wrapText(ctx, cell.text, w - padX * 2);
        ctx.fillText(lines[0], tx, this.y + 8);
        cx += w;
      });
      ctx.textAlign = 'left';
      this.y += sumHeight;
    }

    this.y += 14;
  }

  save(filename: string): void {
    const totalPages = this.pages.length;
    const doc = new jsPDF({
      orientation: this.orientation,
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    this.pages.forEach((canvas, idx) => {
      const ctx = canvas.getContext('2d')!;
      const footerY = this.pageHeight - this.margin - 12;

      ctx.strokeStyle = '#E5E5E0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(this.margin, footerY - 8);
      ctx.lineTo(this.pageWidth - this.margin, footerY - 8);
      ctx.stroke();

      ctx.font = `400 9.5px ${FONT_SANS}`;
      ctx.fillStyle = '#78716C';
      ctx.textAlign = 'left';
      ctx.fillText('CacaoFlow · เอกสารรายงานสต๊อกโรงงานแปรรูปโกโก้', this.margin, footerY);
      ctx.textAlign = 'right';
      ctx.fillText(`หน้า ${idx + 1} / ${totalPages}`, this.pageWidth - this.margin, footerY);

      if (idx > 0) doc.addPage('a4', this.orientation);
      const dataUrl = canvas.toDataURL('image/png');
      doc.addImage(dataUrl, 'PNG', 0, 0, this.widthMm, this.heightMm, undefined, 'FAST');
    });

    doc.save(filename);
  }
}

async function prepareFonts(): Promise<void> {
  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await document.fonts.ready;
    } catch {
      // Ignore font readiness failures and fall back to system Thai fonts
    }
  }
}

// 1. Dashboard Overview & P&L PDF
export async function exportDashboardPdf(
  summary: DashboardSummary,
  filter: 'all' | 'completed' | 'in_progress'
): Promise<void> {
  await prepareFonts();
  const filterText =
    filter === 'all' ? 'ทุกรอบการผลิต' : filter === 'completed' ? 'เฉพาะรอบที่เก็บเข้าคลังแล้ว' : 'เฉพาะรอบที่กำลังหมัก/ตาก';
  const pdf = new PdfDocumentBuilder('landscape', 'รายงานภาพรวมและกำไรขาดทุน');
  pdf.drawDocumentHeader(
    'รายงานภาพรวมคลังสินค้าและกำไรขาดทุนรายรอบ',
    `ตัวกรอง: ${filterText} · มูลค่าสต๊อกรวมวัตถุดิบสด หมักตาก และโกโก้แห้งทุกเกรด`
  );

  const totalInventoryValue =
    summary.fresh_stock_value +
    summary.wet_stock_value +
    summary.fermenting_cost_value +
    summary.total_dried_stock_value;
  const netProfit = summary.totals.net_operating_profit;

  pdf.drawKpiGrid(
    [
      {
        label: 'กำไร/ขาดทุนสุทธิ (หักทุน Bulk ค้าง)',
        value: formatThb(netProfit, true),
        sub: `กำไรขั้นต้น ${formatThb(summary.totals.total_gross_profit)}`,
        tone: netProfit >= 0 ? 'green' : 'red',
      },
      {
        label: 'ยอดขายรวม (จ่ายสินค้าออก)',
        value: formatThb(summary.totals.total_sales_revenue),
        sub: `ขายแล้ว ${formatKg(summary.totals.total_sales_kg)} · ทุนขาย ${formatThb(summary.totals.total_cogs)}`,
      },
      {
        label: 'มูลค่าสต๊อกคงเหลือทั้งหมด',
        value: formatThb(totalInventoryValue),
        sub: `ผลสด ${formatKg(summary.fresh_stock_kg, 0)} · เมล็ดสด ${formatKg(summary.wet_stock_kg, 0)} · แห้ง ${formatKg(summary.total_dried_stock_kg, 0)}`,
      },
      {
        label: 'สต๊อกเกรด Bulk (ตกเกรดหลังตาก)',
        value: formatKg(summary.grade_stocks.BULK.remaining_kg),
        sub: `ทุนจมใน Bulk ${formatThb(summary.grade_stocks.BULK.stock_value)}`,
        tone: summary.grade_stocks.BULK.remaining_kg > 0 ? 'red' : 'default',
      },
    ],
    4
  );

  // Grade inventory summary
  pdf.drawKpiGrid(
    (['A', 'B', 'C', 'BULK'] as CocoaGrade[]).map((grade) => {
      const g = summary.grade_stocks[grade];
      return {
        label: `โกโก้แห้ง ${grade === 'BULK' ? 'เกรด Bulk' : `เกรด ${grade}`}`,
        value: formatKg(g.remaining_kg),
        sub: `มูลค่า ${formatThb(g.stock_value)} · เฉลี่ย ${formatThb(g.avg_cost_per_kg)}/กก.`,
        tone: grade === 'A' ? 'green' : grade === 'B' ? 'amber' : grade === 'BULK' ? 'red' : 'default',
      };
    }),
    4
  );

  const rows = summary.batch_analytics.filter((b) => {
    if (filter === 'all') return true;
    if (filter === 'in_progress') return b.status === 'fermenting' || b.status === 'drying';
    return b.status === filter;
  });

  const totals = rows.reduce(
    (acc, b) => {
      acc.wetBean += b.wet_bean_kg;
      acc.abc += b.grade_a_kg + b.grade_b_kg + b.grade_c_kg;
      acc.bulk += b.bulk_loss_kg;
      acc.cost += b.total_cost;
      acc.rev += b.realized_revenue;
      acc.pnl += b.realized_pnl;
      return acc;
    },
    { wetBean: 0, abc: 0, bulk: 0, cost: 0, rev: 0, pnl: 0 }
  );

  pdf.drawSectionTitle(
    'ตารางต้นทุนเทียบกำไร-ขาดทุนรายรอบการผลิต',
    `ทั้งหมด ${rows.length} รอบ · แสดงวันเริ่มหมัก / วันเริ่มตาก / วันเก็บ และยอดคงเหลือแยกเกรด`
  );

  pdf.drawTable({
    fontSize: 9.5,
    columns: [
      { header: 'รหัสรอบ', width: 1.35, bold: true, value: (b) => b.batch_code },
      {
        header: 'สถานะ',
        width: 1.0,
        value: (b) => (b.status === 'completed' ? 'เก็บแล้ว' : b.status === 'drying' ? 'กำลังตาก' : 'กำลังหมัก'),
        color: (b) => (b.status === 'completed' ? '#15803D' : b.status === 'drying' ? '#9A4A18' : '#B45309'),
      },
      {
        header: 'เริ่มหมัก / ตาก / เก็บ',
        width: 1.85,
        value: (b) =>
          `${formatDateThai(b.started_date)} / ${b.drying_started_date ? formatDateThai(b.drying_started_date) : '-'} / ${b.completed_date ? formatDateThai(b.completed_date) : '-'}`,
      },
      {
        header: 'เมล็ดหมัก',
        width: 0.9,
        align: 'right',
        value: (b) => formatKg(b.wet_bean_kg, 0),
      },
      {
        header: 'แห้ง A/B/C (กก.)',
        width: 1.35,
        align: 'right',
        value: (b) =>
          b.status === 'completed'
            ? `${(b.grade_a_kg + b.grade_b_kg + b.grade_c_kg).toFixed(1)} (${b.grade_a_kg}/${b.grade_b_kg}/${b.grade_c_kg})`
            : '-',
      },
      {
        header: 'Bulk',
        width: 0.75,
        align: 'right',
        color: (b) => (b.bulk_loss_kg > 0 ? '#DC2626' : '#78716C'),
        value: (b) => `${b.bulk_loss_kg} กก.`,
      },
      {
        header: 'ต้นทุนรวม',
        width: 1.15,
        align: 'right',
        value: (b) => formatThb(b.total_cost),
      },
      {
        header: 'รายรับขาย',
        width: 1.15,
        align: 'right',
        value: (b) => formatThb(b.realized_revenue),
      },
      {
        header: 'กำไร/ขาดทุน',
        width: 1.15,
        align: 'right',
        bold: true,
        color: (b) => (b.realized_pnl > 0 ? '#15803D' : b.realized_pnl < 0 ? '#DC2626' : '#57534E'),
        value: (b) => formatThb(b.realized_pnl, true),
      },
    ],
    rows,
    summaryCells:
      rows.length > 0
        ? [
            { text: `รวม (${rows.length} รอบ)` },
            { text: '' },
            { text: '' },
            { text: formatKg(totals.wetBean, 0), align: 'right' },
            { text: formatKg(totals.abc, 1), align: 'right' },
            { text: formatKg(totals.bulk, 1), align: 'right', color: '#DC2626' },
            { text: formatThb(totals.cost), align: 'right' },
            { text: formatThb(totals.rev), align: 'right' },
            {
              text: formatThb(totals.pnl, true),
              align: 'right',
              color: totals.pnl >= 0 ? '#15803D' : '#DC2626',
            },
          ]
        : undefined,
  });

  pdf.save(`cacaoflow-dashboard-pnl-${todayIso()}.pdf`);
}

// 2. Purchases Report PDF
export async function exportPurchasesPdf(
  purchases: FreshPurchase[],
  farmers: Farmer[],
  summary: DashboardSummary,
  filterDesc: string
): Promise<void> {
  await prepareFonts();
  const pdf = new PdfDocumentBuilder('landscape', 'รายงานการรับซื้อผลสดและเมล็ดสด');
  pdf.drawDocumentHeader(
    'รายงานการรับซื้อผลโกโก้สดและเมล็ดโกโก้สด',
    `เงื่อนไขที่แสดง: ${filterDesc}`
  );

  const totals = purchases.reduce(
    (acc, p) => {
      acc.weight += p.weight_kg;
      acc.cost += p.total_cost;
      if (p.raw_type === 'WET_BEAN') acc.wet += p.weight_kg;
      else acc.pod += p.weight_kg;
      return acc;
    },
    { weight: 0, cost: 0, pod: 0, wet: 0 }
  );

  pdf.drawKpiGrid(
    [
      {
        label: 'รายการรับซื้อในรายงาน',
        value: `${purchases.length} รายการ`,
        sub: `ผลสด ${formatKg(totals.pod)} · เมล็ดสด ${formatKg(totals.wet)}`,
      },
      {
        label: 'น้ำหนักรับซื้อรวมตามตัวกรอง',
        value: formatKg(totals.weight),
        sub: `ยอดเงินรับซื้อรวม ${formatThb(totals.cost)}`,
        tone: 'green',
      },
      {
        label: 'ผลสดคงเหลือในคลังปัจจุบัน',
        value: formatKg(summary.fresh_stock_kg),
        sub: `มูลค่า ${formatThb(summary.fresh_stock_value)}`,
      },
      {
        label: 'เมล็ดสดคงเหลือในคลังปัจจุบัน',
        value: formatKg(summary.wet_stock_kg),
        sub: `มูลค่า ${formatThb(summary.wet_stock_value)}`,
        tone: 'amber',
      },
    ],
    4
  );

  pdf.drawSectionTitle('รายละเอียดรายการรับซื้อตามวันและรายชื่อเกษตรกร');
  pdf.drawTable({
    fontSize: 9.5,
    columns: [
      { header: 'วันที่รับซื้อ', width: 0.9, value: (p) => formatDateThai(p.scheduled_date) },
      { header: 'เลขที่ใบรับ', width: 1.25, bold: true, value: (p) => p.purchase_code },
      { header: 'เกษตรกร', width: 1.8, value: (p) => p.farmer_name },
      {
        header: 'ประเภท',
        width: 0.85,
        value: (p) => (p.raw_type === 'WET_BEAN' ? 'เมล็ดสด' : 'ผลสด'),
        color: (p) => (p.raw_type === 'WET_BEAN' ? '#9A4A18' : '#1C1917'),
      },
      { header: 'น้ำหนัก (กก.)', width: 1.0, align: 'right', value: (p) => formatKg(p.weight_kg) },
      { header: 'ราคา/กก.', width: 0.9, align: 'right', value: (p) => formatThb(p.price_per_kg) },
      { header: 'ยอดเงินรวม', width: 1.15, align: 'right', bold: true, value: (p) => formatThb(p.total_cost) },
      { header: 'หมายเหตุ', width: 1.8, color: '#57534E', value: (p) => p.notes || '-' },
    ],
    rows: purchases,
    summaryCells:
      purchases.length > 0
        ? [
            { text: `รวม (${purchases.length} รายการ)` },
            { text: '' },
            { text: '' },
            { text: '' },
            { text: formatKg(totals.weight), align: 'right', color: '#15803D' },
            { text: '' },
            { text: formatThb(totals.cost), align: 'right' },
            { text: '' },
          ]
        : undefined,
  });

  if (farmers.length > 0) {
    pdf.drawSectionTitle('สรุปยอดรับซื้อสะสมแยกตามรายชื่อเกษตรกร (ทั้งหมดในระบบ)');
    pdf.drawTable({
      fontSize: 9.5,
      columns: [
        { header: 'ชื่อเกษตรกร / สวน', width: 2.0, bold: true, value: (f) => f.name },
        { header: 'พื้นที่', width: 1.5, value: (f) => f.location || '-' },
        { header: 'เบอร์โทร', width: 1.1, value: (f) => f.phone || '-' },
        { header: 'จำนวนครั้ง', width: 0.8, align: 'right', value: (f) => `${f.total_purchases ?? 0}` },
        { header: 'ผลสดสะสม', width: 1.1, align: 'right', value: (f) => formatKg(f.total_pod_kg ?? 0, 1) },
        { header: 'เมล็ดสดสะสม', width: 1.1, align: 'right', value: (f) => formatKg(f.total_wet_kg ?? 0, 1) },
        { header: 'ยอดเงินสะสม', width: 1.2, align: 'right', bold: true, value: (f) => formatThb(f.total_spent ?? 0) },
      ],
      rows: farmers,
    });
  }

  pdf.save(`cacaoflow-purchases-${todayIso()}.pdf`);
}

// 3. Processing Summary List PDF
export async function exportProcessingListPdf(
  batches: ProcessingBatch[],
  filterDesc: string
): Promise<void> {
  await prepareFonts();
  const pdf = new PdfDocumentBuilder('landscape', 'รายงานการแปรรูปและหมักตาก');
  pdf.drawDocumentHeader(
    'รายงานการแปรรูป · หมัก · ตากแห้ง และคัดเกรดโกโก้',
    `หมวดหมู่ที่แสดง: ${filterDesc} · รวมข้อมูลวันเริ่มหมัก วันเริ่มตาก วันเก็บ และจำนวนบันทึกตรวจอุณหภูมิ/พลิกเมล็ด`
  );

  const fermentingCount = batches.filter((b) => b.status === 'fermenting').length;
  const dryingCount = batches.filter((b) => b.status === 'drying').length;
  const completedCount = batches.filter((b) => b.status === 'completed').length;
  const totalCost = batches.reduce(
    (acc, b) => acc + b.fresh_cost_allocated + (b.wet_cost_allocated ?? 0) + b.processing_expense,
    0
  );

  pdf.drawKpiGrid(
    [
      { label: 'จำนวนรอบในรายงาน', value: `${batches.length} รอบ`, sub: `หมัก ${fermentingCount} · ตาก ${dryingCount} · เก็บแล้ว ${completedCount}` },
      {
        label: 'น้ำหนักเมล็ดเข้าหมักรวม',
        value: formatKg(batches.reduce((a, b) => a + b.wet_bean_kg, 0)),
        tone: 'amber',
      },
      {
        label: 'ผลผลิตโกโก้แห้งรวม (A/B/C/Bulk)',
        value: formatKg(batches.reduce((a, b) => a + b.dried_total_kg, 0)),
        tone: 'green',
      },
      {
        label: 'ต้นทุนการผลิตรวมทั้งหมด',
        value: formatThb(totalCost),
      },
    ],
    4
  );

  pdf.drawSectionTitle('รายละเอียดรอบการหมักและตากแห้ง');
  pdf.drawTable({
    fontSize: 9.2,
    columns: [
      { header: 'รหัสรอบ', width: 1.35, bold: true, value: (b) => b.batch_code },
      {
        header: 'สถานะ',
        width: 0.9,
        value: (b) => (b.status === 'completed' ? 'เก็บแล้ว' : b.status === 'drying' ? 'กำลังตาก' : 'กำลังหมัก'),
        color: (b) => (b.status === 'completed' ? '#15803D' : b.status === 'drying' ? '#9A4A18' : '#B45309'),
      },
      { header: 'วันเริ่มหมัก', width: 0.9, value: (b) => formatDateThai(b.started_date) },
      { header: 'วันเริ่มตาก', width: 0.9, value: (b) => (b.drying_started_date ? formatDateThai(b.drying_started_date) : '-') },
      { header: 'วันเก็บ', width: 0.9, value: (b) => (b.completed_date ? formatDateThai(b.completed_date) : '-') },
      {
        header: 'ตรวจ/พลิก',
        width: 0.95,
        align: 'center',
        value: (b) => {
          const logs = b.fermentation_logs ?? [];
          const turns = logs.filter((l) => l.turned).length;
          return `${logs.length} ครั้ง (${turns} พลิก)`;
        },
      },
      { header: 'เมล็ดหมัก', width: 0.9, align: 'right', value: (b) => formatKg(b.wet_bean_kg, 0) },
      {
        header: 'เกรด A / B / C',
        width: 1.2,
        align: 'right',
        value: (b) => (b.status === 'completed' ? `${b.grade_a_kg} / ${b.grade_b_kg} / ${b.grade_c_kg}` : '-'),
      },
      {
        header: 'Bulk',
        width: 0.75,
        align: 'right',
        color: (b) => (b.bulk_loss_kg > 0 ? '#DC2626' : '#78716C'),
        value: (b) => (b.status === 'completed' ? `${b.bulk_loss_kg} กก.` : '-'),
      },
      {
        header: 'ต้นทุนรวม',
        width: 1.15,
        align: 'right',
        bold: true,
        value: (b) =>
          formatThb(b.fresh_cost_allocated + (b.wet_cost_allocated ?? 0) + b.processing_expense),
      },
    ],
    rows: batches,
  });

  pdf.save(`cacaoflow-processing-${todayIso()}.pdf`);
}

// 4. Single Batch Production & Fermentation Log Sheet PDF
export async function exportSingleBatchPdf(batch: ProcessingBatch): Promise<void> {
  await prepareFonts();
  const pdf = new PdfDocumentBuilder('portrait', `ใบบันทึกการหมัก-ตาก ${batch.batch_code}`);
  const statusLabel =
    batch.status === 'completed' ? 'เก็บเข้าคลัง & คัดเกรดแล้ว' : batch.status === 'drying' ? 'กำลังตากแห้ง' : 'กำลังหมักในถัง';

  pdf.drawDocumentHeader(
    `ใบบันทึกรอบการผลิต · ${batch.batch_code}`,
    `สถานะ: ${statusLabel}${batch.notes ? ` · ${batch.notes}` : ''}`
  );

  const fermDays = diffDays(batch.started_date, batch.drying_started_date);
  const dryDays = diffDays(batch.drying_started_date, batch.completed_date);
  const totalCost = batch.fresh_cost_allocated + (batch.wet_cost_allocated ?? 0) + batch.processing_expense;
  const logs = batch.fermentation_logs ?? [];
  const turnCount = logs.filter((l) => l.turned).length;

  pdf.drawKpiGrid(
    [
      {
        label: 'วันเริ่มหมัก',
        value: formatDateThai(batch.started_date),
        sub: `ตรวจ ${logs.length} ครั้ง · พลิก ${turnCount} ครั้ง`,
      },
      {
        label: 'วันเริ่มตาก',
        value: batch.drying_started_date ? formatDateThai(batch.drying_started_date) : 'ยังไม่เริ่มตาก',
        sub: fermDays !== null ? `ระยะเวลาหมัก ${fermDays} วัน` : undefined,
        tone: batch.drying_started_date ? 'amber' : 'default',
      },
      {
        label: 'วันเก็บผลผลิต',
        value: batch.completed_date ? formatDateThai(batch.completed_date) : 'รอเก็บเข้าคลัง',
        sub: dryDays !== null ? `ระยะเวลาตาก ${dryDays} วัน` : undefined,
        tone: batch.completed_date ? 'green' : 'default',
      },
    ],
    3
  );

  pdf.drawKpiGrid(
    [
      {
        label: 'วัตถุดิบเข้าหมัก',
        value: formatKg(batch.wet_bean_kg),
        sub: `ผลสด ${batch.fresh_used_kg} กก. · เมล็ดสด ${batch.wet_purchased_used_kg ?? 0} กก.`,
      },
      {
        label: 'ต้นทุนรวมรอบผลิต',
        value: formatThb(totalCost),
        sub: `วัตถุดิบ ${formatThb(batch.fresh_cost_allocated + (batch.wet_cost_allocated ?? 0))} + แปรรูป ${formatThb(batch.processing_expense)}`,
      },
      {
        label: 'โกโก้แห้งคัดเกรด (A/B/C/Bulk)',
        value: batch.status === 'completed' ? formatKg(batch.dried_total_kg) : 'รอคัดเกรด',
        sub:
          batch.status === 'completed'
            ? `A:${batch.grade_a_kg} · B:${batch.grade_b_kg} · C:${batch.grade_c_kg} · Bulk:${batch.bulk_loss_kg} กก.`
            : undefined,
        tone: batch.status === 'completed' ? 'green' : 'default',
      },
    ],
    3
  );

  pdf.drawSectionTitle(
    'บันทึกการตรวจวัดอุณหภูมิและการพลิกเมล็ดระหว่างหมัก',
    `บันทึกทั้งหมด ${logs.length} รายการ (พลิกเมล็ด ${turnCount} ครั้ง)`
  );

  pdf.drawTable({
    fontSize: 9.5,
    emptyText: 'ยังไม่มีการบันทึกอุณหภูมิและรอบพลิกเมล็ดสำหรับรอบนี้',
    columns: [
      {
        header: 'วันหมักที่ / วันที่',
        width: 1.5,
        bold: true,
        value: (l) => `วันที่ ${(diffDays(batch.started_date, l.log_date) ?? 0) + 1} · ${formatDateThai(l.log_date)}`,
      },
      { header: 'เวลา', width: 0.75, value: (l) => (l.log_time ? `${l.log_time} น.` : '-') },
      {
        header: 'อุณหภูมิ',
        width: 1.15,
        align: 'right',
        bold: true,
        color: (l) => (l.temperature_c >= 50 ? '#DC2626' : l.temperature_c >= 42 ? '#15803D' : '#B45309'),
        value: (l) => {
          const band = l.temperature_c >= 50 ? 'ร้อนจัด' : l.temperature_c >= 42 ? 'ช่วงดี' : 'ต่ำ';
          return `${l.temperature_c.toFixed(1)} °C (${band})`;
        },
      },
      {
        header: 'การพลิกเมล็ด',
        width: 1.15,
        color: (l) => (l.turned ? '#9A4A18' : '#57534E'),
        value: (l) => (l.turned ? 'พลิกเมล็ดแล้ว' : 'วัดอย่างเดียว'),
      },
      { header: 'หมายเหตุ', width: 2.2, color: '#57534E', value: (l) => l.notes || '-' },
    ],
    rows: logs,
  });

  pdf.save(`cacaoflow-batch-${batch.batch_code}.pdf`);
}

// 5. Sales & Dispatch PDF
export async function exportSalesPdf(
  sales: SalesDispatch[],
  summary: DashboardSummary
): Promise<void> {
  await prepareFonts();
  const pdf = new PdfDocumentBuilder('landscape', 'รายงานการจ่ายสินค้าออกและยอดจำหน่าย');
  pdf.drawDocumentHeader(
    'รายงานการจ่ายสินค้าออกจำหน่ายและตัดสต๊อกแยกเกรด',
    `จำนวนรายการทั้งหมด ${sales.length} รายการ · แสดงรายละเอียดล็อตที่ตัดสต๊อก ต้นทุนขาย และกำไร/ขาดทุน`
  );

  const totals = sales.reduce(
    (acc, s) => {
      acc.kg += s.weight_kg;
      acc.rev += s.total_revenue;
      acc.cogs += s.cogs_total;
      acc.gp += s.gross_profit;
      return acc;
    },
    { kg: 0, rev: 0, cogs: 0, gp: 0 }
  );

  pdf.drawKpiGrid(
    [
      { label: 'น้ำหนักจำหน่ายรวม', value: formatKg(totals.kg), sub: `จากทั้งหมด ${sales.length} รายการ` },
      { label: 'ยอดขายรวม', value: formatThb(totals.rev) },
      { label: 'ต้นทุนขายรวม (COGS)', value: formatThb(totals.cogs) },
      {
        label: 'กำไรขั้นต้นจากการขาย',
        value: formatThb(totals.gp, true),
        sub: `หักทุน Bulk ค้าง ${formatThb(summary.totals.unsold_bulk_value)} = ${formatThb(summary.totals.net_operating_profit, true)}`,
        tone: totals.gp >= 0 ? 'green' : 'red',
      },
    ],
    4
  );

  pdf.drawSectionTitle('ประวัติการจ่ายสินค้าออกจำหน่าย');
  pdf.drawTable({
    fontSize: 9.2,
    columns: [
      { header: 'วันที่ส่งออก', width: 0.9, value: (s) => formatDateThai(s.dispatch_date) },
      { header: 'เลขที่', width: 1.25, bold: true, value: (s) => s.dispatch_code },
      { header: 'ลูกค้า / เหตุผล', width: 1.8, value: (s) => s.customer_name },
      {
        header: 'เกรด',
        width: 0.65,
        align: 'center',
        color: (s) => (s.grade === 'BULK' ? '#DC2626' : '#1C1917'),
        value: (s) => (s.grade === 'BULK' ? 'Bulk' : s.grade),
      },
      { header: 'น้ำหนัก', width: 0.85, align: 'right', value: (s) => formatKg(s.weight_kg) },
      { header: 'ราคา/กก.', width: 0.85, align: 'right', value: (s) => formatThb(s.price_per_kg) },
      { header: 'ยอดขาย', width: 1.1, align: 'right', bold: true, value: (s) => formatThb(s.total_revenue) },
      { header: 'ต้นทุนขาย', width: 1.0, align: 'right', value: (s) => formatThb(s.cogs_total) },
      {
        header: 'กำไร/ขาดทุน',
        width: 1.1,
        align: 'right',
        bold: true,
        color: (s) => (s.gross_profit >= 0 ? '#15803D' : '#DC2626'),
        value: (s) => formatThb(s.gross_profit, true),
      },
      {
        header: 'ล็อตที่ตัดสต๊อก',
        width: 1.7,
        color: '#57534E',
        value: (s) => s.batch_allocations.map((a) => `${a.batch_code} (${a.kg} กก.)`).join(', ') || '-',
      },
    ],
    rows: sales,
    summaryCells:
      sales.length > 0
        ? [
            { text: `รวม (${sales.length} บิล)` },
            { text: '' },
            { text: '' },
            { text: '' },
            { text: formatKg(totals.kg), align: 'right' },
            { text: '' },
            { text: formatThb(totals.rev), align: 'right' },
            { text: formatThb(totals.cogs), align: 'right' },
            { text: formatThb(totals.gp, true), align: 'right', color: totals.gp >= 0 ? '#15803D' : '#DC2626' },
            { text: '' },
          ]
        : undefined,
  });

  pdf.save(`cacaoflow-sales-${todayIso()}.pdf`);
}

// 6. Stock Ledger PDF
export async function exportLedgerPdf(
  entries: StockLedgerEntry[],
  filterDesc: string
): Promise<void> {
  await prepareFonts();
  const pdf = new PdfDocumentBuilder('landscape', 'รายงานประวัติการเคลื่อนไหวสต๊อก');
  pdf.drawDocumentHeader(
    'ประวัติการเคลื่อนไหวสต๊อกและกระแสเงินย้อนหลัง',
    `เงื่อนไขที่แสดง: ${filterDesc} · พบทั้งหมด ${entries.length} รายการ`
  );

  const cashFlow = entries.reduce((acc, e) => acc + e.amount_thb, 0);

  pdf.drawKpiGrid(
    [
      { label: 'จำนวนรายการในรายงาน', value: `${entries.length} รายการ` },
      {
        label: 'กระแสเงินสุทธิตามตัวกรอง',
        value: formatThb(cashFlow, true),
        tone: cashFlow >= 0 ? 'green' : 'red',
      },
    ],
    2
  );

  pdf.drawSectionTitle('ตารางบันทึกความเคลื่อนไหวสต๊อกทั้งหมด');
  pdf.drawTable({
    fontSize: 9.2,
    columns: [
      { header: 'วันที่', width: 0.85, value: (r) => formatDateThai(r.tx_date) },
      { header: 'เลขที่อ้างอิง', width: 1.25, bold: true, value: (r) => r.ref_code },
      {
        header: 'ประเภท',
        width: 1.0,
        value: (r) => LEDGER_TYPE_LABELS[r.tx_type],
        color: (r) =>
          r.tx_type === 'BULK_LOSS'
            ? '#DC2626'
            : r.tx_type === 'DISPATCH_SALE' || r.tx_type === 'COMPLETE_DRYING'
            ? '#15803D'
            : r.tx_type === 'START_FERMENT'
            ? '#B45309'
            : '#1C1917',
      },
      { header: 'รายการ', width: 2.2, value: (r) => r.title },
      { header: 'คู่ค้า / รอบ', width: 1.4, value: (r) => r.counterparty || '-' },
      { header: 'หมวดสต๊อก', width: 1.25, color: '#57534E', value: (r) => r.item_category },
      {
        header: 'เปลี่ยนแปลง (กก.)',
        width: 1.0,
        align: 'right',
        bold: true,
        color: (r) => (r.tx_type === 'BULK_LOSS' ? '#DC2626' : r.weight_delta_kg > 0 ? '#15803D' : '#57534E'),
        value: (r) => `${r.weight_delta_kg > 0 ? '+' : ''}${formatKg(r.weight_delta_kg)}`,
      },
      {
        header: 'กระแสเงิน (บาท)',
        width: 1.1,
        align: 'right',
        bold: true,
        color: (r) => (r.amount_thb > 0 ? '#15803D' : r.amount_thb < 0 ? '#DC2626' : '#78716C'),
        value: (r) => (r.amount_thb === 0 ? '-' : formatThb(r.amount_thb, true)),
      },
    ],
    rows: entries,
  });

  pdf.save(`cacaoflow-stock-ledger-${todayIso()}.pdf`);
}
