import type {
  ChoiceKey,
  CorrectionItem,
  ExamAttemptRecord,
  PassStatus,
  ProgramId,
  QuestionRecord,
  StudentIdentity,
  StudentQuestion,
  StudentSubjectStatusSummary,
  SubjectValidationResult,
} from '../types/exam';

export const QUESTIONS_PER_SUBJECT = 15;

export const PROGRAM_LIST: ProgramId[] = ['Paket A', 'Paket B', 'Paket C'];

export const GRADES_BY_PROGRAM: Record<ProgramId, number[]> = {
  'Paket A': [4, 5, 6],
  'Paket B': [7, 8, 9],
  'Paket C': [10, 11, 12],
};

export const SUBJECTS_BY_PROGRAM: Record<ProgramId, string[]> = {
  'Paket A': [
    'PAI',
    'PKN',
    'Bahasa Indonesia',
    'Matematika',
    'IPA',
    'IPS',
  ],
  'Paket B': [
    'PAI',
    'PKN',
    'Bahasa Indonesia',
    'Matematika',
    'IPA',
    'IPS',
    'Bahasa Inggris',
  ],
  'Paket C': [
    'PAI',
    'PKN',
    'Bahasa Indonesia',
    'IPS',
    'Bahasa Inggris',
  ],
};

export function getSubjectSubtitle(program: ProgramId, mataPelajaran: string): string | null {
  if (program === 'Paket C' && mataPelajaran === 'IPS') {
    return 'Geografi, Sejarah, Sosiologi, Ekonomi';
  }
  if (mataPelajaran === 'PAI') {
    return 'Pendidikan Agama Islam';
  }
  return null;
}

export function getGradesForProgram(program: ProgramId): number[] {
  return GRADES_BY_PROGRAM[program] ?? [];
}

export function getSubjectsForProgram(program: ProgramId): string[] {
  return SUBJECTS_BY_PROGRAM[program] ?? [];
}

export function isValidProgramClassSubject(
  program: string,
  kelas: number,
  mataPelajaran: string
): boolean {
  if (!PROGRAM_LIST.includes(program as ProgramId)) return false;
  const p = program as ProgramId;
  if (!GRADES_BY_PROGRAM[p].includes(kelas)) return false;
  if (!SUBJECTS_BY_PROGRAM[p].includes(mataPelajaran)) return false;
  return true;
}

export function getAllCurriculumCombinations(): Array<{
  program: ProgramId;
  kelas: number;
  mataPelajaran: string;
}> {
  const combos: Array<{ program: ProgramId; kelas: number; mataPelajaran: string }> = [];
  for (const program of PROGRAM_LIST) {
    for (const kelas of GRADES_BY_PROGRAM[program]) {
      for (const mataPelajaran of SUBJECTS_BY_PROGRAM[program]) {
        combos.push({ program, kelas, mataPelajaran });
      }
    }
  }
  return combos;
}

/**
 * Guarantees fixed deterministic ordering 1..15.
 * Never shuffles questions or choices.
 */
export function sortQuestionsFixedOrder<T extends { nomorSoal: number }>(questions: T[]): T[] {
  return [...questions].sort((a, b) => a.nomorSoal - b.nomorSoal);
}

export function stripKeysForStudent(questions: QuestionRecord[]): StudentQuestion[] {
  return sortQuestionsFixedOrder(questions).map((q) => ({
    idSoal: q.idSoal,
    program: q.program,
    kelas: q.kelas,
    mataPelajaran: q.mataPelajaran,
    nomorSoal: q.nomorSoal,
    narasi: q.narasi,
    pertanyaan: q.pertanyaan,
    pilihanA: q.pilihanA,
    pilihanB: q.pilihanB,
    pilihanC: q.pilihanC,
    pilihanD: q.pilihanD,
  }));
}

