import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { toHumanReadableError } from '../lib/errorUtils';
import { auth } from '../lib/firebase';
import {
  deleteExam,
  formatFirestoreDate,
  makeSafeId,
  saveExam,
  updateSubmissionEvaluation,
} from '../lib/firestoreService';
import type {
  Examination,
  MarkingPolicy,
  QuestionEvaluation,
  Submission,
  Subject,
  UserProfile,
} from '../types';

interface TeacherPortalProps {
  profile: UserProfile;
  subjects: Subject[];
  exams: Examination[];
  policies: MarkingPolicy[];
  submissions: Submission[];
  onRefreshData: () => Promise<void>;
  onSelectSubmission: (sub: Submission) => void;
}

export const TeacherPortal: React.FC<TeacherPortalProps> = ({
  profile,
  subjects,
  exams,
  policies,
  submissions,
  onRefreshData,
  onSelectSubmission,
}) => {
  const [activeTab, setActiveTab] = useState<'exams' | 'review'>('exams');

  // Exam builder state
  const [editingExamId, setEditingExamId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [subjectId, setSubjectId] = useState(subjects[0]?.id || '');
  const [className, setClassName] = useState('Grade 12 - STEM');
  const [totalMarks, setTotalMarks] = useState(100);
  const [passingPercentage, setPassingPercentage] = useState(40);
  const [totalQuestions, setTotalQuestions] = useState(5);
  const [policyId, setPolicyId] = useState(policies[0]?.id || '');
  const [rubricNotes, setRubricNotes] = useState('');
  const [questionPaperText, setQuestionPaperText] = useState('');
  const [answerKeyText, setAnswerKeyText] = useState('');
  const [questionPaperFileId, setQuestionPaperFileId] = useState('');
  const [answerKeyFileId, setAnswerKeyFileId] = useState('');
  const [savingExam, setSavingExam] = useState(false);
  const [examMessage, setExamMessage] = useState<string | null>(null);

  // Submission review & manual grade edit state
  const [reviewExamFilter, setReviewExamFilter] = useState<string>('all');
  const [editingSub, setEditingSub] = useState<Submission | null>(null);
  const [editedQuestions, setEditedQuestions] = useState<QuestionEvaluation[]>([]);
  const [reviewerNotes, setReviewerNotes] = useState('');
  const [savingReview, setSavingReview] = useState(false);
  const [recheckingId, setRecheckingId] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const resetExamForm = () => {
    setEditingExamId(null);
    setTitle('');
    setSubjectId(subjects[0]?.id || '');
    setClassName('Grade 12 - STEM');
    setTotalMarks(100);
    setPassingPercentage(40);
    setTotalQuestions(5);
    setPolicyId(policies[0]?.id || '');
    setRubricNotes('');
    setQuestionPaperText('');
    setAnswerKeyText('');
    setQuestionPaperFileId('');
    setAnswerKeyFileId('');
  };

  const loadExamForEdit = (ex: Examination) => {
    setEditingExamId(ex.id);
    setTitle(ex.title);
    setSubjectId(ex.subjectId);
    setClassName(ex.className);
    setTotalMarks(ex.totalMarks);
    setPassingPercentage(ex.passingPercentage);
    setTotalQuestions(ex.totalQuestions);
    setPolicyId(ex.policyId);
    setRubricNotes(ex.rubricNotes);
    setQuestionPaperText(ex.questionPaperText);
    setAnswerKeyText(ex.answerKeyText);
    setQuestionPaperFileId(ex.questionPaperFileId);
    setAnswerKeyFileId(ex.answerKeyFileId);
    setExamMessage(null);
  };

  const handleSaveExam = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingExam(true);
    setExamMessage(null);
    try {
      const subj = subjects.find((s) => s.id === subjectId);
      const isNew = !editingExamId;
      const id = editingExamId || makeSafeId('exam');
      await saveExam(
        {
          id,
          title,
          subjectId: subjectId || 'general',
          subjectName: subj?.name || 'General Subject',
          className,
          totalMarks,
          passingPercentage,
          totalQuestions,
          policyId: policyId || policies[0]?.id || 'pol_standard_integrity',
          rubricNotes,
          questionPaperText,
          answerKeyText,
          questionPaperFileId,
          answerKeyFileId,
          isActive: true,
          createdBy: profile.uid,
        },
        isNew
      );
      await onRefreshData();
      resetExamForm();
      setExamMessage(isNew ? 'Examination created and ready for student submissions.' : 'Examination updated.');
    } catch (err) {
      setExamMessage(toHumanReadableError(err, 'Unable to save examination.'));
    } finally {
      setSavingExam(false);
    }
  };

  const handleDeleteExam = async (examId: string) => {
    setExamMessage(null);
    try {
      await deleteExam(examId);
      await onRefreshData();
    } catch (err) {
      setExamMessage(toHumanReadableError(err, 'Unable to delete examination.'));
    }
  };

  const openManualReview = (sub: Submission) => {
    setEditingSub(sub);
    setEditedQuestions(sub.questionResults.map((q) => ({ ...q })));
    setReviewerNotes(sub.reviewerNotes || '');
  };

  const handleSaveManualReview = async () => {
    if (!editingSub) return;
    setSavingReview(true);
    try {
      const totalObtained = Number(
        Math.min(
          editingSub.totalMarksMax,
          Math.max(
            0,
            editedQuestions.reduce((sum, q) => sum + Number(q.marksObtained || 0), 0)
          )
        ).toFixed(2)
      );
      const percentage = Number(((totalObtained / editingSub.totalMarksMax) * 100).toFixed(1));
      const exam = exams.find((ex) => ex.id === editingSub.examId);
      const passingPct = exam?.passingPercentage ?? 40;

      await updateSubmissionEvaluation(editingSub.id, {
        totalMarksObtained: totalObtained,
        percentage,
        totalQuestions: editingSub.totalQuestions,
        passed: percentage >= passingPct,
        status: 'approved',
        integrityFlagged: false,
        aiRiskScore: editingSub.aiRiskScore,
        plagiarismScore: editingSub.plagiarismScore,
        aiConfidence: editingSub.aiConfidence,
        overallFeedback: editingSub.overallFeedback,
        imageAuthenticitySummary: editingSub.imageAuthenticitySummary,
        evidenceExplanation: editingSub.evidenceExplanation,
        questionResults: editedQuestions,
        suspiciousSegments: editingSub.suspiciousSegments,
        reviewerNotes,
        reviewedBy: profile.uid,
        penaltyApplied: editingSub.penaltyApplied || 'none',
      });
      await onRefreshData();
      setEditingSub(null);
    } catch (err) {
      setReviewError(toHumanReadableError(err, 'Unable to save mark adjustments.'));
      setEditingSub(null);
    } finally {
      setSavingReview(false);
    }
  };

  const handleRecheckWithAi = async (sub: Submission) => {
    setRecheckingId(sub.id);
    setReviewError(null);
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
        reviewerNotes: `AI recheck executed by ${profile.displayName}.`,
        reviewedBy: profile.uid,
        penaltyApplied: 'none',
      });
      await onRefreshData();
    } catch (err) {
      setReviewError(toHumanReadableError(err, 'AI recheck failed. Please try again.'));
    } finally {
      setRecheckingId(null);
    }
  };

  const filteredSubs = useMemo(() => {
    if (reviewExamFilter === 'all') return submissions;
    return submissions.filter((s) => s.examId === reviewExamFilter);
  }, [submissions, reviewExamFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">
            Faculty Examiner Workspace · {profile.displayName}
          </p>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-slate-100">
            Examinations, Rubrics &amp; Script Review
          </h1>
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('exams')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'exams'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Examinations ({exams.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('review')}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              activeTab === 'review'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Review Submissions ({submissions.length})
          </button>
        </div>
      </div>

      {activeTab === 'exams' && (
        <div className="grid lg:grid-cols-12 gap-6">
          {/* Exam Form */}
          <form
            onSubmit={handleSaveExam}
            className="lg:col-span-7 p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                {editingExamId ? 'Edit Examination' : 'Create Examination & Rubric'}
              </h2>
              {editingExamId && (
                <button
                  type="button"
                  onClick={resetExamForm}
                  className="text-xs text-sky-600 dark:text-sky-400 hover:underline"
                >
                  New Exam
                </button>
              )}
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Examination Title
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Organic Chemistry Final"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Subject
                </label>
                <select
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                >
                  {subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                  {subjects.length === 0 && <option value="general">General Subject</option>}
                </select>
              </div>
            </div>

            <div className="grid sm:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Class / Cohort
                </label>
                <input
                  type="text"
                  required
                  value={className}
                  onChange={(e) => setClassName(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Total Marks
                </label>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  required
                  value={totalMarks}
                  onChange={(e) => setTotalMarks(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Passing %
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  required
                  value={passingPercentage}
                  onChange={(e) => setPassingPercentage(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Questions
                </label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  required
                  value={totalQuestions}
                  onChange={(e) => setTotalQuestions(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Marking Policy
              </label>
              <select
                value={policyId}
                onChange={(e) => setPolicyId(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              >
                {policies.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Question Paper Reference (Optional)
                </label>
                <textarea
                  rows={3}
                  value={questionPaperText}
                  onChange={(e) => setQuestionPaperText(e.target.value)}
                  placeholder="Optional question prompts and mark weights…"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Answer Key Reference (Optional)
                </label>
                <textarea
                  rows={3}
                  value={answerKeyText}
                  onChange={(e) => setAnswerKeyText(e.target.value)}
                  placeholder="Official solutions or marking scheme points…"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Rubric Instructions for AI Examiner
              </label>
              <textarea
                rows={2}
                value={rubricNotes}
                onChange={(e) => setRubricNotes(e.target.value)}
                placeholder="e.g., Award 50% method marks if formula is correct; penalize missing units by 1 mark."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
              />
            </div>

            {examMessage && (
              <p className="text-xs text-sky-700 dark:text-sky-300">{examMessage}</p>
            )}

            <button
              type="submit"
              disabled={savingExam}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 dark:bg-sky-600 rounded-lg hover:bg-slate-800 dark:hover:bg-sky-500 transition-colors"
            >
              <Plus className="w-4 h-4" />
              {savingExam ? 'Saving…' : editingExamId ? 'Update Examination' : 'Publish Examination'}
            </button>
          </form>

          {/* Existing Exams List */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800 self-start">
            <div className="px-5 py-4">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-slate-100">
                Active Examinations
              </h3>
            </div>
            {exams.length === 0 ? (
              <div className="p-6 text-xs text-slate-500 dark:text-slate-400">
                No examinations configured yet. Create one using the form.
              </div>
            ) : (
              exams.map((ex) => (
                <div key={ex.id} className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {ex.title}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      {ex.subjectName} · {ex.className} · {ex.totalMarks} marks · {ex.totalQuestions} Qs
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => loadExamForEdit(ex)}
                      className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-100 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Edit exam"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteExam(ex.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                      title="Delete exam"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {activeTab === 'review' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
              AI-Graded Student Submissions
            </h2>
            <select
              value={reviewExamFilter}
              onChange={(e) => setReviewExamFilter(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            >
              <option value="all">All Examinations</option>
              {exams.map((ex) => (
                <option key={ex.id} value={ex.id}>
                  {ex.title}
                </option>
              ))}
            </select>
          </div>

          {reviewError && (
            <div className="mx-5 mt-4 p-3.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 flex items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-300">
              <span className="inline-flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {reviewError}
              </span>
              <button
                type="button"
                onClick={() => setReviewError(null)}
                className="font-semibold underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                  <th className="py-3 px-5 font-medium">Student</th>
                  <th className="py-3 px-4 font-medium">Examination</th>
                  <th className="py-3 px-4 font-medium text-right">Marks</th>
                  <th className="py-3 px-4 font-medium text-right">AI Risk</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-5 font-medium text-right">Teacher Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
                {filteredSubs.map((sub) => (
                  <tr key={sub.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-5">
                      <p className="font-medium text-slate-900 dark:text-slate-100">{sub.studentName}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {sub.studentIdCode} · {formatFirestoreDate(sub.createdAt)}
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="text-slate-900 dark:text-slate-100 font-medium">{sub.examTitle}</p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{sub.subjectName}</p>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      {sub.totalMarksObtained} / {sub.totalMarksMax} ({sub.percentage}%)
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-xs">
                      {sub.aiRiskScore}/100
                    </td>
                    <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                      {sub.status === 'flagged_for_review' ? (
                        <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium">
                          <ShieldAlert className="w-3.5 h-3.5" /> Flagged
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" /> {sub.status.replace(/_/g, ' ')}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap space-x-2">
                      <button
                        type="button"
                        onClick={() => onSelectSubmission(sub)}
                        className="px-2.5 py-1 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        View PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => openManualReview(sub)}
                        className="px-2.5 py-1 text-xs font-medium text-sky-700 dark:text-sky-300 border border-sky-200 dark:border-sky-800 rounded-md hover:bg-sky-50 dark:hover:bg-sky-950/40"
                      >
                        Adjust Marks
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRecheckWithAi(sub)}
                        disabled={recheckingId === sub.id}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3 h-3 ${recheckingId === sub.id ? 'animate-spin' : ''}`} />
                        Recheck
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredSubs.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-xs text-slate-500">
                      No submissions found for this filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Manual Mark Correction Modal */}
      {editingSub && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                  Adjust Question Marks — {editingSub.studentName}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {editingSub.examTitle} · Max {editingSub.totalMarksMax} marks
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingSub(null)}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-100"
              >
                Cancel
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {editedQuestions.map((q, idx) => (
                <div key={idx} className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2.5">
                  <div className="flex items-center justify-between gap-4">
                    <span className="font-mono text-sm font-semibold">{q.questionNumber}</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        step="0.5"
                        min={0}
                        max={q.maxMarks}
                        value={q.marksObtained}
                        onChange={(e) => {
                          const val = Math.max(0, Math.min(q.maxMarks, Number(e.target.value) || 0));
                          setEditedQuestions((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, marksObtained: val } : item))
                          );
                        }}
                        className="w-20 px-2.5 py-1 text-sm font-mono tabular-nums rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-right"
                      />
                      <span className="text-xs font-mono text-slate-500">/ {q.maxMarks}</span>
                    </div>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{q.questionPrompt}</p>
                  <input
                    type="text"
                    value={q.feedback}
                    onChange={(e) => {
                      const val = e.target.value;
                      setEditedQuestions((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, feedback: val } : item))
                      );
                    }}
                    className="w-full px-3 py-1.5 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                  />
                </div>
              ))}

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Teacher Approval / Adjustment Notes
                </label>
                <textarea
                  rows={2}
                  value={reviewerNotes}
                  onChange={(e) => setReviewerNotes(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50 dark:bg-slate-950/60">
              <span className="text-sm font-mono font-bold tabular-nums">
                Updated Total:{' '}
                {editedQuestions.reduce((s, q) => s + Number(q.marksObtained || 0), 0).toFixed(2)} /{' '}
                {editingSub.totalMarksMax}
              </span>
              <button
                type="button"
                disabled={savingReview}
                onClick={() => void handleSaveManualReview()}
                className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-sky-600 rounded-lg hover:bg-slate-800 dark:hover:bg-sky-500"
              >
                {savingReview ? 'Saving…' : 'Approve & Save Final Marks'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
