/**
 * Narayana Prodigy CRM - Exam Analysis Parent-Safe PDF & Excel/CSV Export Service
 *
 * STRICT PRIVACY GUARANTEE:
 * Parent PDF builders physically accept only academic ExamStudentGroup / ExamScoreRecord data
 * and NEVER render internal mentor calling remarks, CRM call notes, or internal flags.
 * Uses jsPDF directly (no window.open popups) with official Narayana Prodigy branding.
 */

import { jsPDF } from 'jspdf';
import * as XLSX from 'xlsx';
import {
  ExamBatchSummary,
  ExamCallRecord,
  ExamDefinition,
  ExamMentorSummary,
  ExamStudentGroup,
  ExamSubjectSummary,
} from '../types/crm';
import {
  OFFICIAL_LOGO_ASPECT_RATIO,
  loadOfficialLogoBytes,
} from '../assets/officialLogo';
import { getTodayCalendarDate } from './antiCheat';
import { ExamDashboardMetrics } from './examAnalysisEngine';
import { trackClientAudit } from './auditTracker';

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN_X = 16;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 178mm

const NAVY: [number, number, number] = [18, 56, 91];
const DEEP: [number, number, number] = [13, 43, 71];
const BLUE: [number, number, number] = [36, 99, 235];
const ORANGE: [number, number, number] = [244, 123, 22];
const GREY: [number, number, number] = [245, 248, 250];
const LINE: [number, number, number] = [220, 228, 235];
const INK: [number, number, number] = [29, 43, 56];
const MUTE: [number, number, number] = [93, 111, 128];
const GREEN: [number, number, number] = [16, 185, 129];
const RED: [number, number, number] = [225, 29, 72];
const AMBER: [number, number, number] = [217, 119, 6];

