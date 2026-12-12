import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { PDFDocument } from 'pdf-lib';
import firebaseConfigJson from '../firebase-applet-config.json' with { type: 'json' };

export interface FirebaseConfigFile {
  projectId: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
}

export interface AuthenticatedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  idToken: string;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthenticatedUser;
}

interface PdfMetadataSummary {
  pageCount: number;
  title: string;
  author: string;
  creator: string;
  producer: string;
  creationDate: string;
  modificationDate: string;
  embeddedImageCount: number;
  fontCount: number;
  textBlockCount: number;
  bytesPerPage: number;
  automatedGeneratorFlags: string[];
  summaryText: string;
}

interface StoredFileMeta {
  ownerUid: string;
  fileName: string;
  sha256: string;
  storageObjectPath?: string;
  createdAt: string;
}

const MAX_PDF_BYTES = 20 * 1024 * 1024;
const BOOTSTRAP_ADMIN_EMAIL = 'trabap833@gmail.com';
const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

const isServerlessRuntime = Boolean(
  process.env.VERCEL ||
    process.env.VERCEL_ENV ||
    process.env.AWS_LAMBDA_FUNCTION_NAME
);

function resolveStoragePaths(): { uploadsDir: string; examDocsDir: string } {
  const candidates = isServerlessRuntime
    ? [path.resolve(os.tmpdir(), 'verigrade-data')]
    : [path.resolve(process.cwd(), 'data'), path.resolve(os.tmpdir(), 'verigrade-data')];

  for (const baseDir of candidates) {
    try {
      const uploadsDir = path.resolve(baseDir, 'uploads');
      const examDocsDir = path.resolve(baseDir, 'exam-docs');
      fs.mkdirSync(uploadsDir, { recursive: true });
      fs.mkdirSync(examDocsDir, { recursive: true });
      return { uploadsDir, examDocsDir };
    } catch {
      // Try next writable location
    }
  }

  const fallbackBase = path.resolve(os.tmpdir(), 'verigrade-data');
  return {
    uploadsDir: path.resolve(fallbackBase, 'uploads'),
    examDocsDir: path.resolve(fallbackBase, 'exam-docs'),
  };
}

const { uploadsDir: UPLOADS_DIR, examDocsDir: EXAM_DOCS_DIR } = resolveStoragePaths();

const firebaseConfig: FirebaseConfigFile = {
  projectId: firebaseConfigJson?.projectId || process.env.FIREBASE_PROJECT_ID || '',
  firestoreDatabaseId: firebaseConfigJson?.firestoreDatabaseId || '(default)',
  storageBucket: firebaseConfigJson?.storageBucket || '',
};

const adminApp = getApps().length
  ? getApp()
  : initializeApp(firebaseConfig.projectId ? { projectId: firebaseConfig.projectId } : undefined);
const adminAuth = getAuth(adminApp);

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server. Add your Gemini API key in environment variables.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function resolveConfinedPath(baseDir: string, fileName: string): string {
  const resolved = path.resolve(baseDir, fileName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid file path');
  }
  return resolved;
}

function validatePdfBuffer(buffer: Buffer): void {
  if (!buffer || buffer.length < 8) {
    throw new Error('Uploaded file is empty or corrupted.');
  }
  if (buffer.length > MAX_PDF_BYTES) {
    throw new Error('PDF exceeds maximum allowed size of 20 MB.');
  }
  const header = buffer.subarray(0, 5).toString('ascii');
  if (header !== '%PDF-') {
    throw new Error('Invalid file format. Only authentic PDF documents (%PDF-) are accepted.');
  }
}

async function uploadPdfToFirebaseStorage(
  objectPath: string,
  buffer: Buffer,
  idToken: string
): Promise<boolean> {
  if (!firebaseConfig.storageBucket || !idToken) return false;
  try {
    const url = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
      firebaseConfig.storageBucket
    )}/o?uploadType=media&name=${encodeURIComponent(objectPath)}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Firebase ${idToken}`,
        'Content-Type': 'application/pdf',
      },
      body: new Uint8Array(buffer),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

async function downloadPdfFromFirebaseStorage(
  objectPath: string,
  idToken: string
): Promise<Buffer | null> {
  if (!firebaseConfig.storageBucket || !idToken) return null;
  try {
    const url = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(
      firebaseConfig.storageBucket
    )}/o/${encodeURIComponent(objectPath)}?alt=media`;
    const resp = await fetch(url, {
      headers: {
        Authorization: `Firebase ${idToken}`,
      },
    });
    if (!resp.ok) return null;
    const arr = await resp.arrayBuffer();
    return Buffer.from(arr);
  } catch {
    return null;
  }
}

