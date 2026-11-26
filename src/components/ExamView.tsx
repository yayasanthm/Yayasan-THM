import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Clock,
  RefreshCw,
  Send,
} from 'lucide-react';
import type { ChoiceKey, StudentIdentity, StudentQuestion } from '../types/exam';
import { formatFriendlyError } from '../utils/api';

interface ExamViewProps {
  identity: StudentIdentity;
  questions: StudentQuestion[];
  jenisUjian: 'Utama' | 'Remedial';
  percobaanKe: number;
  durasiUjianMenit: number;
  initialAnswers: Record<string, ChoiceKey | ''>;
  initialIndex: number;
  startedAtMs: number;
  submissionId: string;
  onAnswersChange: (answers: Record<string, ChoiceKey | ''>, currentIndex: number) => void;
  onSubmitExam: (durasiDetik: number, submissionId: string) => Promise<void>;
  onExitToPortal: () => void;
}

const CHOICE_KEYS: ChoiceKey[] = ['A', 'B', 'C', 'D'];

export function ExamView({
  identity,
  questions,
  jenisUjian,
  percobaanKe,
  durasiUjianMenit,
  initialAnswers,
  initialIndex,
  startedAtMs,
  submissionId,
  onAnswersChange,
  onSubmitExam,
  onExitToPortal,
}: ExamViewProps) {
  const [currentIndex, setCurrentIndex] = useState(
    Math.min(Math.max(0, initialIndex), Math.max(0, questions.length - 1))
  );
  const [answers, setAnswers] = useState<Record<string, ChoiceKey | ''>>(initialAnswers);
  const [elapsedSeconds, setElapsedSeconds] = useState(() =>
    Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000))
  );
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => {
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)));
    }, 1000);
    return () => window.clearInterval(id);
  }, [startedAtMs]);

  const currentQuestion = questions[currentIndex];
  const answeredCount = questions.filter((q) => Boolean(answers[String(q.nomorSoal)])).length;
  const unansweredNumbers = questions
    .filter((q) => !answers[String(q.nomorSoal)])
    .map((q) => q.nomorSoal);

  const totalAllowedSeconds = durasiUjianMenit * 60;
  const remainingSeconds = Math.max(0, totalAllowedSeconds - elapsedSeconds);
  const remMin = Math.floor(remainingSeconds / 60);
  const remSec = remainingSeconds % 60;
  const formattedTime = `${String(remMin).padStart(2, '0')}:${String(remSec).padStart(2, '0')}`;

  function handleSelectChoice(choice: ChoiceKey) {
    if (!currentQuestion || submitting) return;
    const next = {
      ...answers,
      [String(currentQuestion.nomorSoal)]: choice,
    };
    setAnswers(next);
    onAnswersChange(next, currentIndex);
  }

  function handleJump(idx: number) {
    if (idx < 0 || idx >= questions.length) return;
    setCurrentIndex(idx);
    onAnswersChange(answers, idx);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function executeSubmit() {
    if (submitting) return;
    setSubmitError('');
    setSubmitting(true);
    try {
      await onSubmitExam(elapsedSeconds, submissionId);
      setShowConfirmModal(false);
    } catch (err) {
      setSubmitError(
        formatFriendlyError(
          err,
          'Koneksi bermasalah saat mengirim jawaban. Jawaban Anda aman tersimpan, silakan coba kirim ulang.'
        )
      );
      setShowConfirmModal(false);
    } finally {
      setSubmitting(false);
    }
  }

  if (!currentQuestion) {
    return (
      <div className="min-h-screen bg-[#F5F7F6] flex items-center justify-center p-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 max-w-md w-full text-center space-y-4">
          <p className="text-sm text-slate-700">Soal ujian tidak ditemukan.</p>
          <button
            type="button"
            onClick={onExitToPortal}
            className="min-h-[44px] px-5 py-2 rounded-xl bg-[#198754] text-white text-sm font-semibold"
          >
            Kembali ke Portal Peserta
          </button>
        </div>
      </div>
    );
  }

  const chosenChoice = answers[String(currentQuestion.nomorSoal)] || '';
  const choiceTexts: Record<ChoiceKey, string> = {
    A: currentQuestion.pilihanA,
    B: currentQuestion.pilihanB,
    C: currentQuestion.pilihanC,
    D: currentQuestion.pilihanD,
  };
  const progressPct = Math.round((answeredCount / questions.length) * 100);

  return (
    <div className="min-h-screen bg-[#F5F7F6] text-[#263238] pb-12">
      {/* Compact Sticky Exam Bar (<= 15% mobile height) */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-4xl mx-auto px-4 py-2.5 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="font-display text-sm sm:text-base font-bold text-[#263238] truncate">
              {identity.mataPelajaran} · Kelas {identity.kelas}
            </div>
            <div className="text-xs text-slate-500 truncate">
              {identity.namaLengkap} · {jenisUjian} Ke-{percobaanKe}
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className="text-right tabular-nums">
              <div className="text-xs font-semibold text-[#198754]">
                Soal {currentQuestion.nomorSoal}/{questions.length}
              </div>
              <div className="text-xs text-slate-600 inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                {formattedTime}
              </div>
            </div>
          </div>
        </div>
        {/* Progress bar */}
        <div className="h-1 bg-slate-100 w-full">
          <div
            className="h-full bg-[#198754] transition-[width] duration-200"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 pt-5 space-y-5">
        {submitError && (
          <div
            role="alert"
            className="rounded-2xl bg-red-50 border border-red-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-2.5 text-sm text-red-900">
              <AlertTriangle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
              <span>{submitError}</span>
            </div>
            <button
              type="button"
              onClick={executeSubmit}
              disabled={submitting}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-4 w-4 ${submitting ? 'animate-spin' : ''}`} />
              {submitting ? 'Mengirim...' : 'Kirim Ulang Jawaban'}
            </button>
          </div>
        )}

        {/* Question Card */}
        <article className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-7 shadow-xs space-y-5">
          <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-500">
            <span>
              {identity.program} · Nomor {currentQuestion.nomorSoal} dari {questions.length}
            </span>
            <span className="tabular-nums">
              Terjawab: {answeredCount}/{questions.length}
            </span>
          </div>

          {currentQuestion.narasi && currentQuestion.narasi.trim() !== '' && (
            <div className="rounded-xl bg-[#F8FBF9] border border-[#198754]/20 p-4 sm:p-5 text-sm sm:text-base leading-relaxed text-[#263238] whitespace-pre-line">
              {currentQuestion.narasi}
            </div>
          )}

          <h2 className="font-display text-base sm:text-lg font-bold text-[#263238] leading-relaxed whitespace-pre-line">
            {currentQuestion.nomorSoal}. {currentQuestion.pertanyaan}
          </h2>

          <div className="space-y-3" role="radiogroup" aria-label={`Pilihan soal nomor ${currentQuestion.nomorSoal}`}>
            {CHOICE_KEYS.map((key) => {
              const selected = chosenChoice === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => handleSelectChoice(key)}
                  className={`w-full min-h-[52px] text-left rounded-xl border px-4 py-3.5 flex items-start gap-3 transition-colors ${
                    selected
                      ? 'bg-[#E8F5E9] border-[#198754] text-[#146c43]'
                      : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50 text-[#263238]'
                  }`}
                >
                  <span
                    className={`h-7 w-7 rounded-lg text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                      selected
                        ? 'bg-[#198754] text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {key}
                  </span>
                  <span className="text-sm sm:text-base leading-snug flex-1 pt-0.5">
                    {choiceTexts[key]}
                  </span>
                  {selected && <Check className="h-5 w-5 text-[#198754] shrink-0 mt-1" />}
                </button>
              );
            })}
          </div>

          {/* Prev / Next Navigation */}
          <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
            <button
              type="button"
              disabled={currentIndex === 0}
              onClick={() => handleJump(currentIndex - 1)}
              className="min-h-[46px] px-4 sm:px-5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 text-sm font-semibold text-[#263238] inline-flex items-center gap-2 whitespace-nowrap"
            >
              <ArrowLeft className="h-4 w-4" />
              Sebelumnya
            </button>

            {currentIndex < questions.length - 1 ? (
              <button
                type="button"
                onClick={() => handleJump(currentIndex + 1)}
                className="min-h-[46px] px-5 sm:px-6 py-2.5 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap"
              >
                Selanjutnya
                <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowConfirmModal(true)}
                className="min-h-[46px] px-5 sm:px-6 py-2.5 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Send className="h-4 w-4" />
                Selesaikan Ujian
              </button>
            )}
          </div>
        </article>

        {/* 1-15 Number Grid + Finish Button */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h3 className="font-display text-sm font-bold text-[#263238]">
              Navigasi Nomor Soal (1–{questions.length})
            </h3>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              <span className="whitespace-nowrap">Aktif: Hijau Tua</span>
              <span className="whitespace-nowrap">Terjawab: Hijau Muda</span>
              <span className="whitespace-nowrap">Kosong: Putih</span>
            </div>
          </div>

          <div className="grid grid-cols-5 sm:grid-cols-8 md:grid-cols-15 gap-2">
            {questions.map((q, idx) => {
              const isActive = idx === currentIndex;
              const isAnswered = Boolean(answers[String(q.nomorSoal)]);
              return (
                <button
                  key={q.idSoal}
                  type="button"
                  onClick={() => handleJump(idx)}
                  aria-label={`Soal nomor ${q.nomorSoal}${isAnswered ? ', sudah dijawab' : ', belum dijawab'}`}
                  className={`min-h-[44px] rounded-xl text-sm font-bold tabular-nums border transition-colors ${
                    isActive
                      ? 'bg-[#198754] text-white border-[#198754]'
                      : isAnswered
                        ? 'bg-[#E8F5E9] text-[#146c43] border-[#198754]/50'
                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {q.nomorSoal}
                </button>
              );
            })}
          </div>

          <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <button
              type="button"
              onClick={onExitToPortal}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
            >
              Kembali ke Pilih Mapel
            </button>
            <button
              type="button"
              onClick={() => setShowConfirmModal(true)}
              disabled={submitting}
              className="min-h-[48px] px-6 py-2.5 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white font-semibold text-sm inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 whitespace-nowrap"
            >
              <Send className="h-4 w-4" />
              Selesaikan Ujian &amp; Kirim Jawaban
            </button>
          </div>
        </section>
      </main>

      {/* Custom Confirmation Modal */}
      {showConfirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="modal-finish-title"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 id="modal-finish-title" className="font-display text-lg font-bold text-[#263238]">
              Konfirmasi Selesai Ujian
            </h3>
            {unansweredNumbers.length > 0 ? (
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3.5 text-sm text-amber-900 space-y-1">
                <div className="font-semibold">
                  Masih ada {unansweredNumbers.length} soal yang belum dijawab:
                </div>
                <div className="font-mono text-xs">
                  Nomor {unansweredNumbers.join(', ')}
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-600">
                Seluruh {questions.length} soal telah Anda jawab. Kirim jawaban sekarang untuk melihat nilai otomatis?
              </p>
            )}

            <div className="flex flex-col-reverse sm:flex-row justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowConfirmModal(false)}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold text-[#263238] hover:bg-slate-50"
              >
                Periksa Kembali
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={executeSubmit}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-sm font-semibold disabled:opacity-60"
              >
                {submitting ? 'Mengirim Jawaban...' : 'Ya, Kirim Jawaban'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
