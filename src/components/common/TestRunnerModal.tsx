import React, { useState } from 'react';
import { X, Play, CheckCircle2, XCircle, Clock, Cpu, RefreshCw } from 'lucide-react';
import { runAllAcceptanceTests, TestResult } from '../../tests/specVerification';
import { SpatialModal } from './SpatialModal';

interface TestRunnerModalProps {
  onClose: () => void;
}

export const TestRunnerModal: React.FC<TestRunnerModalProps> = ({ onClose }) => {
  const [isRunning, setIsRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [report, setReport] = useState<{
    results: TestResult[];
    passed: number;
    failed: number;
    totalDurationMs: number;
  } | null>(null);

  const handleRun = async () => {
    setIsRunning(true);
    setErrorMsg('');
    try {
      const res = await runAllAcceptanceTests();
      setReport(res);
    } catch (e: any) {
      setErrorMsg('Test suite error: ' + (e.message || String(e)));
    } finally {
      setIsRunning(false);
    }
  };

  return (
    <SpatialModal onClose={onClose} maxWidthClass="max-w-4xl">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/15 flex items-center justify-between">
          <div>
              <div className="flex items-center gap-2">
                <h3 className="font-extrabold text-sm text-white">Acceptance Test Runner (T1 – T23)</h3>
                <span className="np-spatial-pill font-mono">
                  Section 15 &amp; 16
                </span>
              </div>
              <p className="text-[11px] text-[#cdd7ff] mt-0.5">
                Automated programmatic verification of all 23 spec acceptance tests &amp; 50,000-row benchmark
              </p>
          </div>
          <button
            onClick={onClose}
            className="text-white/75 hover:text-white p-1.5 rounded-full hover:bg-white/15 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="px-5 py-3 border-b border-white/15 bg-white/5 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-3 text-xs">
            {report ? (
              <>
                <span className="np-badge g">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {report.passed} / {report.results.length} PASSED
                </span>
                {report.failed > 0 && (
                  <span className="np-badge r">
                    <XCircle className="w-3.5 h-3.5" />
                    {report.failed} FAILED
                  </span>
                )}
                <span className="text-[#cdd7ff] font-mono text-[11px] flex items-center gap-1">
                  <Clock className="w-3 h-3" /> Execution: {report.totalDurationMs}ms
                </span>
              </>
            ) : (
              <span className="text-[#cdd7ff] font-medium text-xs">
                Click &quot;Run All Verification Tests&quot; to execute the test suite against the local database engine.
              </span>
            )}
          </div>

          <button
            onClick={handleRun}
            disabled={isRunning}
            className="np-clay flex items-center gap-2 px-4 py-2 text-xs font-extrabold cursor-pointer"
          >
            {isRunning ? (
              <>
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                <span>Executing Tests...</span>
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Run All Verification Tests</span>
              </>
            )}
          </button>
        </div>

        {/* Test Items List */}
        <div className="p-5 overflow-y-auto space-y-2.5 flex-1 text-xs">
          {errorMsg && (
            <div className="p-3 bg-rose-500/20 border border-rose-300/40 text-rose-100 rounded-xl font-semibold">
              {errorMsg}
            </div>
          )}
          {report ? (
            report.results.map((r) => (
              <div
                key={r.id}
                className={`p-3 rounded-2xl border transition-all ${
                  r.status === 'PASS'
                    ? 'np-spatial-inner-card'
                    : 'bg-rose-500/15 border-rose-300/40'
                }`}
              >
                <div className="flex items-center justify-between mb-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`np-badge font-mono ${
                        r.status === 'PASS' ? 'g' : 'r'
                      }`}
                    >
                      {r.id}
                    </span>
                    <span className="font-bold text-white text-xs">{r.name}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] text-[#cdd7ff]">{r.durationMs}ms</span>
                    <span
                      className={`np-badge ${r.status === 'PASS' ? 'g' : 'r'}`}
                    >
                      {r.status === 'PASS' ? (
                        <>
                          <CheckCircle2 className="w-3 h-3" /> PASS
                        </>
                      ) : (
                        <>
                          <XCircle className="w-3 h-3" /> FAIL
                        </>
                      )}
                    </span>
                  </div>
                </div>
                <div className="text-[11px] text-[#cdd7ff] pl-1 font-mono">
                  {r.details}
                </div>
              </div>
            ))
          ) : (
            <div className="py-12 text-center text-[#cdd7ff] space-y-3">
              <Cpu className="w-10 h-10 text-[#a592ff] mx-auto" />
              <div>
                <p className="font-bold text-white text-sm">Automated Acceptance Test Suite Ready</p>
                <p className="text-xs text-[#cdd7ff] mt-1 max-w-md mx-auto">
                  Covers T1–T23: Landing page zero-disclosure, single daily CallLog, cross-batch linking, phone masking, 4-chip mentor precedence, silent submission latency audit, Section 10.3 bulk selector, Section 11 reports, and 50,000-row performance benchmark.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-3.5 border-t border-white/15 flex items-center justify-between text-[11px] text-[#cdd7ff] px-5">
          <span>Engine: TypeScript 7 + Vite + In-Memory PostgreSQL Data Contracts</span>
          <button
            onClick={onClose}
            className="np-clay-v px-4 py-1.5 text-xs font-extrabold cursor-pointer"
          >
            Close
          </button>
        </div>
    </SpatialModal>
  );
};
