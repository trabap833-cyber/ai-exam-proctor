import {
  collection,
  deleteDoc,
  doc,
  enableNetwork,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  collection as liteCollection,
  deleteDoc as liteDeleteDoc,
  doc as liteDoc,
  getDoc as liteGetDoc,
  getDocs as liteGetDocs,
  limit as liteLimit,
  query as liteQuery,
  serverTimestamp as liteServerTimestamp,
  setDoc as liteSetDoc,
  updateDoc as liteUpdateDoc,
  where as liteWhere,
  writeBatch as liteWriteBatch,
} from 'firebase/firestore/lite';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  liteDb,
  OperationType,
  setPreferLiteTransport,
  shouldPreferLiteTransport,
} from './firebase';
import type {
  Examination,
  MarkingPolicy,
  Submission,
  Subject,
  UserProfile,
  UserRole,
  UserStatus,
} from '../types';

export function makeSafeId(prefix: string): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return `${prefix}_${rand}`;
}

function isTransientOfflineError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code?: unknown }).code) : '';
  return code === 'unavailable' || msg.includes('client is offline') || msg.includes('unavailable');
}

async function runFirestoreOp<T>(
  primaryFn: () => Promise<T>,
  liteFn: () => Promise<T>
): Promise<T> {
  if (shouldPreferLiteTransport()) {
    return liteFn();
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await primaryFn();
    } catch (err) {
      if (!isTransientOfflineError(err)) {
        throw err;
      }
      if (attempt === 0) {
        try {
          await enableNetwork(db);
        } catch {
          // ignore
        }
        await new Promise((resolve) => setTimeout(resolve, 400));
      } else {
        // WebChannel stream cannot connect on this network; switch to stateless REST transport.
        setPreferLiteTransport(true);
        return liteFn();
      }
    }
  }

  return liteFn();
}