function addOfficialHeader(doc: jsPDF, subtitle: string, logoBytes: Uint8Array | null) {
  doc.setFillColor(...NAVY);
  doc.rect(0, 0, PAGE_W, 24, 'F');
  doc.setFillColor(...ORANGE);
  doc.rect(0, 24, PAGE_W, 1.5, 'F');

  // Official Logo inside crisp white plate with proper aspect ratio (949:293)
  const logoH = 11;
  const logoW = logoH * OFFICIAL_LOGO_ASPECT_RATIO;
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(MARGIN_X, 4.5, logoW + 6, 15, 2, 2, 'F');
  if (logoBytes) {
    doc.addImage(logoBytes, 'PNG', MARGIN_X + 3, 6.5, logoW, logoH);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(255, 255, 255);
  doc.text('ACADEMIC EXAMINATION REPORT', PAGE_W - MARGIN_X, 11, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(200, 218, 240);
  doc.text(subtitle, PAGE_W - MARGIN_X, 16.5, { align: 'right' });
}

function addOfficialFooter(doc: jsPDF, pageNum: number, totalPages: number) {
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.line(MARGIN_X, PAGE_H - 14, PAGE_W - MARGIN_X, PAGE_H - 14);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(...MUTE);
  doc.text(
    `Narayana Prodigy Academic CRM · Official Academic Performance Document · Generated ${getTodayCalendarDate()}`,
    MARGIN_X,
    PAGE_H - 9
  );
  doc.text(`Page ${pageNum} of ${totalPages}`, PAGE_W - MARGIN_X, PAGE_H - 9, { align: 'right' });
}

function drawStudentExamSection(
  doc: jsPDF,
  group: ExamStudentGroup,
  history: ExamStudentGroup[],
  startOnNewPage: boolean,
  logoBytes: Uint8Array | null
) {
  if (startOnNewPage) doc.addPage();
  addOfficialHeader(doc, `${group.exam.name} · ${group.exam.date}`, logoBytes);

  let y = 33;

  // Student Banner Card
  doc.setFillColor(...GREY);
  doc.setDrawColor(...LINE);
  doc.roundedRect(MARGIN_X, y, CONTENT_W, 28, 2.5, 2.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...DEEP);
  doc.text(group.student.user_name, MARGIN_X + 5, y + 8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTE);
  doc.text(
    `Admission No: ${group.student.admission_no}   |   Course: ${group.student.course_name || group.exam.course}   |   Batch: ${group.student.batch_name}`,
    MARGIN_X + 5,
    y + 14.5
  );
  doc.text(
    `Father Name: ${group.student.father_name || '—'}   |   Academic Mentor: ${group.mentorName || 'Assigned Faculty'}   |   Attendance: ${group.attendancePct !== null ? `${group.attendancePct}%` : 'N/A'}`,
    MARGIN_X + 5,
    y + 20.5
  );

  // Result pill on top right
  const badgeColor =
    group.resultStatus === 'Pass' ? GREEN : group.resultStatus === 'Fail' ? RED : MUTE;
  doc.setFillColor(...badgeColor);
  doc.roundedRect(PAGE_W - MARGIN_X - 28, y + 4.5, 23, 7, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(255, 255, 255);
  doc.text(group.resultStatus.toUpperCase(), PAGE_W - MARGIN_X - 16.5, y + 9.2, { align: 'center' });

  y += 34;

  // 4 Summary Metric Boxes
  const boxW = (CONTENT_W - 9) / 4;
  const kpiBoxes = [
    {
      label: 'TOTAL MARKS',
      value: group.percentage === null ? 'Absent' : `${group.obtainedMarks} / ${group.maxMarks}`,
    },
    {
      label: 'PERCENTAGE',
      value: group.percentage === null ? 'AB' : `${group.percentage}%`,
    },
    {
      label: 'CLASS RANK',
      value: group.rank ? `#${group.rank} / ${group.appearedInExam}` : '—',
    },
    {
      label: 'PERCENTILE / TIER',
      value:
        group.percentile !== null
          ? `${group.percentile}%ile · ${group.category}`
          : group.category,
    },
  ];

  kpiBoxes.forEach((box, idx) => {
    const bx = MARGIN_X + idx * (boxW + 3);
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...LINE);
    doc.roundedRect(bx, y, boxW, 18, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...MUTE);
    doc.text(box.label, bx + 4, y + 5.8);
    doc.setFontSize(10.5);
    doc.setTextColor(...NAVY);
    doc.text(String(box.value), bx + 4, y + 13.5);
  });

  y += 25;

  // Subject-wise Marks Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...DEEP);
  doc.text('1. Subject-Wise Performance Breakdown', MARGIN_X, y);
  y += 4;

  const colW = [72, 26, 26, 26, 28];
  const headers = ['Subject', 'Obtained', 'Maximum', 'Score %', 'Status'];

  doc.setFillColor(...NAVY);
  doc.rect(MARGIN_X, y, CONTENT_W, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(255, 255, 255);

  let cx = MARGIN_X + 3;
  headers.forEach((h, i) => {
    doc.text(h, i === 0 ? cx : cx + colW[i] / 2, y + 5.4, {
      align: i === 0 ? 'left' : 'center',
    });
    cx += colW[i];
  });
  y += 8;

  group.scores.forEach((sc, rowIdx) => {
    const rowBg = rowIdx % 2 === 0 ? [255, 255, 255] : [248, 250, 252];
    doc.setFillColor(rowBg[0], rowBg[1], rowBg[2]);
    doc.setDrawColor(...LINE);
    doc.rect(MARGIN_X, y, CONTENT_W, 8, 'FD');

    const subPct =
      sc.status === 'Present' && sc.obtainedMarks !== null
        ? Math.round((sc.obtainedMarks / Math.max(1, sc.maxMarks)) * 1000) / 10
        : null;
    const subPass = subPct !== null ? (subPct >= group.exam.passPct ? 'Pass' : 'Needs Focus') : 'Absent';

    let rx = MARGIN_X + 3;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...INK);
    doc.text(sc.subject, rx, y + 5.4);
    rx += colW[0];

    doc.setFont('helvetica', 'normal');
    doc.text(
      sc.status === 'Present' && sc.obtainedMarks !== null ? String(sc.obtainedMarks) : 'AB',
      rx + colW[1] / 2,
      y + 5.4,
      { align: 'center' }
    );
    rx += colW[1];

    doc.text(String(sc.maxMarks), rx + colW[2] / 2, y + 5.4, { align: 'center' });
    rx += colW[2];

    doc.text(subPct !== null ? `${subPct}%` : '—', rx + colW[3] / 2, y + 5.4, { align: 'center' });
    rx += colW[3];

    if (subPass === 'Pass') doc.setTextColor(...GREEN);
    else if (subPass === 'Needs Focus') doc.setTextColor(...RED);
    else doc.setTextColor(...MUTE);
    doc.setFont('helvetica', 'bold');
    doc.text(subPass, rx + colW[4] / 2, y + 5.4, { align: 'center' });

    y += 8;
  });

  y += 8;

  // Comparison vs Previous Exam
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(...DEEP);
  doc.text('2. Progression & Historical Exam Record', MARGIN_X, y);
  y += 5;

  doc.setFillColor(...GREY);
  doc.setDrawColor(...LINE);
  doc.roundedRect(MARGIN_X, y, CONTENT_W, 13, 2, 2, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...INK);
  const deltaSummary =
    group.percentage === null
      ? `Student was marked Absent in ${group.exam.name}.`
      : group.prevPercentage === null
      ? `First recorded assessment score: ${group.percentage}%.`
      : group.deltaPts !== null && group.deltaPts >= 0
      ? `Improved by +${group.deltaPts} percentage points compared to ${group.prevExamName} (${group.prevPercentage}%).`
      : `Declined by ${Math.abs(group.deltaPts || 0)} percentage points compared to ${group.prevExamName} (${group.prevPercentage}%).`;
  doc.text(deltaSummary, MARGIN_X + 4, y + 8);
  y += 18;

  if (history.length > 0) {
    const hCols = [68, 32, 30, 24, 24];
    const hHeaders = ['Examination', 'Date', 'Score', 'Percent', 'Rank'];
    doc.setFillColor(...BLUE);
    doc.rect(MARGIN_X, y, CONTENT_W, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(255, 255, 255);
    let hx = MARGIN_X + 3;
    hHeaders.forEach((h, i) => {
      doc.text(h, i === 0 ? hx : hx + hCols[i] / 2, y + 5, {
        align: i === 0 ? 'left' : 'center',
      });
      hx += hCols[i];
    });
    y += 7.5;

    history.slice(-6).forEach((item, idx) => {
      if (y > PAGE_H - 34) return;
      doc.setFillColor(idx % 2 === 0 ? 255 : 248, idx % 2 === 0 ? 255 : 250, idx % 2 === 0 ? 255 : 252);
      doc.setDrawColor(...LINE);
      doc.rect(MARGIN_X, y, CONTENT_W, 7.5, 'FD');

      let rx = MARGIN_X + 3;
      doc.setFont('helvetica', item.exam.id === group.exam.id ? 'bold' : 'normal');
      doc.setFontSize(8);
      doc.setTextColor(...INK);
      doc.text(item.exam.name, rx, y + 5);
      rx += hCols[0];
      doc.text(item.exam.date, rx + hCols[1] / 2, y + 5, { align: 'center' });
      rx += hCols[1];
      doc.text(
        item.percentage === null ? 'Absent' : `${item.obtainedMarks}/${item.maxMarks}`,
        rx + hCols[2] / 2,
        y + 5,
        { align: 'center' }
      );
      rx += hCols[2];
      doc.text(item.percentage === null ? 'AB' : `${item.percentage}%`, rx + hCols[3] / 2, y + 5, {
        align: 'center',
      });
      rx += hCols[3];
      doc.text(item.rank ? `#${item.rank}` : '—', rx + hCols[4] / 2, y + 5, { align: 'center' });
      y += 7.5;
    });
  }

  y += 8;
  if (y < PAGE_H - 35) {
    doc.setFillColor(240, 247, 255);
    doc.setDrawColor(191, 219, 254);
    doc.roundedRect(MARGIN_X, y, CONTENT_W, 18, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(...NAVY);
    doc.text('Academic Guidance & Preparation Note', MARGIN_X + 4, y + 6);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...INK);
    const noteText =
      group.percentage === null
        ? 'Regular participation in scheduled tests is essential for exam readiness and topic mastery.'
        : group.weakestSubject && group.percentage < 75
        ? `Recommended focus area: ${group.weakestSubject.subject} (${group.weakestSubject.pct}%). Daily concept revision and doubt-clearing sessions will help boost overall score.`
        : 'Strong academic consistency maintained across subjects. Continue timed mock practice for further rank improvement.';
    const wrapped = doc.splitTextToSize(noteText, CONTENT_W - 8);
    doc.text(wrapped, MARGIN_X + 4, y + 11.5);
  }
}

export async function buildExamStudentPDF(
  group: ExamStudentGroup,
  history: ExamStudentGroup[]
): Promise<jsPDF> {
  const logoBytes = await loadOfficialLogoBytes();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  drawStudentExamSection(doc, group, history, false, logoBytes);
  addOfficialFooter(doc, 1, 1);
  return doc;
}

export async function downloadExamStudentPDF(
  group: ExamStudentGroup,
  history: ExamStudentGroup[]
): Promise<void> {
  const doc = await buildExamStudentPDF(group, history);
  const safeName = group.student.user_name.replace(/[^a-z0-9]+/gi, '_');
  const fileName = `Exam_Report_${safeName}_${group.student.admission_no}.pdf`;
  doc.save(fileName);
  let byteLen: number | undefined;
  try {
    byteLen = doc.output('arraybuffer').byteLength;
  } catch {}
  trackClientAudit({
    activityType: 'Report Generated',
    module: 'Exam Analysis',
    description: `Generated Exam PDF Report for ${group.student.user_name} (${group.exam.name})`,
    fileName,
    fileType: 'PDF',
    fileSize: byteLen,
    reportName: `Student Exam Scorecard (${group.exam.name})`,
    format: 'PDF',
    filtersUsed: `Adm #${group.student.admission_no} · Batch ${group.student.batch_name || 'All'}`,
    recordId: group.student.admission_no,
    isReportDownload: true,
  });
}

export async function buildSelectedExamStudentsPDF(
  groups: ExamStudentGroup[],
  byStudentHistory: Map<string, ExamStudentGroup[]>
): Promise<jsPDF> {
  const logoBytes = await loadOfficialLogoBytes();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  // Deduplicate by group.key
  const seen = new Set<string>();
  const uniqueGroups = groups.filter((g) => {
    if (seen.has(g.key)) return false;
    seen.add(g.key);
    return true;
  });

  uniqueGroups.forEach((g, idx) => {
    const hist = byStudentHistory.get(g.student.admission_no) || [g];
    drawStudentExamSection(doc, g, hist, idx > 0, logoBytes);
  });

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    addOfficialFooter(doc, p, totalPages);
  }
  return doc;
}

export async function downloadSelectedExamStudentsPDF(
  groups: ExamStudentGroup[],
  byStudentHistory: Map<string, ExamStudentGroup[]>
): Promise<void> {
  if (groups.length === 0) return;
  const doc = await buildSelectedExamStudentsPDF(groups, byStudentHistory);
  const fileName = `Narayana_Selected_Exam_Reports_${getTodayCalendarDate()}.pdf`;
  doc.save(fileName);
  let byteLen: number | undefined;
  try {
    byteLen = doc.output('arraybuffer').byteLength;
  } catch {}
  trackClientAudit({
    activityType: 'Report Generated',
    module: 'Exam Analysis',
    description: `Generated Bulk Exam PDF Reports (${groups.length} students)`,
    fileName,
    fileType: 'PDF',
    fileSize: byteLen,
    reportName: 'Bulk Student Exam Scorecards',
    format: 'PDF',
    filtersUsed: `${groups.length} selected students`,
    totalRecords: groups.length,
    isReportDownload: true,
  });
}

export async function buildExamBatchSummaryPDF(params: {
  examLabel: string;
  filterSummary: string;
  metrics: ExamDashboardMetrics;
  groups: ExamStudentGroup[];
}): Promise<jsPDF> {
  const { examLabel, filterSummary, metrics, groups } = params;
  const logoBytes = await loadOfficialLogoBytes();
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  addOfficialHeader(doc, `${examLabel} · Executive Academic Summary`, logoBytes);

  let y = 33;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...DEEP);
  doc.text(`Exam Performance Summary: ${examLabel}`, MARGIN_X, y);
  y += 5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTE);
  doc.text(filterSummary, MARGIN_X, y);
  y += 7;

  // KPI strip
  const kpiW = (CONTENT_W - 12) / 5;
  const kpis = [
    ['Appeared', `${metrics.appearedCount}/${metrics.totalRecords}`],
    ['Average %', metrics.averagePct !== null ? `${metrics.averagePct}%` : '—'],
    ['Pass %', `${metrics.passPct}%`],
    ['Topper', metrics.topper ? `${metrics.topper.percentage}%` : '—'],
    ['At-Risk + AB', `${metrics.needCallCount}`],
  ];
  kpis.forEach(([lbl, val], idx) => {
    const bx = MARGIN_X + idx * (kpiW + 3);
    doc.setFillColor(...GREY);
    doc.setDrawColor(...LINE);
    doc.roundedRect(bx, y, kpiW, 16, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(...MUTE);
    doc.text(lbl.toUpperCase(), bx + 3, y + 5.5);
    doc.setFontSize(10);
    doc.setTextColor(...NAVY);
    doc.text(val, bx + 3, y + 12.5);
  });
  y += 22;

  // Subject Summary
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...DEEP);
  doc.text('Subject-Wise Average & Pass Rate', MARGIN_X, y);
  y += 4;
  const sCols = [68, 22, 26, 26, 36];
  doc.setFillColor(...NAVY);
  doc.rect(MARGIN_X, y, CONTENT_W, 7.5, 'F');
  doc.setFontSize(8);
  doc.setTextColor(255, 255, 255);
  ['Subject', 'Appeared', 'Average %', 'Highest %', 'Pass %'].forEach((h, i) => {
    const x = MARGIN_X + sCols.slice(0, i).reduce((a, b) => a + b, 0) + (i === 0 ? 3 : sCols[i] / 2);
    doc.text(h, x, y + 5, { align: i === 0 ? 'left' : 'center' });
  });
  y += 7.5;

  metrics.subjectSummaries.slice(0, 8).forEach((s, idx) => {
    doc.setFillColor(idx % 2 === 0 ? 255 : 248, idx % 2 === 0 ? 255 : 250, idx % 2 === 0 ? 255 : 252);
    doc.setDrawColor(...LINE);
    doc.rect(MARGIN_X, y, CONTENT_W, 7, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...INK);
    const vals = [
      s.subject,
      String(s.appeared),
      s.averagePct !== null ? `${s.averagePct}%` : '—',
      s.highestPct !== null ? `${s.highestPct}%` : '—',
      `${s.passPct}%`,
    ];
    vals.forEach((v, i) => {
      const x = MARGIN_X + sCols.slice(0, i).reduce((a, b) => a + b, 0) + (i === 0 ? 3 : sCols[i] / 2);
      doc.text(v, x, y + 4.8, { align: i === 0 ? 'left' : 'center' });
    });
    y += 7;
  });

  y += 8;

  // Student Merit / Results Table
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...DEEP);
  doc.text(`Student Results (${groups.length})`, MARGIN_X, y);
  y += 4;

  const rCols = [24, 52, 38, 22, 20, 22];
  const drawResHeader = () => {
    doc.setFillColor(...NAVY);
    doc.rect(MARGIN_X, y, CONTENT_W, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(255, 255, 255);
    ['Adm No', 'Student Name', 'Batch', 'Score', 'Pct %', 'Category'].forEach((h, i) => {
      const x = MARGIN_X + rCols.slice(0, i).reduce((a, b) => a + b, 0) + (i <= 2 ? 2 : rCols[i] / 2);
      doc.text(h, x, y + 5, { align: i <= 2 ? 'left' : 'center' });
    });
    y += 7.5;
  };
  drawResHeader();

  groups.forEach((g, idx) => {
    if (y > PAGE_H - 22) {
      doc.addPage();
      addOfficialHeader(doc, `${examLabel} · Student Results (Cont.)`, logoBytes);
      y = 32;
      drawResHeader();
    }
    doc.setFillColor(idx % 2 === 0 ? 255 : 248, idx % 2 === 0 ? 255 : 250, idx % 2 === 0 ? 255 : 252);
    doc.setDrawColor(...LINE);
    doc.rect(MARGIN_X, y, CONTENT_W, 6.8, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...INK);
    const cells = [
      g.student.admission_no,
      g.student.user_name.slice(0, 28),
      (g.student.batch_name || '').slice(0, 22),
      g.percentage === null ? 'Absent' : `${g.obtainedMarks}/${g.maxMarks}`,
      g.percentage === null ? 'AB' : `${g.percentage}%`,
      g.category,
    ];
    cells.forEach((v, i) => {
      const x = MARGIN_X + rCols.slice(0, i).reduce((a, b) => a + b, 0) + (i <= 2 ? 2 : rCols[i] / 2);
      doc.text(v, x, y + 4.6, { align: i <= 2 ? 'left' : 'center' });
    });
    y += 6.8;
  });

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    addOfficialFooter(doc, p, totalPages);
  }
  return doc;
}