async function extractPdfForensics(buffer: Buffer): Promise<PdfMetadataSummary> {
  const rawStream = buffer.toString('latin1');
  const embeddedImageCount = (rawStream.match(/\/Subtype\s*\/Image/g) || []).length;
  const fontCount = (rawStream.match(/\/Type\s*\/Font/g) || []).length;
  const textBlockCount = (rawStream.match(/\bBT\b/g) || []).length;

  try {
    const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const pageCount = Math.max(1, pdfDoc.getPageCount());
    const bytesPerPage = Math.round(buffer.length / pageCount);
    const title = pdfDoc.getTitle() || 'Unspecified';
    const author = pdfDoc.getAuthor() || 'Unspecified';
    const creator = pdfDoc.getCreator() || 'Unspecified';
    const producer = pdfDoc.getProducer() || 'Unspecified';
    const creationDate = pdfDoc.getCreationDate()?.toISOString() || 'Unspecified';
    const modificationDate = pdfDoc.getModificationDate()?.toISOString() || 'Unspecified';

    const combinedMeta = `${title} ${author} ${creator} ${producer}`.toLowerCase();
    const automatedGeneratorFlags: string[] = [];
    const programmaticKeywords = [
      'pdf-lib',
      'reportlab',
      'fpdf',
      'jspdf',
      'weasyprint',
      'puppeteer',
      'playwright',
      'chromium',
      'headless',
      'python',
      'chatgpt',
      'openai',
      'claude',
      'gemini',
      'canva',
    ];
    for (const kw of programmaticKeywords) {
      if (combinedMeta.includes(kw)) {
        automatedGeneratorFlags.push(`Programmatic/AI PDF tool signature: ${kw}`);
      }
    }
    if (author.toLowerCase().includes('anonymous') || creator.toLowerCase().includes('unspecified')) {
      automatedGeneratorFlags.push('Anonymous/stripped authorship metadata');
    }
    if (bytesPerPage > 500_000 && embeddedImageCount > 0) {
      automatedGeneratorFlags.push(
        `High raster payload (${Math.round(bytesPerPage / 1024)} KB/page with ${embeddedImageCount} embedded image(s))`
      );
    }

    const summaryText = `Pages: ${pageCount} | Size/Page: ${Math.round(
      bytesPerPage / 1024
    )} KB | Fonts: ${fontCount} | Text Blocks: ${textBlockCount} | Embedded Images: ${embeddedImageCount} | Creator: ${creator} | Producer: ${producer} | Author: ${author} | Title: ${title} | Created: ${creationDate}${
      automatedGeneratorFlags.length ? ` | Forensic Flags: ${automatedGeneratorFlags.join('; ')}` : ''
    }`;

    return {
      pageCount,
      title,
      author,
      creator,
      producer,
      creationDate,
      modificationDate,
      embeddedImageCount,
      fontCount,
      textBlockCount,
      bytesPerPage,
      automatedGeneratorFlags,
      summaryText,
    };
  } catch {
    return {
      pageCount: 1,
      title: 'Unreadable Metadata',
      author: 'Unspecified',
      creator: 'Unspecified',
      producer: 'Unspecified',
      creationDate: 'Unspecified',
      modificationDate: 'Unspecified',
      embeddedImageCount,
      fontCount,
      textBlockCount,
      bytesPerPage: buffer.length,
      automatedGeneratorFlags: ['PDF metadata stream obfuscated or flattened'],
      summaryText: `Pages: 1+ | Embedded Images: ${embeddedImageCount} | Text Blocks: ${textBlockCount} | PDF metadata stream was partially obfuscated or flattened.`,
    };
  }
}

async function verifyAuthMiddleware(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Invalid authentication token.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    if (!decoded.uid || !decoded.email_verified) {
      res.status(403).json({ error: 'A verified email account is required.' });
      return;
    }
    req.authUser = {
      uid: decoded.uid,
      email: decoded.email || '',
      emailVerified: Boolean(decoded.email_verified),
      idToken,
    };
    next();
  } catch (err) {
    console.error('Token verification failed:', err);
    res.status(401).json({ error: 'Session expired or invalid token. Please sign in again.' });
  }
}

async function isCallerTeacherOrAdmin(user: AuthenticatedUser): Promise<boolean> {
  if (user.email === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified) {
    return true;
  }
  if (!firebaseConfig.projectId) return false;
  const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents`;

  const checkDoc = async (collection: string): Promise<boolean> => {
    try {
      const resp = await fetch(`${baseUrl}/${collection}/${encodeURIComponent(user.uid)}`, {
        headers: { Authorization: `Bearer ${user.idToken}` },
      });
      return resp.ok;
    } catch {
      return false;
    }
  };

  const [isAdminDoc, isTeacherDoc] = await Promise.all([checkDoc('admins'), checkDoc('teachers')]);
  return isAdminDoc || isTeacherDoc;
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PDF_BYTES },
});

function extractErrorString(err: unknown, depth = 0): string | null {
  if (err === null || err === undefined || depth > 5) return null;
  if (typeof err === 'string') {
    const trimmed = err.trim();
    if (!trimmed || trimmed === '[object Object]') return null;
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        const nested = extractErrorString(parsed, depth + 1);
        if (nested) return nested;
      } catch {
        // Not valid JSON
      }
    }
    return trimmed;
  }
  if (err instanceof Error) {
    const msg = extractErrorString(err.message, depth + 1);
    if (msg) return msg;
    if ('cause' in err) {
      return extractErrorString((err as { cause?: unknown }).cause, depth + 1);
    }
    return null;
  }
  if (typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    for (const key of ['error', 'message', 'detail', 'details', 'statusText', 'reason']) {
      if (key in rec && rec[key] !== undefined) {
        const nested = extractErrorString(rec[key], depth + 1);
        if (nested) return nested;
      }
    }
    return null;
  }
  return String(err);
}

function getRawErrorText(err: unknown): string {
  const parts: string[] = [];
  if (err && typeof err === 'object' && 'status' in err) {
    parts.push(String((err as { status?: unknown }).status));
  }
  if (err instanceof Error && err.message) {
    parts.push(err.message);
  }
  const extracted = extractErrorString(err);
  if (extracted) {
    parts.push(extracted);
  }
  if (parts.length === 0) {
    parts.push(String(err));
  }
  return parts.join(' ').toLowerCase();
}

function formatGeminiError(err: unknown): string {
  const raw = extractErrorString(err) || 'Unable to complete AI paper evaluation. Please try again.';
  const lower = getRawErrorText(err);

  if (
    lower.includes('503') ||
    lower.includes('504') ||
    lower.includes('unavailable') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('overloaded') ||
    lower.includes('high demand') ||
    lower.includes('timed out')
  ) {
    return 'The AI grading service is experiencing temporary high demand. Please tap Retry Analysis in a moment.';
  }
  if (
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('quota exceeded') ||
    lower.includes('exceeded your current quota')
  ) {
    return 'AI rate limit reached momentarily. Please wait a few seconds and retry.';
  }
  if (lower.includes('api_key_invalid') || lower.includes('permission_denied')) {
    return 'Gemini API authentication failed on the server. Please verify the configured GEMINI_API_KEY.';
  }
  if (raw === '[object Object]') {
    return 'Unable to complete AI paper evaluation. Please tap Retry Analysis.';
  }
  return raw;
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = getRawErrorText(err);
  return (
    msg.includes('429') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('500') ||
    msg.includes('unavailable') ||
    msg.includes('deadline_exceeded') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('timed out') ||
    msg.includes('etimedout') ||
    msg.includes('econnreset') ||
    msg.includes('fetch failed')
  );
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out (504 DEADLINE_EXCEEDED).`));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function parseGeminiJson<T>(rawText: string | undefined): T {
  let cleaned = (rawText || '').trim();
  if (!cleaned) {
    throw new Error('Empty JSON response from AI model (503 UNAVAILABLE).');
  }
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as T;
    }
    throw new Error('Invalid JSON response from AI model (503 UNAVAILABLE).');
  }
}

