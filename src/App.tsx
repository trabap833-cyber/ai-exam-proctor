import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  AlertTriangle,
  BookOpen,
  GraduationCap,
  LogOut,
  Menu,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
  X,
} from 'lucide-react';
import { AdminPortal } from './components/AdminPortal';
import { AuthView } from './components/AuthView';
import { ResultReportModal } from './components/ResultReportModal';
import { StudentPortal } from './components/StudentPortal';
import { TeacherPortal } from './components/TeacherPortal';
import { auth, BOOTSTRAP_ADMIN_EMAIL } from './lib/firebase';
import {
  createUserProfile,
  ensureBootstrapAdminGrant,
  getUserProfile,
  initializeStarterAcademicCatalog,
  listAllSubmissions,
  listExams,
  listPolicies,
  listStudentSubmissions,
  listSubjects,
  listUsers,
} from './lib/firestoreService';
import type {
  Examination,
  MarkingPolicy,
  Submission,
  Subject,
  UserProfile,
} from './types';

type PortalView = 'student' | 'teacher' | 'admin';

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'An unexpected application error occurred.' };
  }

  override render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-4 text-center">
            <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
            <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
              Connection or Application Error
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-300 break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-sky-600 rounded-lg hover:bg-slate-800 dark:hover:bg-sky-500"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Reload Application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function AppContent() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem('verigrade_theme') === 'dark';
  });

  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [needsRegistration, setNeedsRegistration] = useState(false);

  // Registration form for new non-bootstrap users
  const [regName, setRegName] = useState('');
  const [regStudentId, setRegStudentId] = useState('');
  const [regClass, setRegClass] = useState('Grade 12 - STEM');
  const [registering, setRegistering] = useState(false);

  // Workspace state
  const [activePortal, setActivePortal] = useState<PortalView>('student');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [exams, setExams] = useState<Examination[]>([]);
  const [policies, setPolicies] = useState<MarkingPolicy[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [selectedSubmission, setSelectedSubmission] = useState<Submission | null>(null);
  const [loadingData, setLoadingData] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('verigrade_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  const loadWorkspaceData = useCallback(async (userProf: UserProfile) => {
    setLoadingData(true);
    try {
      const [subjList, examList, policyList] = await Promise.all([
        listSubjects(),
        listExams(),
        listPolicies(),
      ]);

      setSubjects(subjList);
      setExams(examList);
      setPolicies(policyList);

      if (userProf.role === 'admin' || userProf.role === 'teacher') {
        const [allSubs, allUsers] = await Promise.all([listAllSubmissions(), listUsers()]);
        setSubmissions(allSubs);
        setUsers(allUsers);
      } else {
        const ownSubs = await listStudentSubmissions(userProf.uid);
        setSubmissions(ownSubs);
      }
    } finally {
      setLoadingData(false);
    }
  }, []);

  const loadUserAndWorkspace = useCallback(
    async (user: User) => {
      setLoadingProfile(true);
      setProfileError(null);
      try {
        if (user.email === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified) {
          await ensureBootstrapAdminGrant(user.uid, user.email);
        }

        let existing = await getUserProfile(user.uid);

        if (!existing && user.email === BOOTSTRAP_ADMIN_EMAIL && user.emailVerified) {
          existing = await createUserProfile({
            uid: user.uid,
            email: user.email,
            displayName: user.displayName || 'Administrator',
            studentId: 'ADMIN-001',
            className: 'Administration',
          });
          // Seed starter academic subjects, policy & exams on first admin sign-in
          const existingSubjs = await listSubjects();
          if (existingSubjs.length === 0) {
            await initializeStarterAcademicCatalog(user.uid);
          }
        }

        if (existing) {
          setProfile(existing);
          setNeedsRegistration(false);
          if (existing.role === 'admin') setActivePortal('admin');
          else if (existing.role === 'teacher') setActivePortal('teacher');
          else setActivePortal('student');
          await loadWorkspaceData(existing);
        } else {
          setRegName(user.displayName || '');
          setNeedsRegistration(true);
        }
      } catch (err) {
        const raw = err instanceof Error ? err.message : 'Unable to reach database.';
        if (raw.toLowerCase().includes('client is offline') || raw.toLowerCase().includes('unavailable')) {
          setProfileError(
            'Unable to connect to Cloud Firestore right now. Please check your internet connection and tap Retry Connection.'
          );
        } else {
          setProfileError('Unable to load your academic profile. Please try reconnecting or signing in again.');
        }
      } finally {
        setLoadingProfile(false);
      }
    },
    [loadWorkspaceData]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);

      if (!user) {
        setProfile(null);
        setProfileError(null);
        setNeedsRegistration(false);
        setSubmissions([]);
        return;
      }

      void loadUserAndWorkspace(user);
    });

    return unsubscribe;
  }, [loadUserAndWorkspace]);

  const handleCompleteRegistration = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !firebaseUser.email) return;
    setRegistering(true);
    setProfileError(null);
    try {
      const created = await createUserProfile({
        uid: firebaseUser.uid,
        email: firebaseUser.email,
        displayName: regName || firebaseUser.displayName || 'Student',
        studentId: regStudentId || `STU-${firebaseUser.uid.slice(0, 6).toUpperCase()}`,
        className: regClass || 'Grade 12',
      });
      setProfile(created);
      setNeedsRegistration(false);
      setActivePortal('student');
      await loadWorkspaceData(created);
    } catch {
      setProfileError('Unable to complete registration right now. Check your connection and try again.');
    } finally {
      setRegistering(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  if (!authReady || loadingProfile) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-300 text-sm">
        Initializing VeriGrade AI…
      </div>
    );
  }

  if (!firebaseUser) {
    return <AuthView darkMode={darkMode} onToggleTheme={() => setDarkMode((d) => !d)} />;
  }

  if (profileError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-4">
          <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
          <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
            Database Connection Interrupted
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">{profileError}</p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="px-4 py-2 text-xs font-medium border border-slate-200 dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Sign Out
            </button>
            <button
              type="button"
              onClick={() => void loadUserAndWorkspace(firebaseUser)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-sky-600 rounded-lg hover:bg-slate-800 dark:hover:bg-sky-500"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Connection
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (needsRegistration) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <form
          onSubmit={handleCompleteRegistration}
          className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-5"
        >
          <div>
            <p className="text-xs font-medium text-sky-600 dark:text-sky-400 mb-1">
              Student Registration
            </p>
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
              Complete Your Academic Profile
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Signed in as {firebaseUser.email}
            </p>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Full Name</label>
            <input
              type="text"
              required
              value={regName}
              onChange={(e) => setRegName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Student ID Number</label>
            <input
              type="text"
              required
              value={regStudentId}
              onChange={(e) => setRegStudentId(e.target.value)}
              placeholder="e.g., STU-2026-104"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Class / Cohort</label>
            <input
              type="text"
              required
              value={regClass}
              onChange={(e) => setRegClass(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
            />
          </div>
          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-slate-200"
            >
              Sign Out
            </button>
            <button
              type="submit"
              disabled={registering}
              className="px-5 py-2.5 text-sm font-semibold text-white bg-slate-900 dark:bg-sky-600 rounded-lg hover:bg-slate-800 dark:hover:bg-sky-500"
            >
              {registering ? 'Saving…' : 'Enter Student Portal'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  if (!profile) return null;

  if (profile.status === 'suspended') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
        <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-4">
          <h1 className="font-display text-lg font-bold text-rose-600 dark:text-rose-400">
            Account Suspended
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Your academic account is currently suspended. Contact an administrator for assistance.
          </p>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="px-4 py-2 text-xs font-semibold border border-slate-200 dark:border-slate-700 rounded-lg"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  const canAccessTeacher = profile.role === 'teacher' || profile.role === 'admin';
  const canAccessAdmin = profile.role === 'admin';

  const navItems: Array<{ id: PortalView; label: string; icon: React.ReactNode; visible: boolean }> = [
    {
      id: 'student',
      label: 'Student Portal',
      icon: <GraduationCap className="w-4 h-4" />,
      visible: true,
    },
    {
      id: 'teacher',
      label: 'Teacher Panel',
      icon: <BookOpen className="w-4 h-4" />,
      visible: canAccessTeacher,
    },
    {
      id: 'admin',
      label: 'Admin Panel',
      icon: <ShieldCheck className="w-4 h-4" />,
      visible: canAccessAdmin,
    },
  ];

  const portalLabel =
    activePortal === 'admin'
      ? 'Admin Panel'
      : activePortal === 'teacher'
      ? 'Teacher Panel'
      : 'Student Portal';

  const studentScopedSubmissions =
    profile.role === 'student'
      ? submissions
      : submissions.filter((s) => s.studentUid === profile.uid);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="px-6 py-5 border-b border-slate-200 dark:border-slate-800">
          <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap">
            VeriGrade AI
          </span>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {navItems
            .filter((item) => item.visible)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePortal(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  activePortal === item.id
                    ? 'bg-slate-900 text-white dark:bg-sky-600 dark:text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-1">
          <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
            {profile.displayName}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {profile.role.toUpperCase()} · {profile.email}
          </p>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col z-10">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <span className="font-display text-lg font-bold">VeriGrade AI</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-4 space-y-1">
              {navItems
                .filter((item) => item.visible)
                .map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActivePortal(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg whitespace-nowrap ${
                      activePortal === item.id
                        ? 'bg-slate-900 text-white dark:bg-sky-600'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                ))}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract */}
        <header className="sticky top-0 z-30 bg-white/90 dark:bg-slate-950/90 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800 px-6 py-3.5 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 dark:text-slate-300"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400 truncate">
              <span className="font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                VeriGrade AI
              </span>
              <span>/</span>
              <span className="whitespace-nowrap">{portalLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label="Toggle theme"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-800 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{darkMode ? 'Light' : 'Dark'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 dark:border-slate-800 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 max-w-7xl w-full mx-auto px-6 py-8">
          {loadingData && submissions.length === 0 && exams.length === 0 ? (
            <div className="py-20 text-center text-sm text-slate-500">
              Loading examination workspace…
            </div>
          ) : (
            <>
              {activePortal === 'student' && (
                <StudentPortal
                  profile={profile}
                  policies={policies}
                  submissions={studentScopedSubmissions}
                  onRefreshData={() => loadWorkspaceData(profile)}
                  onSelectSubmission={setSelectedSubmission}
                  onProfileUpdated={setProfile}
                />
              )}

              {activePortal === 'teacher' && canAccessTeacher && (
                <TeacherPortal
                  profile={profile}
                  subjects={subjects}
                  exams={exams}
                  policies={policies}
                  submissions={submissions}
                  onRefreshData={() => loadWorkspaceData(profile)}
                  onSelectSubmission={setSelectedSubmission}
                />
              )}

              {activePortal === 'admin' && canAccessAdmin && (
                <AdminPortal
                  profile={profile}
                  users={users}
                  subjects={subjects}
                  exams={exams}
                  policies={policies}
                  submissions={submissions}
                  onRefreshData={() => loadWorkspaceData(profile)}
                  onSelectSubmission={setSelectedSubmission}
                />
              )}
            </>
          )}
        </main>
      </div>

      {selectedSubmission && (
        <ResultReportModal
          submission={selectedSubmission}
          pdfOnly={activePortal === 'teacher' || activePortal === 'admin'}
          onClose={() => setSelectedSubmission(null)}
        />
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