export async function downloadExamBatchSummaryPDF(params: {
  examLabel: string;
  filterSummary: string;
  metrics: ExamDashboardMetrics;
  groups: ExamStudentGroup[];
}): Promise<void> {
  const doc = await buildExamBatchSummaryPDF(params);
  const safe = params.examLabel.replace(/[^a-z0-9]+/gi, '_');
  const fileName = `Narayana_Exam_Analysis_${safe}_${getTodayCalendarDate()}.pdf`;
  doc.save(fileName);
  let byteLen: number | undefined;
  try {
    byteLen = doc.output('arraybuffer').byteLength;
  } catch {}
  trackClientAudit({
    activityType: 'Report Generated',
    module: 'Exam Analysis',
    description: `Generated Exam Executive Summary PDF (${params.examLabel})`,
    fileName,
    fileType: 'PDF',
    fileSize: byteLen,
    reportName: `Exam Executive Summary · ${params.examLabel}`,
    format: 'PDF',
    filtersUsed: params.filterSummary || 'All Batches',
    totalRecords: params.groups.length,
    isReportDownload: true,
  });
}

// ---------------------------------------------------------------------------
// Excel (.xlsx) & CSV Exporters
// ---------------------------------------------------------------------------
export function downloadExamUploadTemplate(exam?: ExamDefinition) {
  const subjects = exam?.subjects?.length ? exam.subjects : ['Physics', 'Chemistry', 'Mathematics'];
  const maxM = exam?.maxMarks || 100;
  const rows = [
    {
      'Admission No': '2465252',
      Subject: subjects[0],
      'Maximum Marks': maxM,
      'Obtained Marks': Math.round(maxM * 0.85),
      Status: 'Present',
    },
    {
      'Admission No': '2465252',
      Subject: subjects[1] || subjects[0],
      'Maximum Marks': maxM,
      'Obtained Marks': '',
      Status: 'Absent',
    },
  ];
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Exam Marks Template');
  const fileName = 'Narayana_Exam_Marks_Template.xlsx';
  XLSX.writeFile(wb, fileName);
  trackClientAudit({
    activityType: 'Download',
    module: 'Exam Analysis',
    description: `Downloaded Exam Marks Upload Template${exam ? ` (${exam.name})` : ''}`,
    fileName,
    fileType: 'Excel',
    format: 'Excel',
    filtersUsed: exam ? `Exam: ${exam.name}` : 'Default Template',
  });
}

