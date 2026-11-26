import { INITIAL_BANK_SOAL } from '../data/questions/index';
import type { ChoiceKey, ProgramId, StudentIdentity, StudentQuestion } from '../types/exam';
import type { SubjectAvailabilityItem } from './api';
import {
  QUESTIONS_PER_SUBJECT,
  getSubjectsForProgram,
  sortQuestionsFixedOrder,
  stripKeysForStudent,
  validateSubjectQuestionSet,
} from './examLogic';

export interface ActiveExamSessionLike {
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

function extractErrorDetails(err: unknown): { code: string; message: string } {
  if (!err || typeof err !== 'object') {
    return { code: '', message: String(err ?? '').toLowerCase() };
  }
  const maybeCode =
    'code' in err && typeof (err as { code?: unknown }).code === 'string'
      ? (err as { code: string }).code.toLowerCase()
      : '';
  const rawMessage =
    err instanceof Error
      ? err.message
      : 'message' in err && typeof (err as { message?: unknown }).message === 'string'
        ? (err as { message: string }).message
        : String(err);

  try {
    const parsed = JSON.parse(rawMessage) as { error?: string };
    if (parsed && typeof parsed.error === 'string') {
      return { code: maybeCode, message: parsed.error.toLowerCase() };
    }
  } catch {
    // Not JSON-encoded FirestoreErrorInfo
  }

  return { code: maybeCode, message: rawMessage.toLowerCase() };
}

export function isPermissionDeniedError(err: unknown): boolean {
  const { code, message } = extractErrorDetails(err);
  return (
    code.includes('permission-denied') ||
    message.includes('permission-denied') ||
    message.includes('missing or insufficient permissions') ||
    message.includes('permission')
  );
}

export function isTransientFirestoreReadError(err: unknown): boolean {
  if (isPermissionDeniedError(err)) return false;
  const { code, message } = extractErrorDetails(err);
  if (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'aborted' ||
    code === 'cancelled' ||
    code === 'resource-exhausted'
  ) {
    return true;
  }
  return (
    message.includes('offline') ||
    message.includes('unavailable') ||
    message.includes('deadline') ||
    message.includes('timeout') ||
    message.includes('network') ||
    message.includes('failed to fetch') ||
    message.includes('fetch') ||
    message.includes('could not reach') ||
    message.includes('aborted')
  );
}

export async function withReadTimeout<T>(
  promise: Promise<T>,
  timeoutMs = 8000,
  label = 'Firestore read'
): Promise<T> {
  if (timeoutMs <= 0) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timeout after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function parseStoredActiveExam(raw: string | null): ActiveExamSessionLike | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ActiveExamSessionLike> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    if (
      !parsed.identity ||
      typeof parsed.identity.mataPelajaran !== 'string' ||
      !parsed.identity.mataPelajaran.trim() ||
      typeof parsed.identity.program !== 'string' ||
      typeof parsed.identity.kelas !== 'number'
    ) {
      return null;
    }
    if (!Array.isArray(parsed.questions) || parsed.questions.length === 0) {
      return null;
    }
    const validQuestions = parsed.questions.every(
      (q) =>
        Boolean(q) &&
        typeof q.idSoal === 'string' &&
        typeof q.nomorSoal === 'number' &&
        typeof q.pertanyaan === 'string' &&
        q.pertanyaan.trim().length > 0
    );
    if (!validQuestions) return null;

    return {
      identity: parsed.identity,
      questions: sortQuestionsFixedOrder(parsed.questions),
      jenisUjian: parsed.jenisUjian === 'Remedial' ? 'Remedial' : 'Utama',
      percobaanKe: typeof parsed.percobaanKe === 'number' && parsed.percobaanKe >= 1 ? parsed.percobaanKe : 1,
      durasiUjianMenit:
        typeof parsed.durasiUjianMenit === 'number' && parsed.durasiUjianMenit >= 5
          ? parsed.durasiUjianMenit
          : 60,
      batasKelulusan:
        typeof parsed.batasKelulusan === 'number' && parsed.batasKelulusan >= 1
          ? parsed.batasKelulusan
          : 70,
      answers: parsed.answers && typeof parsed.answers === 'object' ? parsed.answers : {},
      currentIndex:
        typeof parsed.currentIndex === 'number' && parsed.currentIndex >= 0
          ? Math.min(parsed.currentIndex, parsed.questions.length - 1)
          : 0,
      startedAtMs:
        typeof parsed.startedAtMs === 'number' && Number.isFinite(parsed.startedAtMs)
          ? parsed.startedAtMs
          : Date.now(),
      submissionId:
        typeof parsed.submissionId === 'string' && parsed.submissionId.trim()
          ? parsed.submissionId
          : `SUB-${Date.now()}`,
    };
  } catch {
    return null;
  }
}

