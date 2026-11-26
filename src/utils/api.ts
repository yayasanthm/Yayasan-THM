import type {
  AdminDashboardStats,
  AppConfig,
  ChoiceKey,
  ErrorLogRecord,
  ExamAttemptRecord,
  ExamSubmitResponse,
  ProgramId,
  QuestionRecord,
  StudentIdentity,
  StudentQuestion,
  StudentRosterRecord,
  SubjectValidationResult,
} from '../types/exam';
import { firestoreDb } from './firestoreDb';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function formatFriendlyError(err: unknown, fallback = 'Terjadi kesalahan.'): string {
  if (!(err instanceof Error)) return fallback;
  try {
    const parsed = JSON.parse(err.message) as { error?: string; operationType?: string };
    if (parsed && typeof parsed.error === 'string') {
      const msg = parsed.error.toLowerCase();
      if (msg.includes('permission')) {
        return 'Akses database ditolak. Pastikan Anda login dengan akun Google admin yang terdaftar.';
      }
      if (msg.includes('offline')) {
        return 'Koneksi internet atau database cloud sedang tidak terjangkau. Silakan coba lagi.';
      }
      return parsed.error;
    }
  } catch {
    // Plain error message
  }
  return err.message || fallback;
}

export interface SubjectAvailabilityItem {
  mataPelajaran: string;
  tersedia: boolean;
  jumlahSoal: number;
}

export interface StudentProgressItem {
  mataPelajaran: string;
  status: 'Belum dikerjakan' | 'Lulus' | 'Remedial';
  nilaiTerakhir: number | null;
  nilaiTerbaik: number | null;
  percobaanTerakhir: number;
  canRemedial: boolean;
}

export interface ExamQuestionsPayload {
  questions: StudentQuestion[];
  jenisUjian: 'Utama' | 'Remedial';
  percobaanKe: number;
  durasiUjianMenit: number;
  batasKelulusan: number;
}

export interface RecapRow extends ExamAttemptRecord {
  nilaiTerbaik: number;
  nilaiTerakhir: number;
  totalPercobaan: number;
  statusTerbaik: 'LULUS' | 'REMEDIAL';
  riwayatPercobaan: ExamAttemptRecord[];
}

export interface RosterMonitoringRow extends StudentRosterRecord {
  jumlahMapelDikerjakan: number;
  totalMapelKelas: number;
  jumlahMapelLulus: number;
  jumlahMapelRemedial: number;
  selesaiSemuaMapel: boolean;
  rataRataTerbaik: number | null;
}

export interface AdminDashboardPayload {
  stats: AdminDashboardStats;
  config: AppConfig;
  attempts: ExamAttemptRecord[];
  recapRows: RecapRow[];
  roster: RosterMonitoringRow[];
  errorLogs: ErrorLogRecord[];
}

export interface SheetIntegrationSettings {
  spreadsheetId: string;
  spreadsheetTitle: string;
  spreadsheetUrl: string;
  lastSyncedAt: string;
}

export const api = {
  getConfig: () => firestoreDb.getConfig(),

  getSubjectAvailability: (program: ProgramId, kelas: number) =>
    firestoreDb.getSubjectAvailability(program, kelas),

  getStudentProgress: (nis: string, program: ProgramId, kelas: number) =>
    firestoreDb.getStudentProgress(nis, program, kelas),

  getExamQuestions: (
    program: ProgramId,
    kelas: number,
    mataPelajaran: string,
    nis?: string
  ) => firestoreDb.getExamQuestions(program, kelas, mataPelajaran, nis),

  submitExam: (payload: {
    identity: StudentIdentity;
    answers: Record<string, ChoiceKey | ''>;
    durasiPengerjaanDetik: number;
    submissionId: string;
  }) => firestoreDb.submitExam(payload),

  getAdminDashboard: (_token?: string) => firestoreDb.getAdminDashboard(),

  saveRoster: (_token: string, student: StudentRosterRecord) =>
    firestoreDb.saveRoster(student),

  deleteRoster: (_token: string, nis: string) => firestoreDb.deleteRoster(nis),

  getAdminQuestions: (
    _token: string,
    filters?: { program?: ProgramId; kelas?: number; mataPelajaran?: string }
  ) => firestoreDb.getAdminQuestions(filters),

  saveQuestion: (_token: string, question: QuestionRecord) =>
    firestoreDb.saveQuestion(question),

  deleteQuestion: (_token: string, idSoal: string) =>
    firestoreDb.deleteQuestion(idSoal),

  setSubjectActivation: (
    _token: string,
    program: ProgramId,
    kelas: number,
    mataPelajaran: string,
    active: boolean
  ) => firestoreDb.setSubjectActivation(program, kelas, mataPelajaran, active),

  importQuestionsCsv: (_token: string, csvText: string) =>
    firestoreDb.importQuestionsCsv(csvText),

  updateConfig: (_token: string, config: Partial<AppConfig>) =>
    firestoreDb.updateConfig(config),

  downloadRecapCsv: (_token: string, mode: 'best' | 'all') =>
    firestoreDb.downloadRecapCsv(mode),

  getSheetIntegration: () => firestoreDb.getSheetIntegration(),

  saveSheetIntegration: (settings: {
    spreadsheetId: string;
    spreadsheetTitle: string;
    spreadsheetUrl: string;
    lastSyncedAt?: string;
  }) => firestoreDb.saveSheetIntegration(settings),

  clearSheetIntegration: () => firestoreDb.clearSheetIntegration(),

  cleanupTestData: (_token: string, mode: 'dummy-only' | 'all-exam-data') =>
    firestoreDb.cleanupTestData(mode),
};
