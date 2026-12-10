/**
 * Consolidated Parent-Safe Student Academic PDF Generator (v2 Official Design)
 * Uses jsPDF directly in-browser / Node to produce A4 portrait PDFs matching
 * the Narayana Prodigy Premium Report v2 visual specification with the official PNG logo.
 *
 * STRICT PRIVACY GUARANTEE:
 * Only accepts StudentParentReportData, which physically omits all calling logs,
 * calling remarks, calling summaries, confidential mentor notes, and CRM comments.
 */

import { jsPDF } from 'jspdf';
import { StudentParentReportData } from '../types/crm';
import { getTodayCalendarDate } from './antiCheat';
import { trackClientAudit } from './auditTracker';
import {
  OFFICIAL_LOGO_ASPECT_RATIO,
  loadOfficialLogoBytes,
} from '../assets/officialLogo';

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN_X = 16;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 178mm
const INNER_TOP_Y = 21; // below 15mm .hdr + 6mm breathing space
const INNER_BOTTOM_Y = 278; // above .ftr at 286mm

// Brand palette (matches Narayana_Prodigy_Premium_Report_v2.html)
const NAVY: [number, number, number] = [18, 56, 91]; // #12385B
const DEEP: [number, number, number] = [13, 43, 71]; // #0D2B47
const BLUE: [number, number, number] = [22, 121, 185]; // #1679B9
const ORANGE: [number, number, number] = [244, 123, 22]; // #F47B16
const GOLD: [number, number, number] = [217, 164, 65]; // #D9A441
const GREY: [number, number, number] = [245, 248, 250]; // #F5F8FA
const LINE: [number, number, number] = [220, 228, 235]; // #DCE4EB
const INK: [number, number, number] = [29, 43, 56]; // #1d2b38
const MUTE: [number, number, number] = [93, 111, 128]; // #5d6f80

interface TableColumn<T> {
  header: string;
  width: number;
  align?: 'left' | 'right' | 'center';
  bold?: boolean;
  value: (row: T) => string;
}

class PdfCursor {
  public doc: jsPDF;
  public logoBytes: Uint8Array | null;
  public y: number;
  public currentStudentName = '';
  public currentSession = '';
  public coverPages = new Set<number>();

  constructor(doc: jsPDF, logoBytes: Uint8Array | null) {
    this.doc = doc;
    this.logoBytes = logoBytes;
    this.y = INNER_TOP_Y;
  }

  public addInnerPage(): void {
    this.doc.addPage();
    this.drawInnerHeader();
    this.y = INNER_TOP_Y;
  }

  public drawInnerHeader(): void {
    const { doc } = this;
    // White header band (15mm)
    doc.setFillColor(255, 255, 255);
    doc.rect(0, 0, PAGE_W, 15, 'F');

    // Official PNG logo at 9.5mm height (>= 9mm print minimum), exact aspect ratio
    const logoH = 9.5;
    const logoW = logoH * OFFICIAL_LOGO_ASPECT_RATIO;
    if (this.logoBytes) {
      doc.addImage(this.logoBytes, 'PNG', MARGIN_X, 2.75, logoW, logoH);
    }

    // Right-aligned uppercase header caption
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...MUTE);
    const headerLabel = `STUDENT ACADEMIC REPORT · ${safeValue(this.currentStudentName).toUpperCase()}`;
    doc.text(headerLabel, PAGE_W - MARGIN_X, 8.7, { align: 'right' });

    // 0.5mm navy bottom rule
    doc.setDrawColor(...NAVY);
    doc.setLineWidth(0.5);
    doc.line(0, 15, PAGE_W, 15);
    doc.setLineWidth(0.2);
  }

  public ensureSpace(neededHeight: number): boolean {
    if (this.y + neededHeight > INNER_BOTTOM_Y) {
      this.addInnerPage();
      return true;
    }
    return false;
  }
}

function safeValue(val: unknown): string {
  const s = String(val ?? '').replace(/\s+/g, ' ').trim();
  if (!s || s === 'Data Not Available' || s === '—') {
    return 'Not Available';
  }
  return s;
}

function formatCityState(city: string, stateName: string): string {
  const c = safeValue(city);
  const st = safeValue(stateName);
  if (c === 'Not Available' && st === 'Not Available') return 'Not Available';
  if (c === 'Not Available') return st;
  if (st === 'Not Available') return c;
  return `${c}, ${st}`;
}