export async function ensureBootstrapAdminGrant(uid: string, email: string): Promise<void> {
  if (email !== BOOTSTRAP_ADMIN_EMAIL) return;
  try {
    const exists = await runFirestoreOp(
      async () => (await getDoc(doc(db, 'admins', uid))).exists(),
      async () => (await liteGetDoc(liteDoc(liteDb, 'admins', uid))).exists()
    );
    if (!exists) {
      await runFirestoreOp(
        () =>
          setDoc(doc(db, 'admins', uid), {
            uid,
            email,
            grantedBy: uid,
            createdAt: serverTimestamp(),
          }),
        () =>
          liteSetDoc(liteDoc(liteDb, 'admins', uid), {
            uid,
            email,
            grantedBy: uid,
            createdAt: liteServerTimestamp(),
          })
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `admins/${uid}`);
  }
}

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  try {
    return await runFirestoreOp(
      async () => {
        const snap = await getDoc(doc(db, 'users', uid));
        return snap.exists() ? (snap.data() as UserProfile) : null;
      },
      async () => {
        const snap = await liteGetDoc(liteDoc(liteDb, 'users', uid));
        return snap.exists() ? (snap.data() as UserProfile) : null;
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${uid}`);
  }
}

export async function createUserProfile(input: {
  uid: string;
  email: string;
  displayName: string;
  studentId: string;
  className: string;
}): Promise<UserProfile> {
  const isBootstrap = input.email === BOOTSTRAP_ADMIN_EMAIL && auth.currentUser?.emailVerified;
  const role: UserRole = isBootstrap ? 'admin' : 'student';

  if (isBootstrap) {
    await ensureBootstrapAdminGrant(input.uid, input.email);
  }

  const baseProfile = {
    uid: input.uid,
    email: input.email.slice(0, 254),
    displayName: input.displayName.trim().slice(0, 120) || 'Student',
    role,
    studentId: input.studentId.trim().slice(0, 64),
    className: input.className.trim().slice(0, 100) || 'General',
    status: 'active' as UserStatus,
  };

  try {
    await runFirestoreOp(
      () =>
        setDoc(doc(db, 'users', input.uid), {
          ...baseProfile,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      () =>
        liteSetDoc(liteDoc(liteDb, 'users', input.uid), {
          ...baseProfile,
          createdAt: liteServerTimestamp(),
          updatedAt: liteServerTimestamp(),
        })
    );
    return {
      ...baseProfile,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${input.uid}`);
  }
}

export async function updateOwnProfile(
  uid: string,
  updates: { displayName: string; studentId: string; className: string }
): Promise<void> {
  const fields = {
    displayName: updates.displayName.trim().slice(0, 120),
    studentId: updates.studentId.trim().slice(0, 64),
    className: updates.className.trim().slice(0, 100),
  };
  try {
    await runFirestoreOp(
      () =>
        updateDoc(doc(db, 'users', uid), {
          ...fields,
          updatedAt: serverTimestamp(),
        }),
      () =>
        liteUpdateDoc(liteDoc(liteDb, 'users', uid), {
          ...fields,
          updatedAt: liteServerTimestamp(),
        })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function listUsers(): Promise<UserProfile[]> {
  try {
    return await runFirestoreOp(
      async () => {
        const snap = await getDocs(query(collection(db, 'users'), limit(150)));
        return snap.docs.map((d) => d.data() as UserProfile);
      },
      async () => {
        const snap = await liteGetDocs(liteQuery(liteCollection(liteDb, 'users'), liteLimit(150)));
        return snap.docs.map((d) => d.data() as UserProfile);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export async function adminUpdateUserRoleAndStatus(
  targetUser: UserProfile,
  newRole: UserRole,
  newStatus: UserStatus,
  adminUid: string
): Promise<void> {
  try {
    await runFirestoreOp(
      async () => {
        const batch = writeBatch(db);
        batch.update(doc(db, 'users', targetUser.uid), {
          role: newRole,
          status: newStatus,
          updatedAt: serverTimestamp(),
        });

        if (newRole === 'admin') {
          batch.set(doc(db, 'admins', targetUser.uid), {
            uid: targetUser.uid,
            email: targetUser.email,
            grantedBy: adminUid,
            createdAt: serverTimestamp(),
          });
          batch.delete(doc(db, 'teachers', targetUser.uid));
        } else if (newRole === 'teacher') {
          batch.set(doc(db, 'teachers', targetUser.uid), {
            uid: targetUser.uid,
            email: targetUser.email,
            grantedBy: adminUid,
            createdAt: serverTimestamp(),
          });
          if (targetUser.email !== BOOTSTRAP_ADMIN_EMAIL) {
            batch.delete(doc(db, 'admins', targetUser.uid));
          }
        } else {
          batch.delete(doc(db, 'teachers', targetUser.uid));
          if (targetUser.email !== BOOTSTRAP_ADMIN_EMAIL) {
            batch.delete(doc(db, 'admins', targetUser.uid));
          }
        }

        await batch.commit();
      },
      async () => {
        const batch = liteWriteBatch(liteDb);
        batch.update(liteDoc(liteDb, 'users', targetUser.uid), {
          role: newRole,
          status: newStatus,
          updatedAt: liteServerTimestamp(),
        });

        if (newRole === 'admin') {
          batch.set(liteDoc(liteDb, 'admins', targetUser.uid), {
            uid: targetUser.uid,
            email: targetUser.email,
            grantedBy: adminUid,
            createdAt: liteServerTimestamp(),
          });
          batch.delete(liteDoc(liteDb, 'teachers', targetUser.uid));
        } else if (newRole === 'teacher') {
          batch.set(liteDoc(liteDb, 'teachers', targetUser.uid), {
            uid: targetUser.uid,
            email: targetUser.email,
            grantedBy: adminUid,
            createdAt: liteServerTimestamp(),
          });
          if (targetUser.email !== BOOTSTRAP_ADMIN_EMAIL) {
            batch.delete(liteDoc(liteDb, 'admins', targetUser.uid));
          }
        } else {
          batch.delete(liteDoc(liteDb, 'teachers', targetUser.uid));
          if (targetUser.email !== BOOTSTRAP_ADMIN_EMAIL) {
            batch.delete(liteDoc(liteDb, 'admins', targetUser.uid));
          }
        }

        await batch.commit();
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${targetUser.uid}`);
  }
}

export async function listSubjects(): Promise<Subject[]> {
  try {
    return await runFirestoreOp(
      async () => {
        const snap = await getDocs(query(collection(db, 'subjects'), where('isActive', '==', true), limit(100)));
        return snap.docs.map((d) => d.data() as Subject);
      },
      async () => {
        const snap = await liteGetDocs(liteQuery(liteCollection(liteDb, 'subjects'), liteWhere('isActive', '==', true), liteLimit(100)));
        return snap.docs.map((d) => d.data() as Subject);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'subjects');
  }
}

export async function saveSubject(subject: Omit<Subject, 'createdAt' | 'updatedAt'>, isNew: boolean): Promise<void> {
  const cleanFields = {
    name: subject.name.trim().slice(0, 120),
    code: subject.code.trim().slice(0, 32),
    department: subject.department.trim().slice(0, 120),
    isActive: subject.isActive,
  };
  try {
    if (isNew) {
      await runFirestoreOp(
        () =>
          setDoc(doc(db, 'subjects', subject.id), {
            id: subject.id,
            ...cleanFields,
            createdBy: subject.createdBy,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        () =>
          liteSetDoc(liteDoc(liteDb, 'subjects', subject.id), {
            id: subject.id,
            ...cleanFields,
            createdBy: subject.createdBy,
            createdAt: liteServerTimestamp(),
            updatedAt: liteServerTimestamp(),
          })
      );
    } else {
      await runFirestoreOp(
        () =>
          updateDoc(doc(db, 'subjects', subject.id), {
            ...cleanFields,
            updatedAt: serverTimestamp(),
          }),
        () =>
          liteUpdateDoc(liteDoc(liteDb, 'subjects', subject.id), {
            ...cleanFields,
            updatedAt: liteServerTimestamp(),
          })
      );
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `subjects/${subject.id}`);
  }
}

export async function listPolicies(): Promise<MarkingPolicy[]> {
  try {
    return await runFirestoreOp(
      async () => {
        const snap = await getDocs(query(collection(db, 'policies'), where('isActive', '==', true), limit(50)));
        return snap.docs.map((d) => d.data() as MarkingPolicy);
      },
      async () => {
        const snap = await liteGetDocs(liteQuery(liteCollection(liteDb, 'policies'), liteWhere('isActive', '==', true), liteLimit(50)));
        return snap.docs.map((d) => d.data() as MarkingPolicy);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'policies');
  }
}

export async function savePolicy(policy: Omit<MarkingPolicy, 'createdAt' | 'updatedAt'>, isNew: boolean): Promise<void> {
  const cleanFields = {
    name: policy.name.trim().slice(0, 140),
    correctRule: policy.correctRule.slice(0, 1000),
    partialRule: policy.partialRule.slice(0, 1000),
    incorrectRule: policy.incorrectRule.slice(0, 1000),
    missingRule: policy.missingRule.slice(0, 1000),
    irrelevantRule: policy.irrelevantRule.slice(0, 1000),
    aiFlagThreshold: policy.aiFlagThreshold,
    plagiarismFlagThreshold: policy.plagiarismFlagThreshold,
    defaultPenalty: policy.defaultPenalty,
    autoPublishPassing: policy.autoPublishPassing,
    isActive: policy.isActive,
    updatedBy: policy.updatedBy,
  };
  try {
    if (isNew) {
      await runFirestoreOp(
        () =>
          setDoc(doc(db, 'policies', policy.id), {
            ...policy,
            ...cleanFields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        () =>
          liteSetDoc(liteDoc(liteDb, 'policies', policy.id), {
            ...policy,
            ...cleanFields,
            createdAt: liteServerTimestamp(),
            updatedAt: liteServerTimestamp(),
          })
      );
    } else {
      await runFirestoreOp(
        () =>
          updateDoc(doc(db, 'policies', policy.id), {
            ...cleanFields,
            updatedAt: serverTimestamp(),
          }),
        () =>
          liteUpdateDoc(liteDoc(liteDb, 'policies', policy.id), {
            ...cleanFields,
            updatedAt: liteServerTimestamp(),
          })
      );
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `policies/${policy.id}`);
  }
}

export async function listExams(): Promise<Examination[]> {
  try {
    return await runFirestoreOp(
      async () => {
        const snap = await getDocs(query(collection(db, 'exams'), where('isActive', '==', true), limit(100)));
        return snap.docs.map((d) => d.data() as Examination);
      },
      async () => {
        const snap = await liteGetDocs(liteQuery(liteCollection(liteDb, 'exams'), liteWhere('isActive', '==', true), liteLimit(100)));
        return snap.docs.map((d) => d.data() as Examination);
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'exams');
  }
}

export async function saveExam(exam: Omit<Examination, 'createdAt' | 'updatedAt'>, isNew: boolean): Promise<void> {
  const cleanFields = {
    title: exam.title.trim().slice(0, 200),
    subjectId: exam.subjectId,
    subjectName: exam.subjectName.trim().slice(0, 120),
    className: exam.className.trim().slice(0, 100),
    totalMarks: exam.totalMarks,
    passingPercentage: exam.passingPercentage,
    totalQuestions: exam.totalQuestions,
    policyId: exam.policyId,
    rubricNotes: exam.rubricNotes.slice(0, 5000),
    questionPaperText: exam.questionPaperText.slice(0, 20000),
    answerKeyText: exam.answerKeyText.slice(0, 20000),
    questionPaperFileId: exam.questionPaperFileId,
    answerKeyFileId: exam.answerKeyFileId,
    isActive: exam.isActive,
  };
  try {
    if (isNew) {
      await runFirestoreOp(
        () =>
          setDoc(doc(db, 'exams', exam.id), {
            ...exam,
            ...cleanFields,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }),
        () =>
          liteSetDoc(liteDoc(liteDb, 'exams', exam.id), {
            ...exam,
            ...cleanFields,
            createdAt: liteServerTimestamp(),
            updatedAt: liteServerTimestamp(),
          })
      );
    } else {
      await runFirestoreOp(
        () =>
          updateDoc(doc(db, 'exams', exam.id), {
            ...cleanFields,
            updatedAt: serverTimestamp(),
          }),
        () =>
          liteUpdateDoc(liteDoc(liteDb, 'exams', exam.id), {
            ...cleanFields,
            updatedAt: liteServerTimestamp(),
          })
      );
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `exams/${exam.id}`);
  }
}

export async function deleteExam(examId: string): Promise<void> {
  try {
    await runFirestoreOp(
      () => deleteDoc(doc(db, 'exams', examId)),
      () => liteDeleteDoc(liteDoc(liteDb, 'exams', examId))
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `exams/${examId}`);
  }
}

export async function listStudentSubmissions(studentUid: string): Promise<Submission[]> {
  try {
    return await runFirestoreOp(
      async () => {
        const snap = await getDocs(query(collection(db, 'submissions'), where('studentUid', '==', studentUid), limit(100)));
        return snap.docs.map((d) => d.data() as Submission).sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      },
      async () => {
        const snap = await liteGetDocs(liteQuery(liteCollection(liteDb, 'submissions'), liteWhere('studentUid', '==', studentUid), liteLimit(100)));
        return snap.docs.map((d) => d.data() as Submission).sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'submissions');
  }
}

export async function listAllSubmissions(): Promise<Submission[]> {
  try {
    return await runFirestoreOp(
      async () => {
        const snap = await getDocs(query(collection(db, 'submissions'), limit(200)));
        return snap.docs.map((d) => d.data() as Submission).sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      },
      async () => {
        const snap = await liteGetDocs(liteQuery(liteCollection(liteDb, 'submissions'), liteLimit(200)));
        return snap.docs.map((d) => d.data() as Submission).sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'submissions');
  }
}

export async function createSubmissionRecord(
  sub: Omit<Submission, 'createdAt' | 'updatedAt'>
): Promise<void> {
  const cleanPayload = {
    ...sub,
    studentName: sub.studentName.slice(0, 120),
    studentIdCode: sub.studentIdCode.slice(0, 64),
    examTitle: sub.examTitle.slice(0, 200),
    subjectName: sub.subjectName.slice(0, 120),
    className: sub.className.slice(0, 100),
    overallFeedback: sub.overallFeedback.slice(0, 5000),
    imageAuthenticitySummary: sub.imageAuthenticitySummary.slice(0, 3000),
    pdfMetadataSummary: sub.pdfMetadataSummary.slice(0, 2000),
    evidenceExplanation: sub.evidenceExplanation.slice(0, 5000),
    questionResults: sub.questionResults.slice(0, 100),
    suspiciousSegments: sub.suspiciousSegments.slice(0, 30),
    reviewerNotes: '',
    reviewedBy: '',
    penaltyApplied: 'none',
  };
  try {
    await runFirestoreOp(
      () =>
        setDoc(doc(db, 'submissions', sub.id), {
          ...cleanPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }),
      () =>
        liteSetDoc(liteDoc(liteDb, 'submissions', sub.id), {
          ...cleanPayload,
          createdAt: liteServerTimestamp(),
          updatedAt: liteServerTimestamp(),
        })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `submissions/${sub.id}`);
  }
}

export async function updateSubmissionEvaluation(
  submissionId: string,
  updates: {
    totalMarksObtained: number;
    percentage: number;
    totalQuestions: number;
    passed: boolean;
    status: Submission['status'];
    integrityFlagged: boolean;
    aiRiskScore: number;
    plagiarismScore: number;
    aiConfidence: Submission['aiConfidence'];
    overallFeedback: string;
    imageAuthenticitySummary: string;
    evidenceExplanation: string;
    questionResults: Submission['questionResults'];
    suspiciousSegments: Submission['suspiciousSegments'];
    reviewerNotes: string;
    reviewedBy: string;
    penaltyApplied: string;
  }
): Promise<void> {
  const cleanUpdates = {
    ...updates,
    overallFeedback: updates.overallFeedback.slice(0, 5000),
    imageAuthenticitySummary: updates.imageAuthenticitySummary.slice(0, 3000),
    evidenceExplanation: updates.evidenceExplanation.slice(0, 5000),
    questionResults: updates.questionResults.slice(0, 100),
    suspiciousSegments: updates.suspiciousSegments.slice(0, 30),
    reviewerNotes: updates.reviewerNotes.slice(0, 2000),
    reviewedBy: updates.reviewedBy.slice(0, 128),
    penaltyApplied: updates.penaltyApplied.slice(0, 64),
  };
  try {
    await runFirestoreOp(
      () =>
        updateDoc(doc(db, 'submissions', submissionId), {
          ...cleanUpdates,
          updatedAt: serverTimestamp(),
        }),
      () =>
        liteUpdateDoc(liteDoc(liteDb, 'submissions', submissionId), {
          ...cleanUpdates,
          updatedAt: liteServerTimestamp(),
        })
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `submissions/${submissionId}`);
  }
}

export async function initializeStarterAcademicCatalog(adminUid: string): Promise<void> {
  const defaultPolicyId = 'pol_standard_integrity';
  const defaultPolicyData = {
    id: defaultPolicyId,
    name: 'Standard Academic Integrity & Step-Marking Policy',
    correctRule: 'Award full marks when final answer, working steps, and reasoning are accurate.',
    partialRule: 'Award partial marks proportionally for valid formulas, derivations, and working steps.',
    incorrectRule: 'Award zero marks for incorrect conclusions; never award full marks for an incorrect answer.',
    missingRule: 'Award zero marks when an answer is left blank or missing.',
    irrelevantRule: 'Award zero marks for off-topic or unsupported filler responses.',
    aiFlagThreshold: 65,
    plagiarismFlagThreshold: 55,
    defaultPenalty: 'review_only',
    autoPublishPassing: true,
    isActive: true,
    updatedBy: adminUid,
  };

  const subjects = [
    { id: 'subj_math_101', name: 'Mathematics & Calculus', code: 'MATH-301', department: 'Mathematics' },
    { id: 'subj_phys_101', name: 'Applied Physics', code: 'PHYS-204', department: 'Physics' },
    { id: 'subj_cs_101', name: 'Computer Science & Algorithms', code: 'CS-310', department: 'Computer Science' },
  ];

  const exams = [
    {
      id: 'exam_calc_midterm',
      title: 'Midterm Calculus & Mechanics Assessment',
      subjectId: 'subj_math_101',
      subjectName: 'Mathematics & Calculus',
      className: 'Grade 12 - STEM',
      totalMarks: 100,
      passingPercentage: 40,
      totalQuestions: 5,
      policyId: defaultPolicyId,
      rubricNotes: 'Award step marks for valid differentiation and integration setup even if final arithmetic has minor slips.',
      questionPaperText: 'Q1 (20): Derivative f(x)=3x^4-5x^2+7x-9 at x=2. Q2 (20): Integral 0..2 of (3x^2+4x)dx. Q3 (20): Newton Second Law F=ma for 5kg at 3.2m/s^2. Q4 (20): Solve 2x^2-5x+2=0. Q5 (20): Enzyme denaturation above 45C in photosynthesis.',
      answerKeyText: 'Q1: f\'(x)=12x^3-10x+7, f\'(2)=83. Q2: [x^3+2x^2]_0^2 = 16. Q3: F=16 N. Q4: x=2 or x=1/2. Q5: RuBisCO and photosynthetic enzymes denature above 45C.',
      questionPaperFileId: '',
      answerKeyFileId: '',
      isActive: true,
      createdBy: adminUid,
    },
    {
      id: 'exam_cs_algorithms',
      title: 'Data Structures & Asymptotic Complexity Exam',
      subjectId: 'subj_cs_101',
      subjectName: 'Computer Science & Algorithms',
      className: 'Undergraduate Year 2',
      totalMarks: 100,
      passingPercentage: 50,
      totalQuestions: 5,
      policyId: defaultPolicyId,
      rubricNotes: 'Verify time and space complexity proofs and dry-run trace steps.',
      questionPaperText: '',
      answerKeyText: '',
      questionPaperFileId: '',
      answerKeyFileId: '',
      isActive: true,
      createdBy: adminUid,
    },
  ];

  try {
    await runFirestoreOp(
      async () => {
        const batch = writeBatch(db);
        batch.set(doc(db, 'policies', defaultPolicyId), {
          ...defaultPolicyData,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        for (const s of subjects) {
          batch.set(doc(db, 'subjects', s.id), {
            ...s,
            isActive: true,
            createdBy: adminUid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        for (const ex of exams) {
          batch.set(doc(db, 'exams', ex.id), {
            ...ex,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      },
      async () => {
        const batch = liteWriteBatch(liteDb);
        batch.set(liteDoc(liteDb, 'policies', defaultPolicyId), {
          ...defaultPolicyData,
          createdAt: liteServerTimestamp(),
          updatedAt: liteServerTimestamp(),
        });
        for (const s of subjects) {
          batch.set(liteDoc(liteDb, 'subjects', s.id), {
            ...s,
            isActive: true,
            createdBy: adminUid,
            createdAt: liteServerTimestamp(),
            updatedAt: liteServerTimestamp(),
          });
        }
        for (const ex of exams) {
          batch.set(liteDoc(liteDb, 'exams', ex.id), {
            ...ex,
            createdAt: liteServerTimestamp(),
            updatedAt: liteServerTimestamp(),
          });
        }
        await batch.commit();
      }
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'starter_catalog');
  }
}

export function getMillis(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis: () => number }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts && typeof (ts as { seconds: unknown }).seconds === 'number') {
    return (ts as { seconds: number }).seconds * 1000;
  }
  if (ts instanceof Date) return ts.getTime();
  return 0;
}

export function formatFirestoreDate(ts: unknown): string {
  const ms = getMillis(ts);
  if (!ms) return 'Just now';
  return new Date(ms).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