export function validateStudentIdentity(identity: Partial<StudentIdentity>): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!identity.namaLengkap || !identity.namaLengkap.trim()) {
    errors.push('Nama Lengkap tidak boleh kosong.');
  }
  if (!identity.ttl || !identity.ttl.trim()) {
    errors.push('Tempat, Tanggal Lahir (TTL) tidak boleh kosong.');
  }
  if (!identity.nis || !identity.nis.trim()) {
    errors.push('NIS atau Nomor Ujian tidak boleh kosong.');
  }
  if (
    !identity.program ||
    typeof identity.kelas !== 'number' ||
    !identity.mataPelajaran ||
    !isValidProgramClassSubject(identity.program, identity.kelas, identity.mataPelajaran)
  ) {
    errors.push('Program, Kelas, dan Mata Pelajaran tidak valid.');
  }
  return { valid: errors.length === 0, errors };
}

export function roundToTwoDecimals(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatScoreIndo(score: number): string {
  const rounded = roundToTwoDecimals(score);
  if (Number.isInteger(rounded)) {
    return String(rounded);
  }
  return rounded.toFixed(2).replace('.', ',');
}

export function gradeExamAnswers(
  orderedQuestions: QuestionRecord[],
  studentAnswers: Record<string, ChoiceKey | ''>,
  passingThreshold: number
): {
  jumlahBenar: number;
  jumlahSalah: number;
  jumlahKosong: number;
  nilai: number;
  statusKelulusan: PassStatus;
  corrections: CorrectionItem[];
  normalizedAnswers: Record<string, ChoiceKey | ''>;
  answerKeysMap: Record<string, ChoiceKey>;
} {
  const sorted = sortQuestionsFixedOrder(orderedQuestions);
  const total = sorted.length || QUESTIONS_PER_SUBJECT;
  let jumlahBenar = 0;
  let jumlahSalah = 0;
  let jumlahKosong = 0;
  const corrections: CorrectionItem[] = [];
  const normalizedAnswers: Record<string, ChoiceKey | ''> = {};
  const answerKeysMap: Record<string, ChoiceKey> = {};

  for (const q of sorted) {
    const keyNum = String(q.nomorSoal);
    const rawAns = (studentAnswers[keyNum] ?? '').toString().trim().toUpperCase();
    const validAns: ChoiceKey | '' =
      rawAns === 'A' || rawAns === 'B' || rawAns === 'C' || rawAns === 'D' ? rawAns : '';
    normalizedAnswers[keyNum] = validAns;
    answerKeysMap[keyNum] = q.kunciJawaban;

    if (!validAns) {
      jumlahKosong += 1;
      corrections.push({
        nomor: q.nomorSoal,
        jawabanSiswa: '',
        kunciJawaban: q.kunciJawaban,
        status: 'Kosong',
      });
    } else if (validAns === q.kunciJawaban) {
      jumlahBenar += 1;
      corrections.push({
        nomor: q.nomorSoal,
        jawabanSiswa: validAns,
        kunciJawaban: q.kunciJawaban,
        status: 'Benar',
      });
    } else {
      jumlahSalah += 1;
      corrections.push({
        nomor: q.nomorSoal,
        jawabanSiswa: validAns,
        kunciJawaban: q.kunciJawaban,
        status: 'Salah',
      });
    }
  }

  const nilai = roundToTwoDecimals((jumlahBenar / total) * 100);
  const statusKelulusan: PassStatus = nilai >= passingThreshold ? 'LULUS' : 'REMEDIAL';

  return {
    jumlahBenar,
    jumlahSalah,
    jumlahKosong,
    nilai,
    statusKelulusan,
    corrections,
    normalizedAnswers,
    answerKeysMap,
  };
}

export function gradeExamFromKeyMap(
  answerKeysMap: Record<string, ChoiceKey>,
  studentAnswers: Record<string, ChoiceKey | ''>,
  passingThreshold: number
): {
  jumlahBenar: number;
  jumlahSalah: number;
  jumlahKosong: number;
  nilai: number;
  statusKelulusan: PassStatus;
  corrections: CorrectionItem[];
  normalizedAnswers: Record<string, ChoiceKey | ''>;
  cleanKeysMap: Record<string, ChoiceKey>;
} {
  const numbers = Object.keys(answerKeysMap)
    .map((k) => Number(k))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= QUESTIONS_PER_SUBJECT)
    .sort((a, b) => a - b);

  const total = numbers.length || QUESTIONS_PER_SUBJECT;
  let jumlahBenar = 0;
  let jumlahSalah = 0;
  let jumlahKosong = 0;
  const corrections: CorrectionItem[] = [];
  const normalizedAnswers: Record<string, ChoiceKey | ''> = {};
  const cleanKeysMap: Record<string, ChoiceKey> = {};

  for (const num of numbers) {
    const keyNum = String(num);
    const correctKey = answerKeysMap[keyNum];
    cleanKeysMap[keyNum] = correctKey;
    const rawAns = (studentAnswers[keyNum] ?? '').toString().trim().toUpperCase();
    const validAns: ChoiceKey | '' =
      rawAns === 'A' || rawAns === 'B' || rawAns === 'C' || rawAns === 'D' ? rawAns : '';
    normalizedAnswers[keyNum] = validAns;

    if (!validAns) {
      jumlahKosong += 1;
      corrections.push({
        nomor: num,
        jawabanSiswa: '',
        kunciJawaban: correctKey,
        status: 'Kosong',
      });
    } else if (validAns === correctKey) {
      jumlahBenar += 1;
      corrections.push({
        nomor: num,
        jawabanSiswa: validAns,
        kunciJawaban: correctKey,
        status: 'Benar',
      });
    } else {
      jumlahSalah += 1;
      corrections.push({
        nomor: num,
        jawabanSiswa: validAns,
        kunciJawaban: correctKey,
        status: 'Salah',
      });
    }
  }

  const nilai = roundToTwoDecimals((jumlahBenar / total) * 100);
  const statusKelulusan: PassStatus = nilai >= passingThreshold ? 'LULUS' : 'REMEDIAL';

  return {
    jumlahBenar,
    jumlahSalah,
    jumlahKosong,
    nilai,
    statusKelulusan,
    corrections,
    normalizedAnswers,
    cleanKeysMap,
  };
}