function drawCoverPage(cursor: PdfCursor, rep: StudentParentReportData, stampDate: string): void {
  const { doc } = cursor;
  cursor.coverPages.add(doc.getNumberOfPages());

  // Deep navy cover body
  doc.setFillColor(...DEEP);
  doc.rect(0, 0, PAGE_W, PAGE_H, 'F');

  // Subtle decorative circle rings matching .r1 and .r2
  doc.setDrawColor(28, 66, 102);
  doc.setLineWidth(1.2);
  doc.circle(PAGE_W - 20, 150, 75, 'S');
  doc.setDrawColor(102, 92, 68);
  doc.circle(PAGE_W - 22, 150, 47.5, 'S');
  doc.setLineWidth(0.2);

  // White top branding band (62mm)
  doc.setFillColor(255, 255, 255);
  doc.rect(0, 0, PAGE_W, 62, 'F');

  // Official PNG logo at 30mm height, width computed strictly by 949:293 aspect ratio
  const logoH = 30;
  const logoW = logoH * OFFICIAL_LOGO_ASPECT_RATIO; // ~97.17mm
  if (cursor.logoBytes) {
    doc.addImage(cursor.logoBytes, 'PNG', 20, 16, logoW, logoH);
  }

  // Right tag
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...NAVY);
  doc.text('OFFICIAL', PAGE_W - 20, 29, { align: 'right' });
  doc.setTextColor(...ORANGE);
  doc.text('ACADEMIC DOCUMENT', PAGE_W - 20, 34, { align: 'right' });

  // 4px (~1.4mm) orange separator bar below white band
  doc.setFillColor(...ORANGE);
  doc.rect(0, 62, PAGE_W, 1.4, 'F');

  // Eyebrow
  let y = 100;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(...GOLD);
  doc.text(`SESSION ${safeValue(rep.academicSession).replace(/-/g, ' - ').toUpperCase()}`, 20, y);

  // Title (Georgia-style serif)
  y += 14;
  doc.setFont('times', 'bold');
  doc.setFontSize(36);
  doc.setTextColor(255, 255, 255);
  doc.text('STUDENT', 20, y);
  y += 14;
  doc.text('ACADEMIC REPORT', 20, y);

  // Orange accent bar
  y += 6;
  doc.setFillColor(...ORANGE);
  doc.rect(20, y, 30, 1.6, 'F');

  // Student Name block
  y += 14;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(159, 184, 207);
  doc.text('STUDENT NAME', 20, y);

  y += 9;
  doc.setFont('times', 'bold');
  doc.setFontSize(25);
  doc.setTextColor(255, 255, 255);
  const nameLines = doc.splitTextToSize(safeValue(rep.studentName), PAGE_W - 40) as string[];
  doc.text(nameLines.slice(0, 2), 20, y);
  if (nameLines.length > 1) y += 8;

  y += 6;
  doc.setDrawColor(56, 86, 118);
  doc.setLineWidth(0.3);
  doc.line(20, y, PAGE_W - 20, y);

  // 2 x 3 metadata grid with 1mm orange left bar
  y += 11;
  const metaBoxes = [
    { label: 'ACADEMIC SESSION', value: safeValue(rep.academicSession) },
    { label: 'ENROLLMENT TYPE', value: safeValue(rep.studentType) },
    { label: 'LINKED ADMISSIONS', value: String(rep.admissions.length) },
    { label: 'CLASS / GRADE', value: safeValue(rep.otherAcademic.courseClass) },
    { label: 'COURSE GROUP', value: safeValue(rep.otherAcademic.courseGroup) },
    { label: 'REPORT GENERATED', value: stampDate },
  ];

  const colW = (PAGE_W - 40 - 12) / 3;
  metaBoxes.forEach((box, idx) => {
    const row = Math.floor(idx / 3);
    const col = idx % 3;
    const bx = 20 + col * (colW + 6);
    const by = y + row * 19;

    doc.setFillColor(...ORANGE);
    doc.rect(bx, by, 1.1, 11, 'F');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    doc.setTextColor(159, 184, 207);
    doc.text(box.label, bx + 4, by + 3.4);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11.5);
    doc.setTextColor(255, 255, 255);
    const valLines = doc.splitTextToSize(box.value, colW - 5) as string[];
    doc.text(valLines[0] || box.value, bx + 4, by + 9.5);
  });

  // Gold-bordered badge
  const badgeY = y + 46;
  doc.setDrawColor(...GOLD);
  doc.setLineWidth(0.35);
  doc.rect(20, badgeY, 64, 8, 'S');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(...GOLD);
  doc.text('OFFICIAL ACADEMIC DOCUMENT', 52, badgeY + 5.2, { align: 'center' });

  // Cover footer strip
  doc.setFillColor(10, 33, 56);
  doc.rect(0, PAGE_H - 18, PAGE_W, 18, 'F');
  doc.setDrawColor(...GOLD);
  doc.setLineWidth(0.4);
  doc.line(0, PAGE_H - 18, PAGE_W, PAGE_H - 18);
  doc.setLineWidth(0.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(185, 205, 224);
  doc.text('CONFIDENTIAL STUDENT ACADEMIC INFORMATION', 20, PAGE_H - 7.5);
  doc.setFont('helvetica', 'bold');
  doc.text('NARAYANA PRODIGY', PAGE_W - 20, PAGE_H - 7.5, { align: 'right' });
}

