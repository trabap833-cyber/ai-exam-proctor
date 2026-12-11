import { jsPDF } from 'jspdf';
import type { Submission } from '../types';

export function downloadResultReportPdf(submission: Submission): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 44;
  const maxWidth = pageWidth - margin * 2;
  let y = 48;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 48) {
      doc.addPage();
      y = 48;
    }
  };

  // Header
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 84, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('VeriGrade AI — Official Examination Report', margin, 36);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Submission ID: ${submission.id}  |  Generated: ${new Date().toLocaleDateString()}`, margin, 58);

  y = 108;
  doc.setTextColor(15, 23, 42);

  // Student & Exam Metadata Box
  doc.setDrawColor(226, 232, 240);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, y, maxWidth, 92, 6, 6, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(`Student: ${submission.studentName} (${submission.studentIdCode || 'N/A'})`, margin + 14, y + 22);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Examination: ${submission.examTitle}`, margin + 14, y + 40);
  doc.text(`Subject: ${submission.subjectName}   |   Class: ${submission.className}`, margin + 14, y + 58);
  doc.text(`Total Questions: ${submission.totalQuestions}   |   PDF Pages: ${submission.pdfPageCount}`, margin + 14, y + 76);

  // Score Summary on right
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(
    `${submission.totalMarksObtained} / ${submission.totalMarksMax}`,
    pageWidth - margin - 14,
    y + 34,
    { align: 'right' }
  );
  doc.setFontSize(11);
  doc.text(`${submission.percentage}% (${submission.passed ? 'PASS' : 'FAIL'})`, pageWidth - margin - 14, y + 54, {
    align: 'right',
  });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.text(`Status: ${submission.status.replace(/_/g, ' ').toUpperCase()}`, pageWidth - margin - 14, y + 74, {
    align: 'right',
  });

  y += 114;

  // Overall Feedback
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Examiner Summary & Overall Feedback', margin, y);
  y += 16;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const feedbackLines = doc.splitTextToSize(submission.overallFeedback || 'Evaluation completed.', maxWidth) as string[];
  ensureSpace(feedbackLines.length * 14 + 20);
  doc.text(feedbackLines, margin, y);
  y += feedbackLines.length * 14 + 18;

  // Integrity Summary
  ensureSpace(95);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Academic Integrity & AI Content Analysis', margin, y);
  y += 16;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(
    `AI Content Risk Score: ${submission.aiRiskScore}/100 (${submission.aiConfidence.toUpperCase()} confidence)   |   Plagiarism Similarity: ${submission.plagiarismScore}%`,
    margin,
    y
  );
  y += 16;
  const evidenceLines = doc.splitTextToSize(
    `Evidence: ${submission.evidenceExplanation} Image & Media Check: ${submission.imageAuthenticitySummary}`,
    maxWidth
  ) as string[];
  ensureSpace(evidenceLines.length * 14 + 20);
  doc.text(evidenceLines, margin, y);
  y += evidenceLines.length * 14 + 20;

  // Question-wise Breakdown
  ensureSpace(40);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.text('Question-wise Marking Breakdown', margin, y);
  y += 18;

  for (const q of submission.questionResults) {
    const promptLines = doc.splitTextToSize(`Prompt: ${q.questionPrompt}`, maxWidth - 20) as string[];
    const answerLines = doc.splitTextToSize(`Student Answer: ${q.studentAnswerSummary}`, maxWidth - 20) as string[];
    const qFeedbackLines = doc.splitTextToSize(`Feedback: ${q.feedback}`, maxWidth - 20) as string[];
    const corrLines = q.suggestedCorrection
      ? (doc.splitTextToSize(`Suggested Correction: ${q.suggestedCorrection}`, maxWidth - 20) as string[])
      : [];

    const blockHeight =
      32 + (promptLines.length + answerLines.length + qFeedbackLines.length + corrLines.length) * 13 + 16;
    ensureSpace(blockHeight);

    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(margin, y, maxWidth, blockHeight, 4, 4, 'D');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(`${q.questionNumber} — ${q.verdict.toUpperCase()}`, margin + 10, y + 18);
    doc.text(`${q.marksObtained} / ${q.maxMarks} marks`, pageWidth - margin - 10, y + 18, { align: 'right' });

    let qy = y + 34;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.text(promptLines, margin + 10, qy);
    qy += promptLines.length * 13;
    doc.text(answerLines, margin + 10, qy);
    qy += answerLines.length * 13;
    doc.text(qFeedbackLines, margin + 10, qy);
    qy += qFeedbackLines.length * 13;
    if (corrLines.length > 0) {
      doc.setTextColor(180, 83, 9);
      doc.text(corrLines, margin + 10, qy);
      doc.setTextColor(15, 23, 42);
    }

    y += blockHeight + 12;
  }

  doc.save(`${submission.subjectName.replace(/\s+/g, '_')}_${submission.studentName.replace(/\s+/g, '_')}_Report.pdf`);
}