export function validateSubjectQuestionSet(
  program: ProgramId,
  kelas: number,
  mataPelajaran: string,
  questions: QuestionRecord[]
): SubjectValidationResult {
  const filtered = sortQuestionsFixedOrder(
    questions.filter(
      (q) => q.program === program && q.kelas === kelas && q.mataPelajaran === mataPelajaran
    )
  );
  const issues: string[] = [];
  if (filtered.length !== QUESTIONS_PER_SUBJECT) {
    issues.push(
      `Jumlah soal saat ini ${filtered.length}, wajib tepat ${QUESTIONS_PER_SUBJECT} soal.`
    );
  }
  const seenNumbers = new Set<number>();
  let hasAllKeys = filtered.length === QUESTIONS_PER_SUBJECT;

  for (let i = 1; i <= QUESTIONS_PER_SUBJECT; i++) {
    const match = filtered.find((q) => q.nomorSoal === i);
    if (!match) {
      issues.push(`Nomor soal ${i} belum tersedia.`);
      hasAllKeys = false;
    }
  }

  for (const q of filtered) {
    if (seenNumbers.has(q.nomorSoal)) {
      issues.push(`Duplikat nomor soal ${q.nomorSoal}.`);
    }
    seenNumbers.add(q.nomorSoal);
    if (!['A', 'B', 'C', 'D'].includes(q.kunciJawaban)) {
      issues.push(`Soal nomor ${q.nomorSoal} belum memiliki kunci jawaban valid.`);
      hasAllKeys = false;
    }
    if (!q.pertanyaan.trim() || !q.pilihanA.trim() || !q.pilihanB.trim() || !q.pilihanC.trim() || !q.pilihanD.trim()) {
      issues.push(`Soal nomor ${q.nomorSoal} memiliki pertanyaan atau pilihan yang kosong.`);
    }
  }

  const soalAktif = filtered.filter((q) => q.statusAktif).length;
  return {
    program,
    kelas,
    mataPelajaran,
    totalSoal: filtered.length,
    soalAktif,
    valid15: filtered.length === QUESTIONS_PER_SUBJECT && issues.length === 0,
    hasAllKeys,
    issues,
  };
}