function drawSectionHeader(cursor: PdfCursor, num: string, title: string, subtitle: string): void {
  cursor.ensureSpace(15);
  const { doc } = cursor;

  // Numbered badge (9mm square navy with orange bottom bar)
  doc.setFillColor(...NAVY);
  doc.rect(MARGIN_X, cursor.y, 9, 9, 'F');
  doc.setFillColor(...ORANGE);
  doc.rect(MARGIN_X, cursor.y + 8.2, 9, 0.8, 'F');

  doc.setFont('times', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(255, 255, 255);
  doc.text(num, MARGIN_X + 4.5, cursor.y + 6, { align: 'center' });

  // Title + subtitle
  doc.setFont('times', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(...NAVY);
  doc.text(title, MARGIN_X + 12.5, cursor.y + 4.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...MUTE);
  doc.text(subtitle, MARGIN_X + 12.5, cursor.y + 8.6);

  cursor.y += 12.2;
}

interface KvCell {
  label: string;
  value: string;
  span?: 1 | 2;
  highlight?: boolean;
}

function drawKvGrid(cursor: PdfCursor, cells: KvCell[]): void {
  const { doc } = cursor;
  const colW = CONTENT_W / 3;

  // Group cells into rows of total span = 3
  const rows: KvCell[][] = [];
  let curRow: KvCell[] = [];
  let curSpan = 0;
  cells.forEach((cell) => {
    const sp = cell.span || 1;
    if (curSpan + sp > 3) {
      rows.push(curRow);
      curRow = [cell];
      curSpan = sp;
    } else {
      curRow.push(cell);
      curSpan += sp;
    }
  });
  if (curRow.length > 0) rows.push(curRow);

  const startTableY = cursor.y;
  let drawnFirstTopLine = false;

  rows.forEach((rowCells) => {
    const wrapped = rowCells.map((cell) => {
      const w = colW * (cell.span || 1);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      return doc.splitTextToSize(safeValue(cell.value), w - 6) as string[];
    });
    const maxLines = Math.max(1, ...wrapped.map((w) => w.length));
    const rowH = Math.max(10.5, 5.2 + maxLines * 4.0 + 1.8);

    if (cursor.ensureSpace(rowH + 2)) {
      drawnFirstTopLine = false;
    }

    if (!drawnFirstTopLine) {
      doc.setFillColor(...BLUE);
      doc.rect(MARGIN_X, cursor.y, CONTENT_W, 0.8, 'F');
      cursor.y += 0.8;
      drawnFirstTopLine = true;
    }

    let x = MARGIN_X;
    rowCells.forEach((cell, idx) => {
      const w = colW * (cell.span || 1);
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(...LINE);
      doc.rect(x, cursor.y, w, rowH, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.6);
      doc.setTextColor(...MUTE);
      doc.text(cell.label.toUpperCase(), x + 3, cursor.y + 3.6);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.2);
      if (cell.highlight) {
        doc.setTextColor(...ORANGE);
      } else {
        doc.setTextColor(...DEEP);
      }
      doc.text(wrapped[idx], x + 3, cursor.y + 7.8);

      x += w;
    });

    cursor.y += rowH;
  });

  void startTableY;
  cursor.y += 4.2;
}

function drawEnrollmentCards(
  cursor: PdfCursor,
  admissions: StudentParentReportData['admissions']
): void {
  const { doc } = cursor;
  const totalAdm = admissions.length;
  const idxW = 30;
  const colW = (CONTENT_W - idxW) / 3;

  admissions.forEach((adm, idx) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    const batchLines = doc.splitTextToSize(safeValue(adm.batchName), colW - 6) as string[];
    const courseLines = doc.splitTextToSize(safeValue(adm.courseName), colW - 6) as string[];
    const mentorLines = doc.splitTextToSize(safeValue(adm.mentorName), colW - 6) as string[];
    const maxLines = Math.max(batchLines.length, courseLines.length, mentorLines.length);
    const cardH = Math.max(21.5, 13 + maxLines * 3.8);

    if (cursor.ensureSpace(cardH + 2.5)) {
      drawSectionHeader(
        cursor,
        '03',
        'Batch-wise Enrollment Breakdown (Continued)',
        'Each admission number is shown as a separate record'
      );
    }

    const y = cursor.y;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...LINE);
    doc.rect(MARGIN_X, y, CONTENT_W, cardH, 'FD');

    // Orange left bar
    doc.setFillColor(...ORANGE);
    doc.rect(MARGIN_X, y, 1.2, cardH, 'F');

    // Navy index column
    doc.setFillColor(...NAVY);
    doc.rect(MARGIN_X + 1.2, y, idxW - 1.2, cardH, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...GOLD);
    doc.text(`ENROLLMENT ${idx + 1} OF ${totalAdm}`, MARGIN_X + 3.5, y + cardH / 2 - 1.8);

    doc.setFont('times', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(255, 255, 255);
    doc.text(`#${adm.admissionNo}`, MARGIN_X + 3.5, y + cardH / 2 + 4.2);

    // Col 1: Batch Name
    const x1 = MARGIN_X + idxW + 3;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...MUTE);
    doc.text('BATCH NAME', x1, y + 4.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(...DEEP);
    doc.text(batchLines, x1, y + 8.7);

    // Col 2: Course Name
    const x2 = MARGIN_X + idxW + colW + 3;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...MUTE);
    doc.text('COURSE NAME', x2, y + 4.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(...DEEP);
    doc.text(courseLines, x2, y + 8.7);

    // Col 3: Mentor + Adm Date & Status
    const x3 = MARGIN_X + idxW + colW * 2 + 3;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...MUTE);
    doc.text('MENTOR', x3, y + 4.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(...DEEP);
    doc.text(mentorLines, x3, y + 8.7);

    const statusLabelY = y + 12.2 + (mentorLines.length - 1) * 3.8;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...MUTE);
    doc.text('ADM DATE · STATUS', x3, statusLabelY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.3);
    doc.setTextColor(...DEEP);
    const admDateStr = safeValue(adm.admissionDate);
    doc.text(admDateStr, x3, statusLabelY + 4.0);

    // Green Confirmed badge
    const statusText = safeValue(adm.status).toUpperCase();
    const dateW = doc.getTextWidth(admDateStr);
    const badgeX = x3 + dateW + 2;
    if (badgeX + 20 <= MARGIN_X + CONTENT_W - 1.5) {
      doc.setFillColor(232, 245, 236);
      doc.roundedRect(badgeX, statusLabelY + 1.1, 18.5, 4.0, 0.8, 0.8, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.2);
      doc.setTextColor(31, 122, 61);
      doc.text(statusText, badgeX + 9.25, statusLabelY + 3.8, { align: 'center' });
    }

    cursor.y += cardH + 2.5;
  });

  cursor.y += 2;
}