export function exportExamStudentResults(
  groups: ExamStudentGroup[],
  format: 'xlsx' | 'csv' = 'xlsx',
  filePrefix: string = 'Exam_Student_Results'
) {
  const allSubjects = Array.from(new Set(groups.flatMap((g) => g.scores.map((s) => s.subject))));
  const rows = groups.map((g) => {
    const row: Record<string, any> = {
      'Admission No': g.student.admission_no,
      'Student Name': g.student.user_name,
      Course: g.student.course_name || g.exam.course,
      Batch: g.student.batch_name,
      Mentor: g.mentorName,
      Exam: g.exam.name,
      'Exam Date': g.exam.date,
    };
    allSubjects.forEach((sub) => {
      const sc = g.scores.find((s) => s.subject === sub);
      row[sub] = sc ? (sc.status === 'Present' ? sc.obtainedMarks : 'Absent') : '—';
    });
    row['Obtained Marks'] = g.percentage === null ? 'AB' : g.obtainedMarks;
    row['Max Marks'] = g.maxMarks;
    row['Percentage'] = g.percentage === null ? 'AB' : `${g.percentage}%`;
    row['Change vs Prev'] = g.deltaPts !== null ? `${g.deltaPts >= 0 ? '+' : ''}${g.deltaPts}%` : '—';
    row['Rank'] = g.rank ? `#${g.rank}/${g.appearedInExam}` : '—';
    row['Percentile'] = g.percentile !== null ? `${g.percentile}%` : '—';
    row['Result'] = g.resultStatus;
    row['Category'] = g.category;
    row['Attendance %'] = g.attendancePct !== null ? `${g.attendancePct}%` : '—';
    return row;
  });

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'Student Results');
  const fileName = `${filePrefix}_${getTodayCalendarDate()}.${format}`;
  XLSX.writeFile(wb, fileName, {
    bookType: format === 'csv' ? 'csv' : 'xlsx',
  });
  trackClientAudit({
    activityType: 'Report Generated',
    module: 'Exam Analysis',
    description: `Exported Exam Student Results (${groups.length} students, ${format.toUpperCase()})`,
    fileName,
    fileType: format === 'csv' ? 'CSV' : 'Excel',
    reportName: 'Exam Student Results Export',
    format: format === 'csv' ? 'CSV' : 'Excel',
    filtersUsed: `${groups.length} student exam entries`,
    totalRecords: groups.length,
    isReportDownload: true,
  });
}