export function computeStudentSubjectSummaries(
  attempts: ExamAttemptRecord[],
  nis: string,
  program: ProgramId,
  kelas: number,
  passingThreshold: number
): StudentSubjectStatusSummary[] {
  const normalizedNis = nis.trim().toLowerCase();
  const subjects = getSubjectsForProgram(program);

  return subjects.map((mataPelajaran) => {
    const matching = attempts
      .filter(
        (a) =>
          a.nis.trim().toLowerCase() === normalizedNis &&
          a.program === program &&
          a.kelas === kelas &&
          a.mataPelajaran === mataPelajaran
      )
      .sort((a, b) => a.percobaanKe - b.percobaanKe);

    if (matching.length === 0) {
      return {
        mataPelajaran,
        status: 'Belum dikerjakan',
        nilaiTerakhir: null,
        nilaiTerbaik: null,
        percobaanTerakhir: 0,
      };
    }

    const lastAttempt = matching[matching.length - 1];
    const bestScore = Math.max(...matching.map((m) => m.nilai));
    const status = bestScore >= passingThreshold ? 'Lulus' : 'Remedial';

    return {
      mataPelajaran,
      status,
      nilaiTerakhir: lastAttempt.nilai,
      nilaiTerbaik: bestScore,
      percobaanTerakhir: lastAttempt.percobaanKe,
      lastAttempt,
    };
  });
}

export function computeBestAttemptByKey(attempts: ExamAttemptRecord[]): Map<string, {
  bestAttempt: ExamAttemptRecord;
  bestScore: number;
  totalAttempts: number;
  allAttempts: ExamAttemptRecord[];
}> {
  const grouped = new Map<string, ExamAttemptRecord[]>();
  for (const a of attempts) {
    const key = `${a.nis.trim().toLowerCase()}__${a.program}__${a.kelas}__${a.mataPelajaran}`;
    const arr = grouped.get(key) ?? [];
    arr.push(a);
    grouped.set(key, arr);
  }

  const result = new Map<
    string,
    {
      bestAttempt: ExamAttemptRecord;
      bestScore: number;
      totalAttempts: number;
      allAttempts: ExamAttemptRecord[];
    }
  >();

  for (const [key, list] of grouped.entries()) {
    const sorted = [...list].sort((a, b) => a.percobaanKe - b.percobaanKe);
    let best = sorted[0];
    for (const item of sorted) {
      if (item.nilai > best.nilai) {
        best = item;
      }
    }
    result.set(key, {
      bestAttempt: best,
      bestScore: best.nilai,
      totalAttempts: sorted.length,
      allAttempts: sorted,
    });
  }
  return result;
}

export function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateCsvContent(headers: string[], rows: unknown[][]): string {
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((row) => row.map(escapeCsvCell).join(',')),
  ];
  return '\uFEFF' + lines.join('\r\n');
}

export function parseCsvRows(csvText: string): string[][] {
  const cleaned = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentCell.trim());
        currentCell = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentCell.trim());
        rows.push(currentRow);
        currentRow = [];
        currentCell = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentCell.trim());
        rows.push(currentRow);
        currentRow = [];
        currentCell = '';
      } else {
        currentCell += ch;
      }
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    rows.push(currentRow);
  }

  return rows.filter((r) => r.some((cell) => cell !== ''));
}