function drawGoldMetricCards(
  cursor: PdfCursor,
  cards: { label: string; value: string; live: boolean }[]
): void {
  const { doc } = cursor;
  const gap = 3;
  const cardW = (CONTENT_W - gap * (cards.length - 1)) / cards.length;
  const cardH = 15.5;

  cursor.ensureSpace(cardH + 3.5);

  cards.forEach((c, idx) => {
    const x = MARGIN_X + idx * (cardW + gap);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...LINE);
    doc.rect(x, cursor.y, cardW, cardH, 'FD');

    doc.setFillColor(...GOLD);
    doc.rect(x, cursor.y, cardW, 0.8, 'F');

    doc.setFont('times', c.live ? 'bold' : 'italic');
    doc.setFontSize(c.live ? 12.5 : 11);
    if (c.live) {
      doc.setTextColor(...NAVY);
    } else {
      doc.setTextColor(138, 152, 166);
    }
    doc.text(c.value, x + cardW / 2, cursor.y + 7.8, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...MUTE);
    doc.text(c.label.toUpperCase(), x + cardW / 2, cursor.y + 12.8, { align: 'center' });
  });

  cursor.y += cardH + 3.8;
}

function drawNoteBanner(cursor: PdfCursor, title: string, detail: string): void {
  const { doc } = cursor;
  cursor.ensureSpace(12);
  doc.setFillColor(...GREY);
  doc.rect(MARGIN_X, cursor.y, CONTENT_W, 9.5, 'F');
  doc.setFillColor(...ORANGE);
  doc.rect(MARGIN_X, cursor.y, 1.0, 9.5, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(...NAVY);
  doc.text(title, MARGIN_X + 3.5, cursor.y + 6.1);

  const w = doc.getTextWidth(title);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...MUTE);
  doc.text(` ${detail}`, MARGIN_X + 3.5 + w, cursor.y + 6.1);

  cursor.y += 12.5;
}