export function generateSampleExamPdfFile(params: {
  studentName: string;
  studentId: string;
  subjectName: string;
  examTitle: string;
}): File {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const margin = 48;
  const maxWidth = 500;
  let y = 54;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.text(`${params.subjectName} — ${params.examTitle}`, margin, y);
  y += 22;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.text(`Student: ${params.studentName}   |   ID: ${params.studentId || 'STU-2026-104'}`, margin, y);
  y += 18;
  doc.line(margin, y, margin + maxWidth, y);
  y += 26;

  const qa = [
    {
      q: 'Q1 (20 Marks): Find the derivative of f(x) = 3x^4 - 5x^2 + 7x - 9 and evaluate f\'(2).',
      a: 'Using the power rule: f\'(x) = 12x^3 - 10x + 7. At x = 2: f\'(2) = 12(8) - 10(2) + 7 = 96 - 20 + 7 = 83.',
    },
    {
      q: 'Q2 (20 Marks): Evaluate the definite integral from 0 to 2 of (3x^2 + 4x) dx.',
      a: 'Antiderivative is F(x) = x^3 + 2x^2. Evaluating from 0 to 2: F(2) - F(0) = (8 + 8) - 0 = 16.',
    },
    {
      q: 'Q3 (20 Marks): State Newton\'s Second Law of Motion and calculate the net force on a 5 kg mass accelerating at 3.2 m/s^2.',
      a: 'Newton\'s Second Law states that the rate of change of momentum is directly proportional to the applied force (F = m * a). With m = 5 kg and a = 3.2 m/s^2, F = 5 * 3.2 = 16 N.',
    },
    {
      q: 'Q4 (20 Marks): Solve the quadratic equation 2x^2 - 5x + 2 = 0.',
      a: 'Using the quadratic formula: x = (5 +/- sqrt(25 - 16)) / 4 = (5 +/- 3) / 4. Wait: I wrote x = 2 and x = 1 (minor arithmetic slip on (5-3)/4, which should be 1/2).',
    },
    {
      q: 'Q5 (20 Marks): Explain why photosynthesis slows down significantly at temperatures above 45 degrees Celsius.',
      a: 'Left blank due to time constraint.',
    },
  ];

  for (const item of qa) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    const qLines = doc.splitTextToSize(item.q, maxWidth) as string[];
    doc.text(qLines, margin, y);
    y += qLines.length * 15 + 6;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10.5);
    const aLines = doc.splitTextToSize(`Answer: ${item.a}`, maxWidth) as string[];
    doc.text(aLines, margin + 12, y);
    y += aLines.length * 15 + 20;
  }

  const blob = doc.output('blob');
  return new File([blob], `${params.subjectName.replace(/\s+/g, '_')}_Solved_Paper.pdf`, {
    type: 'application/pdf',
  });
}