export function exportExamSubjectAnalysis(
  summaries: ExamSubjectSummary[],
  groups: ExamStudentGroup[]
) {
  const wb = XLSX.utils.book_new();
  const s1 = XLSX.utils.json_to_sheet(
    summaries.map((s) => ({
      Subject: s.subject,
      Appeared: s.appeared,
      Absent: s.absent,
      'Average %': s.averagePct !== null ? `${s.averagePct}%` : '—',
      'Highest %': s.highestPct !== null ? `${s.highestPct}%` : '—',
      'Lowest %': s.lowestPct !== null ? `${s.lowestPct}%` : '—',
      'Pass %': `${s.passPct}%`,
      'Needs Attention (<Threshold)': s.needsAttention,
    }))
  );
  XLSX.utils.book_append_sheet(wb, s1, 'Subject Summary');

  const detailRows: Record<string, any>[] = [];
  groups.forEach((g) => {
    g.scores.forEach((sc) => {
      const pct =
        sc.status === 'Present' && sc.obtainedMarks !== null
          ? Math.round((sc.obtainedMarks / Math.max(1, sc.maxMarks)) * 1000) / 10
          : null;
      detailRows.push({
        'Admission No': g.student.admission_no,
        Student: g.student.user_name,
        Batch: g.student.batch_name,
        Exam: g.exam.name,
        Subject: sc.subject,
        Status: sc.status,
        Obtained: sc.obtainedMarks ?? 'AB',
        Max: sc.maxMarks,
        'Score %': pct !== null ? `${pct}%` : 'AB',
      });
    });
  });
  const s2 = XLSX.utils.json_to_sheet(detailRows);
  XLSX.utils.book_append_sheet(wb, s2, 'Student Subject Marks');
  const fileName = `Subject_Exam_Analysis_${getTodayCalendarDate()}.xlsx`;
  XLSX.writeFile(wb, fileName);
  trackClientAudit({
    activityType: 'Report Generated',
    module: 'Exam Analysis',
    description: `Exported Subject Exam Analysis Workbook (${summaries.length} subjects)`,
    fileName,
    fileType: 'Excel',
    reportName: 'Subject Exam Analysis',
    format: 'Excel',
    filtersUsed: `${summaries.length} subjects · ${groups.length} student records`,
    totalRecords: detailRows.length,
    isReportDownload: true,
  });
}