function drawV2Table<T>(
  cursor: PdfCursor,
  columns: TableColumn<T>[],
  rows: T[],
  subtitleTitle?: string
): void {
  const { doc } = cursor;
  if (subtitleTitle) {
    cursor.ensureSpace(16);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(...NAVY);
    doc.text(subtitleTitle.toUpperCase(), MARGIN_X, cursor.y + 2.5);
    cursor.y += 4.5;
  }

  const headerH = 7.2;
  const drawHeader = () => {
    doc.setFillColor(...BLUE);
    doc.rect(MARGIN_X, cursor.y, CONTENT_W, 0.8, 'F');
    cursor.y += 0.8;

    doc.setFillColor(...NAVY);
    doc.rect(MARGIN_X, cursor.y, CONTENT_W, headerH, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.1);
    doc.setTextColor(255, 255, 255);

    let x = MARGIN_X;
    columns.forEach((col) => {
      const tx =
        col.align === 'right'
          ? x + col.width - 2.5
          : col.align === 'center'
          ? x + col.width / 2
          : x + 2.5;
      doc.text(col.header.toUpperCase(), tx, cursor.y + 4.9, { align: col.align || 'left' });
      x += col.width;
    });
    cursor.y += headerH;
  };

  cursor.ensureSpace(headerH + 8);
  drawHeader();

  rows.forEach((row, rowIdx) => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    const cellLines = columns.map((col) => {
      const raw = safeValue(col.value(row));
      return doc.splitTextToSize(raw, Math.max(8, col.width - 5)) as string[];
    });
    const maxLines = Math.max(1, ...cellLines.map((l) => l.length));
    const rowH = Math.max(6.8, maxLines * 3.6 + 2.8);

    if (cursor.y + rowH > INNER_BOTTOM_Y) {
      cursor.addInnerPage();
      drawHeader();
    }

    if (rowIdx % 2 === 1) {
      doc.setFillColor(...GREY);
      doc.rect(MARGIN_X, cursor.y, CONTENT_W, rowH, 'F');
    }

    doc.setDrawColor(...LINE);
    doc.line(MARGIN_X, cursor.y + rowH, MARGIN_X + CONTENT_W, cursor.y + rowH);

    let x = MARGIN_X;
    columns.forEach((col, colIdx) => {
      const lines = cellLines[colIdx];
      const textStr = lines.join(' ');
      const isNa = textStr === 'Not Available';
      if (col.bold && !isNa) {
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...NAVY);
      } else if (isNa) {
        doc.setFont('helvetica', 'italic');
        doc.setTextColor(138, 152, 166);
      } else {
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...INK);
      }
      doc.setFontSize(7.8);

      const tx =
        col.align === 'right'
          ? x + col.width - 2.5
          : col.align === 'center'
          ? x + col.width / 2
          : x + 2.5;
      doc.text(lines, tx, cursor.y + 4.4, { align: col.align || 'left' });
      x += col.width;
    });

    cursor.y += rowH;
  });

  cursor.y += 3.5;
}

function drawSignatureAndDisclaimer(cursor: PdfCursor, stampDate: string): void {
  const { doc } = cursor;
  cursor.ensureSpace(26);

  cursor.y += 3;
  const colW = (CONTENT_W - 20) / 3;
  const labels = [
    ['Academic Coordinator', ''],
    ['Authorised Signatory', 'Narayana Prodigy'],
    ['Parent / Guardian', ''],
  ];

  labels.forEach(([line1, line2], idx) => {
    const x = MARGIN_X + idx * (colW + 10);
    doc.setDrawColor(...NAVY);
    doc.setLineWidth(0.3);
    doc.line(x, cursor.y + 8, x + colW, cursor.y + 8);
    doc.setLineWidth(0.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...MUTE);
    doc.text(line1.toUpperCase(), x + colW / 2, cursor.y + 11.5, { align: 'center' });
    if (line2) {
      doc.text(line2.toUpperCase(), x + colW / 2, cursor.y + 14.8, { align: 'center' });
    }
  });

  cursor.y += 18.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(...MUTE);
  doc.text(
    `Source: Narayana Prodigy CRM · Official Parent Academic Report · Generated ${stampDate}.`,
    MARGIN_X,
    cursor.y
  );
  cursor.y += 4;
}

