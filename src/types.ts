export type UserRole = 'student' | 'teacher' | 'admin';

export type UserStatus = 'active' | 'suspended';

export type PenaltyType = 'none' | 'review_only' | 'deduct_25' | 'deduct_50' | 'disqualify';

export type SubmissionStatus =
  | 'published'
  | 'flagged_for_review'
  | 'approved'
  | 'penalty_applied'
  | 'disqualified';

export type QuestionVerdict = 'correct' | 'partial' | 'incorrect' | 'missing' | 'irrelevant';

export type ConfidenceLevel = 'low' | 'medium' | 'high';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  studentId: string;
  className: string;
  status: UserStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Subject {
  id: string;
  name: string;
  code: string;
  department: string;
  isActive: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MarkingPolicy {
  id: string;
  name: string;
  correctRule: string;
  partialRule: string;
  incorrectRule: string;
  missingRule: string;
  irrelevantRule: string;
  aiFlagThreshold: number;
  plagiarismFlagThreshold: number;
  defaultPenalty: PenaltyType;
  autoPublishPassing: boolean;
  isActive: boolean;
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Examination {
  id: string;
  title: string;
  subjectId: string;
  subjectName: string;
  className: string;
  totalMarks: number;
  passingPercentage: number;
  totalQuestions: number;
  policyId: string;
  rubricNotes: string;
  questionPaperText: string;
  answerKeyText: string;
  questionPaperFileId: string;
  answerKeyFileId: string;
  isActive: boolean;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QuestionEvaluation {
  questionNumber: string;
  questionPrompt: string;
  studentAnswerSummary: string;
  maxMarks: number;
  marksObtained: number;
  verdict: QuestionVerdict;
  feedback: string;
  suggestedCorrection: string;
}

export interface SuspiciousSegment {
  questionNumber: string;
  excerpt: string;
  reason: string;
  riskLevel: ConfidenceLevel;
}

export interface Submission {
  id: string;
  studentUid: string;
  studentName: string;
  studentIdCode: string;
  examId: string;
  examTitle: string;
  subjectName: string;
  className: string;
  pdfFileId: string;
  pdfFileName: string;
  pdfSizeBytes: number;
  pdfPageCount: number;
  pdfSha256: string;
  totalMarksMax: number;
  totalMarksObtained: number;
  percentage: number;
  totalQuestions: number;
  passed: boolean;
  status: SubmissionStatus;
  integrityFlagged: boolean;
  aiRiskScore: number;
  plagiarismScore: number;
  aiConfidence: ConfidenceLevel;
  overallFeedback: string;
  imageAuthenticitySummary: string;
  pdfMetadataSummary: string;
  evidenceExplanation: string;
  questionResults: QuestionEvaluation[];
  suspiciousSegments: SuspiciousSegment[];
  reviewerNotes: string;
  reviewedBy: string;
  penaltyApplied: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EvaluationResponsePayload {
  submissionId: string;
  pdfFileId: string;
  pdfFileName: string;
  pdfSizeBytes: number;
  pdfPageCount: number;
  pdfSha256: string;
  subjectName: string;
  className: string;
  examTitle: string;
  totalMarksMax: number;
  totalMarksObtained: number;
  percentage: number;
  totalQuestions: number;
  passed: boolean;
  status: SubmissionStatus;
  integrityFlagged: boolean;
  aiRiskScore: number;
  plagiarismScore: number;
  aiConfidence: ConfidenceLevel;
  overallFeedback: string;
  imageAuthenticitySummary: string;
  pdfMetadataSummary: string;
  evidenceExplanation: string;
  questionResults: QuestionEvaluation[];
  suspiciousSegments: SuspiciousSegment[];
}
