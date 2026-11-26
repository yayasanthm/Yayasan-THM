export type ProgramId = 'Paket A' | 'Paket B' | 'Paket C';

export type ChoiceKey = 'A' | 'B' | 'C' | 'D';

export type ExamType = 'Utama' | 'Remedial';

export type PassStatus = 'LULUS' | 'REMEDIAL';

export type SubjectProgressStatus =
  | 'Belum dikerjakan'
  | 'Sudah dikerjakan'
  | 'Lulus'
  | 'Remedial';

export interface QuestionRecord {
  idSoal: string;
  program: ProgramId;
  kelas: number;
  mataPelajaran: string;
  nomorSoal: number;
  narasi: string;
  pertanyaan: string;
  pilihanA: string;
  pilihanB: string;
  pilihanC: string;
  pilihanD: string;
  kunciJawaban: ChoiceKey;
  pembahasan: string;
  sumberReferensi: string;
  tahunReferensi: string;
  statusAktif: boolean;
}

/** Safe question payload sent to student browser (no answer key or explanation) */
export interface StudentQuestion {
  idSoal: string;
  program: ProgramId;
  kelas: number;
  mataPelajaran: string;
  nomorSoal: number;
  narasi: string;
  pertanyaan: string;
  pilihanA: string;
  pilihanB: string;
  pilihanC: string;
  pilihanD: string;
}

export interface StudentIdentity {
  namaLengkap: string;
  ttl: string;
  nis: string;
  program: ProgramId;
  kelas: number;
  mataPelajaran: string;
}

export interface ExamAttemptRecord {
  idTransaksi: string;
  timestamp: string;
  namaLengkap: string;
  ttl: string;
  nis: string;
  program: ProgramId;
  kelas: number;
  mataPelajaran: string;
  jumlahBenar: number;
  jumlahSalah: number;
  jumlahKosong: number;
  nilai: number;
  statusKelulusan: PassStatus;
  jenisUjian: ExamType;
  percobaanKe: number;
  jawabanSiswa: Record<string, ChoiceKey | ''>;
  kunciJawaban: Record<string, ChoiceKey>;
  durasiPengerjaanDetik: number;
  submissionId?: string;
}

export interface CorrectionItem {
  nomor: number;
  jawabanSiswa: ChoiceKey | '';
  kunciJawaban: ChoiceKey;
  status: 'Benar' | 'Salah' | 'Kosong';
}

export interface ExamSubmitResponse {
  attempt: ExamAttemptRecord;
  corrections: CorrectionItem[];
  bestScore: number;
  bestStatus: PassStatus;
  canRemedial: boolean;
}

export interface StudentRosterRecord {
  nis: string;
  namaLengkap: string;
  ttl: string;
  program: ProgramId;
  kelas: number;
  izinRemedialKhusus?: boolean;
}

export interface AppConfig {
  namaPkbm: string;
  tahunPelajaran: string;
  semester: string;
  batasKelulusan: number;
  durasiUjianMenit: number;
  statusUjian: 'Aktif' | 'Nonaktif';
  pengaturanRemedial: 'Otomatis Jika Di Bawah Batas' | 'Tutup' | 'Terbuka Dengan Izin';
  informasiAplikasi: string;
  logoUrl?: string;
}

export interface AdminUserRecord {
  username: string;
  passwordSalt: string;
  passwordHash: string;
  mustChangePassword: boolean;
  updatedAt: string;
}

export interface ErrorLogRecord {
  id: string;
  timestamp: string;
  context: string;
  message: string;
}

export interface PkbmDatabaseSchema {
  DATABASE_NILAI: ExamAttemptRecord[];
  BANK_SOAL: QuestionRecord[];
  DATA_PESERTA: StudentRosterRecord[];
  PENGATURAN: AppConfig;
  ADMIN: AdminUserRecord[];
  ERROR_LOGS: ErrorLogRecord[];
}

export interface SubjectValidationResult {
  program: ProgramId;
  kelas: number;
  mataPelajaran: string;
  totalSoal: number;
  soalAktif: number;
  valid15: boolean;
  hasAllKeys: boolean;
  issues: string[];
}

export interface StudentSubjectStatusSummary {
  mataPelajaran: string;
  status: SubjectProgressStatus;
  nilaiTerakhir: number | null;
  nilaiTerbaik: number | null;
  percobaanTerakhir: number;
  lastAttempt?: ExamAttemptRecord;
}

export interface AdminDashboardStats {
  totalPeserta: number;
  totalPengiriman: number;
  totalSudahUjian: number;
  totalBelumUjian: number;
  totalLulus: number;
  totalRemedial: number;
  rataRataNilai: number;
}