function renderStudentV2(
  cursor: PdfCursor,
  rep: StudentParentReportData,
  stampDate: string
): void {
  cursor.currentStudentName = rep.studentName;
  cursor.currentSession = rep.academicSession;

  // 1. COVER PAGE
  drawCoverPage(cursor, rep, stampDate);

  // 2. INNER PAGES — 01 Student Profile, 02 Consolidated Admission Details, 03 Batch-wise Enrollment Breakdown
  cursor.addInnerPage();

  drawSectionHeader(cursor, '01', 'Student Profile', 'Personal and contact details on record');
  drawKvGrid(cursor, [
    { label: 'Student Name', value: safeValue(rep.studentName), span: 2, highlight: true },
    { label: 'Student Type', value: safeValue(rep.studentType) },
    { label: "Father's Name", value: safeValue(rep.fatherName) },
    { label: "Mother's Name", value: safeValue(rep.otherAcademic.motherName) },
    { label: 'Mobile Number', value: safeValue(rep.mobile) },
    { label: 'Email Address', value: safeValue(rep.otherAcademic.email), span: 2 },
    {
      label: 'City / State',
      value: formatCityState(rep.otherAcademic.city, rep.otherAcademic.stateName),
    },
  ]);

  drawSectionHeader(
    cursor,
    '02',
    'Consolidated Admission Details',
    'Academic identity across all linked admission numbers and batches'
  );
  drawKvGrid(cursor, [
    { label: 'Academic Session', value: safeValue(rep.academicSession) },
    { label: 'Total Linked Enrollments', value: String(rep.admissions.length), highlight: true },
    { label: 'Enrollment Status', value: safeValue(rep.otherAcademic.enrollmentStatus) },
    {
      label: 'All Admission Numbers',
      value: rep.admissionNumbers.join(', ') || 'Not Available',
      span: 2,
    },
    { label: 'Earliest Admission Date', value: safeValue(rep.otherAcademic.earliestAdmissionDate) },
    { label: 'All Batch Names', value: rep.batches.join(', ') || 'Not Available', span: 2 },
    { label: 'All Assigned Mentors', value: rep.assignedMentors.join(', ') || 'Unmapped' },
    { label: 'All Course Names', value: rep.courses.join(', ') || 'Not Available', span: 2 },
    { label: 'Course Category', value: safeValue(rep.otherAcademic.courseCategory) },
  ]);

  drawSectionHeader(
    cursor,
    '03',
    'Batch-wise Enrollment Breakdown',
    'Each admission number is shown as a separate record'
  );
  drawEnrollmentCards(cursor, rep.admissions);

  // 3. INNER PAGE — 04 Complete Attendance Report, 05 Examination & Marks Report, 06 Other Academic Information
  cursor.addInnerPage();

  drawSectionHeader(
    cursor,
    '04',
    'Complete Attendance Report',
    'Overall summary, batch-wise attendance, monthly summary & session history'
  );
  drawGoldMetricCards(cursor, [
    {
      label: 'Overall Attendance',
      value:
        rep.attendance.hasData && rep.attendance.overallPercentage !== null
          ? `${rep.attendance.overallPercentage}%`
          : 'Not Available',
      live: Boolean(rep.attendance.hasData && rep.attendance.overallPercentage !== null),
    },
    {
      label: 'Sessions Present',
      value: rep.attendance.hasData ? String(rep.attendance.presentClasses) : 'Not Available',
      live: rep.attendance.hasData,
    },
    {
      label: 'Sessions Absent',
      value: rep.attendance.hasData ? String(rep.attendance.absentClasses) : 'Not Available',
      live: rep.attendance.hasData,
    },
    {
      label: 'Total Sessions',
      value: rep.attendance.hasData ? String(rep.attendance.totalClasses) : 'Not Available',
      live: rep.attendance.hasData,
    },
  ]);

  const batchAttRows = rep.admissions.map((adm) => {
    const bw = rep.attendance.batchWise.find((b) => b.batchName === adm.batchName);
    const hasBatchData = Boolean(rep.attendance.hasData && bw && bw.totalClasses > 0);
    return {
      admissionNo: `#${adm.admissionNo}`,
      batchName: safeValue(adm.batchName),
      present: hasBatchData && bw ? String(bw.presentClasses) : 'Not Available',
      absent: hasBatchData && bw ? String(bw.absentClasses) : 'Not Available',
      pct:
        hasBatchData && bw && bw.percentage !== null ? `${bw.percentage}%` : 'Not Available',
    };
  });

  drawV2Table(cursor, [
    { header: 'Adm No.', width: 28, bold: true, value: (r) => r.admissionNo },
    { header: 'Batch Name', width: 66, value: (r) => r.batchName },
    { header: 'Present', width: 26, value: (r) => r.present },
    { header: 'Absent', width: 26, value: (r) => r.absent },
    { header: 'Attendance %', width: 32, value: (r) => r.pct },
  ], batchAttRows);

  if (!rep.attendance.hasData) {
    drawNoteBanner(
      cursor,
      'Attendance Report: Data Not Available.',
      'No attendance data in the source record.'
    );
  } else {
    if (rep.attendance.monthlySummary.length > 0) {
      drawV2Table(
        cursor,
        [
          { header: 'Month', width: 52, bold: true, value: (m) => m.monthLabel },
          { header: 'Total', width: 25, align: 'right', value: (m) => String(m.totalClasses) },
          { header: 'Present', width: 25, align: 'right', value: (m) => String(m.presentClasses) },
          { header: 'Absent', width: 25, align: 'right', value: (m) => String(m.absentClasses) },
          { header: 'Leave', width: 23, align: 'right', value: (m) => String(m.leaveClasses) },
          { header: 'Attendance %', width: 28, align: 'right', value: (m) => `${m.percentage}%` },
        ],
        rep.attendance.monthlySummary,
        'Monthly Attendance Summary'
      );
    }

    if (rep.attendance.subjectWise && rep.attendance.subjectWise.length > 0) {
      drawV2Table(
        cursor,
        [
          { header: 'Subject', width: 52, bold: true, value: (s) => s.subject },
          { header: 'Total', width: 25, align: 'right', value: (s) => String(s.totalClasses) },
          { header: 'Present', width: 25, align: 'right', value: (s) => String(s.presentClasses) },
          { header: 'Absent', width: 25, align: 'right', value: (s) => String(s.absentClasses) },
          { header: 'Leave', width: 23, align: 'right', value: (s) => String(s.leaveClasses) },
          { header: 'Attendance %', width: 28, align: 'right', value: (s) => `${s.percentage}%` },
        ],
        rep.attendance.subjectWise,
        'Subject-Wise Attendance Summary'
      );
    }

    if (rep.attendance.history.length > 0) {
      drawV2Table(
        cursor,
        [
          { header: 'Date', width: 22, bold: true, value: (h) => h.date },
          { header: 'Adm No.', width: 22, value: (h) => `#${h.admissionNo}` },
          { header: 'Batch', width: 34, value: (h) => h.batchName },
          { header: 'Subject', width: 32, value: (h) => h.subject },
          { header: 'Time Slot', width: 24, value: (h) => h.timeSlot },
          { header: 'Faculty', width: 24, value: (h) => h.faculty },
          { header: 'Status', width: 20, value: (h) => h.status },
        ],
        rep.attendance.history.slice(0, 60),
        'Attendance Session History'
      );
    }
  }

  // 05 Examination & Marks Report
  drawSectionHeader(
    cursor,
    '05',
    'Examination & Marks Report',
    'Batch-isolated exam performance, subject-wise marks, percentages & ranks'
  );

  if (!rep.exams.hasData) {
    const emptyExamRows = rep.admissions.map((adm) => ({
      admissionNo: `#${adm.admissionNo}`,
      batchName: safeValue(adm.batchName),
    }));
    drawV2Table(
      cursor,
      [
        { header: 'Adm No.', width: 26, bold: true, value: (r) => r.admissionNo },
        { header: 'Batch Name', width: 46, value: (r) => r.batchName },
        { header: 'Examination', width: 28, value: () => 'Not Available' },
        { header: 'Subject', width: 30, value: () => 'Not Available' },
        { header: 'Max', width: 12, value: () => '—' },
        { header: 'Obtained', width: 14, value: () => '—' },
        { header: '%', width: 11, value: () => '—' },
        { header: 'Rank', width: 11, value: () => '—' },
      ],
      emptyExamRows
    );
    drawNoteBanner(
      cursor,
      'Examination & Marks Report: Data Not Available.',
      'No examinations recorded for the linked batches.'
    );
  } else {
    drawV2Table(
      cursor,
      [
        { header: 'Adm No.', width: 22, bold: true, value: (e) => `#${e.admissionNo}` },
        { header: 'Batch Name', width: 30, value: (e) => e.batchName },
        { header: 'Examination', width: 42, value: (e) => e.examName },
        {
          header: 'Subject',
          width: 36,
          value: (e) =>
            e.subjectMarks.length > 0
              ? e.subjectMarks.map((sm) => `${sm.subject}: ${sm.score}`).join(', ')
              : 'Not Available',
        },
        { header: 'Max', width: 11, align: 'right', value: (e) => String(e.totalMarks) },
        { header: 'Obt.', width: 12, align: 'right', value: (e) => String(e.obtainedMarks) },
        { header: '%', width: 13, align: 'right', value: (e) => `${e.percentage}%` },
        { header: 'Rank', width: 12, align: 'right', value: (e) => (e.rank ? `#${e.rank}` : '—') },
      ],
      rep.exams.records
    );
  }

  // 06 Other Academic Information
  cursor.ensureSpace(90);
  drawSectionHeader(
    cursor,
    '06',
    'Other Academic Information',
    'Additional consolidated student & academic profile attributes'
  );
  drawKvGrid(cursor, [
    { label: 'Academic Session', value: safeValue(rep.academicSession) },
    { label: 'Class / Grade', value: safeValue(rep.otherAcademic.courseClass) },
    { label: 'Course Group', value: safeValue(rep.otherAcademic.courseGroup) },
    { label: 'Course Category', value: safeValue(rep.otherAcademic.courseCategory) },
    { label: 'Earliest Admission Date', value: safeValue(rep.otherAcademic.earliestAdmissionDate) },
    { label: 'Enrollment Status', value: safeValue(rep.otherAcademic.enrollmentStatus) },
    { label: "Mother's Name", value: safeValue(rep.otherAcademic.motherName) },
    { label: 'Email Address', value: safeValue(rep.otherAcademic.email) },
    {
      label: 'City / State',
      value: formatCityState(rep.otherAcademic.city, rep.otherAcademic.stateName),
    },
  ]);

  drawSignatureAndDisclaimer(cursor, stampDate);
}

