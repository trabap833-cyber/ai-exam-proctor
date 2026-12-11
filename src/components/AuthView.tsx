import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { CheckCircle2, FileCheck2, ShieldAlert, Sparkles } from 'lucide-react';
import { toHumanReadableError } from '../lib/errorUtils';
import { auth, googleProvider } from '../lib/firebase';

interface AuthViewProps {
  darkMode: boolean;
  onToggleTheme: () => void;
}

export const AuthView: React.FC<AuthViewProps> = ({ darkMode, onToggleTheme }) => {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  const handleGoogleSignIn = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setErrorMsg(toHumanReadableError(err, 'Unable to sign in with Google.'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Top Bar Contract: 3 zones */}
      <header className="w-full border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-slate-950/90 backdrop-blur-sm">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
            VeriGrade AI
          </span>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
            <a href="#capabilities" className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Automated Grading
            </a>
            <a href="#integrity" className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Integrity Audit
            </a>
            <a href="#roles" className="hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0">
              Portals
            </a>
          </nav>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onToggleTheme}
              className="px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              {darkMode ? 'Light Mode' : 'Dark Mode'}
            </button>
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-sky-600 rounded-lg hover:bg-slate-800 dark:hover:bg-sky-500 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {loading ? 'Signing in...' : 'Sign In'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Hero */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-12 lg:py-16 grid lg:grid-cols-12 gap-10 items-stretch">
        <div className="lg:col-span-6 flex flex-col justify-center">
          <p className="text-xs font-medium text-sky-700 dark:text-sky-400 mb-3">
            Automated Academic Examination &amp; Integrity Platform
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-slate-50 text-balance leading-[1.12] mb-5">
            Grade every solved PDF with question-level precision.
          </h1>
          <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl mb-8">
            Students submit typed or handwritten examination PDFs. Our AI examiner reads every page, awards step-by-step partial marks against your marking policy, audits content authenticity, and publishes verified results automatically.
          </p>

          <div className="flex flex-wrap items-center gap-4 mb-8">
            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="inline-flex items-center justify-center gap-3 px-6 py-3 text-sm font-semibold text-white bg-slate-900 dark:bg-sky-600 rounded-lg hover:bg-slate-800 dark:hover:bg-sky-500 transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {loading ? 'Connecting to Google...' : 'Continue with Google Account'}
            </button>
          </div>

          {errorMsg && (
            <div className="mb-6 p-3.5 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 text-sm text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          <div id="capabilities" className="grid sm:grid-cols-3 gap-6 pt-6 border-t border-slate-200 dark:border-slate-800">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
                <FileCheck2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span>Handwriting OCR</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Reads digital and scanned handwritten answer sheets directly.
              </p>
            </div>
            <div id="integrity">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
                <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>Authenticity Audit</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Flags high-risk AI phrasing, plagiarism, and metadata anomalies for review.
              </p>
            </div>
            <div id="roles">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Instant Publishing</span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Applies marking policy automatically with downloadable PDF scorecards.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 flex">
          <div className="w-full rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 relative min-h-[340px]">
            {!heroImgFailed ? (
              <img
                src="/src/assets/images/hero_exam_assessment_1796894680383.jpg"
                alt="University examination booklets and handwritten calculus worksheets on an academic stone desk"
                referrerPolicy="no-referrer"
                onError={() => setHeroImgFailed(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-10 bg-gradient-to-br from-slate-100 to-slate-200 dark:from-slate-900 dark:to-slate-800">
                <Sparkles className="w-10 h-10 text-sky-600 dark:text-sky-400 mb-3" />
                <p className="font-display text-lg font-semibold text-slate-800 dark:text-slate-200">
                  VeriGrade AI Examination Suite
                </p>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 p-6 bg-gradient-to-t from-slate-950/85 via-slate-950/45 to-transparent text-white">
              <p className="text-xs font-medium text-slate-200 mb-1">
                Primary Automated Examiner · Question-Wise Rubrics · PDF Scorecards
              </p>
              <p className="text-sm font-medium text-white">
                Built for Students, Faculty Examiners, and Academic Integrity Administrators.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
