import React from 'react';
import { X, Calendar, Clock, BookOpen, AlertCircle, CheckCircle2 } from 'lucide-react';
import { AttendanceAggregation, Student } from '../../types/crm';
import { SpatialModal } from './SpatialModal';

interface AbsenteeismModalProps {
  student: Student;
  attendance: AttendanceAggregation;
  onClose: () => void;
}

export const AbsenteeismModal: React.FC<AbsenteeismModalProps> = ({
  student,
  attendance,
  onClose,
}) => {
  return (
    <SpatialModal onClose={onClose} maxWidthClass="max-w-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/15 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2 mb-1.5">
              <span className="np-spatial-pill font-mono">
                {student.admission_no}
              </span>
              <span className="text-xs text-[#cdd7ff] font-semibold">{student.batch_name}</span>
            </div>
            <h2 className="text-lg font-extrabold text-white">{student.user_name} · Attendance Audit</h2>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-full bg-white/10 text-white/80 hover:text-white hover:bg-white/20 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-6">
          {/* Top Aggregates */}
          <div className="grid grid-cols-3 gap-4">
            <div className="np-spatial-inner-card p-3.5 text-center">
              <div className="text-xs font-bold text-[#cdd7ff] uppercase tracking-wide">Overall Attendance</div>
              <div className={`text-2xl font-extrabold mt-1 font-mono-numbers ${
                attendance.overallPercentage >= 85 ? 'text-[#7fe0b8]' : attendance.overallPercentage >= 75 ? 'text-amber-300' : 'text-rose-300'
              }`}>
                {attendance.overallPercentage}%
              </div>
              <div className="text-[11px] text-[#cdd7ff]/80 mt-0.5">
                {attendance.presentClasses} of {attendance.totalClasses} sessions
              </div>
            </div>

            <div className="np-spatial-inner-card p-3.5 text-center">
              <div className="text-xs font-bold text-[#cdd7ff] uppercase tracking-wide">Present Sessions</div>
              <div className="text-2xl font-extrabold mt-1 text-[#7fe0b8] font-mono-numbers">
                {attendance.presentClasses}
              </div>
              <div className="text-[11px] text-[#7fe0b8]/90 mt-0.5">Attended successfully</div>
            </div>

            <div className="np-spatial-inner-card p-3.5 text-center">
              <div className="text-xs font-bold text-[#cdd7ff] uppercase tracking-wide">Absent Sessions</div>
              <div className="text-2xl font-extrabold mt-1 text-rose-300 font-mono-numbers">
                {attendance.absenteeDetails.length}
              </div>
              <div className="text-[11px] text-rose-200/90 mt-0.5">Requires parent follow-up</div>
            </div>
          </div>

          {/* Per-Subject Breakdown */}
          <div>
            <h3 className="text-xs font-bold text-[#cdd7ff] uppercase tracking-wider mb-3 flex items-center gap-1.5">
              <BookOpen className="w-4 h-4 text-[#7fe0b8]" />
              Subject-Wise Breakdown
            </h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {Object.keys(attendance.subjectCounts).length === 0 ? (
                <div className="col-span-3 text-xs text-[#cdd7ff] py-3 text-center np-spatial-inner-card">
                  No subject records found for this student.
                </div>
              ) : (
                Object.entries(attendance.subjectCounts).map(([subj, counts]) => (
                  <div key={subj} className="np-spatial-inner-card p-3">
                    <div className="text-xs font-bold text-white truncate">{subj}</div>
                    <div className="flex items-baseline justify-between mt-1">
                      <span className="text-xs text-[#cdd7ff] font-mono-numbers">
                        {counts.present} / {counts.total} classes
                      </span>
                      <span className={`text-xs font-bold font-mono-numbers ${
                        counts.percentage >= 85 ? 'text-[#7fe0b8]' : 'text-amber-300'
                      }`}>
                        {counts.percentage}%
                      </span>
                    </div>
                    {/* Clay Progress Bar */}
                    <div className="w-full bg-white/15 rounded-full h-2 mt-2 overflow-hidden">
                      <div
                        className="np-clay-fill"
                        style={{
                          width: `${counts.percentage}%`,
                          background: counts.percentage >= 85
                            ? 'linear-gradient(180deg, #b9f0d9, #5fd3a6)'
                            : 'linear-gradient(180deg, #ffe0cc, #ffab7a)',
                        }}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Absenteeism Audit List */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-xs font-bold text-[#cdd7ff] uppercase tracking-wider flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-rose-300" />
                Detailed Absence Log ({attendance.absenteeDetails.length})
              </h3>
              <span className="text-[11px] text-[#cdd7ff]/75">Auto-aggregated for parent consultation</span>
            </div>

            {attendance.absenteeDetails.length === 0 ? (
              <div className="p-4 np-spatial-inner-card flex items-center gap-3">
                <CheckCircle2 className="w-5 h-5 text-[#7fe0b8] flex-shrink-0" />
                <div className="text-xs text-white">
                  <span className="font-semibold">Clean Attendance Record:</span> No recorded absences for this student in the current term.
                </div>
              </div>
            ) : (
              <div className="np-table-solid overflow-hidden divide-y divide-slate-200 max-h-52 overflow-y-auto text-[#14213d]">
                {attendance.absenteeDetails.map((item, idx) => (
                  <div key={idx} className="p-3 flex items-center justify-between text-xs hover:bg-violet-500/5">
                    <div className="flex items-center gap-3">
                      <div className="w-2 h-2 rounded-full bg-rose-500 flex-shrink-0" />
                      <div>
                        <div className="font-semibold text-[#14213d] flex items-center gap-2">
                          <span>{item.subject}</span>
                          {item.faculty && (
                            <span className="text-[11px] font-normal text-[#5b6784]">· {item.faculty}</span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#5b6784] flex items-center gap-3 mt-0.5">
                          <span className="flex items-center gap-1">
                            <Calendar className="w-3 h-3" />
                            {item.date}
                          </span>
                          <span className="flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {item.time_slot}
                          </span>
                        </div>
                      </div>
                    </div>
                    <span className="np-badge r uppercase tracking-wider">
                      Absent
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-white/15 flex justify-end">
          <button
            onClick={onClose}
            className="np-clay px-5 py-2 text-xs font-extrabold cursor-pointer"
          >
            Close
          </button>
        </div>
    </SpatialModal>
  );
};
