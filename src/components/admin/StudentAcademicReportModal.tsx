import React, { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Download, Printer, X } from 'lucide-react';
import { StudentParentReportData } from '../../types/crm';
import { getTodayCalendarDate } from '../../services/antiCheat';
import { downloadBulkStudentsPDF, downloadSingleStudentPDF } from '../../services/pdfReport';

interface StudentAcademicReportModalProps {
  reports: StudentParentReportData[];
  onClose: () => void;
}

const REPORT_V2_CSS = `
.np-report-modal-root {
  --navy: #12385B;
  --deep: #0D2B47;
  --blue: #1679B9;
  --orange: #F47B16;
  --gold: #D9A441;
  --white: #fff;
  --grey: #F5F8FA;
  --line: #DCE4EB;
  --ink: #1d2b38;
  --mute: #5d6f80;
  font-family: "Segoe UI", Helvetica, Arial, sans-serif;
  color: var(--ink);
  font-size: 10pt;
  line-height: 1.45;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
  background: #e3e9ef;
}
.np-report-modal-root * {
  box-sizing: border-box;
}
.np-report-toolbar {
  position: sticky;
  top: 0;
  z-index: 20;
  background: var(--deep);
  color: #fff;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 24px;
  font-size: 13px;
  border-bottom: 3px solid var(--orange);
}
.np-report-toolbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.np-report-btn-primary {
  background: var(--orange);
  color: #fff;
  border: 0;
  border-radius: 4px;
  padding: 8px 16px;
  font-weight: 600;
  font-size: 13px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.np-report-btn-primary:hover {
  background: #d96a0c;
}
.np-report-btn-secondary {
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
  border: 1px solid rgba(255, 255, 255, 0.25);
  border-radius: 4px;
  padding: 7px 14px;
  font-weight: 600;
  font-size: 13px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.np-report-btn-secondary:hover {
  background: rgba(255, 255, 255, 0.2);
}
.np-report-page {
  width: 210mm;
  height: 297mm;
  margin: 18px auto;
  background: #fff;
  position: relative;
  overflow: hidden;
  box-shadow: 0 4px 22px rgba(13, 43, 71, 0.22);
  page-break-after: always;
  break-after: page;
}
.np-report-page:last-child {
  page-break-after: auto;
  break-after: auto;
}
/* cover */
.np-report-cover {
  background: linear-gradient(160deg, var(--deep) 0%, var(--navy) 100%);
  color: #fff;
}
.np-report-cover .np-brand {
  background: #fff;
  height: 62mm;
  padding: 0 20mm;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 4px solid var(--orange);
}
.np-report-cover .np-brand img {
  height: 30mm;
  width: auto;
  display: block;
}
.np-report-cover .np-brand .np-tag {
  text-align: right;
  font-size: 8.5pt;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--navy);
  font-weight: 700;
  line-height: 1.7;
}
.np-report-cover .np-brand .np-tag span {
  display: block;
  color: var(--orange);
}
.np-ring {
  position: absolute;
  border-radius: 50%;
  border: 1.2mm solid rgba(255, 255, 255, 0.06);
  pointer-events: none;
}
.np-r1 {
  width: 150mm;
  height: 150mm;
  right: -55mm;
  top: 75mm;
}
.np-r2 {
  width: 95mm;
  height: 95mm;
  right: -25mm;
  top: 103mm;
  border-color: rgba(217, 164, 65, 0.25);
}
.np-report-cover .np-cover-body {
  position: absolute;
  left: 20mm;
  right: 20mm;
  top: 100mm;
}
.np-eyebrow {
  font-size: 9pt;
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: var(--gold);
  font-weight: 600;
}
.np-report-cover h1 {
  font-family: Georgia, "Times New Roman", serif;
  font-weight: 700;
  font-size: 40pt;
  line-height: 1.1;
  margin: 5mm 0 6mm;
  letter-spacing: 0.01em;
  color: #fff;
}
.np-bar {
  width: 30mm;
  height: 1.6mm;
  background: var(--orange);
  margin-bottom: 12mm;
}
.np-lbl {
  font-size: 8pt;
  letter-spacing: 0.2em;
  text-transform: uppercase;
  color: #9fb8cf;
}
.np-stname {
  font-family: Georgia, "Times New Roman", serif;
  font-size: 27pt;
  margin: 1.5mm 0 12mm;
  border-bottom: 0.3mm solid rgba(255, 255, 255, 0.2);
  padding-bottom: 6mm;
  color: #fff;
}
.np-cgrid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6mm;
}
.np-cbox {
  border-left: 1mm solid var(--orange);
  padding: 1mm 0 1mm 4mm;
}
.np-cbox b {
  display: block;
  font-size: 13pt;
  font-weight: 600;
  margin-top: 1mm;
  color: #fff;
}
.np-badge {
  display: inline-block;
  margin-top: 12mm;
  border: 0.3mm solid var(--gold);
  color: var(--gold);
  padding: 2.2mm 6mm;
  font-size: 8.5pt;
  letter-spacing: 0.22em;
  text-transform: uppercase;
  font-weight: 600;
}
.np-report-cover .np-cover-foot {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  padding: 7mm 20mm;
  background: var(--deep);
  border-top: 0.4mm solid var(--gold);
  font-size: 8pt;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: #b9cde0;
  display: flex;
  justify-content: space-between;
}
/* inner pages */
.np-hdr {
  height: 15mm;
  padding: 0 16mm;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 0.5mm solid var(--navy);
  background: #fff;
}
.np-hdr img {
  height: 9.5mm;
  width: auto;
  display: block;
}
.np-hdr span {
  font-size: 8pt;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--mute);
}
.np-content {
  padding: 5mm 16mm 0;
}
.np-ftr {
  position: absolute;
  left: 16mm;
  right: 16mm;
  bottom: 8mm;
  border-top: 0.3mm solid var(--line);
  padding-top: 3mm;
  display: flex;
  justify-content: space-between;
  font-size: 7.5pt;
  color: var(--mute);
  letter-spacing: 0.04em;
  background: #fff;
}
.np-ftr b {
  color: var(--navy);
}
.np-ftr i {
  font-style: normal;
  color: var(--orange);
  font-weight: 700;
}
.np-sec {
  margin-bottom: 4.5mm;
  break-inside: avoid;
}
.np-sh {
  display: flex;
  align-items: center;
  gap: 3.5mm;
  margin-bottom: 3mm;
}
.np-sh .np-n {
  background: var(--navy);
  color: #fff;
  font-family: Georgia, "Times New Roman", serif;
  font-weight: 700;
  font-size: 10.5pt;
  min-width: 9mm;
  height: 9mm;
  display: flex;
  align-items: center;
  justify-content: center;
  border-bottom: 0.8mm solid var(--orange);
}
.np-sh h2 {
  font-family: Georgia, "Times New Roman", serif;
  font-size: 14pt;
  color: var(--navy);
  line-height: 1.1;
  margin: 0;
}
.np-sh small {
  display: block;
  font-family: "Segoe UI", Arial, sans-serif;
  font-size: 8pt;
  color: var(--mute);
  font-weight: 400;
  margin-top: 0.6mm;
}
.np-kv {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 0;
  border: 0.3mm solid var(--line);
  border-top: 0.8mm solid var(--blue);
}
.np-kv > div {
  padding: 2.2mm 4mm;
  border-bottom: 0.3mm solid var(--line);
  border-right: 0.3mm solid var(--line);
  background: #fff;
}
.np-kv > div:nth-child(3n) {
  border-right: 0;
}
.np-k {
  font-size: 7pt;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--mute);
  font-weight: 600;
}
.np-v {
  font-size: 10.5pt;
  font-weight: 600;
  color: var(--deep);
  margin-top: 0.5mm;
  word-break: break-word;
}
.np-hl {
  color: var(--orange);
}
.np-span2 {
  grid-column: span 2;
}
.np-subtable-title {
  font-size: 7.5pt;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  color: var(--navy);
  margin: 3.5mm 0 1.5mm;
}
.np-report-modal-root table {
  width: 100%;
  border-collapse: collapse;
  font-size: 8.8pt;
  border-top: 0.8mm solid var(--blue);
}
.np-report-modal-root thead {
  display: table-header-group;
}
.np-report-modal-root tr {
  break-inside: avoid;
  page-break-inside: avoid;
}
.np-report-modal-root th {
  background: var(--navy);
  color: #fff;
  text-align: left;
  font-size: 7.5pt;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  padding: 2.6mm 3mm;
  font-weight: 600;
}
.np-report-modal-root td {
  padding: 2.6mm 3mm;
  border-bottom: 0.3mm solid var(--line);
  vertical-align: top;
}
.np-report-modal-root tbody tr:nth-child(even) td {
  background: var(--grey);
}
.np-report-modal-root td.np-adm {
  font-weight: 700;
  color: var(--navy);
  white-space: nowrap;
}
.np-ok {
  display: inline-block;
  background: #e8f5ec;
  color: #1f7a3d;
  font-weight: 700;
  font-size: 7.5pt;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  padding: 0.8mm 2.5mm;
  border-radius: 1mm;
}
.np-na {
  color: #8a98a6;
  font-style: italic;
  white-space: nowrap;
}
.np-cards {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 3mm;
  margin-bottom: 4mm;
}
.np-card {
  border: 0.3mm solid var(--line);
  border-top: 0.8mm solid var(--gold);
  padding: 3mm;
  background: #fff;
  text-align: center;
}
.np-card .np-num {
  font-family: Georgia, "Times New Roman", serif;
  font-size: 13pt;
  color: #8a98a6;
  font-style: italic;
}
.np-card .np-num.np-num-live {
  color: var(--navy);
  font-style: normal;
  font-weight: 700;
}
.np-card .np-k {
  margin-top: 1mm;
}
.np-note {
  margin-top: 3.5mm;
  background: var(--grey);
  border-left: 1mm solid var(--orange);
  padding: 3mm 4mm;
  font-size: 8.5pt;
  color: var(--mute);
}
.np-note b {
  color: var(--navy);
}
.np-bcards {
  display: grid;
  grid-template-columns: 1fr;
  gap: 2.5mm;
}
.np-bc {
  border: 0.3mm solid var(--line);
  border-left: 1.2mm solid var(--orange);
  display: grid;
  grid-template-columns: 30mm 1fr 1fr 1fr;
  break-inside: avoid;
}
.np-bc > div {
  padding: 2mm 3.5mm;
}
.np-bc .np-idx {
  background: var(--navy);
  color: #fff;
  display: flex;
  flex-direction: column;
  justify-content: center;
}
.np-bc .np-idx small {
  font-size: 6.8pt;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--gold);
}
.np-bc .np-idx b {
  font-family: Georgia, "Times New Roman", serif;
  font-size: 13pt;
}
.np-sign {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10mm;
  margin-top: 6mm;
}
.np-sign div {
  font-size: 7pt;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--mute);
  text-align: center;
}
.np-sign span {
  display: block;
  border-bottom: 0.3mm solid var(--navy);
  height: 8mm;
  margin-bottom: 1.5mm;
}
.np-disc {
  font-size: 7.5pt;
  color: var(--mute);
  margin-top: 3mm;
}
@media screen and (max-width: 820px) {
  .np-report-page {
    width: 100%;
    height: auto;
    min-height: 0;
    margin: 0 0 14px;
    padding-bottom: 22mm;
  }
  .np-report-cover {
    min-height: 140vw;
  }
  .np-report-cover .np-brand {
    height: auto;
    padding: 16px;
    flex-wrap: wrap;
    gap: 10px;
  }
  .np-report-cover .np-brand img {
    height: 52px;
  }
  .np-report-cover .np-cover-body {
    position: relative;
    left: auto;
    right: auto;
    top: auto;
    padding: 28px 20px 90px;
  }
  .np-report-cover h1 {
    font-size: 28pt;
  }
  .np-cgrid,
  .np-kv,
  .np-cards {
    grid-template-columns: 1fr 1fr;
  }
  .np-bc {
    grid-template-columns: 1fr 1fr;
  }
  .np-bc .np-idx {
    grid-column: span 2;
  }
  .np-content {
    padding: 16px;
  }
  .np-hdr {
    padding: 0 16px;
  }
  .np-ftr {
    left: 16px;
    right: 16px;
    position: absolute;
  }
  .np-report-modal-root table {
    display: block;
    overflow-x: auto;
  }
  .np-kv > div {
    border-right: 0;
  }
}
`;