let hydrogenCooldownUntil = 0;

function isDailyQuotaExhausted(err: unknown): boolean {
  const msg = getRawErrorText(err);
  return msg.includes('per day') || msg.includes('generate_content_free_tier_requests') || msg.includes('quota exceeded') || msg.includes('exceeded your current quota');
}

async function callGeminiWithRetry<T>(
  fn: (modelName: string) => Promise<T>,
  primaryModel = 'gemini-4-hydrogen',
  fallbackModel = 'gemini-3.5-flash-lite'
): Promise<T> {
  const skipPrimary = Date.now() < hydrogenCooldownUntil;
  const schedule: Array<{ modelName: string; timeoutMs: number }> = skipPrimary
    ? [
        { modelName: fallbackModel, timeoutMs: 18000 },
        { modelName: fallbackModel, timeoutMs: 18000 },
        { modelName: fallbackModel, timeoutMs: 16000 },
      ]
    : [
        { modelName: primaryModel, timeoutMs: 18000 },
        { modelName: fallbackModel, timeoutMs: 18000 },
        { modelName: fallbackModel, timeoutMs: 16000 },
        { modelName: fallbackModel, timeoutMs: 14000 },
      ];
  let lastError: unknown;
  const startedAt = Date.now();

  for (let i = 0; i < schedule.length; i++) {
    const { modelName, timeoutMs } = schedule[i];
    if (Date.now() - startedAt > 50000) break;
    try {
      return await withTimeout(fn(modelName), timeoutMs, `Model ${modelName}`);
    } catch (err) {
      lastError = err;
      if (modelName === primaryModel && isDailyQuotaExhausted(err)) {
        hydrogenCooldownUntil = Date.now() + 15 * 60 * 1000;
      }
      if (!isTransientGeminiError(err)) {
        throw err;
      }
      const errSummary = (extractErrorString(err) || 'transient error').slice(0, 140);
      console.warn(`Attempt ${i + 1} (${modelName}) transient error:`, errSummary);
      if (i < schedule.length - 1) {
        const delay = 600 + Math.floor(Math.random() * 400);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  throw lastError;
}

interface ParsedPolicyInput {
  correctRule?: string;
  partialRule?: string;
  incorrectRule?: string;
  missingRule?: string;
  irrelevantRule?: string;
  aiFlagThreshold?: number;
  plagiarismFlagThreshold?: number;
}

interface GeminiEvalOutput {
  detectedSubject: string;
  detectedClass: string;
  detectedExamTitle: string;
  detectedTotalMarksMax: number;
  totalQuestionsDetected: number;
  overallFeedback: string;
  aiRiskScore: number;
  plagiarismScore: number;
  aiConfidence: 'low' | 'medium' | 'high';
  imageAuthenticitySummary: string;
  evidenceExplanation: string;
  questionResults: Array<{
    questionNumber: string;
    questionPrompt: string;
    studentAnswerSummary: string;
    maxMarks: number;
    marksObtained: number;
    verdict: 'correct' | 'partial' | 'incorrect' | 'missing' | 'irrelevant';
    feedback: string;
    suggestedCorrection: string;
  }>;
  suspiciousSegments: Array<{
    questionNumber: string;
    excerpt: string;
    reason: string;
    riskLevel: 'low' | 'medium' | 'high';
  }>;
}

async function runGeminiPaperEvaluation(params: {
  studentPdfBuffer: Buffer;
  pdfMetadata: PdfMetadataSummary;
  subjectName?: string;
  className?: string;
  examTitle?: string;
  totalMarksMax?: number;
  passingPercentage: number;
  expectedQuestions?: number;
  rubricNotes: string;
  questionPaperText: string;
  answerKeyText: string;
  questionPaperPdfBuffer?: Buffer | null;
  answerKeyPdfBuffer?: Buffer | null;
  policy: ParsedPolicyInput;
}): Promise<GeminiEvalOutput> {
  const ai = getGeminiClient();

  const parts: Array<{ inlineData: { mimeType: string; data: string } } | { text: string }> = [
    {
      inlineData: {
        mimeType: 'application/pdf',
        data: params.studentPdfBuffer.toString('base64'),
      },
    },
  ];

  if (params.questionPaperPdfBuffer) {
    parts.push({
      inlineData: {
        mimeType: 'application/pdf',
        data: params.questionPaperPdfBuffer.toString('base64'),
      },
    });
  }

  if (params.answerKeyPdfBuffer) {
    parts.push({
      inlineData: {
        mimeType: 'application/pdf',
        data: params.answerKeyPdfBuffer.toString('base64'),
      },
    });
  }

  const hasPresetContext = Boolean(params.subjectName && params.examTitle && params.totalMarksMax);
  const needsVisualOcr = params.pdfMetadata.embeddedImageCount > 0 || params.pdfMetadata.textBlockCount <= 2;

  const promptText = `You are the primary automated academic examiner and forensic academic integrity auditor for VeriGrade AI.
Analyze the uploaded student PDF completely across all ${params.pdfMetadata.pageCount} page(s): extract digital text, perform full visual OCR on every scanned or photographed page, transcribe handwritten prose/equations/calculations accurately, and inspect embedded diagrams/images.
${needsVisualOcr ? 'OCR NOTICE: This PDF contains embedded raster images or scanned/handwritten pages. Read every visual page carefully via OCR and transcribe the student\'s written work before grading.' : ''}
${params.questionPaperPdfBuffer ? 'Note: The second attached PDF is the official Question Paper.' : ''}
${params.answerKeyPdfBuffer ? 'Note: An official Answer Key PDF is also attached.' : ''}

EXAMINATION CONTEXT:
${
  hasPresetContext
    ? `- Subject: ${params.subjectName}
- Class / Level: ${params.className}
- Examination Title: ${params.examTitle}
- Configured Total Maximum Marks: ${params.totalMarksMax}
- Expected Question Count (hint): ${params.expectedQuestions}`
    : `- Auto-detect the Subject, Class/Level, Examination/Document Title, and Total Maximum Marks directly from the PDF content.
- Distinguish carefully between an authentic solved student exam paper (with specific questions, student answers, calculations, or handwritten/personal reasoning) vs. an unprompted informational guide, textbook notes, or ChatGPT-generated study guide.`
}
- Passing Percentage: ${params.passingPercentage}%
- Teacher Rubric Notes: ${params.rubricNotes || 'Standard rigorous academic evaluation.'}
${params.questionPaperText ? `- Question Paper Reference:\n${params.questionPaperText}\n` : ''}
${params.answerKeyText ? `- Official Answer Key / Marking Scheme:\n${params.answerKeyText}\n` : ''}

MARKING POLICY (STRICTLY ENFORCE):
- Correct answer (verdict="correct"): ${params.policy.correctRule || 'Award full marks when answer, reasoning, and working steps are accurate.'}
- Partially correct answer (verdict="partial"): ${params.policy.partialRule || 'Award partial marks proportional to valid steps, formulas, and reasoning.'}
- Incorrect answer (verdict="incorrect"): ${params.policy.incorrectRule || 'Award 0 marks when the formula, reasoning, and conclusion are wrong. Never award marks for an incorrect method; if valid intermediate working steps exist, classify as verdict="partial" instead.'}
- Missing answer (verdict="missing"): ${params.policy.missingRule || 'Award 0 marks.'}
- Unsupported or irrelevant answer (verdict="irrelevant"): ${params.policy.irrelevantRule || 'Award 0 marks.'}
- IMPORTANT GRADING INTEGRITY RULE: Do NOT award 100/100 simply because a PDF contains well-written informational prose or a ChatGPT-generated guide/essay. If the PDF is an informational guide/study sheet without genuine solved exam questions or personal working steps, score strictly (deducting marks for missing exam problem-solving or unsupported/generic sections).

DOCUMENT FORENSICS & PDF METADATA:
${params.pdfMetadata.summaryText}

AI CONTENT & FORENSIC DETECTION CALIBRATION (DO NOT UNDER-SCORE AI CONTENT):
Actively evaluate EVERY linguistic, structural, visual, and metadata indicator for ChatGPT / LLM-generated or automated content:
1. LLM / ChatGPT Writing Fingerprints:
   - Formulaic numbered sections, bolded lead-in bullet lists ("**Principle:** ...", "**Conclusion:** ..."), exhaustive parallel lists, uniform encyclopedic tone, symmetrical bilingual formatting (e.g., side-by-side/paired English & Urdu summaries), generic academic transitions ("Moreover", "Furthermore", "In summary", "Key Takeaways", "Essential Elements"), and textbook-perfect polish with zero personal student voice, abbreviations, scratchwork, or authentic minor errors.
2. PDF Producer & Provenance Forensics:
   - Programmatic PDF producers/libraries (${params.pdfMetadata.producer} / ${params.pdfMetadata.creator}) such as pdf-lib, ReportLab, FPDF, jsPDF, WeasyPrint, Puppeteer, or anonymous/stripped metadata (${params.pdfMetadata.automatedGeneratorFlags.join('; ') || 'none'}) combined with polished prose strongly elevate AI/automated document probability.
3. Embedded Images & Graphics:
   - Check diagrams, illustrations, or rendered page assets for AI generation artifacts, overly smooth synthetic rendering, garbled text inside graphics, or stock/template exports.
4. AI Risk Score Scale (0-100) — calibrate honestly across the full range:
   - 75 to 100 (HIGH RISK): Strong ChatGPT/LLM structural and stylistic patterns (formulaic bold-bullet sections, encyclopedic/uniform prose, robotic transitions, synthetic graphics, OR programmatic PDF generator like pdf-lib/ReportLab with polished AI-style text). Do NOT score ChatGPT-written guides or ChatGPT answers below 70!
   - 50 to 74 (ELEVATED RISK): Clear AI-like uniformity, suspiciously polished boilerplate answers, or programmatic PDF anomalies requiring human review.
   - 25 to 49 (MODERATE / MIXED): Typed structured answers with minor generic/textbook phrasing but plausible human authorship.
   - 0 to 24 (LOW RISK): Clearly authentic human work (handwritten scans, natural student shorthand/crossing-out, personal working steps, imperfect phrasing, realistic human errors).

INSTRUCTIONS:
1. Return detectedSubject, detectedClass, detectedExamTitle, and detectedTotalMarksMax (positive number, e.g. 100).
2. Identify every question/section and evaluate the student's corresponding answer/working steps from the PDF (even if handwritten or scanned).
3. Independently verify every mathematical calculation, unit, and final numeric result step-by-step before assigning verdict="correct". If the formula/method is right but the final arithmetic or conclusion has an error, assign verdict="partial" with proportional step marks.
4. Ensure the sum of question maxMarks equals detectedTotalMarksMax${params.totalMarksMax ? ` (${params.totalMarksMax})` : ''}.
5. Grade strictly and fairly. Provide clear, constructive feedback and exact suggested corrections.
6. Output aiRiskScore (0-100), plagiarismScore (0-100), aiConfidence ('low'|'medium'|'high'), suspiciousSegments (quoting exact ChatGPT/LLM-like excerpts or metadata flags), imageAuthenticitySummary, and a transparent evidenceExplanation. Always note objectively that AI risk indicators support human review rather than acting as sole proof.`;

  parts.push({ text: promptText });

  return callGeminiWithRetry(async (modelName) => {
    const response = await ai.models.generateContent({
      model: modelName,
      contents: { parts },
      config: {
        ...(modelName === 'gemini-4-hydrogen'
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
          : {}),
        systemInstruction:
          'You are an exacting university examiner and forensic AI-detection auditor. Never rubber-stamp AI-generated guides with 100% or low AI risk; score LLM/ChatGPT patterns and programmatic PDF metadata accurately on the 0-100 scale. Output strictly valid JSON matching the schema.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            detectedSubject: { type: Type.STRING },
            detectedClass: { type: Type.STRING },
            detectedExamTitle: { type: Type.STRING },
            detectedTotalMarksMax: { type: Type.NUMBER },
            totalQuestionsDetected: { type: Type.INTEGER },
            overallFeedback: { type: Type.STRING },
            aiRiskScore: {
              type: Type.NUMBER,
              description: 'Integer percentage 0 to 100 (NOT 0.0-1.0). Score ChatGPT/LLM-generated text or guides 75-100.',
            },
            plagiarismScore: {
              type: Type.NUMBER,
              description: 'Integer percentage 0 to 100 (NOT 0.0-1.0).',
            },
            aiConfidence: { type: Type.STRING },
            imageAuthenticitySummary: { type: Type.STRING },
            evidenceExplanation: { type: Type.STRING },
            questionResults: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  questionNumber: { type: Type.STRING },
                  questionPrompt: { type: Type.STRING },
                  studentAnswerSummary: { type: Type.STRING },
                  maxMarks: { type: Type.NUMBER },
                  feedback: { type: Type.STRING },
                  suggestedCorrection: { type: Type.STRING },
                  verdict: { type: Type.STRING },
                  marksObtained: { type: Type.NUMBER },
                },
                required: [
                  'questionNumber',
                  'questionPrompt',
                  'studentAnswerSummary',
                  'maxMarks',
                  'feedback',
                  'suggestedCorrection',
                  'verdict',
                  'marksObtained',
                ],
              },
            },
            suspiciousSegments: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  questionNumber: { type: Type.STRING },
                  excerpt: { type: Type.STRING },
                  reason: { type: Type.STRING },
                  riskLevel: { type: Type.STRING },
                },
                required: ['questionNumber', 'excerpt', 'reason', 'riskLevel'],
              },
            },
          },
          required: [
            'detectedSubject',
            'detectedClass',
            'detectedExamTitle',
            'detectedTotalMarksMax',
            'totalQuestionsDetected',
            'overallFeedback',
            'aiRiskScore',
            'plagiarismScore',
            'aiConfidence',
            'imageAuthenticitySummary',
            'evidenceExplanation',
            'questionResults',
            'suspiciousSegments',
          ],
        },
      },
    });
    const parsed = parseGeminiJson<GeminiEvalOutput>(response.text);
    if (!Array.isArray(parsed.questionResults) || parsed.questionResults.length === 0) {
      throw new Error('Could not extract questions or answers from PDF (503 UNAVAILABLE).');
    }
    return parsed;
  });
}

