import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock,
  RefreshCw,
  Shield,
  UserCheck,
} from 'lucide-react';
import type { AppConfig, ProgramId, StudentIdentity } from '../types/exam';
import {
  PROGRAM_LIST,
  formatScoreIndo,
  getGradesForProgram,
  getSubjectSubtitle,
  getSubjectsForProgram,
  validateStudentIdentity,
} from '../utils/examLogic';
import {
  api,
  formatFriendlyError,
  type StudentProgressItem,
  type SubjectAvailabilityItem,
} from '../utils/api';
import { buildBuiltInAvailabilityFallback } from '../utils/mobileResilience';
import { BrandLogo } from './BrandLogo';

interface StudentPortalProps {
  config: AppConfig | null;
  savedIdentity: Partial<StudentIdentity>;
  onSaveIdentity: (partial: Partial<StudentIdentity>) => void;
  onStartExam: (identity: StudentIdentity) => Promise<void>;
  onOpenAdmin: () => void;
  initialError?: string;
}

const PROGRAM_DESCRIPTIONS: Record<ProgramId, string> = {
  'Paket A': 'Setara SD / MI · Kelas 4, 5, 6 (6 Mata Pelajaran)',
  'Paket B': 'Setara SMP / MTs · Kelas 7, 8, 9 (7 Mata Pelajaran)',
  'Paket C': 'Setara SMA / MA · Kelas 10, 11, 12 (5 Mata Pelajaran)',
};