export function buildBuiltInAvailabilityFallback(
  program: ProgramId,
  kelas: number
): SubjectAvailabilityItem[] {
  return getSubjectsForProgram(program).map((mataPelajaran) => {
    const activeSet = INITIAL_BANK_SOAL.filter(
      (q) =>
        q.program === program &&
        q.kelas === kelas &&
        q.mataPelajaran === mataPelajaran &&
        q.statusAktif
    );
    const val = validateSubjectQuestionSet(program, kelas, mataPelajaran, activeSet);
    return {
      mataPelajaran,
      tersedia: val.valid15 && val.hasAllKeys,
      jumlahSoal: activeSet.length,
    };
  });
}

export function buildBuiltInExamPaperFallback(
  program: ProgramId,
  kelas: number,
  mataPelajaran: string
): StudentQuestion[] {
  const fallback = sortQuestionsFixedOrder(
    INITIAL_BANK_SOAL.filter(
      (q) =>
        q.program === program &&
        q.kelas === kelas &&
        q.mataPelajaran === mataPelajaran &&
        q.statusAktif
    )
  );
  const val = validateSubjectQuestionSet(program, kelas, mataPelajaran, fallback);
  if (!val.valid15 || !val.hasAllKeys || fallback.length !== QUESTIONS_PER_SUBJECT) {
    throw new Error(
      `Bank soal ${program} Kelas ${kelas} ${mataPelajaran} belum lengkap 15 soal aktif.`
    );
  }
  return stripKeysForStudent(fallback);
}

export function buildBuiltInAnswerKeysFallback(
  program: ProgramId,
  kelas: number,
  mataPelajaran: string
): Record<string, ChoiceKey> {
  const fallback = sortQuestionsFixedOrder(
    INITIAL_BANK_SOAL.filter(
      (q) =>
        q.program === program &&
        q.kelas === kelas &&
        q.mataPelajaran === mataPelajaran &&
        q.statusAktif
    )
  );
  const map: Record<string, ChoiceKey> = {};
  for (const q of fallback) {
    map[String(q.nomorSoal)] = q.kunciJawaban;
  }
  return map;
}

export const LEGACY_DUMMY_STUDENTS: ReadonlyArray<{ nis: string; namaLengkap: string }> = [
  { nis: 'PA-04-001', namaLengkap: 'Ahmad Fauzan' },
  { nis: 'PA-05-002', namaLengkap: 'Siti Aisyah Putri' },
  { nis: 'PA-06-003', namaLengkap: 'Muhammad Rizki' },
  { nis: 'PB-07-001', namaLengkap: 'Nadia Kartika Sari' },
  { nis: 'PB-08-002', namaLengkap: 'Bima Pratama' },
  { nis: 'PB-09-003', namaLengkap: 'Dewi Anggraini' },
  { nis: 'PC-10-001', namaLengkap: 'Raka Ramadhan' },
  { nis: 'PC-11-002', namaLengkap: 'Putri Wulandari' },
  { nis: 'PC-12-003', namaLengkap: 'Bagus Setiawan' },
];

export function isLegacyDummyStudent(nis: string, namaLengkap: string): boolean {
  const normNis = nis.trim().toLowerCase();
  const normNama = namaLengkap.trim().toLowerCase();
  return LEGACY_DUMMY_STUDENTS.some(
    (d) => d.nis.toLowerCase() === normNis && d.namaLengkap.toLowerCase() === normNama
  );
}

export function isAutomatedTestRecord(nis: string, namaLengkap: string): boolean {
  const normNis = nis.trim().toUpperCase();
  const normNama = namaLengkap.trim().toLowerCase();
  if (isLegacyDummyStudent(nis, namaLengkap)) return true;
  if (
    normNis.startsWith('CLOUD-TEST-') ||
    normNis.startsWith('HP-TEST-') ||
    normNis === 'PA-04-TEST' ||
    normNis === 'HP-OFF-001'
  ) {
    return true;
  }
  if (normNama.startsWith('uji coba') || normNama.startsWith('peserta uji')) {
    return true;
  }
  return false;
}