export function exportExamBatchMentorAnalysis(
  batches: ExamBatchSummary[],
  mentors: ExamMentorSummary[]
) {
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      batches.map((b) => ({
        Batch: b.batchName,
        'Total Students': b.studentsCount,
        Appeared: b.appearedCount,
        'Average %': b.averagePct !== null ? `${b.averagePct}%` : '—',
        'Pass %': `${b.passPct}%`,
        Topper: b.topperName,
        'Topper %': b.topperPct !== null ? `${b.topperPct}%` : '—',
        'At-Risk': b.atRiskCount,
        Absent: b.absentCount,
      }))
    ),
    'Batch Analysis'
  );
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      mentors.map((m) => ({
        Mentor: m.mentorName,
        Students: m.studentsCount,
        Appeared: m.appearedCount,
        'Average %': m.averagePct !== null ? `${m.averagePct}%` : '—',
        'Below Threshold': m.belowThresholdCount,
        'At-Risk / Absent': m.atRiskCount,
      }))
    ),
    'Mentor Performance'
  );
  const fileName = `Batch_Mentor_Exam_Analysis_${getTodayCalendarDate()}.xlsx`;
  XLSX.writeFile(wb, fileName);
  trackClientAudit({
    activityType: 'Report Generated',
    module: 'Exam Analysis',
    description: `Exported Batch & Mentor Exam Analysis (${batches.length} batches, ${mentors.length} mentors)`,
    fileName,
    fileType: 'Excel',
    reportName: 'Batch & Mentor Exam Analysis',
    format: 'Excel',
    filtersUsed: `${batches.length} batches · ${mentors.length} mentors`,
    isReportDownload: true,
  });
}

