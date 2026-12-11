import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  HelpCircle,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { toHumanReadableError } from '../lib/errorUtils';
import { auth } from '../lib/firebase';
import { formatFirestoreDate } from '../lib/firestoreService';
import { downloadResultReportPdf } from '../lib/pdfUtils';
import type { QuestionVerdict, Submission } from '../types';

interface ResultReportModalProps {
  submission: Submission;
  pdfOnly?: boolean;
  onClose: () => void;
}

const VERDICT_META: Record<QuestionVerdict, { label: string; color: string }> = {
  correct: {
    label: 'Correct',
    color: 'text-emerald-700 dark:text-emerald-400',
  },
  partial: {
    label: 'Partial Credit',
    color: 'text-amber-700 dark:text-amber-400',
  },
  incorrect: {
    label: 'Incorrect',
    color: 'text-rose-700 dark:text-rose-400',
  },
  missing: {
    label: 'Missing Answer',
    color: 'text-slate-500 dark:text-slate-400',
  },
  irrelevant: {
    label: 'Unsupported',
    color: 'text-rose-700 dark:text-rose-400',
  },
};

export const ResultReportModal: React.FC<ResultReportModalProps> = ({
  submission,
  pdfOnly = false,
  onClose,
}) => {
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<'breakdown' | 'integrity' | 'pdf'>(
    pdfOnly ? 'pdf' : 'breakdown'
  );

  useEffect(() => {
    return () => {
      if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl);
    };
  }, [pdfBlobUrl]);

  const loadPdfDocument = async () => {
    setActiveSection('pdf');
    if (pdfBlobUrl) return;
    setLoadingPdf(true);
    setPdfError(null);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Please sign in to view PDF documents.');
      const res = await fetch(`/api/pdfs/${encodeURIComponent(submission.pdfFileId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const rawText = await res.text().catch(() => '');
        let parsed: Record<string, unknown> = {};
        try {
          const obj: unknown = JSON.parse(rawText);
          if (obj && typeof obj === 'object') parsed = obj as Record<string, unknown>;
        } catch {
          parsed = {};
        }
        throw new Error(toHumanReadableError(parsed.error ?? rawText, 'Unable to retrieve original PDF.'));
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      setPdfBlobUrl(url);
    } catch (err) {
      setPdfError(toHumanReadableError(err, 'Unable to preview PDF.'));
    } finally {
      setLoadingPdf(false);
    }
  };

  useEffect(() => {
    if (pdfOnly) {
      void loadPdfDocument();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdfOnly, submission.pdfFileId]);

  const handleLoadPdf = () => {
    void loadPdfDocument();
  };

  const statusLabel = submission.status.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">
              {submission.subjectName} · {submission.className} · Submitted {formatFirestoreDate(submission.createdAt)}
            </p>
            <h2 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100 truncate">
              {pdfOnly ? submission.pdfFileName : submission.examTitle}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">
              {submission.studentName} {submission.studentIdCode ? `· ID ${submission.studentIdCode}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!pdfOnly && (
              <button
                type="button"
                onClick={() => downloadResultReportPdf(submission)}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-sky-600 rounded-lg hover:bg-slate-800 dark:hover:bg-sky-500 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Download PDF Report
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close report"
              className="p-2 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Summary Strip & Tabs hidden when pdfOnly is true for Teacher/Admin */}
        {!pdfOnly && (
          <>
        <div className="px-6 py-4 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-5 gap-4">
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Marks Obtained</p>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {submission.totalMarksObtained} / {submission.totalMarksMax}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Percentage</p>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {submission.percentage}%
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Outcome</p>
            <p
              className={`text-sm font-semibold mt-1 inline-flex items-center gap-1.5 ${
                submission.status === 'disqualified'
                  ? 'text-rose-600 dark:text-rose-400'
                  : submission.passed
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {submission.status === 'disqualified' ? (
                <>
                  <XCircle className="w-4 h-4" /> Disqualified
                </>
              ) : submission.passed ? (
                <>
                  <CheckCircle2 className="w-4 h-4" /> Passed · {statusLabel}
                </>
              ) : (
                <>
                  <AlertTriangle className="w-4 h-4" /> Not Passed · {statusLabel}
                </>
              )}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">AI Content Risk</p>
            <p
              className={`text-lg font-bold font-mono tabular-nums ${
                submission.aiRiskScore >= 65
                  ? 'text-rose-600 dark:text-rose-400'
                  : submission.aiRiskScore >= 35
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {submission.aiRiskScore}/100
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">Plagiarism Risk</p>
            <p className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {submission.plagiarismScore}%
            </p>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveSection('breakdown')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
              activeSection === 'breakdown'
                ? 'border-slate-900 dark:border-sky-400 text-slate-900 dark:text-sky-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Question-wise Grading ({submission.questionResults.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('integrity')}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
              activeSection === 'integrity'
                ? 'border-slate-900 dark:border-sky-400 text-slate-900 dark:text-sky-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            AI &amp; Authenticity Evidence ({submission.suspiciousSegments.length})
          </button>
          <button
            type="button"
            onClick={handleLoadPdf}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
              activeSection === 'pdf'
                ? 'border-slate-900 dark:border-sky-400 text-slate-900 dark:text-sky-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Submitted PDF ({submission.pdfPageCount} pages)
          </button>
        </div>
          </>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {!pdfOnly && activeSection === 'breakdown' && (
            <>
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800">
                <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                  Examiner Overall Summary
                </h3>
                <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed">
                  {submission.overallFeedback}
                </p>
                {submission.reviewerNotes && (
                  <p className="text-sm text-sky-700 dark:text-sky-300 mt-3 pt-3 border-t border-slate-200 dark:border-slate-800">
                    Reviewer Note: {submission.reviewerNotes}
                  </p>
                )}
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {submission.questionResults.map((q, idx) => {
                  const meta = VERDICT_META[q.verdict] || VERDICT_META.partial;
                  return (
                    <div key={`${q.questionNumber}-${idx}`} className="p-5 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-3">
                          <span className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {q.questionNumber}
                          </span>
                          <span className={`text-xs font-semibold ${meta.color}`}>{meta.label}</span>
                        </div>
                        <span className="font-mono text-sm font-bold tabular-nums text-slate-900 dark:text-slate-100">
                          {q.marksObtained} / {q.maxMarks} marks
                        </span>
                      </div>
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                        {q.questionPrompt}
                      </p>
                      <div className="text-xs text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-950/50 p-3 rounded-md">
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          Recognized Student Answer:{' '}
                        </span>
                        {q.studentAnswerSummary}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                        <span className="font-semibold text-slate-700 dark:text-slate-200">Evaluation: </span>
                        {q.feedback}
                      </p>
                      {q.suggestedCorrection && (
                        <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                          <span className="font-semibold">Suggested Correction: </span>
                          {q.suggestedCorrection}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {!pdfOnly && activeSection === 'integrity' && (
            <div className="space-y-5">
              <div className="p-4 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 flex items-start gap-3">
                <HelpCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                  <p className="font-semibold mb-0.5">Important Academic Integrity Guidance</p>
                  <p>
                    AI content detection and similarity scores are probabilistic indicators, not definitive proof of misconduct. High-risk submissions are routed for human faculty review alongside concrete evidence before any penalty is decided.
                  </p>
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-4">
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">AI Generation Risk</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {submission.aiRiskScore} / 100
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Confidence: {submission.aiConfidence.toUpperCase()}
                  </p>
                </div>
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">Plagiarism Similarity</p>
                  <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                    {submission.plagiarismScore}%
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {submission.integrityFlagged ? 'Flagged for human review' : 'Within normal threshold'}
                  </p>
                </div>
                <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">Document Provenance</p>
                  <p className="text-xs font-mono text-slate-700 dark:text-slate-300 break-words">
                    {submission.pdfMetadataSummary}
                  </p>
                </div>
              </div>

              <div className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {submission.integrityFlagged ? (
                    <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                  )}
                  <span>Detailed Authenticity Evidence</span>
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {submission.evidenceExplanation}
                </p>
                <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                    Image, Diagram &amp; Embedded Media Authenticity
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {submission.imageAuthenticitySummary}
                  </p>
                </div>
              </div>

              {submission.suspiciousSegments.length > 0 && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800">
                  <div className="px-4 py-3 bg-slate-50 dark:bg-slate-950/60 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Highlighted Segments for Reviewer Inspection
                  </div>
                  {submission.suspiciousSegments.map((seg, i) => (
                    <div key={i} className="p-4 space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {seg.questionNumber}
                        </span>
                        <span className="text-amber-700 dark:text-amber-400 font-medium">
                          {seg.riskLevel.toUpperCase()} RISK
                        </span>
                      </div>
                      <p className="text-xs italic text-slate-700 dark:text-slate-300 bg-amber-50/70 dark:bg-amber-950/20 p-2.5 rounded">
                        "{seg.excerpt}"
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{seg.reason}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {(pdfOnly || activeSection === 'pdf') && (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-2">
                  <FileText className="w-4 h-4" />
                  {submission.pdfFileName} · {(submission.pdfSizeBytes / 1024).toFixed(1)} KB · SHA-256:{' '}
                  <span className="font-mono">{submission.pdfSha256.slice(0, 14)}…</span>
                </span>
                {pdfBlobUrl && (
                  <div className="flex items-center gap-3 shrink-0">
                    <a
                      href={pdfBlobUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-sky-600 dark:text-sky-400 font-medium hover:underline"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Open in New Tab
                    </a>
                    <a
                      href={pdfBlobUrl}
                      download={submission.pdfFileName}
                      className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium hover:underline"
                    >
                      <Download className="w-3.5 h-3.5" /> Download PDF
                    </a>
                  </div>
                )}
              </div>
              {loadingPdf && (
                <div className="h-[500px] flex items-center justify-center border border-slate-200 dark:border-slate-800 rounded-lg text-sm text-slate-500">
                  Loading authenticated PDF preview…
                </div>
              )}
              {pdfError && (
                <div className="p-4 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-sm text-rose-700 dark:text-rose-300">
                  {pdfError}
                </div>
              )}
              {pdfBlobUrl && !loadingPdf && (
                <iframe
                  src={pdfBlobUrl}
                  title={submission.pdfFileName}
                  className={`w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white ${
                    pdfOnly ? 'h-[620px]' : 'h-[520px]'
                  }`}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
