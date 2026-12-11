import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  ShieldAlert,
  Upload,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { toHumanReadableError } from '../lib/errorUtils';
import { auth } from '../lib/firebase';
import {
  createSubmissionRecord,
  formatFirestoreDate,
  updateOwnProfile,
} from '../lib/firestoreService';
import { downloadResultReportPdf } from '../lib/pdfUtils';
import type {
  EvaluationResponsePayload,
  MarkingPolicy,
  Submission,
  UserProfile,
} from '../types';

interface StudentPortalProps {
  profile: UserProfile;
  policies: MarkingPolicy[];
  submissions: Submission[];
  onRefreshData: () => Promise<void>;
  onSelectSubmission: (sub: Submission) => void;
  onProfileUpdated: (updated: UserProfile) => void;
}

const PROCESSING_STEPS = [
  'Validating PDF format and forensic metadata',
  'Reading pages and recognizing handwritten/typed answers',
  'Evaluating answers against institutional marking policy',
  'Auditing content authenticity and plagiarism signals',
  'Publishing verified result to academic record',
];

export const StudentPortal: React.FC<StudentPortalProps> = ({
  profile,
  policies,
  submissions,
  onRefreshData,
  onSelectSubmission,
  onProfileUpdated,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingEvaluationRef = useRef<{ fileKey: string; payload: EvaluationResponsePayload } | null>(null);
  const needsFreshTokenRef = useRef(false);

  // Profile editor state
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileName, setProfileName] = useState(profile.displayName);
  const [profileStudentId, setProfileStudentId] = useState(profile.studentId);
  const [profileClass, setProfileClass] = useState(profile.className);
  const [savingProfile, setSavingProfile] = useState(false);

  // PDF-only upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);

  // Processing & status state
  const [submitting, setSubmitting] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  // History filters
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'flagged_for_review' | 'disqualified'>('all');
  const [emptyImgFailed, setEmptyImgFailed] = useState(false);

  const activePolicy = policies[0] || null;

  const getFileKey = (file: File) => `${file.name}:${file.size}:${file.lastModified}`;

  const handleFilePicked = (file: File | undefined) => {
    setSubmitError(null);
    setSuccessBanner(null);
    pendingEvaluationRef.current = null;
    if (!file) return;
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      setSubmitError('Only PDF documents (.pdf) are accepted.');
      return;
    }
    if (file.size === 0) {
      setSubmitError('The selected PDF file is empty (0 bytes). Please choose a valid PDF.');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setSubmitError('PDF file size must not exceed 20 MB.');
      return;
    }
    setSelectedFile(file);
  };

  const handleSubmitPaper = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (submitting) return;
    if (!selectedFile) {
      setSubmitError('Please add a PDF file first.');
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    setSuccessBanner(null);
    setStepIndex(0);

    const progressTimer = window.setInterval(() => {
      setStepIndex((prev) => (prev < 3 ? prev + 1 : prev));
    }, 2200);

    try {
      const currentFileKey = getFileKey(selectedFile);
      let evalData: EvaluationResponsePayload | null =
        pendingEvaluationRef.current && pendingEvaluationRef.current.fileKey === currentFileKey
          ? pendingEvaluationRef.current.payload
          : null;

      if (!evalData) {
        const token = await auth.currentUser?.getIdToken(needsFreshTokenRef.current);
        needsFreshTokenRef.current = false;
        if (!token) {
          throw new Error('Authentication session expired. Please sign in again.');
        }

        const formData = new FormData();
        formData.append('file', selectedFile);
        if (activePolicy) {
          formData.append('policyJson', JSON.stringify(activePolicy));
        }

        const controller = new AbortController();
        const requestTimeout = window.setTimeout(() => controller.abort(), 75000);
        let resp: Response;
        try {
          resp = await fetch('/api/evaluate-paper', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/json',
            },
            cache: 'no-store',
            signal: controller.signal,
            body: formData,
          });
        } catch (fetchErr) {
          if (fetchErr instanceof DOMException && fetchErr.name === 'AbortError') {
            throw new Error('The grading request timed out. Please tap Retry Analysis.');
          }
          throw fetchErr;
        } finally {
          window.clearTimeout(requestTimeout);
        }

        const contentType = resp.headers.get('content-type') || '';
        const rawBody = await resp.text();
        const trimmedBody = rawBody.trim();
        const looksLikeHtml = contentType.includes('text/html') || trimmedBody.startsWith('<');

        let payload: Record<string, unknown> = {};
        if (!looksLikeHtml && trimmedBody) {
          try {
            const parsed: unknown = JSON.parse(trimmedBody);
            if (parsed && typeof parsed === 'object') {
              payload = parsed as Record<string, unknown>;
            }
          } catch {
            payload = {};
          }
        }

        if (!resp.ok) {
          if (resp.status === 401 || resp.status === 403) {
            needsFreshTokenRef.current = true;
          }
          const serverMsg = toHumanReadableError(
            payload.error ?? (looksLikeHtml ? '' : trimmedBody),
            resp.status === 504 || resp.status === 502
              ? 'The grading request timed out due to heavy server load. Please tap Retry Analysis.'
              : `AI paper checking failed (HTTP ${resp.status}).`
          );
          throw new Error(serverMsg);
        }
        if (looksLikeHtml) {
          throw new Error('Your preview session refreshed during upload. Please reload the page and submit the PDF again.');
        }

        const candidate = payload as Partial<EvaluationResponsePayload>;
        if (
          !candidate.submissionId ||
          !candidate.pdfFileId ||
          !Array.isArray(candidate.questionResults) ||
          candidate.questionResults.length === 0
        ) {
          throw new Error(`Incomplete grading results returned by the AI examiner (HTTP ${resp.status}). Please tap Retry Analysis.`);
        }
        evalData = candidate as EvaluationResponsePayload;
        pendingEvaluationRef.current = { fileKey: currentFileKey, payload: evalData };
      }

      setStepIndex(4);

      const submissionRecord: Omit<Submission, 'createdAt' | 'updatedAt'> = {
        id: evalData.submissionId,
        studentUid: profile.uid,
        studentName: (profile.displayName || '').trim().slice(0, 120) || 'Student',
        studentIdCode: (profile.studentId || '').trim().slice(0, 64) || 'N/A',
        examId: 'auto',
        examTitle: (evalData.examTitle || '').trim().slice(0, 200) || 'Examination Paper',
        subjectName: (evalData.subjectName || '').trim().slice(0, 120) || 'General Assessment',
        className: (evalData.className || profile.className || 'Standard').trim().slice(0, 100) || 'Standard',
        pdfFileId: evalData.pdfFileId,
        pdfFileName: (evalData.pdfFileName || selectedFile.name).slice(0, 256) || 'submission.pdf',
        pdfSizeBytes: Math.max(1, Math.min(26214400, Number(evalData.pdfSizeBytes) || selectedFile.size || 1)),
        pdfPageCount: Math.max(1, Math.min(500, Number(evalData.pdfPageCount) || 1)),
        pdfSha256: String(evalData.pdfSha256 || '').slice(0, 128),
        totalMarksMax: Math.max(1, Math.min(1000, Number(evalData.totalMarksMax) || 100)),
        totalMarksObtained: evalData.totalMarksObtained,
        percentage: evalData.percentage,
        totalQuestions: evalData.totalQuestions,
        passed: evalData.passed,
        status: evalData.status,
        integrityFlagged: evalData.integrityFlagged,
        aiRiskScore: evalData.aiRiskScore,
        plagiarismScore: evalData.plagiarismScore,
        aiConfidence: evalData.aiConfidence,
        overallFeedback: evalData.overallFeedback,
        imageAuthenticitySummary: evalData.imageAuthenticitySummary,
        pdfMetadataSummary: evalData.pdfMetadataSummary,
        evidenceExplanation: evalData.evidenceExplanation,
        questionResults: evalData.questionResults,
        suspiciousSegments: evalData.suspiciousSegments,
        reviewerNotes: '',
        reviewedBy: '',
        penaltyApplied: 'none',
      };

      await createSubmissionRecord(submissionRecord);
      pendingEvaluationRef.current = null;

      try {
        await onRefreshData();
      } catch {
        // Submission already persisted; workspace refresh can retry independently
      }

      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';

      setSuccessBanner(
        evalData.status === 'flagged_for_review'
          ? `Paper graded (${evalData.totalMarksObtained}/${evalData.totalMarksMax} · ${evalData.percentage}%). Flagged for academic integrity review.`
          : `Result automatically published: ${evalData.totalMarksObtained}/${evalData.totalMarksMax} (${evalData.percentage}%).`
      );
    } catch (err) {
      setSubmitError(toHumanReadableError(err, 'Unable to complete paper evaluation. Please tap Retry Analysis.'));
    } finally {
      window.clearInterval(progressTimer);
      setSubmitting(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await updateOwnProfile(profile.uid, {
        displayName: profileName,
        studentId: profileStudentId,
        className: profileClass,
      });
      onProfileUpdated({
        ...profile,
        displayName: profileName.trim() || profile.displayName,
        studentId: profileStudentId.trim(),
        className: profileClass.trim(),
      });
      setEditingProfile(false);
    } catch (err) {
      setSubmitError(toHumanReadableError(err, 'Unable to update student profile.'));
    } finally {
      setSavingProfile(false);
    }
  };

  // KPIs
  const stats = useMemo(() => {
    const count = submissions.length;
    if (count === 0) {
      return { count: 0, avg: 0, highest: 0, cleanRate: 100 };
    }
    const avg = Math.round((submissions.reduce((s, r) => s + r.percentage, 0) / count) * 10) / 10;
    const highest = Math.max(...submissions.map((r) => r.percentage));
    const clean = submissions.filter((r) => !r.integrityFlagged && r.status !== 'disqualified').length;
    const cleanRate = Math.round((clean / count) * 100);
    return { count, avg, highest, cleanRate };
  }, [submissions]);

  const filteredSubmissions = useMemo(() => {
    return submissions.filter((s) => {
      const matchesStatus = statusFilter === 'all' || s.status === statusFilter;
      const q = searchTerm.trim().toLowerCase();
      const matchesSearch =
        !q ||
        s.examTitle.toLowerCase().includes(q) ||
        s.subjectName.toLowerCase().includes(q) ||
        s.pdfFileName.toLowerCase().includes(q);
      return matchesStatus && matchesSearch;
    });
  }, [submissions, statusFilter, searchTerm]);

  return (
    <div className="space-y-8">
      {/* Student Identity Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-6 border-b border-slate-200 dark:border-slate-800">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">
            Student Examination Workspace · {profile.studentId || 'ID Unassigned'} · {profile.className}
          </p>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            Welcome back, {profile.displayName}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => setEditingProfile((v) => !v)}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium border border-slate-200 dark:border-slate-800 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors whitespace-nowrap"
        >
          <UserCheck className="w-3.5 h-3.5" />
          {editingProfile ? 'Close Profile' : 'Edit Student Profile'}
        </button>
      </div>

      {editingProfile && (
        <form
          onSubmit={handleSaveProfile}
          className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 grid sm:grid-cols-4 gap-4 items-end"
        >
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Full Name
            </label>
            <input
              type="text"
              required
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Student ID
            </label>
            <input
              type="text"
              value={profileStudentId}
              onChange={(e) => setProfileStudentId(e.target.value)}
              placeholder="STU-2026-104"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
              Class / Cohort
            </label>
            <input
              type="text"
              required
              value={profileClass}
              onChange={(e) => setProfileClass(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="submit"
            disabled={savingProfile}
            className="px-4 py-2 text-sm font-semibold text-white bg-slate-900 dark:bg-sky-600 rounded-lg hover:bg-slate-800 dark:hover:bg-sky-500 transition-colors"
          >
            {savingProfile ? 'Saving...' : 'Save Profile'}
          </button>
        </form>
      )}

      {/* 4-Column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">Papers Submitted</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {stats.count}
          </p>
        </div>
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">Average Score</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {stats.avg}%
          </p>
        </div>
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">Highest Score</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
            {stats.highest}%
          </p>
        </div>
        <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
          <p className="text-xs text-slate-500 dark:text-slate-400">Integrity Clear Rate</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
            {stats.cleanRate}%
          </p>
        </div>
      </div>

      {/* PDF-Only Upload Section */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="mb-5">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
            Upload Examination PDF
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Add your solved PDF paper only — subject, questions, and marks are detected and graded automatically.
          </p>
        </div>

        <form onSubmit={handleSubmitPaper} className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              handleFilePicked(e.dataTransfer.files?.[0]);
            }}
            onClick={() => !submitting && fileInputRef.current?.click()}
            className={`min-h-[180px] rounded-xl border-2 border-dashed p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-colors ${
              dragActive
                ? 'border-sky-500 bg-sky-50/50 dark:bg-sky-950/20'
                : 'border-slate-300 dark:border-slate-700 hover:border-slate-400 dark:hover:border-slate-600 bg-slate-50/60 dark:bg-slate-950/40'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => handleFilePicked(e.target.files?.[0])}
            />
            {selectedFile ? (
              <div className="space-y-2">
                <FileText className="w-9 h-9 text-sky-600 dark:text-sky-400 mx-auto" />
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {selectedFile.name}
                </p>
                <p className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {(selectedFile.size / 1024).toFixed(1)} KB · Ready for automatic checking
                </p>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={(e) => {
                    e.stopPropagation();
                    pendingEvaluationRef.current = null;
                    setSelectedFile(null);
                    setSubmitError(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-rose-600 pt-1 disabled:opacity-40"
                >
                  <X className="w-3.5 h-3.5" /> Remove PDF
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <Upload className="w-9 h-9 text-slate-400 mx-auto" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  Drop your PDF here or click to select PDF
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Supports typed and scanned handwritten PDFs up to 20 MB
                </p>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={submitting || !selectedFile}
            className="w-full py-3 px-5 text-sm font-semibold text-white bg-slate-900 dark:bg-sky-600 rounded-lg hover:bg-slate-800 dark:hover:bg-sky-500 transition-colors disabled:opacity-50 inline-flex items-center justify-center gap-2"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{submitting ? 'Analyzing & Grading PDF…' : 'Submit Paper for Automatic AI Checking'}</span>
          </button>
        </form>

        {/* Live Processing Progress */}
        {submitting && (
          <div className="mt-6 p-4 rounded-lg border border-sky-200 dark:border-sky-900 bg-sky-50/60 dark:bg-sky-950/30 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-sky-900 dark:text-sky-200">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600 dark:text-sky-400" />
                AI Examiner Pipeline Running
              </span>
              <span className="font-mono tabular-nums">{Math.round(((stepIndex + 1) / PROCESSING_STEPS.length) * 100)}%</span>
            </div>
            <div className="w-full h-1.5 bg-sky-200 dark:bg-sky-900 rounded-full overflow-hidden">
              <div
                className="h-full bg-sky-600 dark:bg-sky-400 transition-all duration-500"
                style={{ width: `${((stepIndex + 1) / PROCESSING_STEPS.length) * 100}%` }}
              />
            </div>
            <p className="text-xs text-sky-800 dark:text-sky-300">
              Step {stepIndex + 1} of {PROCESSING_STEPS.length}: {PROCESSING_STEPS[stepIndex]}
            </p>
          </div>
        )}

        {submitError && (
          <div className="mt-5 p-4 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-sm text-rose-700 dark:text-rose-300">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{submitError}</span>
            </div>
            {selectedFile && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleSubmitPaper()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-700 dark:text-rose-200 border border-rose-300 dark:border-rose-800 rounded-md hover:bg-rose-100 dark:hover:bg-rose-900/40 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${submitting ? 'animate-spin' : ''}`} />
                Retry Analysis
              </button>
            )}
          </div>
        )}

        {successBanner && (
          <div className="mt-5 p-4 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/30 flex items-center gap-2.5 text-sm text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successBanner}</span>
          </div>
        )}
      </section>

      {/* Submission History Table */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Submission History &amp; Results
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Click any graded submission to inspect question-by-question feedback and authenticity analysis.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search exam or subject…"
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
              />
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg">
              {(['all', 'published', 'flagged_for_review', 'disqualified'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    statusFilter === tab
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab === 'all'
                    ? 'All'
                    : tab === 'flagged_for_review'
                    ? 'Flagged'
                    : tab.charAt(0).toUpperCase() + tab.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredSubmissions.length === 0 ? (
          <div className="p-10 flex flex-col items-center text-center">
            {!emptyImgFailed ? (
              <img
                src="/src/assets/images/empty_submissions_illustration_1796894679989.jpg"
                alt="Archival exam dossier illustration"
                referrerPolicy="no-referrer"
                onError={() => setEmptyImgFailed(true)}
                className="w-48 h-36 object-cover rounded-lg border border-slate-200 dark:border-slate-800 mb-4"
              />
            ) : (
              <FileText className="w-10 h-10 text-slate-400 mb-3" />
            )}
            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              No graded submissions match this view
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md">
              Upload your PDF paper above to run a complete automated AI evaluation.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                  <th className="py-3 px-5 font-medium">Examination &amp; Subject</th>
                  <th className="py-3 px-4 font-medium">Date</th>
                  <th className="py-3 px-4 font-medium text-right">Marks</th>
                  <th className="py-3 px-4 font-medium text-right">Score</th>
                  <th className="py-3 px-4 font-medium text-right">AI Risk</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {filteredSubmissions.map((sub) => (
                  <tr
                    key={sub.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3.5 px-5">
                      <button
                        type="button"
                        onClick={() => onSelectSubmission(sub)}
                        className="text-left hover:underline font-medium text-slate-900 dark:text-slate-100 block"
                      >
                        {sub.examTitle}
                      </button>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {sub.subjectName} · {sub.pdfFileName}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                      {formatFirestoreDate(sub.createdAt)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {sub.totalMarksObtained} / {sub.totalMarksMax}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono font-semibold tabular-nums whitespace-nowrap">
                      <span
                        className={
                          sub.passed
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }
                      >
                        {sub.percentage}%
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                      {sub.aiRiskScore}/100
                    </td>
                    <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                      {sub.status === 'disqualified' ? (
                        <span className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400 font-medium">
                          <XCircle className="w-3.5 h-3.5" /> Disqualified
                        </span>
                      ) : sub.status === 'flagged_for_review' ? (
                        <span className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-medium">
                          <ShieldAlert className="w-3.5 h-3.5" /> Under Review
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />{' '}
                          {sub.status === 'approved' ? 'Approved' : 'Published'}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => onSelectSubmission(sub)}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        View Report
                      </button>
                      <button
                        type="button"
                        onClick={() => downloadResultReportPdf(sub)}
                        aria-label="Download PDF Report"
                        className="p-1.5 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