/**
 * Builds a single combined A4 PDF document for one or many students.
 * Deduplicates students defensively by profileKey while preserving order.
 * Every student starts cleanly on a new A4 Cover Page.
 */
export async function buildConsolidatedStudentsPDF(reports: StudentParentReportData[]): Promise<jsPDF> {
  const uniqueReports: StudentParentReportData[] = [];
  const seen = new Set<string>();
  reports.forEach((r) => {
    if (r && !seen.has(r.profileKey)) {
      seen.add(r.profileKey);
      uniqueReports.push(r);
    }
  });

  if (uniqueReports.length === 0) {
    throw new Error('At least one student record is required to generate PDF.');
  }

  const logoBytes = await loadOfficialLogoBytes();

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: false,
  });

  const cursor = new PdfCursor(doc, logoBytes);
  const stampDate = getTodayCalendarDate();

  // Track which page belongs to which session so footer shows accurate session label
  const pageSessions = new Map<number, string>();

  uniqueReports.forEach((rep, idx) => {
    if (idx > 0) {
      doc.addPage();
    }
    const startPage = doc.getNumberOfPages();
    renderStudentV2(cursor, rep, stampDate);
    const endPage = doc.getNumberOfPages();
    for (let p = startPage; p <= endPage; p++) {
      pageSessions.set(p, rep.academicSession);
    }
  });

  // Stamp clean v2 footers on every non-cover page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    if (cursor.coverPages.has(p)) continue;
    doc.setPage(p);
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.3);
    doc.line(MARGIN_X, PAGE_H - 13, PAGE_W - MARGIN_X, PAGE_H - 13);

    const sessionLabel = safeValue(pageSessions.get(p) || uniqueReports[0].academicSession);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    doc.setTextColor(...NAVY);
    const prefix = 'Narayana Prodigy';
    doc.text(prefix, MARGIN_X, PAGE_H - 7.8);

    const prefixW = doc.getTextWidth(prefix);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...MUTE);
    doc.text(
      ` · Confidential · Official Student Academic Report · Session ${sessionLabel}`,
      MARGIN_X + prefixW,
      PAGE_H - 7.8
    );

    const rightSuffix = ` of ${totalPages}`;
    const numStr = `${p}`;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...MUTE);
    const suffixW = doc.getTextWidth(rightSuffix);
    doc.text(rightSuffix, PAGE_W - MARGIN_X, PAGE_H - 7.8, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...ORANGE);
    const numW = doc.getTextWidth(numStr);
    doc.text(numStr, PAGE_W - MARGIN_X - suffixW, PAGE_H - 7.8, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...MUTE);
    doc.text('Page ', PAGE_W - MARGIN_X - suffixW - numW, PAGE_H - 7.8, { align: 'right' });
  }

  return doc;
}

