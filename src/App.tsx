import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth, isAuthorizedAdminUser, signOutAdmin } from './firebase';
import type {
  AppConfig,
  ChoiceKey,
  ExamSubmitResponse,
  StudentIdentity,
  StudentQuestion,
} from './types/exam';
import { api, formatFriendlyError } from './utils/api';
import { parseStoredActiveExam } from './utils/mobileResilience';
import { StudentPortal } from './components/StudentPortal';
import { ExamView } from './components/ExamView';
import { ResultView } from './components/ResultView';
import { AdminLoginModal } from './components/AdminLoginModal';
import { AdminDashboard } from './components/AdminDashboard';

type AppView = 'portal' | 'exam' | 'result' | 'admin-login' | 'admin-dashboard';

const LS_IDENTITY_KEY = 'pkbm_muzakki_identity_v1';
const LS_ACTIVE_EXAM_KEY = 'pkbm_muzakki_active_exam_v1';

interface ActiveExamSession {
  identity: StudentIdentity;
  questions: StudentQuestion[];
  jenisUjian: 'Utama' | 'Remedial';
  percobaanKe: number;
  durasiUjianMenit: number;
  batasKelulusan: number;
  answers: Record<string, ChoiceKey | ''>;
  currentIndex: number;
  startedAtMs: number;
  submissionId: string;
}