function fmtVal(val: unknown): string {
  const s = String(val ?? '').replace(/\s+/g, ' ').trim();
  if (!s || s === 'Data Not Available' || s === '—') {
    return 'Not Available';
  }
  return s;
}

function formatSessionHeader(session: string): string {
  const s = fmtVal(session);
  return s === 'Not Available' ? s : s.replace(/-/g, '–');
}

function formatCityState(city: string, stateName: string): string {
  const c = fmtVal(city);
  const st = fmtVal(stateName);
  if (c === 'Not Available' && st === 'Not Available') return 'Not Available';
  if (c === 'Not Available') return st;
  if (st === 'Not Available') return c;
  return `${c}, ${st}`;
}

interface InnerBlock {
  key: string;
  heightMm: number;
  node: React.ReactNode;
}

interface BuiltStudentPages {
  studentName: string;
  academicSession: string;
  cover: React.ReactNode;
  innerPages: React.ReactNode[];
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  if (arr.length === 0) return [];
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

function buildStudentPages(rep: StudentParentReportData, generatedDate: string): BuiltStudentPages {
  const totalAdm = rep.admissions.length;
  const cityState = formatCityState(rep.otherAcademic.city, rep.otherAcademic.stateName);

  const cover = (
    <section key={`${rep.profileKey}-cover`} className="np-report-page np-report-cover">
      <div className="np-brand">
        <img
          src="/assets/logo.png"
          alt="Narayana Prodigy"
          style={{ height: '30mm', width: 'auto', objectFit: 'contain' }}
        />
        <div className="np-tag">
          Official<span>Academic Document</span>
        </div>
      </div>
      <div className="np-ring np-r1" />
      <div className="np-ring np-r2" />
      <div className="np-cover-body">
        <div className="np-eyebrow">Session {formatSessionHeader(rep.academicSession)}</div>
        <h1>
          STUDENT
          <br />
          ACADEMIC REPORT
        </h1>
        <div className="np-bar" />
        <div className="np-lbl">Student Name</div>
        <div className="np-stname">{fmtVal(rep.studentName)}</div>
        <div className="np-cgrid">
          <div className="np-cbox">
            <div className="np-lbl">Academic Session</div>
            <b>{fmtVal(rep.academicSession)}</b>
          </div>
          <div className="np-cbox">
            <div className="np-lbl">Enrollment Type</div>
            <b>{fmtVal(rep.studentType)}</b>
          </div>
          <div className="np-cbox">
            <div className="np-lbl">Linked Admissions</div>
            <b>{totalAdm}</b>
          </div>
        </div>
        <div className="np-cgrid" style={{ marginTop: '8mm' }}>
          <div className="np-cbox">
            <div className="np-lbl">Class / Grade</div>
            <b>{fmtVal(rep.otherAcademic.courseClass)}</b>
          </div>
          <div className="np-cbox">
            <div className="np-lbl">Course Group</div>
            <b>{fmtVal(rep.otherAcademic.courseGroup)}</b>
          </div>
          <div className="np-cbox">
            <div className="np-lbl">Report Generated</div>
            <b>{generatedDate}</b>
          </div>
        </div>
        <div className="np-badge">Official Academic Document</div>
      </div>
      <div className="np-cover-foot">
        <span>Confidential Student Academic Information</span>
        <span>Narayana Prodigy</span>
      </div>
    </section>
  );

  // Inner blocks list for Sections 01..06
  const sec01 = (
    <div key="sec01" className="np-sec">
      <div className="np-sh">
        <div className="np-n">01</div>
        <h2>
          Student Profile
          <small>Personal and contact details on record</small>
        </h2>
      </div>
      <div className="np-kv">
        <div className="np-span2">
          <div className="np-k">Student Name</div>
          <div className="np-v np-hl">{fmtVal(rep.studentName)}</div>
        </div>
        <div>
          <div className="np-k">Student Type</div>
          <div className="np-v">{fmtVal(rep.studentType)}</div>
        </div>
        <div>
          <div className="np-k">Father&apos;s Name</div>
          <div className="np-v">{fmtVal(rep.fatherName)}</div>
        </div>
        <div>
          <div className="np-k">Mother&apos;s Name</div>
          <div className="np-v">{fmtVal(rep.otherAcademic.motherName)}</div>
        </div>
        <div>
          <div className="np-k">Mobile Number</div>
          <div className="np-v">{fmtVal(rep.mobile)}</div>
        </div>
        <div className="np-span2">
          <div className="np-k">Email Address</div>
          <div className="np-v">{fmtVal(rep.otherAcademic.email)}</div>
        </div>
        <div>
          <div className="np-k">City / State</div>
          <div className="np-v">{cityState}</div>
        </div>
      </div>
    </div>
  );

  const sec02 = (
    <div key="sec02" className="np-sec">
      <div className="np-sh">
        <div className="np-n">02</div>
        <h2>
          Consolidated Admission Details
          <small>Academic identity across all linked admission numbers and batches</small>
        </h2>
      </div>
      <div className="np-kv">
        <div>
          <div className="np-k">Academic Session</div>
          <div className="np-v">{fmtVal(rep.academicSession)}</div>
        </div>
        <div>
          <div className="np-k">Total Linked Enrollments</div>
          <div className="np-v np-hl">{totalAdm}</div>
        </div>
        <div>
          <div className="np-k">Enrollment Status</div>
          <div className="np-v">{fmtVal(rep.otherAcademic.enrollmentStatus)}</div>
        </div>
        <div className="np-span2">
          <div className="np-k">All Admission Numbers</div>
          <div className="np-v">{rep.admissionNumbers.join(', ') || 'Not Available'}</div>
        </div>
        <div>
          <div className="np-k">Earliest Admission Date</div>
          <div className="np-v">{fmtVal(rep.otherAcademic.earliestAdmissionDate)}</div>
        </div>
        <div className="np-span2">
          <div className="np-k">All Batch Names</div>
          <div className="np-v">{rep.batches.join(', ') || 'Not Available'}</div>
        </div>
        <div>
          <div className="np-k">All Assigned Mentors</div>
          <div className="np-v">{rep.assignedMentors.join(', ') || 'Unmapped'}</div>
        </div>
        <div className="np-span2">
          <div className="np-k">All Course Names</div>
          <div className="np-v">{rep.courses.join(', ') || 'Not Available'}</div>
        </div>
        <div>
          <div className="np-k">Course Category</div>
          <div className="np-v">{fmtVal(rep.otherAcademic.courseCategory)}</div>
        </div>
      </div>
    </div>
  );

  const renderEnrollmentCards = (
    slice: StudentParentReportData['admissions'],
    offset: number,
    isContinuation: boolean
  ) => (
    <div key={`sec03-${offset}`} className="np-sec">
      <div className="np-sh">
        <div className="np-n">03</div>
        <h2>
          Batch-wise Enrollment Breakdown{isContinuation ? ' (Continued)' : ''}
          <small>Each admission number is shown as a separate record</small>
        </h2>
      </div>
      <div className="np-bcards">
        {slice.map((adm, i) => {
          const idxNum = offset + i + 1;
          return (
            <div key={`${adm.admissionNo}-${idxNum}`} className="np-bc">
              <div className="np-idx">
                <small>
                  Enrollment {idxNum} of {totalAdm}
                </small>
                <b>#{adm.admissionNo}</b>
              </div>
              <div>
                <div className="np-k">Batch Name</div>
                <div className="np-v">{fmtVal(adm.batchName)}</div>
              </div>
              <div>
                <div className="np-k">Course Name</div>
                <div className="np-v">{fmtVal(adm.courseName)}</div>
              </div>
              <div>
                <div className="np-k">Mentor</div>
                <div className="np-v">{fmtVal(adm.mentorName)}</div>
                <div className="np-k" style={{ marginTop: '2mm' }}>
                  Adm Date · Status
                </div>
                <div className="np-v">
                  {fmtVal(adm.admissionDate)}
                  <span className="np-ok" style={{ marginLeft: '1.5mm' }}>
                    {fmtVal(adm.status)}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );

  const innerPages: React.ReactNode[] = [];

  // Inner Page 1: Sections 01 + 02 + up to 3 enrollment cards
  const firstAdmSlice = rep.admissions.slice(0, 3);
  innerPages.push(
    <React.Fragment key={`${rep.profileKey}-identity-1`}>
      {sec01}
      {sec02}
      {renderEnrollmentCards(firstAdmSlice, 0, false)}
    </React.Fragment>
  );

  // Additional enrollment continuation pages if > 3 admissions
  if (rep.admissions.length > 3) {
    const extraChunks = chunkArray(rep.admissions.slice(3), 6);
    extraChunks.forEach((chunk, idx) => {
      innerPages.push(
        <React.Fragment key={`${rep.profileKey}-identity-cont-${idx}`}>
          {renderEnrollmentCards(chunk, 3 + idx * 6, true)}
        </React.Fragment>
      );
    });
  }

  // Sections 04, 05, 06 packed cleanly inside 248mm inner usable height
  const blocks: InnerBlock[] = [];

  // Section 04 main (cards + batch-wise attendance)
  const batchAttRows = rep.attendance.batchWise;
  const sec04MainHeight = 44 + batchAttRows.length * 8.5 + (!rep.attendance.hasData ? 14 : 6);
  blocks.push({
    key: 'sec04-main',
    heightMm: sec04MainHeight,
    node: (
      <div key="sec04-main" className="np-sec">
        <div className="np-sh">
          <div className="np-n">04</div>
          <h2>
            Complete Attendance Report
            <small>Overall summary, batch-wise attendance, monthly summary &amp; session history</small>
          </h2>
        </div>
        <div className="np-cards">
          <div className="np-card">
            <div className={`np-num ${rep.attendance.hasData && rep.attendance.overallPercentage !== null ? 'np-num-live' : ''}`}>
              {rep.attendance.hasData && rep.attendance.overallPercentage !== null
                ? `${rep.attendance.overallPercentage}%`
                : 'Not Available'}
            </div>
            <div className="np-k">Overall Attendance</div>
          </div>
          <div className="np-card">
            <div className={`np-num ${rep.attendance.hasData ? 'np-num-live' : ''}`}>
              {rep.attendance.hasData ? rep.attendance.presentClasses : 'Not Available'}
            </div>
            <div className="np-k">Sessions Present</div>
          </div>
          <div className="np-card">
            <div className={`np-num ${rep.attendance.hasData ? 'np-num-live' : ''}`}>
              {rep.attendance.hasData ? rep.attendance.absentClasses : 'Not Available'}
            </div>
            <div className="np-k">Sessions Absent</div>
          </div>
          <div className="np-card">
            <div className={`np-num ${rep.attendance.hasData ? 'np-num-live' : ''}`}>
              {rep.attendance.hasData ? rep.attendance.totalClasses : 'Not Available'}
            </div>
            <div className="np-k">Total Sessions</div>
          </div>
        </div>
        <table>
          <thead>
            <tr>
              <th>Adm No.</th>
              <th>Batch Name</th>
              <th>Present</th>
              <th>Absent</th>
              <th>Attendance %</th>
            </tr>
          </thead>
          <tbody>
            {rep.admissions.map((adm) => {
              const bw = batchAttRows.find((b) => b.batchName === adm.batchName);
              const hasBatchData = Boolean(rep.attendance.hasData && bw && bw.totalClasses > 0);
              return (
                <tr key={`att-${adm.admissionNo}`}>
                  <td className="np-adm">#{adm.admissionNo}</td>
                  <td>{fmtVal(adm.batchName)}</td>
                  {hasBatchData && bw ? (
                    <>
                      <td>{bw.presentClasses}</td>
                      <td>{bw.absentClasses}</td>
                      <td>{bw.percentage !== null ? `${bw.percentage}%` : 'Not Available'}</td>
                    </>
                  ) : (
                    <td className="np-na" colSpan={3}>
                      Not Available
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rep.attendance.hasData && (
          <div className="np-note">
            <b>Attendance Report: Data Not Available.</b> No attendance data in the source record.
          </div>
        )}
      </div>
    ),
  });

  // Optional Section 04 Monthly Summary when real data exists
  if (rep.attendance.hasData && rep.attendance.monthlySummary.length > 0) {
    chunkArray(rep.attendance.monthlySummary, 10).forEach((chunk, idx) => {
      blocks.push({
        key: `sec04-monthly-${idx}`,
        heightMm: 18 + chunk.length * 8.2,
        node: (
          <div key={`sec04-monthly-${idx}`} className="np-sec">
            <div className="np-subtable-title">
              Monthly Attendance Summary{idx > 0 ? ' (Continued)' : ''}
            </div>
            <table>
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Total</th>
                  <th>Present</th>
                  <th>Absent</th>
                  <th>Leave</th>
                  <th>Attendance %</th>
                </tr>
              </thead>
              <tbody>
                {chunk.map((m) => (
                  <tr key={m.monthKey}>
                    <td className="np-adm">{m.monthLabel}</td>
                    <td>{m.totalClasses}</td>
                    <td>{m.presentClasses}</td>
                    <td>{m.absentClasses}</td>
                    <td>{m.leaveClasses}</td>
                    <td>{m.percentage}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ),
      });
    });
  }

  // Optional Section 04 Subject-Wise Summary when real data exists
  if (rep.attendance.hasData && rep.attendance.subjectWise && rep.attendance.subjectWise.length > 0) {
    chunkArray(rep.attendance.subjectWise, 10).forEach((chunk, idx) => {
      blocks.push({
        key: `sec04-subject-${idx}`,
        heightMm: 18 + chunk.length * 8.2,
        node: (
          <div key={`sec04-subject-${idx}`} className="np-sec">
            <div className="np-subtable-title">
              Subject-Wise Attendance Summary{idx > 0 ? ' (Continued)' : ''}
            </div>
            <table>
              <thead>
                <tr>
                  <th>Subject</th>
                  <th>Total</th>
                  <th>Present</th>
                  <th>Absent</th>
                  <th>Leave</th>
                  <th>Attendance %</th>
                </tr>
              </thead>
              <tbody>
                {chunk.map((s) => (
                  <tr key={s.subject}>
                    <td className="np-adm">{s.subject}</td>
                    <td>{s.totalClasses}</td>
                    <td>{s.presentClasses}</td>
                    <td>{s.absentClasses}</td>
                    <td>{s.leaveClasses}</td>
                    <td>{s.percentage}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ),
      });
    });
  }

  // Section 05 Examination & Marks Report
  if (!rep.exams.hasData) {
    blocks.push({
      key: 'sec05-empty',
      heightMm: 30 + rep.admissions.length * 8.5,
      node: (
        <div key="sec05-empty" className="np-sec">
          <div className="np-sh">
            <div className="np-n">05</div>
            <h2>
              Examination &amp; Marks Report
              <small>Batch-isolated exam performance, subject-wise marks, percentages &amp; ranks</small>
            </h2>
          </div>
          <table>
            <thead>
              <tr>
                <th>Adm No.</th>
                <th>Batch Name</th>
                <th>Examination</th>
                <th>Subject</th>
                <th>Max</th>
                <th>Obtained</th>
                <th>%</th>
                <th>Rank</th>
              </tr>
            </thead>
            <tbody>
              {rep.admissions.map((adm) => (
                <tr key={`ex-empty-${adm.admissionNo}`}>
                  <td className="np-adm">#{adm.admissionNo}</td>
                  <td>{fmtVal(adm.batchName)}</td>
                  <td className="np-na" colSpan={6}>
                    Not Available
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="np-note">
            <b>Examination &amp; Marks Report: Data Not Available.</b> No examinations recorded for
            the linked batches.
          </div>
        </div>
      ),
    });
  } else {
    chunkArray(rep.exams.records, 10).forEach((chunk, idx) => {
      blocks.push({
        key: `sec05-exams-${idx}`,
        heightMm: 22 + chunk.length * 9.5,
        node: (
          <div key={`sec05-exams-${idx}`} className="np-sec">
            <div className="np-sh">
              <div className="np-n">05</div>
              <h2>
                Examination &amp; Marks Report{idx > 0 ? ' (Continued)' : ''}
                <small>Batch-isolated exam performance, subject-wise marks, percentages &amp; ranks</small>
              </h2>
            </div>
            <table>
              <thead>
                <tr>
                  <th>Adm No.</th>
                  <th>Batch Name</th>
                  <th>Examination</th>
                  <th>Subject</th>
                  <th>Max</th>
                  <th>Obtained</th>
                  <th>%</th>
                  <th>Rank</th>
                </tr>
              </thead>
              <tbody>
                {chunk.map((ex, rIdx) => (
                  <tr key={`${ex.admissionNo}-${ex.examName}-${rIdx}`}>
                    <td className="np-adm">#{ex.admissionNo}</td>
                    <td>{fmtVal(ex.batchName)}</td>
                    <td>{fmtVal(ex.examName)}</td>
                    <td>
                      {ex.subjectMarks.length > 0
                        ? ex.subjectMarks.map((sm) => `${sm.subject}: ${sm.score}`).join(', ')
                        : 'Not Available'}
                    </td>
                    <td>{ex.totalMarks}</td>
                    <td>{ex.obtainedMarks}</td>
                    <td>{ex.percentage}%</td>
                    <td>{ex.rank ? `#${ex.rank}` : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ),
      });
    });
  }

  // Section 06 Other Academic Information + Signatory Block + Disclaimer
  blocks.push({
    key: 'sec06-other',
    heightMm: 95,
    node: (
      <div key="sec06-other" className="np-sec">
        <div className="np-sh">
          <div className="np-n">06</div>
          <h2>
            Other Academic Information
            <small>Additional consolidated student &amp; academic profile attributes</small>
          </h2>
        </div>
        <div className="np-kv">
          <div>
            <div className="np-k">Academic Session</div>
            <div className="np-v">{fmtVal(rep.academicSession)}</div>
          </div>
          <div>
            <div className="np-k">Class / Grade</div>
            <div className="np-v">{fmtVal(rep.otherAcademic.courseClass)}</div>
          </div>
          <div>
            <div className="np-k">Course Group</div>
            <div className="np-v">{fmtVal(rep.otherAcademic.courseGroup)}</div>
          </div>
          <div>
            <div className="np-k">Course Category</div>
            <div className="np-v">{fmtVal(rep.otherAcademic.courseCategory)}</div>
          </div>
          <div>
            <div className="np-k">Earliest Admission Date</div>
            <div className="np-v">{fmtVal(rep.otherAcademic.earliestAdmissionDate)}</div>
          </div>
          <div>
            <div className="np-k">Enrollment Status</div>
            <div className="np-v">{fmtVal(rep.otherAcademic.enrollmentStatus)}</div>
          </div>
          <div>
            <div className="np-k">Mother&apos;s Name</div>
            <div className="np-v">{fmtVal(rep.otherAcademic.motherName)}</div>
          </div>
          <div>
            <div className="np-k">Email Address</div>
            <div className="np-v">{fmtVal(rep.otherAcademic.email)}</div>
          </div>
          <div>
            <div className="np-k">City / State</div>
            <div className="np-v">{cityState}</div>
          </div>
        </div>
        <div className="np-sign">
          <div>
            <span />
            Academic Coordinator
          </div>
          <div>
            <span />
            Authorised Signatory
            <br />
            Narayana Prodigy
          </div>
          <div>
            <span />
            Parent / Guardian
          </div>
        </div>
        <div className="np-disc">
          Source: Narayana Prodigy CRM · Official Parent Academic Report · Generated {generatedDate}.
        </div>
      </div>
    ),
  });

  // Pack Sections 04..06 into inner pages cleanly within 245mm usable height
  let currentNodes: React.ReactNode[] = [];
  let currentH = 0;
  blocks.forEach((blk) => {
    if (currentNodes.length > 0 && currentH + blk.heightMm > 245) {
      innerPages.push(
        <React.Fragment key={`${rep.profileKey}-acad-${innerPages.length}`}>
          {currentNodes}
        </React.Fragment>
      );
      currentNodes = [];
      currentH = 0;
    }
    currentNodes.push(blk.node);
    currentH += blk.heightMm;
  });
  if (currentNodes.length > 0) {
    innerPages.push(
      <React.Fragment key={`${rep.profileKey}-acad-${innerPages.length}`}>
        {currentNodes}
      </React.Fragment>
    );
  }

  return {
    studentName: rep.studentName,
    academicSession: rep.academicSession,
    cover,
    innerPages,
  };
}

export const StudentAcademicReportModal: React.FC<StudentAcademicReportModalProps> = ({
  reports,
  onClose,
}) => {
  const uniqueReports = useMemo(() => {
    const out: StudentParentReportData[] = [];
    const seen = new Set<string>();
    reports.forEach((r) => {
      if (r && !seen.has(r.profileKey)) {
        seen.add(r.profileKey);
        out.push(r);
      }
    });
    return out;
  }, [reports]);

  useEffect(() => {
    document.body.classList.add('np-report-modal-open');
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.body.classList.remove('np-report-modal-open');
      window.removeEventListener('keydown', handleEsc);
    };
  }, [onClose]);

  const generatedDate = getTodayCalendarDate();

  const builtStudents = useMemo(
    () => uniqueReports.map((r) => buildStudentPages(r, generatedDate)),
    [uniqueReports, generatedDate]
  );

  // Total document page count across all selected students (Cover + Inner pages)
  const totalPages = builtStudents.reduce((sum, s) => sum + 1 + s.innerPages.length, 0);

  let runningPageNum = 0;

  const handleDownloadPdf = async () => {
    if (uniqueReports.length === 1) {
      await downloadSingleStudentPDF(uniqueReports[0]);
    } else if (uniqueReports.length > 1) {
      await downloadBulkStudentsPDF(uniqueReports);
    }
  };

  return createPortal(
    <div
      className="np-report-modal-root fixed inset-0 z-50 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Narayana Prodigy Student Academic Report Preview"
    >
      <style>{REPORT_V2_CSS}</style>

      <div className="np-report-toolbar">
        <span>
          Student Academic Report{' '}
          {uniqueReports.length === 1
            ? `· ${uniqueReports[0].studentName}`
            : `(${uniqueReports.length} Students)`}
        </span>
        <div className="np-report-toolbar-actions">
          <button
            type="button"
            onClick={handleDownloadPdf}
            className="np-report-btn-secondary"
          >
            <Download className="w-4 h-4" />
            Download PDF
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="np-report-btn-primary"
          >
            <Printer className="w-4 h-4" />
            Print / Save as PDF
          </button>
          <button
            type="button"
            onClick={onClose}
            className="np-report-btn-secondary"
            aria-label="Close report preview"
          >
            <X className="w-4 h-4" />
            Close
          </button>
        </div>
      </div>

      <div className="pb-10">
        {builtStudents.map((stu, sIdx) => {
          runningPageNum += 1; // Cover page increments global page counter
          return (
            <React.Fragment key={`doc-${sIdx}-${stu.studentName}`}>
              {stu.cover}
              {stu.innerPages.map((innerContent, iIdx) => {
                runningPageNum += 1;
                const pageNum = runningPageNum;
                return (
                  <section key={`inner-${sIdx}-${iIdx}`} className="np-report-page">
                    <div className="np-hdr">
                      <img
                        src="/assets/logo.png"
                        alt="Narayana Prodigy"
                        style={{ height: '9.5mm', width: 'auto', objectFit: 'contain' }}
                      />
                      <span>Student Academic Report · {stu.studentName}</span>
                    </div>
                    <div className="np-content">{innerContent}</div>
                    <div className="np-ftr">
                      <span>
                        <b>Narayana Prodigy</b> · Confidential · Official Student Academic Report ·
                        Session {stu.academicSession}
                      </span>
                      <span>
                        Page <i>{pageNum}</i> of {totalPages}
                      </span>
                    </div>
                  </section>
                );
              })}
            </React.Fragment>
          );
        })}
      </div>
    </div>,
    document.body
  );
};
