import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { toHumanReadableError } from '../lib/errorUtils';
import { auth } from '../lib/firebase';
import {
  adminUpdateUserRoleAndStatus,
  formatFirestoreDate,
  initializeStarterAcademicCatalog,
  makeSafeId,
  savePolicy,
  saveSubject,
  updateSubmissionEvaluation,
} from '../lib/firestoreService';
import type {
  Examination,
  MarkingPolicy,
  PenaltyType,
  Submission,
  Subject,
  UserProfile,
  UserRole,
  UserStatus,
} from '../types';

interface AdminPortalProps {
  profile: UserProfile;
  users: UserProfile[];
  subjects: Subject[];
  exams: Examination[];
  policies: MarkingPolicy[];
  submissions: Submission[];
  onRefreshData: () => Promise<void>;
  onSelectSubmission: (sub: Submission) => void;
}

export const AdminPortal: React.FC<AdminPortalProps> = ({
  profile,
  users,
  subjects,
  exams,
  policies,
  submissions,
  onRefreshData,
  onSelectSubmission,
}) => {
  const [tab, setTab] = useState<'analytics' | 'integrity' | 'policies' | 'directory'>('analytics');
  const [seeding, setSeeding] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [adminError, setAdminError] = useState<string | null>(null);

  // Subject form
  const [subjName, setSubjName] = useState('');
  const [subjCode, setSubjCode] = useState('');
  const [subjDept, setSubjDept] = useState('');

  // Policy form
  const activePolicy = policies[0] || null;
  const [policyName, setPolicyName] = useState(activePolicy?.name || 'Standard Academic Integrity Policy');
  const [correctRule, setCorrectRule] = useState(
    activePolicy?.correctRule || 'Award full marks when answer, reasoning, and steps are accurate.'
  );
  const [partialRule, setPartialRule] = useState(
    activePolicy?.partialRule || 'Award partial marks proportionally for valid intermediate steps.'
  );
  const [incorrectRule, setIncorrectRule] = useState(
    activePolicy?.incorrectRule || 'Award zero marks for incorrect answers; never award full marks.'
  );
  const [missingRule, setMissingRule] = useState(
    activePolicy?.missingRule || 'Award zero marks when an answer is missing.'
  );
  const [irrelevantRule, setIrrelevantRule] = useState(
    activePolicy?.irrelevantRule || 'Award zero marks for unsupported or irrelevant responses.'
  );
  const [aiThreshold, setAiThreshold] = useState(activePolicy?.aiFlagThreshold ?? 65);
  const [plagThreshold, setPlagThreshold] = useState(activePolicy?.plagiarismFlagThreshold ?? 55);
  const [defaultPenalty, setDefaultPenalty] = useState<PenaltyType>(activePolicy?.defaultPenalty || 'review_only');
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [policySavedMsg, setPolicySavedMsg] = useState<string | null>(null);

  const flaggedSubmissions = useMemo(
    () => submissions.filter((s) => s.status === 'flagged_for_review' || s.integrityFlagged),
    [submissions]
  );

  const analytics = useMemo(() => {
    const total = submissions.length;
    const avgPct = total
      ? Math.round((submissions.reduce((sum, s) => sum + s.percentage, 0) / total) * 10) / 10
      : 0;
    const passCount = submissions.filter((s) => s.passed && s.status !== 'disqualified').length;
    const passRate = total ? Math.round((passCount / total) * 100) : 0;

    const buckets = [
      { label: '0–39%', count: submissions.filter((s) => s.percentage < 40).length },
      { label: '40–59%', count: submissions.filter((s) => s.percentage >= 40 && s.percentage < 60).length },
      { label: '60–79%', count: submissions.filter((s) => s.percentage >= 60 && s.percentage < 80).length },
      { label: '80–100%', count: submissions.filter((s) => s.percentage >= 80).length },
    ];
    const maxBucket = Math.max(1, ...buckets.map((b) => b.count));

    const bySubjectMap = new Map<string, { sum: number; count: number }>();
    for (const s of submissions) {
      const prev = bySubjectMap.get(s.subjectName) || { sum: 0, count: 0 };
      bySubjectMap.set(s.subjectName, { sum: prev.sum + s.percentage, count: prev.count + 1 });
    }
    const bySubject = Array.from(bySubjectMap.entries()).map(([name, v]) => ({
      name,
      avg: Math.round((v.sum / v.count) * 10) / 10,
      count: v.count,
    }));

    return { total, avgPct, passRate, buckets, maxBucket, bySubject };
  }, [submissions]);

  const handleSeedCatalog = async () => {
    setSeeding(true);
    setAdminError(null);
    try {
      await initializeStarterAcademicCatalog(profile.uid);
      await onRefreshData();
    } catch (err) {
      setAdminError(toHumanReadableError(err, 'Unable to initialize starter curriculum.'));
    } finally {
      setSeeding(false);
    }
  };

  const handleExportCsv = () => {
    const headers = [
      'Submission ID',
      'Student Name',
      'Student ID',
      'Subject',
      'Exam',
      'Marks Obtained',
      'Max Marks',
      'Percentage',
      'Passed',
      'Status',
      'AI Risk Score',
      'Plagiarism Score',
    ];
    const rows = submissions.map((s) => [
      s.id,
      `"${s.studentName.replace(/"/g, '""')}"`,
      `"${s.studentIdCode.replace(/"/g, '""')}"`,
      `"${s.subjectName.replace(/"/g, '""')}"`,
      `"${s.examTitle.replace(/"/g, '""')}"`,
      s.totalMarksObtained,
      s.totalMarksMax,
      s.percentage,
      s.passed ? 'PASS' : 'FAIL',
      s.status,
      s.aiRiskScore,
      s.plagiarismScore,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `VeriGrade_Results_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleApplyIntegrityDecision = async (
    sub: Submission,
    action: 'approve' | 'deduct_25' | 'deduct_50' | 'disqualify'
  ) => {
    setActionBusyId(sub.id);
    try {
      let newMarks = sub.totalMarksObtained;
      let status: Submission['status'] = 'approved';
      let note = 'Integrity review cleared by administrator.';
      let penalty = 'none';

      if (action === 'deduct_25') {
        newMarks = Number((sub.totalMarksObtained * 0.75).toFixed(2));
        status = 'penalty_applied';
        penalty = 'deduct_25';
        note = '25% academic integrity penalty applied after evidence review.';
      } else if (action === 'deduct_50') {
        newMarks = Number((sub.totalMarksObtained * 0.5).toFixed(2));
        status = 'penalty_applied';
        penalty = 'deduct_50';
        note = '50% academic integrity penalty applied after evidence review.';
      } else if (action === 'disqualify') {
        newMarks = 0;
        status = 'disqualified';
        penalty = 'disqualify';
        note = 'Submission disqualified by administrator following evidence review.';
      }

      const pct = Number(((newMarks / sub.totalMarksMax) * 100).toFixed(1));
      const exam = exams.find((ex) => ex.id === sub.examId);
      const passed = action === 'disqualify' ? false : pct >= (exam?.passingPercentage ?? 40);

      await updateSubmissionEvaluation(sub.id, {
        totalMarksObtained: newMarks,
        percentage: pct,
        totalQuestions: sub.totalQuestions,
        passed,
        status,
        integrityFlagged: action !== 'approve',
        aiRiskScore: sub.aiRiskScore,
        plagiarismScore: sub.plagiarismScore,
        aiConfidence: sub.aiConfidence,
        overallFeedback: sub.overallFeedback,
        imageAuthenticitySummary: sub.imageAuthenticitySummary,
        evidenceExplanation: sub.evidenceExplanation,
        questionResults: sub.questionResults,
        suspiciousSegments: sub.suspiciousSegments,
        reviewerNotes: note,
        reviewedBy: profile.uid,
        penaltyApplied: penalty,
      });
      await onRefreshData();
    } catch (err) {
      setAdminError(toHumanReadableError(err, 'Unable to update integrity decision.'));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleRecheckSubmission = async (sub: Submission) => {
    setActionBusyId(sub.id);
    setAdminError(null);
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Session expired. Please sign in again.');
      const exam = exams.find((ex) => ex.id === sub.examId);
      const policy = policies.find((p) => p.id === exam?.policyId) || policies[0];

      const res = await fetch('/api/recheck-paper', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          pdfFileId: sub.pdfFileId,
          subjectName: sub.subjectName,
          className: sub.className,
          examTitle: sub.examTitle,
          totalMarksMax: sub.totalMarksMax,
          passingPercentage: exam?.passingPercentage ?? 40,
          totalQuestions: sub.totalQuestions,
          rubricNotes: exam?.rubricNotes || '',
          questionPaperText: exam?.questionPaperText || '',
          answerKeyText: exam?.answerKeyText || '',
          policy: policy || {},
        }),
      });
      const rawText = await res.text();
      let data: Record<string, unknown> = {};
      try {
        const parsed: unknown = JSON.parse(rawText);
        if (parsed && typeof parsed === 'object') data = parsed as Record<string, unknown>;
      } catch {
        data = {};
      }
      if (!res.ok) {
        throw new Error(toHumanReadableError(data.error ?? rawText, `Recheck failed (HTTP ${res.status}).`));
      }
      if (!Array.isArray(data.questionResults) || data.questionResults.length === 0) {
        throw new Error('Recheck returned incomplete grading results. Please try again.');
      }

      await updateSubmissionEvaluation(sub.id, {
        totalMarksObtained: Number(data.totalMarksObtained),
        percentage: Number(data.percentage),
        totalQuestions: Number(data.totalQuestions),
        passed: Boolean(data.passed),
        status: data.status as Submission['status'],
        integrityFlagged: Boolean(data.integrityFlagged),
        aiRiskScore: Number(data.aiRiskScore),
        plagiarismScore: Number(data.plagiarismScore),
        aiConfidence: data.aiConfidence as Submission['aiConfidence'],
        overallFeedback: String(data.overallFeedback || ''),
        imageAuthenticitySummary: String(data.imageAuthenticitySummary || ''),
        evidenceExplanation: String(data.evidenceExplanation || ''),
        questionResults: data.questionResults as Submission['questionResults'],
        suspiciousSegments: (Array.isArray(data.suspiciousSegments) ? data.suspiciousSegments : []) as Submission['suspiciousSegments'],
        reviewerNotes: `Administrator AI recheck completed.`,
        reviewedBy: profile.uid,
        penaltyApplied: 'none',
      });
      await onRefreshData();
    } catch (err) {
      setAdminError(toHumanReadableError(err, 'AI recheck failed. Please try again.'));
    } finally {
      setActionBusyId(null);
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    setPolicySavedMsg(null);
    try {
      const id = activePolicy?.id || makeSafeId('pol');
      await savePolicy(
        {
          id,
          name: policyName,
          correctRule,
          partialRule,
          incorrectRule,
          missingRule,
          irrelevantRule,
          aiFlagThreshold: aiThreshold,
          plagiarismFlagThreshold: plagThreshold,
          defaultPenalty,
          autoPublishPassing: true,
          isActive: true,
          updatedBy: profile.uid,
        },
        !activePolicy
      );
      await onRefreshData();
      setPolicySavedMsg('Marking policy saved and active for all automated grading.');
    } catch (err) {
      setAdminError(toHumanReadableError(err, 'Unable to save marking policy.'));
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleAddSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subjName.trim() || !subjCode.trim()) return;
    setAdminError(null);
    try {
      await saveSubject(
        {
          id: makeSafeId('subj'),
          name: subjName,
          code: subjCode,
          department: subjDept || 'Academic Department',
          isActive: true,
          createdBy: profile.uid,
        },
        true
      );
      setSubjName('');
      setSubjCode('');
      setSubjDept('');
      await onRefreshData();
    } catch (err) {
      setAdminError(toHumanReadableError(err, 'Unable to add subject.'));
    }
  };

  const handleRoleChange = async (user: UserProfile, role: UserRole, status: UserStatus) => {
    setAdminError(null);
    try {
      await adminUpdateUserRoleAndStatus(user, role, status, profile.uid);
      await onRefreshData();
    } catch (err) {
      setAdminError(toHumanReadableError(err, 'Unable to update user role or status.'));
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">
            Super Admin Console · Institutional Governance &amp; Policy Control
          </p>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            Examination Analytics &amp; Policy Administration
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {subjects.length === 0 && (
            <button
              type="button"
              onClick={() => void handleSeedCatalog()}
              disabled={seeding}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-500 transition-colors"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {seeding ? 'Initializing…' : 'Initialize Starter Curriculum'}
            </button>
          )}
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
            {(
              [
                { id: 'analytics', label: 'Analytics' },
                { id: 'integrity', label: `Integrity Queue (${flaggedSubmissions.length})` },
                { id: 'policies', label: 'Marking Policy' },
                { id: 'directory', label: 'Users & Subjects' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  tab === item.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {adminError && (
        <div className="p-3.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 flex items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-300">
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {adminError}
          </span>
          <button
            type="button"
            onClick={() => setAdminError(null)}
            className="font-semibold underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {tab === 'analytics' && (
        <div className="space-y-6">
          {/* 4-column KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <p className="text-xs text-slate-500 dark:text-slate-400">Evaluated Papers</p>
              <p className="text-2xl font-bold font-mono tabular-nums mt-1">{analytics.total}</p>
            </div>
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <p className="text-xs text-slate-500 dark:text-slate-400">Institutional Mean</p>
              <p className="text-2xl font-bold font-mono tabular-nums mt-1">{analytics.avgPct}%</p>
            </div>
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <p className="text-xs text-slate-500 dark:text-slate-400">Pass Rate</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
                {analytics.passRate}%
              </p>
            </div>
            <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <p className="text-xs text-slate-500 dark:text-slate-400">Flagged for Review</p>
              <p className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400 mt-1">
                {flaggedSubmissions.length}
              </p>
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-6">
            {/* Score Distribution Chart */}
            <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="flex items-center justify-between mb-6">
                <h2 className="font-display text-base font-bold">Score Distribution</h2>
                <span className="text-xs text-slate-500 dark:text-slate-400">All Graded Scripts</span>
              </div>
              <div className="grid grid-cols-4 gap-4 items-end h-44 pt-4">
                {analytics.buckets.map((b) => {
                  const heightPct = Math.round((b.count / analytics.maxBucket) * 100);
                  return (
                    <div key={b.label} className="flex flex-col items-center h-full justify-end gap-2">
                      <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {b.count}
                      </span>
                      <div className="w-full max-w-[60px] bg-slate-100 dark:bg-slate-800 rounded-t-md h-28 flex items-end overflow-hidden">
                        <div
                          className="w-full bg-slate-900 dark:bg-sky-500 rounded-t-md transition-all"
                          style={{ height: `${b.count > 0 ? Math.max(12, heightPct) : 0}%` }}
                        />
                      </div>
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{b.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Subject Averages */}
            <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <div className="flex items-center justify-between mb-5">
                <h2 className="font-display text-base font-bold">Subject Performance</h2>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={submissions.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Results CSV
                </button>
              </div>
              {analytics.bySubject.length === 0 ? (
                <p className="text-xs text-slate-500 py-10 text-center">
                  Subject metrics will appear once student papers are evaluated.
                </p>
              ) : (
                <div className="space-y-4">
                  {analytics.bySubject.map((item) => (
                    <div key={item.name} className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-800 dark:text-slate-200">
                          {item.name} ({item.count})
                        </span>
                        <span className="font-mono tabular-nums font-semibold">{item.avg}%</span>
                      </div>
                      <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-sky-600 dark:bg-sky-400 rounded-full"
                          style={{ width: `${item.avg}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* All Uploaded Papers Quick Table */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-base font-bold">Recent Automated Results</h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Published automatically by primary AI examiner
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                    <th className="py-3 px-5 font-medium">Student</th>
                    <th className="py-3 px-4 font-medium">Exam</th>
                    <th className="py-3 px-4 font-medium text-right">Score</th>
                    <th className="py-3 px-4 font-medium text-right">AI Risk</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-5 font-medium text-right">Report</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                  {submissions.slice(0, 15).map((sub) => (
                    <tr key={sub.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-5">
                        <p className="font-medium">{sub.studentName}</p>
                        <p className="text-xs text-slate-500">{sub.studentIdCode}</p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium">{sub.examTitle}</p>
                        <p className="text-xs text-slate-500">{sub.subjectName}</p>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {sub.totalMarksObtained}/{sub.totalMarksMax} ({sub.percentage}%)
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                        {sub.aiRiskScore}/100
                      </td>
                      <td className="py-3 px-4 text-xs capitalize">{sub.status.replace(/_/g, ' ')}</td>
                      <td className="py-3 px-5 text-right">
                        <button
                          type="button"
                          onClick={() => onSelectSubmission(sub)}
                          className="px-2.5 py-1 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          View PDF
                        </button>
                      </td>
                    </tr>
                  ))}
                  {submissions.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                        No submissions evaluated yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'integrity' && (
        <div className="space-y-4">
          {flaggedSubmissions.length === 0 ? (
            <div className="p-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-center">
              <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto mb-2" />
              <p className="text-sm font-semibold">No submissions pending integrity review</p>
              <p className="text-xs text-slate-500 mt-1">
                High-risk submissions exceeding AI or plagiarism thresholds appear here with evidence.
              </p>
            </div>
          ) : (
            flaggedSubmissions.map((sub) => (
              <div
                key={sub.id}
                className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 text-xs font-semibold mb-1">
                      <ShieldAlert className="w-4 h-4" />
                      <span>Academic Integrity Review · {formatFirestoreDate(sub.createdAt)}</span>
                    </div>
                    <h3 className="font-display text-lg font-bold">
                      {sub.studentName} — {sub.examTitle}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      Provisional Score: {sub.totalMarksObtained}/{sub.totalMarksMax} ({sub.percentage}%) · AI Risk:{' '}
                      {sub.aiRiskScore}/100 ({sub.aiConfidence}) · Plagiarism: {sub.plagiarismScore}%
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectSubmission(sub)}
                    className="px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    View PDF
                  </button>
                </div>

                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-950/50 p-3.5 rounded-lg">
                  {sub.evidenceExplanation}
                </p>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  <button
                    type="button"
                    disabled={actionBusyId === sub.id}
                    onClick={() => void handleApplyIntegrityDecision(sub, 'approve')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Clear Flag &amp; Approve
                  </button>
                  <button
                    type="button"
                    disabled={actionBusyId === sub.id}
                    onClick={() => void handleApplyIntegrityDecision(sub, 'deduct_25')}
                    className="px-3 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50"
                  >
                    Deduct 25% Marks
                  </button>
                  <button
                    type="button"
                    disabled={actionBusyId === sub.id}
                    onClick={() => void handleApplyIntegrityDecision(sub, 'deduct_50')}
                    className="px-3 py-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800 rounded-lg hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50"
                  >
                    Deduct 50% Marks
                  </button>
                  <button
                    type="button"
                    disabled={actionBusyId === sub.id}
                    onClick={() => void handleApplyIntegrityDecision(sub, 'disqualify')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 rounded-lg hover:bg-rose-500 disabled:opacity-50"
                  >
                    <XCircle className="w-3.5 h-3.5" /> Disqualify
                  </button>
                  <button
                    type="button"
                    disabled={actionBusyId === sub.id}
                    onClick={() => void handleRecheckSubmission(sub)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Recheck with AI
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'policies' && (
        <form
          onSubmit={handleSavePolicy}
          className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-5 max-w-4xl"
        >
          <div>
            <h2 className="font-display text-lg font-bold">Intelligent Marking &amp; Integrity Policy</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Applied automatically by the AI examiner on every student paper evaluation.
            </p>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Policy Title</label>
              <input
                type="text"
                required
                value={policyName}
                onChange={(e) => setPolicyName(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Default Flag Penalty Recommendation</label>
              <select
                value={defaultPenalty}
                onChange={(e) => setDefaultPenalty(e.target.value as PenaltyType)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                <option value="review_only">Human Review Only (Recommended)</option>
                <option value="none">No Automatic Penalty</option>
                <option value="deduct_25">Recommend 25% Deduction</option>
                <option value="deduct_50">Recommend 50% Deduction</option>
                <option value="disqualify">Recommend Disqualification After Review</option>
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">
                AI Content Risk Flag Threshold ({aiThreshold}/100)
              </label>
              <input
                type="range"
                min={20}
                max={95}
                value={aiThreshold}
                onChange={(e) => setAiThreshold(Number(e.target.value))}
                className="w-full"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">
                Plagiarism Similarity Flag Threshold ({plagThreshold}%)
              </label>
              <input
                type="range"
                min={15}
                max={95}
                value={plagThreshold}
                onChange={(e) => setPlagThreshold(Number(e.target.value))}
                className="w-full"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium mb-1">Correct Answer Criterion</label>
              <textarea
                rows={2}
                value={correctRule}
                onChange={(e) => setCorrectRule(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Partially Correct Criterion</label>
              <textarea
                rows={2}
                value={partialRule}
                onChange={(e) => setPartialRule(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Incorrect Answer Criterion</label>
              <textarea
                rows={2}
                value={incorrectRule}
                onChange={(e) => setIncorrectRule(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Missing / Irrelevant Answer Criterion</label>
              <textarea
                rows={2}
                value={`${missingRule} ${irrelevantRule}`.trim()}
                onChange={(e) => {
                  setMissingRule(e.target.value);
                  setIrrelevantRule(e.target.value);
                }}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>
          </div>

          {policySavedMsg && (
            <p className="text-xs text-emerald-600 dark:text-emerald-400 font-medium">{policySavedMsg}</p>
          )}

          <button
            type="submit"
            disabled={savingPolicy}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 dark:bg-sky-600 rounded-lg hover:bg-slate-800 dark:hover:bg-sky-500"
          >
            {savingPolicy ? 'Saving Policy…' : 'Save Active Marking Policy'}
          </button>
        </form>
      )}

      {tab === 'directory' && (
        <div className="grid lg:grid-cols-12 gap-6">
          {/* Subjects Management */}
          <div className="lg:col-span-5 p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-5 self-start">
            <h2 className="font-display text-base font-bold">Manage Subjects</h2>
            <form onSubmit={handleAddSubject} className="space-y-3">
              <input
                type="text"
                required
                value={subjName}
                onChange={(e) => setSubjName(e.target.value)}
                placeholder="Subject Name (e.g., Linear Algebra)"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  value={subjCode}
                  onChange={(e) => setSubjCode(e.target.value)}
                  placeholder="Code (MATH-202)"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
                <input
                  type="text"
                  value={subjDept}
                  onChange={(e) => setSubjDept(e.target.value)}
                  placeholder="Department"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-sky-600 rounded-lg hover:bg-slate-800 dark:hover:bg-sky-500"
              >
                Add Subject
              </button>
            </form>
            <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">
              {subjects.map((s) => (
                <div key={s.id} className="py-2.5 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-semibold">{s.name}</p>
                    <p className="text-slate-500">{s.code} · {s.department}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Students & Staff Accounts */}
          <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="font-display text-base font-bold">Students, Teachers &amp; Staff Accounts</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                    <th className="py-3 px-4 font-medium">User</th>
                    <th className="py-3 px-4 font-medium">Class / ID</th>
                    <th className="py-3 px-4 font-medium">Role</th>
                    <th className="py-3 px-4 font-medium">Account</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {users.map((u) => (
                    <tr key={u.uid}>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-slate-900 dark:text-slate-100">{u.displayName}</p>
                        <p className="text-slate-500">{u.email}</p>
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                        {u.className} {u.studentId ? `· ${u.studentId}` : ''}
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={u.role}
                          onChange={(e) => void handleRoleChange(u, e.target.value as UserRole, u.status)}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                        >
                          <option value="student">Student</option>
                          <option value="teacher">Teacher</option>
                          <option value="admin">Super Admin</option>
                        </select>
                      </td>
                      <td className="py-3 px-4">
                        <select
                          value={u.status}
                          onChange={(e) => void handleRoleChange(u, u.role, e.target.value as UserStatus)}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                        >
                          <option value="active">Active</option>
                          <option value="suspended">Suspended</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