export default function App() {
  const [view, setView] = useState<AppView>('portal');
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [portalError, setPortalError] = useState('');

  const [savedIdentity, setSavedIdentity] = useState<Partial<StudentIdentity>>(() => {
    try {
      const raw = localStorage.getItem(LS_IDENTITY_KEY);
      return raw ? (JSON.parse(raw) as Partial<StudentIdentity>) : {};
    } catch {
      return {};
    }
  });

  const [activeExam, setActiveExam] = useState<ActiveExamSession | null>(() => {
    try {
      const raw = localStorage.getItem(LS_ACTIVE_EXAM_KEY);
      const parsed = parseStoredActiveExam(raw);
      if (raw && !parsed) {
        localStorage.removeItem(LS_ACTIVE_EXAM_KEY);
      }
      return parsed;
    } catch {
      return null;
    }
  });

  const [lastResult, setLastResult] = useState<ExamSubmitResponse | null>(null);
  const [adminUser, setAdminUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  // Restore active exam if student reloaded mid-exam
  useEffect(() => {
    if (activeExam && view === 'portal') {
      setView('exam');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Track Firebase Auth readiness and verify admin authorization
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user && (await isAuthorizedAdminUser(user))) {
        setAdminUser(user);
      } else {
        setAdminUser(null);
      }
      setAuthReady(true);
    });
    return () => unsubscribe();
  }, []);

  // Load public configuration (including persisted custom logo)
  useEffect(() => {
    api
      .getConfig()
      .then((cfg) => setConfig(cfg))
      .catch(() => {});
  }, [view]);

  function handleSaveIdentity(partial: Partial<StudentIdentity>) {
    setSavedIdentity((prev) => {
      const next = { ...prev, ...partial };
      try {
        localStorage.setItem(LS_IDENTITY_KEY, JSON.stringify(next));
      } catch {
        // Ignore quota errors
      }
      return next;
    });
  }

  async function handleStartExam(identity: StudentIdentity) {
    setPortalError('');
    const payload = await api.getExamQuestions(
      identity.program,
      identity.kelas,
      identity.mataPelajaran,
      identity.nis
    );

    if (!Array.isArray(payload.questions) || payload.questions.length === 0) {
      throw new Error('Soal ujian gagal dimuat. Silakan pilih mata pelajaran dan coba lagi.');
    }

    const session: ActiveExamSession = {
      identity,
      questions: payload.questions,
      jenisUjian: payload.jenisUjian,
      percobaanKe: payload.percobaanKe,
      durasiUjianMenit: payload.durasiUjianMenit,
      batasKelulusan: payload.batasKelulusan,
      answers: {},
      currentIndex: 0,
      startedAtMs: Date.now(),
      submissionId: `SUB-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    };

    try {
      localStorage.setItem(LS_ACTIVE_EXAM_KEY, JSON.stringify(session));
    } catch {
      // Ignore storage error
    }
    setActiveExam(session);
    setView('exam');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleAnswersChange(
    answers: Record<string, ChoiceKey | ''>,
    currentIndex: number
  ) {
    setActiveExam((prev) => {
      if (!prev) return prev;
      const next = { ...prev, answers, currentIndex };
      try {
        localStorage.setItem(LS_ACTIVE_EXAM_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }

  async function handleSubmitExam(durasiDetik: number, submissionId: string) {
    if (!activeExam) return;
    const response = await api.submitExam({
      identity: activeExam.identity,
      answers: activeExam.answers,
      durasiPengerjaanDetik: durasiDetik,
      submissionId,
    });

    try {
      localStorage.removeItem(LS_ACTIVE_EXAM_KEY);
    } catch {
      // Ignore
    }
    setLastResult(response);
    setActiveExam(null);
    setView('result');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function handleExitExamToPortal() {
    try {
      localStorage.removeItem(LS_ACTIVE_EXAM_KEY);
    } catch {
      // Ignore
    }
    setActiveExam(null);
    setView('portal');
  }

  async function handleStartRemedialFromResult() {
    if (!lastResult) return;
    const { attempt } = lastResult;
    try {
      await handleStartExam({
        namaLengkap: attempt.namaLengkap,
        ttl: attempt.ttl,
        nis: attempt.nis,
        program: attempt.program,
        kelas: attempt.kelas,
        mataPelajaran: attempt.mataPelajaran,
      });
    } catch (err) {
      setPortalError(formatFriendlyError(err, 'Gagal memulai remedial.'));
      setView('portal');
    }
  }

  function handleOpenAdmin() {
    if (authReady && adminUser) {
      setView('admin-dashboard');
    } else {
      setView('admin-login');
    }
  }

  function handleAdminLoginSuccess(user: User) {
    setAdminUser(user);
    setView('admin-dashboard');
  }

  async function handleAdminLogout() {
    await signOutAdmin().catch(() => {});
    setAdminUser(null);
    setView('portal');
  }

  function handleAdminSessionExpired() {
    setAdminUser(null);
    setView('admin-login');
  }

  if (view === 'exam' && activeExam) {
    return (
      <ExamView
        identity={activeExam.identity}
        questions={activeExam.questions}
        jenisUjian={activeExam.jenisUjian}
        percobaanKe={activeExam.percobaanKe}
        durasiUjianMenit={activeExam.durasiUjianMenit}
        initialAnswers={activeExam.answers}
        initialIndex={activeExam.currentIndex}
        startedAtMs={activeExam.startedAtMs}
        submissionId={activeExam.submissionId}
        onAnswersChange={handleAnswersChange}
        onSubmitExam={handleSubmitExam}
        onExitToPortal={handleExitExamToPortal}
      />
    );
  }

  if (view === 'result' && lastResult) {
    return (
      <ResultView
        result={lastResult}
        batasKelulusan={config?.batasKelulusan ?? 70}
        logoUrl={config?.logoUrl}
        onStartRemedial={handleStartRemedialFromResult}
        onBackToPortal={() => {
          setLastResult(null);
          setView('portal');
        }}
      />
    );
  }

  if (view === 'admin-login') {
    return (
      <AdminLoginModal
        logoUrl={config?.logoUrl}
        onLoginSuccess={handleAdminLoginSuccess}
        onCancel={() => setView('portal')}
      />
    );
  }

  if (view === 'admin-dashboard' && adminUser) {
    return (
      <AdminDashboard
        token={adminUser.uid}
        username={adminUser.displayName || adminUser.email || 'Admin'}
        adminEmail={adminUser.email || ''}
        onLogout={handleAdminLogout}
        onSessionExpired={handleAdminSessionExpired}
        onConfigUpdated={(cfg) => setConfig(cfg)}
      />
    );
  }

  return (
    <StudentPortal
      config={config}
      savedIdentity={savedIdentity}
      onSaveIdentity={handleSaveIdentity}
      onStartExam={handleStartExam}
      onOpenAdmin={handleOpenAdmin}
      initialError={portalError}
    />
  );
}