function normalizeAndApplyPolicy(
  rawEval: GeminiEvalOutput,
  totalMarksMax: number,
  passingPercentage: number,
  policy: ParsedPolicyInput
) {
  const validVerdicts = new Set(['correct', 'partial', 'incorrect', 'missing', 'irrelevant']);
  const validConfidence = new Set(['low', 'medium', 'high']);

  const questionResults = (Array.isArray(rawEval.questionResults) ? rawEval.questionResults : []).slice(0, 100).map((q, idx) => {
    const verdictRaw = String(q.verdict || 'incorrect').toLowerCase();
    const verdict = (validVerdicts.has(verdictRaw) ? verdictRaw : 'partial') as
      | 'correct'
      | 'partial'
      | 'incorrect'
      | 'missing'
      | 'irrelevant';

    const maxMarks = Math.max(0.5, Number(q.maxMarks) || 1);
    let marksObtained = Math.max(0, Math.min(maxMarks, Number(q.marksObtained) || 0));

    if (verdict === 'incorrect' || verdict === 'missing' || verdict === 'irrelevant') {
      marksObtained = 0;
    }
    if (verdict === 'partial' && marksObtained >= maxMarks) {
      marksObtained = Math.max(0, Number((maxMarks * 0.75).toFixed(2)));
    }

    return {
      questionNumber: String(q.questionNumber || `Q${idx + 1}`).slice(0, 32),
      questionPrompt: String(q.questionPrompt || '').slice(0, 600),
      studentAnswerSummary: String(q.studentAnswerSummary || 'No written answer detected').slice(0, 800),
      maxMarks: Number(maxMarks.toFixed(2)),
      marksObtained: Number(marksObtained.toFixed(2)),
      verdict,
      feedback: String(q.feedback || '').slice(0, 800),
      suggestedCorrection: String(q.suggestedCorrection || '').slice(0, 800),
    };
  });

  const rawMaxSum = questionResults.reduce((sum, q) => sum + q.maxMarks, 0);
  if (rawMaxSum > 0 && Math.abs(rawMaxSum - totalMarksMax) > 0.01) {
    const scale = totalMarksMax / rawMaxSum;
    for (const q of questionResults) {
      q.maxMarks = Number((q.maxMarks * scale).toFixed(2));
      q.marksObtained = Number(Math.min(q.maxMarks, q.marksObtained * scale).toFixed(2));
    }
  }

  const totalMarksObtained = Number(
    Math.min(
      totalMarksMax,
      Math.max(
        0,
        questionResults.reduce((sum, q) => sum + q.marksObtained, 0)
      )
    ).toFixed(2)
  );

  const percentage = Number(Math.min(100, Math.max(0, (totalMarksObtained / totalMarksMax) * 100)).toFixed(1));
  const passed = percentage >= passingPercentage;

  const aiRiskScore = Math.round(Math.min(100, Math.max(0, Number(rawEval.aiRiskScore) || 0)));
  const plagiarismScore = Math.round(Math.min(100, Math.max(0, Number(rawEval.plagiarismScore) || 0)));
  const aiConfRaw = String(rawEval.aiConfidence || 'medium').toLowerCase();
  const aiConfidence = (validConfidence.has(aiConfRaw) ? aiConfRaw : 'medium') as 'low' | 'medium' | 'high';

  const aiThreshold = Number(policy.aiFlagThreshold ?? 65);
  const plagThreshold = Number(policy.plagiarismFlagThreshold ?? 55);
  const integrityFlagged = aiRiskScore >= aiThreshold || plagiarismScore >= plagThreshold;

  const status: 'published' | 'flagged_for_review' = integrityFlagged ? 'flagged_for_review' : 'published';

  const suspiciousSegments = (Array.isArray(rawEval.suspiciousSegments) ? rawEval.suspiciousSegments : [])
    .slice(0, 30)
    .map((s) => {
      const rl = String(s.riskLevel || 'medium').toLowerCase();
      return {
        questionNumber: String(s.questionNumber || 'General').slice(0, 32),
        excerpt: String(s.excerpt || '').slice(0, 400),
        reason: String(s.reason || '').slice(0, 400),
        riskLevel: (validConfidence.has(rl) ? rl : 'medium') as 'low' | 'medium' | 'high',
      };
    });

  return {
    totalMarksObtained,
    percentage,
    totalQuestions: Math.min(
      200,
      Math.max(questionResults.length, Math.round(Number(rawEval.totalQuestionsDetected) || questionResults.length))
    ),
    passed,
    status,
    integrityFlagged,
    aiRiskScore,
    plagiarismScore,
    aiConfidence,
    overallFeedback: String(rawEval.overallFeedback || 'Evaluation completed.').slice(0, 4900),
    imageAuthenticitySummary: String(
      rawEval.imageAuthenticitySummary || 'No synthetic image anomalies detected.'
    ).slice(0, 2900),
    evidenceExplanation: String(
      rawEval.evidenceExplanation ||
        'AI content detection provides probabilistic linguistic and metadata indicators only and requires human review before disciplinary conclusions.'
    ).slice(0, 4900),
    questionResults,
    suspiciousSegments,
  };
}

