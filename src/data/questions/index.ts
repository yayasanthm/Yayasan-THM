import type { AppConfig, ChoiceKey, QuestionRecord, StudentRosterRecord } from '../../types/exam';
import { QUESTIONS_PAI } from './pai';
import { QUESTIONS_PAKET_A } from './paketA';
import { QUESTIONS_PAKET_B } from './paketB';
import { QUESTIONS_PAKET_C_UMUM } from './paketC_umum';

const TARGET_KEY_CYCLE: ChoiceKey[] = [
  'A', 'C', 'D', 'B', 'C', 'A', 'B', 'D', 'B', 'C', 'A', 'D', 'D', 'B', 'C',
];

function deterministicKeyBalance(q: QuestionRecord): QuestionRecord {
  const subjectKey = `${q.program}-${q.kelas}-${q.mataPelajaran}`;
  const sum = Array.from(subjectKey).reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const targetKey = TARGET_KEY_CYCLE[(q.nomorSoal - 1 + sum) % TARGET_KEY_CYCLE.length];
  if (q.kunciJawaban === targetKey) return q;

  const map: Record<ChoiceKey, string> = {
    A: q.pilihanA,
    B: q.pilihanB,
    C: q.pilihanC,
    D: q.pilihanD,
  };
  const currentCorrectText = map[q.kunciJawaban];
  map[q.kunciJawaban] = map[targetKey];
  map[targetKey] = currentCorrectText;

  return {
    ...q,
    pilihanA: map.A,
    pilihanB: map.B,
    pilihanC: map.C,
    pilihanD: map.D,
    kunciJawaban: targetKey,
  };
}

export const INITIAL_BANK_SOAL: QuestionRecord[] = [
  ...QUESTIONS_PAI,
  ...QUESTIONS_PAKET_A,
  ...QUESTIONS_PAKET_B,
  ...QUESTIONS_PAKET_C_UMUM,
].map(deterministicKeyBalance);

export const INITIAL_PENGATURAN: AppConfig = {
  namaPkbm: 'PKBM Muzakki',
  tahunPelajaran: '2025/2026',
  semester: 'Ganjil',
  batasKelulusan: 70,
  durasiUjianMenit: 60,
  statusUjian: 'Aktif',
  pengaturanRemedial: 'Otomatis Jika Di Bawah Batas',
  informasiAplikasi:
    'Sistem Ulangan Semester PKBM Muzakki untuk program kesetaraan Paket A, Paket B, dan Paket C. Kerjakan soal dengan jujur dan teliti.',
  logoUrl: '',
};

export const INITIAL_DATA_PESERTA: StudentRosterRecord[] = [];