export async function downloadSingleStudentPDF(report: StudentParentReportData): Promise<void> {
  const doc = await buildConsolidatedStudentsPDF([report]);
  const cleanName = report.studentName.replace(/[^a-zA-Z0-9_-]+/g, '_');
  const admTag = report.admissionNumbers[0] || 'Student';
  const fileName = `Narayana_Student_Report_${cleanName}_${admTag}.pdf`;
  doc.save(fileName);
  let byteLen: number | undefined;
  try {
    byteLen = doc.output('arraybuffer').byteLength;
  } catch {}
  trackClientAudit({
    activityType: 'Report Generated',
    module: 'Student Directory',
    description: `Generated Student Academic PDF for ${report.studentName} (#${admTag})`,
    fileName,
    fileType: 'PDF',
    fileSize: byteLen,
    reportName: 'Student Academic Progress Report',
    format: 'PDF',
    filtersUsed: `Student: ${report.studentName} · Session ${report.academicSession}`,
    recordId: admTag,
    isReportDownload: true,
  });
}

export async function downloadBulkStudentsPDF(reports: StudentParentReportData[]): Promise<void> {
  const doc = await buildConsolidatedStudentsPDF(reports);
  const fileName = `Narayana_Selected_Students_Report_${reports.length}_${getTodayCalendarDate()}.pdf`;
  doc.save(fileName);
  let byteLen: number | undefined;
  try {
    byteLen = doc.output('arraybuffer').byteLength;
  } catch {}
  trackClientAudit({
    activityType: 'Report Generated',
    module: 'Student Directory',
    description: `Generated Consolidated Bulk Student PDF (${reports.length} students)`,
    fileName,
    fileType: 'PDF',
    fileSize: byteLen,
    reportName: 'Consolidated Bulk Academic Report',
    format: 'PDF',
    filtersUsed: `${reports.length} selected students`,
    totalRecords: reports.length,
    isReportDownload: true,
  });
}