export function createApiApp(): express.Express {
  const app = express();

  const jsonParser = express.json({ limit: '4mb' });
  app.use((req, res, next) => {
    if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });

  app.get('/api/health', (_req, res) => {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    const geminiConfigured = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
    res.json({
      ok: true,
      geminiConfigured,
      firebaseProjectId: firebaseConfig.projectId || null,
      firestoreDatabaseId: firebaseConfig.firestoreDatabaseId || '(default)',
      storageBucket: firebaseConfig.storageBucket || null,
      runtime: isServerlessRuntime ? 'serverless' : 'node',
    });
  });

  // Upload Exam Document (Question Paper or Answer Key PDF) - Teachers/Admins only
  app.post(
    '/api/exam-docs/upload',
    verifyAuthMiddleware,
    upload.single('file'),
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const authUser = req.authUser!;
        const isStaff = await isCallerTeacherOrAdmin(authUser);
        if (!isStaff) {
          res.status(403).json({ error: 'Only teachers or administrators can upload exam reference PDFs.' });
          return;
        }
        if (!req.file) {
          res.status(400).json({ error: 'No PDF file provided.' });
          return;
        }

        validatePdfBuffer(req.file.buffer);
        const fileId = `doc_${crypto.randomUUID().replace(/-/g, '')}`;
        fs.mkdirSync(EXAM_DOCS_DIR, { recursive: true });
        const destPath = resolveConfinedPath(EXAM_DOCS_DIR, `${fileId}.pdf`);
        fs.writeFileSync(destPath, req.file.buffer);

        let extractedText = '';
        try {
          const ai = getGeminiClient();
          const extractResp = await callGeminiWithRetry((modelName) =>
            ai.models.generateContent({
              model: modelName,
              contents: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'application/pdf',
                      data: req.file!.buffer.toString('base64'),
                    },
                  },
                  {
                    text: 'Extract and structure all questions, mark allocations, or answer key points from this exam reference PDF clearly as plain text. Max 15000 characters.',
                  },
                ],
              },
            })
          );
          extractedText = (extractResp.text || '').slice(0, 18000);
        } catch (extractErr) {
          console.warn('Optional PDF text extraction skipped:', extractErr);
        }

        res.json({
          fileId,
          fileName: req.file.originalname,
          sizeBytes: req.file.size,
          extractedText,
        });
      } catch (err) {
        const message = formatGeminiError(err);
        res.status(400).json({ error: message });
      }
    }
  );

  // Student PDF Submission & Automatic AI Checking Pipeline
  app.post(
    '/api/evaluate-paper',
    verifyAuthMiddleware,
    upload.single('file'),
    async (req: AuthenticatedRequest, res: Response) => {
      let pdfPath: string | null = null;
      let metaPath: string | null = null;
      try {
        const authUser = req.authUser!;
        if (!req.file) {
          res.status(400).json({ error: 'Please select a solved examination PDF file to upload.' });
          return;
        }

        validatePdfBuffer(req.file.buffer);
        const pdfMetadata = await extractPdfForensics(req.file.buffer);
        const sha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');

        const submissionId = `sub_${crypto.randomUUID().replace(/-/g, '')}`;
        const pdfFileId = `pdf_${crypto.randomUUID().replace(/-/g, '')}`;
        const storageObjectPath = `submissions/${authUser.uid}/${pdfFileId}.pdf`;

        fs.mkdirSync(UPLOADS_DIR, { recursive: true });
        pdfPath = resolveConfinedPath(UPLOADS_DIR, `${pdfFileId}.pdf`);
        metaPath = resolveConfinedPath(UPLOADS_DIR, `${pdfFileId}.meta.json`);
        fs.writeFileSync(pdfPath, req.file.buffer);

        const uploadedToStorage = await uploadPdfToFirebaseStorage(
          storageObjectPath,
          req.file.buffer,
          authUser.idToken
        );

        const metaObj: StoredFileMeta = {
          ownerUid: authUser.uid,
          fileName: req.file.originalname.slice(0, 200),
          sha256,
          storageObjectPath: uploadedToStorage ? storageObjectPath : undefined,
          createdAt: new Date().toISOString(),
        };
        fs.writeFileSync(metaPath, JSON.stringify(metaObj));

        const providedSubject = String(req.body.subjectName || '').trim().slice(0, 120);
        const providedClass = String(req.body.className || '').trim().slice(0, 100);
        const providedExamTitle = String(req.body.examTitle || '').trim().slice(0, 200);
        const providedTotalMarks = req.body.totalMarksMax
          ? Math.max(1, Math.min(1000, Number(req.body.totalMarksMax)))
          : 0;
        const passingPercentage = Math.max(0, Math.min(100, Number(req.body.passingPercentage) || 40));
        const expectedQuestions = req.body.totalQuestions
          ? Math.max(1, Math.min(200, Number(req.body.totalQuestions)))
          : undefined;
        const rubricNotes = String(req.body.rubricNotes || '').slice(0, 5000);
        const questionPaperText = String(req.body.questionPaperText || '').slice(0, 20000);
        const answerKeyText = String(req.body.answerKeyText || '').slice(0, 20000);
        const questionPaperFileId = String(req.body.questionPaperFileId || '').trim();
        const answerKeyFileId = String(req.body.answerKeyFileId || '').trim();

        let policy: ParsedPolicyInput = {};
        if (req.body.policyJson) {
          try {
            policy = JSON.parse(String(req.body.policyJson)) as ParsedPolicyInput;
          } catch {
            policy = {};
          }
        }

        let questionPaperPdfBuffer: Buffer | null = null;
        if (questionPaperFileId && SAFE_ID_REGEX.test(questionPaperFileId)) {
          const qpPath = resolveConfinedPath(EXAM_DOCS_DIR, `${questionPaperFileId}.pdf`);
          if (fs.existsSync(qpPath)) {
            questionPaperPdfBuffer = fs.readFileSync(qpPath);
          }
        }

        let answerKeyPdfBuffer: Buffer | null = null;
        if (answerKeyFileId && SAFE_ID_REGEX.test(answerKeyFileId)) {
          const akPath = resolveConfinedPath(EXAM_DOCS_DIR, `${answerKeyFileId}.pdf`);
          if (fs.existsSync(akPath)) {
            answerKeyPdfBuffer = fs.readFileSync(akPath);
          }
        }

        const rawEval = await runGeminiPaperEvaluation({
          studentPdfBuffer: req.file.buffer,
          pdfMetadata,
          subjectName: providedSubject || undefined,
          className: providedClass || undefined,
          examTitle: providedExamTitle || undefined,
          totalMarksMax: providedTotalMarks || undefined,
          passingPercentage,
          expectedQuestions,
          rubricNotes,
          questionPaperText,
          answerKeyText,
          questionPaperPdfBuffer,
          answerKeyPdfBuffer,
          policy,
        });

        const resolvedSubject =
          (providedSubject || String(rawEval.detectedSubject || '')).trim().slice(0, 120) || 'General Assessment';
        const resolvedClass =
          (providedClass || String(rawEval.detectedClass || '')).trim().slice(0, 100) || 'Standard';
        const fallbackTitle =
          req.file.originalname.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || 'Examination Paper';
        const resolvedExamTitle =
          (providedExamTitle || String(rawEval.detectedExamTitle || '')).trim().slice(0, 200) || fallbackTitle;
        const sumQuestionMax = (Array.isArray(rawEval.questionResults) ? rawEval.questionResults : []).reduce(
          (sum, q) => sum + (Number(q.maxMarks) || 0),
          0
        );
        const resolvedTotalMarksMax = Math.max(
          1,
          Math.min(1000, providedTotalMarks || Number(rawEval.detectedTotalMarksMax) || sumQuestionMax || 100)
        );

        const normalized = normalizeAndApplyPolicy(rawEval, resolvedTotalMarksMax, passingPercentage, policy);

        res.json({
          submissionId,
          pdfFileId,
          pdfFileName: req.file.originalname.slice(0, 200) || 'submission.pdf',
          pdfSizeBytes: req.file.size,
          pdfPageCount: Math.max(1, Math.min(500, pdfMetadata.pageCount || 1)),
          pdfSha256: sha256,
          subjectName: resolvedSubject,
          className: resolvedClass,
          examTitle: resolvedExamTitle,
          totalMarksMax: resolvedTotalMarksMax,
          pdfMetadataSummary: pdfMetadata.summaryText.slice(0, 1900),
          storageBackedByCloud: uploadedToStorage,
          ...normalized,
        });
      } catch (err) {
        console.error('Evaluation pipeline error:', err);
        try {
          if (pdfPath && fs.existsSync(pdfPath)) fs.unlinkSync(pdfPath);
          if (metaPath && fs.existsSync(metaPath)) fs.unlinkSync(metaPath);
        } catch {
          // ignore cleanup failure
        }
        const message = formatGeminiError(err);
        const statusCode = message.includes('GEMINI_API_KEY') || message.includes('high demand') ? 503 : 500;
        res.status(statusCode).json({ error: message });
      }
    }
  );

  // Recheck stored PDF with updated rubric/policy - Teachers/Admins only
  app.post('/api/recheck-paper', verifyAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const authUser = req.authUser!;
      const isStaff = await isCallerTeacherOrAdmin(authUser);
      if (!isStaff) {
        res.status(403).json({ error: 'Only teachers or administrators can recheck submitted papers.' });
        return;
      }

      const pdfFileId = String(req.body.pdfFileId || '').trim();
      const studentUid = String(req.body.studentUid || '').trim();
      if (!SAFE_ID_REGEX.test(pdfFileId)) {
        res.status(400).json({ error: 'Invalid PDF reference ID.' });
        return;
      }

      let pdfBuffer: Buffer | null = null;
      const pdfPath = resolveConfinedPath(UPLOADS_DIR, `${pdfFileId}.pdf`);
      if (fs.existsSync(pdfPath)) {
        pdfBuffer = fs.readFileSync(pdfPath);
      } else if (studentUid && SAFE_ID_REGEX.test(studentUid)) {
        pdfBuffer = await downloadPdfFromFirebaseStorage(
          `submissions/${studentUid}/${pdfFileId}.pdf`,
          authUser.idToken
        );
      }

      if (!pdfBuffer) {
        res.status(404).json({
          error:
            'Original PDF binary is no longer cached in server temporary storage for rechecking. Ask the student to re-upload the PDF or enable Firebase Storage.',
        });
        return;
      }

      const pdfMetadata = await extractPdfForensics(pdfBuffer);

      const subjectName = String(req.body.subjectName || 'General').slice(0, 120);
      const className = String(req.body.className || 'Standard').slice(0, 100);
      const examTitle = String(req.body.examTitle || 'Examination Paper').slice(0, 200);
      const totalMarksMax = Math.max(1, Math.min(1000, Number(req.body.totalMarksMax) || 100));
      const passingPercentage = Math.max(0, Math.min(100, Number(req.body.passingPercentage) || 40));
      const expectedQuestions = Math.max(1, Math.min(200, Number(req.body.totalQuestions) || 10));
      const rubricNotes = String(req.body.rubricNotes || '').slice(0, 5000);
      const questionPaperText = String(req.body.questionPaperText || '').slice(0, 20000);
      const answerKeyText = String(req.body.answerKeyText || '').slice(0, 20000);
      const policy = (req.body.policy || {}) as ParsedPolicyInput;

      const rawEval = await runGeminiPaperEvaluation({
        studentPdfBuffer: pdfBuffer,
        pdfMetadata,
        subjectName,
        className,
        examTitle,
        totalMarksMax,
        passingPercentage,
        expectedQuestions,
        rubricNotes,
        questionPaperText,
        answerKeyText,
        policy,
      });

      const normalized = normalizeAndApplyPolicy(rawEval, totalMarksMax, passingPercentage, policy);
      res.json({
        pdfMetadataSummary: pdfMetadata.summaryText.slice(0, 1900),
        ...normalized,
      });
    } catch (err) {
      console.error('Recheck error:', err);
      const message = formatGeminiError(err);
      res.status(500).json({ error: message });
    }
  });

  // Authenticated PDF Preview / Download
  app.get('/api/pdfs/:fileId', verifyAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const authUser = req.authUser!;
      const fileId = String(req.params.fileId || '').trim();
      if (!SAFE_ID_REGEX.test(fileId)) {
        res.status(400).json({ error: 'Invalid file identifier.' });
        return;
      }

      const pdfPath = resolveConfinedPath(UPLOADS_DIR, `${fileId}.pdf`);
      const metaPath = resolveConfinedPath(UPLOADS_DIR, `${fileId}.meta.json`);
      if (fs.existsSync(pdfPath) && fs.existsSync(metaPath)) {
        const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as StoredFileMeta;
        if (meta.ownerUid !== authUser.uid) {
          const isStaff = await isCallerTeacherOrAdmin(authUser);
          if (!isStaff) {
            res.status(403).json({ error: 'You are not authorized to view this PDF.' });
            return;
          }
        }

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${meta.fileName.replace(/["\\]/g, '')}"`);
        fs.createReadStream(pdfPath).pipe(res);
        return;
      }

      const ownerUidQuery = String(req.query.ownerUid || '').trim();
      if (ownerUidQuery && SAFE_ID_REGEX.test(ownerUidQuery)) {
        if (ownerUidQuery !== authUser.uid) {
          const isStaff = await isCallerTeacherOrAdmin(authUser);
          if (!isStaff) {
            res.status(403).json({ error: 'You are not authorized to view this PDF.' });
            return;
          }
        }
        const cloudPdf = await downloadPdfFromFirebaseStorage(
          `submissions/${ownerUidQuery}/${fileId}.pdf`,
          authUser.idToken
        );
        if (cloudPdf) {
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Disposition', `inline; filename="${fileId}.pdf"`);
          res.send(cloudPdf);
          return;
        }
      }

      res.status(404).json({
        error:
          'The original PDF binary is no longer cached in temporary server storage. Your question-wise marks, feedback, and authenticity analysis remain saved in Firestore.',
      });
    } catch (err) {
      console.error('PDF fetch error:', err);
      res.status(500).json({ error: 'Unable to retrieve PDF.' });
    }
  });

  // Always return structured JSON 404 for unmatched /api/* routes instead of HTML 404 pages
  app.all('/api/*', (req, res) => {
    res.status(404).json({
      error: `API route not found: ${req.method} ${req.path}.`,
    });
  });

  // Ensure Multer and API middleware errors always return JSON instead of HTML
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('API middleware error:', err);
    if (err instanceof multer.MulterError) {
      const msg =
        err.code === 'LIMIT_FILE_SIZE'
          ? 'PDF file size must not exceed 20 MB.'
          : `Upload error: ${err.message}`;
      res.status(400).json({ error: msg });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Unexpected server error.';
    res.status(500).json({ error: msg });
  });

  return app;
}

export const apiApp = createApiApp();

export function handleApiRequest(
  req: IncomingMessage,
  res: ServerResponse,
  forcedPath?: string
): Promise<void> {
  if (forcedPath) {
    const rawUrl = req.url || '';
    const qIndex = rawUrl.indexOf('?');
    const querySuffix = qIndex >= 0 ? rawUrl.slice(qIndex) : '';
    req.url = `${forcedPath}${querySuffix}`;
  }
  return new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    res.once('finish', finish);
    res.once('close', finish);
    apiApp(req as Request, res as Response, (err?: unknown) => {
      if (err && !res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: formatGeminiError(err) }));
      }
      finish();
    });
  });
}