export function exportAtRiskCallQueue(
  items: { group: ExamStudentGroup; callRecord?: ExamCallRecord }[],
  format: 'xlsx' | 'csv' = 'xlsx'
) {
  const rows = items.map(({ group, callRecord }) => ({
    'Admission No': group.student.admission_no,
    'Student Name': group.student.user_name,
    Batch: group.student.batch_name,
    Exam: group.exam.name,
    'Exam %': group.percentage === null ? 'Absent' : `${group.percentage}%`,
    Category: group.category,
    'Risk Reasons': group.reasons.join('; '),
    'Weakest Subject': group.weakestSubject
      ? `${group.weakestSubject.subject} (${group.weakestSubject.obtained}/${group.weakestSubject.maxMarks})`
      : '—',
    'Assigned Mentor': callRecord?.assignedMentorName || group.mentorName || 'Unassigned',
    'Call Status': callRecord?.callStatus || 'Pending',
    'Follow-up Date': callRecord?.followUpDate || '',
    Notes: callRecord?.notes || '',
  }));

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(rows);
  XLSX.utils.book_append_sheet(wb, ws, 'At-Risk Call Queue');
  const fileName = `At_Risk_Exam_Call_List_${getTodayCalendarDate()}.${format}`;
  XLSX.writeFile(wb, fileName, {
    bookType: format === 'csv' ? 'csv' : 'xlsx',
  });
  trackClientAudit({
    activityType: 'Report Generated',
    module: 'Exam Analysis',
    description: `Exported Exam At-Risk Call Queue (${items.length} students)`,
    fileName,
    fileType: format === 'csv' ? 'CSV' : 'Excel',
    reportName: 'At-Risk Exam Call List',
    format: format === 'csv' ? 'CSV' : 'Excel',
    filtersUsed: `${items.length} flagged students`,
    totalRecords: items.length,
    isReportDownload: true,
  });
}