export function StudentPortal({
  config,
  savedIdentity,
  onSaveIdentity,
  onStartExam,
  onOpenAdmin,
  initialError = '',
}: StudentPortalProps) {
  const [program, setProgram] = useState<ProgramId>(savedIdentity.program || 'Paket B');
  const [kelas, setKelas] = useState<number>(() => {
    const validGrades = getGradesForProgram(savedIdentity.program || 'Paket B');
    return savedIdentity.kelas && validGrades.includes(savedIdentity.kelas)
      ? savedIdentity.kelas
      : validGrades[0];
  });
  const [selectedSubject, setSelectedSubject] = useState<string>(
    savedIdentity.mataPelajaran || ''
  );

  const [namaLengkap, setNamaLengkap] = useState(savedIdentity.namaLengkap || '');
  const [ttl, setTtl] = useState(savedIdentity.ttl || '');
  const [nis, setNis] = useState(savedIdentity.nis || '');

  const [availability, setAvailability] = useState<SubjectAvailabilityItem[]>(() =>
    buildBuiltInAvailabilityFallback(
      savedIdentity.program || 'Paket B',
      (() => {
        const validGrades = getGradesForProgram(savedIdentity.program || 'Paket B');
        return savedIdentity.kelas && validGrades.includes(savedIdentity.kelas)
          ? savedIdentity.kelas
          : validGrades[0];
      })()
    )
  );
  const [progressItems, setProgressItems] = useState<StudentProgressItem[]>([]);
  const [loadingSubjects, setLoadingSubjects] = useState(false);

  const [step, setStep] = useState<'select' | 'confirm'>('select');
  const [formErrors, setFormErrors] = useState<string[]>(initialError ? [initialError] : []);
  const [startingExam, setStartingExam] = useState(false);

  useEffect(() => {
    if (initialError) {
      setFormErrors([initialError]);
    }
  }, [initialError]);

  useEffect(() => {
    const validGrades = getGradesForProgram(program);
    if (!validGrades.includes(kelas)) {
      setKelas(validGrades[0]);
    }
    const validSubjects = getSubjectsForProgram(program);
    if (selectedSubject && !validSubjects.includes(selectedSubject)) {
      setSelectedSubject('');
    }
  }, [program, kelas, selectedSubject]);

  useEffect(() => {
    let cancelled = false;
    setAvailability(buildBuiltInAvailabilityFallback(program, kelas));
    async function loadAvailability() {
      setLoadingSubjects(true);
      try {
        const availRes = await api.getSubjectAvailability(program, kelas);
        if (!cancelled) {
          setAvailability(availRes.subjects);
        }
      } catch {
        if (!cancelled) {
          setAvailability(buildBuiltInAvailabilityFallback(program, kelas));
        }
      } finally {
        if (!cancelled) setLoadingSubjects(false);
      }
    }
    loadAvailability();
    return () => {
      cancelled = true;
    };
  }, [program, kelas]);

  useEffect(() => {
    const trimmedNis = nis.trim();
    if (trimmedNis.length < 2) {
      setProgressItems([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const progRes = await api.getStudentProgress(trimmedNis, program, kelas);
        if (!cancelled) {
          setProgressItems(progRes.subjects);
        }
      } catch {
        // Keep prior state silently if background lookup fails
      }
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [program, kelas, nis]);

  function scrollToIdentitySection() {
    window.requestAnimationFrame(() => {
      const identitySection = document.getElementById('formulir-identitas');
      if (identitySection) {
        identitySection.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    });
  }

  function handleSelectProgram(nextProgram: ProgramId) {
    setProgram(nextProgram);
    const firstGrade = getGradesForProgram(nextProgram)[0];
    setKelas(firstGrade);
    setSelectedSubject('');
    setStep('select');
    onSaveIdentity({ program: nextProgram, kelas: firstGrade, mataPelajaran: '' });
  }

  function handleSelectSubject(mapel: string) {
    setSelectedSubject(mapel);
    setFormErrors([]);
    onSaveIdentity({ program, kelas, mataPelajaran: mapel });
    scrollToIdentitySection();
  }

  function handleProceedConfirm(e: FormEvent) {
    e.preventDefault();
    const candidate: Partial<StudentIdentity> = {
      namaLengkap: namaLengkap.trim(),
      ttl: ttl.trim(),
      nis: nis.trim(),
      program,
      kelas,
      mataPelajaran: selectedSubject,
    };
    const check = validateStudentIdentity(candidate);
    if (!check.valid) {
      setFormErrors(check.errors);
      scrollToIdentitySection();
      return;
    }
    setFormErrors([]);
    onSaveIdentity(candidate);
    setStep('confirm');
  }

  async function handleConfirmAndStart() {
    setFormErrors([]);
    setStartingExam(true);
    try {
      await onStartExam({
        namaLengkap: namaLengkap.trim(),
        ttl: ttl.trim(),
        nis: nis.trim(),
        program,
        kelas,
        mataPelajaran: selectedSubject,
      });
    } catch (err) {
      setFormErrors([formatFriendlyError(err, 'Gagal memulai ujian. Silakan coba lagi.')]);
      setStep('select');
      scrollToIdentitySection();
    } finally {
      setStartingExam(false);
    }
  }

  const subjects = getSubjectsForProgram(program);
  const grades = getGradesForProgram(program);
  const examDisabled = config?.statusUjian === 'Nonaktif';

  return (
    <div className="min-h-screen bg-[#F5F7F6] text-[#263238]">
      {/* 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          <a
            href="#beranda"
            className="font-display text-base sm:text-lg font-bold tracking-tight text-[#198754] whitespace-nowrap shrink-0"
          >
            PKBM Muzakki
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            {PROGRAM_LIST.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => handleSelectProgram(p)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                  program === p
                    ? 'border-[#198754] text-[#198754] font-semibold'
                    : 'border-transparent hover:text-[#263238]'
                }`}
              >
                {p}
              </button>
            ))}
            <a
              href="#formulir-identitas"
              className="py-1 hover:text-[#263238] transition-colors whitespace-nowrap shrink-0"
            >
              Identitas Peserta
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={onOpenAdmin}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-[#263238] transition-colors whitespace-nowrap shrink-0"
            >
              <Shield className="h-4 w-4 text-[#198754]" />
              Login Admin
            </button>
          </div>
        </div>
      </header>

      <main id="beranda" className="max-w-6xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-8">
        {/* Institutional Hero Header */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-8 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center gap-5">
            <BrandLogo
              size="lg"
              src={config?.logoUrl}
              alt={`Logo ${config?.namaPkbm || 'PKBM Muzakki'}`}
            />
            <div className="space-y-2 flex-1">
              <p className="text-xs font-medium text-[#198754]">
                {config?.tahunPelajaran || '2025/2026'} · {config?.semester || 'Semester Genap'} · Batas Kelulusan {config?.batasKelulusan ?? 70}
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight text-[#263238] text-balance">
                Sistem Ulangan Semester PKBM Muzakki
              </h1>
              <p className="text-sm sm:text-base text-slate-600 max-w-3xl leading-relaxed">
                {config?.informasiAplikasi ||
                  'Portal ujian online resmi untuk peserta didik Paket A, Paket B, dan Paket C. Pilih program dan mata pelajaran di bawah ini untuk langsung mengerjakan tanpa perlu login akun Google.'}
              </p>
            </div>
          </div>

          {examDisabled && (
            <div
              role="status"
              className="mt-5 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900"
            >
              Status ujian saat ini sedang dinonaktifkan sementara oleh Admin PKBM Muzakki. Silakan hubungi pengawas ujian.
            </div>
          )}
        </section>

        {/* Step 1: Program & Class Selection */}
        <section aria-labelledby="heading-program" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
            <div>
              <h2 id="heading-program" className="font-display text-lg sm:text-xl font-bold text-[#263238]">
                1. Pilih Program Pendidikan &amp; Tingkat Kelas
              </h2>
              <p className="text-sm text-slate-600">
                Setiap tingkat kelas memiliki paket 15 soal tersendiri dengan urutan tetap dan konsisten.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
            {PROGRAM_LIST.map((p) => {
              const active = program === p;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => handleSelectProgram(p)}
                  className={`text-left rounded-2xl p-5 border transition-colors min-h-[88px] ${
                    active
                      ? 'bg-[#E8F5E9] border-[#198754] shadow-xs'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-lg font-bold text-[#263238]">{p}</span>
                    {active && (
                      <span className="text-xs font-semibold text-[#198754]">Dipilih</span>
                    )}
                  </div>
                  <p className="mt-1 text-sm text-slate-600">{PROGRAM_DESCRIPTIONS[p]}</p>
                </button>
              );
            })}
          </div>

          {/* Class Segmented Selector */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-sm font-semibold text-[#263238]">
              Pilih Tingkat Kelas ({program}):
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {grades.map((g) => {
                const active = kelas === g;
                return (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      setKelas(g);
                      setStep('select');
                      onSaveIdentity({ program, kelas: g });
                    }}
                    className={`min-h-[44px] px-5 py-2 rounded-xl text-sm font-semibold border transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#198754] text-white border-[#198754]'
                        : 'bg-white text-[#263238] border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    Kelas {g}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Step 2: Subject List + Status */}
        <section aria-labelledby="heading-mapel" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 id="heading-mapel" className="font-display text-lg sm:text-xl font-bold text-[#263238]">
                2. Daftar Mata Pelajaran — {program} Kelas {kelas}
              </h2>
              <p className="text-sm text-slate-600">
                Isi NIS atau Nomor Ujian pada formulir di bawah untuk melihat status kelulusan &amp; nilai Anda.
              </p>
            </div>
            {loadingSubjects && (
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                Memuat daftar...
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {subjects.map((mapel) => {
              const avail = availability.find((a) => a.mataPelajaran === mapel);
              const prog = progressItems.find((p) => p.mataPelajaran === mapel);
              const isSelected = selectedSubject === mapel;
              const isReady = avail ? avail.tersedia : true;

              const statusText = prog?.status ?? 'Belum dikerjakan';
              const isPassed = statusText === 'Lulus';
              const isRemedial = statusText === 'Remedial';

              const subtitle = getSubjectSubtitle(program, mapel);

              return (
                <div
                  key={mapel}
                  className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 transition-colors ${
                    isSelected
                      ? 'bg-[#E8F5E9]/70 border-[#198754]'
                      : 'bg-white border-slate-200'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="font-display text-base font-bold text-[#263238] leading-snug">
                          {mapel}
                        </h3>
                        {subtitle && (
                          <p className="text-xs text-slate-600 mt-0.5">{subtitle}</p>
                        )}
                      </div>
                      <span
                        className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
                          isPassed
                            ? 'text-[#146c43]'
                            : isRemedial
                              ? 'text-amber-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {statusText}
                      </span>
                    </div>

                    <div className="text-xs text-slate-500 tabular-nums">
                      15 Soal Pilihan Ganda · {config?.durasiUjianMenit ?? 60} Menit
                    </div>

                    {prog && prog.percobaanTerakhir > 0 && (
                      <div className="text-xs text-[#263238] pt-1 border-t border-slate-100 tabular-nums">
                        Nilai Terbaik: <strong>{formatScoreIndo(prog.nilaiTerbaik ?? 0)}</strong> · Percobaan: {prog.percobaanTerakhir}x
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={!isReady || examDisabled || (isPassed && !prog?.canRemedial)}
                    onClick={() => handleSelectSubject(mapel)}
                    className={`w-full min-h-[44px] px-4 py-2 rounded-xl text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                      !isReady || examDisabled || (isPassed && !prog?.canRemedial)
                        ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                        : isSelected
                          ? 'bg-[#198754] text-white'
                          : isRemedial
                            ? 'bg-amber-600 hover:bg-amber-700 text-white'
                            : 'bg-[#E8F5E9] hover:bg-[#198754] text-[#146c43] hover:text-white'
                    }`}
                  >
                    <BookOpen className="h-4 w-4 shrink-0" />
                    {!isReady
                      ? 'Soal Belum Lengkap'
                      : isPassed && !prog?.canRemedial
                        ? 'Sudah Lulus'
                        : isRemedial
                          ? 'Kerjakan Remedial'
                          : isSelected
                            ? 'Mata Pelajaran Dipilih'
                            : 'Pilih Mata Pelajaran'}
                  </button>
                </div>
              );
            })}
          </div>
        </section>

        {/* Step 3: Student Identity Form & Confirmation */}
        <section
          id="formulir-identitas"
          aria-labelledby="heading-identitas"
          className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-8 shadow-xs"
        >
          {step === 'select' ? (
            <form onSubmit={handleProceedConfirm} className="space-y-5">
              <div>
                <h2 id="heading-identitas" className="font-display text-lg sm:text-xl font-bold text-[#263238]">
                  3. Identitas Peserta Ujian
                </h2>
                <p className="text-sm text-slate-600">
                  Lengkapi identitas berikut dengan benar. Data ini tersimpan otomatis di perangkat Anda agar hasil ujian tercatat akurat.
                </p>
              </div>

              {formErrors.length > 0 && (
                <div
                  role="alert"
                  className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800 space-y-1"
                >
                  {formErrors.map((err, i) => (
                    <div key={i}>{err}</div>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="student-nama" className="block text-sm font-medium text-[#263238] mb-1.5">
                    Nama Lengkap <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="student-nama"
                    type="text"
                    value={namaLengkap}
                    onChange={(e) => {
                      setNamaLengkap(e.target.value);
                      onSaveIdentity({ namaLengkap: e.target.value });
                    }}
                    placeholder="Masukkan nama lengkap"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#198754]/30 focus:border-[#198754]"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="student-ttl" className="block text-sm font-medium text-[#263238] mb-1.5">
                    Tempat, Tanggal Lahir (TTL) <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="student-ttl"
                    type="text"
                    value={ttl}
                    onChange={(e) => {
                      setTtl(e.target.value);
                      onSaveIdentity({ ttl: e.target.value });
                    }}
                    placeholder="Masukkan tempat dan tanggal lahir"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#198754]/30 focus:border-[#198754]"
                    required
                  />
                </div>

                <div>
                  <label htmlFor="student-nis" className="block text-sm font-medium text-[#263238] mb-1.5">
                    NIS atau Nomor Ujian <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="student-nis"
                    type="text"
                    value={nis}
                    onChange={(e) => {
                      setNis(e.target.value);
                      onSaveIdentity({ nis: e.target.value });
                    }}
                    placeholder="Masukkan NIS atau nomor ujian"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#198754]/30 focus:border-[#198754]"
                    required
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="text-sm text-slate-600">
                  Pilihan saat ini:{' '}
                  <strong className="text-[#263238]">
                    {program} · Kelas {kelas} · {selectedSubject || 'Belum memilih mata pelajaran'}
                  </strong>
                </div>
                <button
                  type="submit"
                  disabled={examDisabled}
                  className="min-h-[48px] px-6 py-2.5 rounded-xl bg-[#198754] hover:bg-[#146c43] disabled:opacity-50 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap shrink-0"
                >
                  Lanjut ke Konfirmasi Ujian
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-6">
              <div className="flex items-start gap-3">
                <UserCheck className="h-6 w-6 text-[#198754] shrink-0 mt-0.5" />
                <div>
                  <h2 className="font-display text-lg sm:text-xl font-bold text-[#263238]">
                    Konfirmasi Data Sebelum Memulai Ujian
                  </h2>
                  <p className="text-sm text-slate-600">
                    Pastikan seluruh data peserta dan mata pelajaran berikut sudah benar.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 rounded-xl bg-[#F5F7F6] border border-slate-200 p-4 sm:p-5 text-sm">
                <div>
                  <div className="text-xs text-slate-500">Nama Lengkap</div>
                  <div className="font-semibold text-[#263238] mt-0.5">{namaLengkap}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Tempat, Tanggal Lahir</div>
                  <div className="font-semibold text-[#263238] mt-0.5">{ttl}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">NIS / Nomor Ujian</div>
                  <div className="font-semibold font-mono text-[#263238] mt-0.5">{nis}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Program &amp; Kelas</div>
                  <div className="font-semibold text-[#263238] mt-0.5">
                    {program} · Kelas {kelas}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Mata Pelajaran</div>
                  <div className="font-semibold text-[#198754] mt-0.5">{selectedSubject}</div>
                </div>
                <div>
                  <div className="text-xs text-slate-500">Aturan Ujian</div>
                  <div className="font-semibold text-[#263238] mt-0.5 tabular-nums">
                    15 Soal Urutan Tetap · Batas Lulus {config?.batasKelulusan ?? 70}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-4 w-4 text-[#198754]" />
                  Durasi anjuran: {config?.durasiUjianMenit ?? 60} menit
                </span>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[#198754]" />
                  Jawaban tersimpan otomatis di perangkat
                </span>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-end gap-3 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setStep('select')}
                  disabled={startingExam}
                  className="min-h-[46px] px-5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-[#263238] whitespace-nowrap"
                >
                  Ubah Identitas / Mapel
                </button>
                <button
                  type="button"
                  onClick={handleConfirmAndStart}
                  disabled={startingExam}
                  className="min-h-[48px] px-6 py-2.5 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 whitespace-nowrap"
                >
                  {startingExam ? 'Memuat Soal...' : 'Mulai Kerjakan Ujian'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
