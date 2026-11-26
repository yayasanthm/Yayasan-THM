import test from 'node:test';
import assert from 'node:assert/strict';
import {
  QUESTIONS_PER_SUBJECT,
  computeBestAttemptByKey,
  computeStudentSubjectSummaries,
  formatScoreIndo,
  generateCsvContent,
  getAllCurriculumCombinations,
  getGradesForProgram,
  getSubjectsForProgram,
  gradeExamAnswers,
  gradeExamFromKeyMap,
  parseCsvRows,
  sortQuestionsFixedOrder,
  stripKeysForStudent,
  validateStudentIdentity,
  validateSubjectQuestionSet,
} from './examLogic';
import { hashPasswordWithSalt, verifyPasswordWithSalt } from './authCrypto';
import { INITIAL_BANK_SOAL } from '../data/questions/index';
import { GAS_FILES } from '../data/gasBundle';
import type { ChoiceKey, ExamAttemptRecord } from '../types/exam';

test('curriculum structure matches Paket A, B, C specification', () => {
  assert.deepEqual(getGradesForProgram('Paket A'), [4, 5, 6]);
  assert.deepEqual(getGradesForProgram('Paket B'), [7, 8, 9]);
  assert.deepEqual(getGradesForProgram('Paket C'), [10, 11, 12]);

  assert.deepEqual(getSubjectsForProgram('Paket A'), [
    'PAI',
    'PKN',
    'Bahasa Indonesia',
    'Matematika',
    'IPA',
    'IPS',
  ]);
  assert.deepEqual(getSubjectsForProgram('Paket B'), [
    'PAI',
    'PKN',
    'Bahasa Indonesia',
    'Matematika',
    'IPA',
    'IPS',
    'Bahasa Inggris',
  ]);
  assert.deepEqual(getSubjectsForProgram('Paket C'), [
    'PAI',
    'PKN',
    'Bahasa Indonesia',
    'IPS',
    'Bahasa Inggris',
  ]);
});

test('all 54 program/class/subject combinations have exactly 15 unique, valid questions', () => {
  const combos = getAllCurriculumCombinations();
  assert.equal(combos.length, 54);
  assert.equal(INITIAL_BANK_SOAL.length, 54 * 15);

  const seenQuestions = new Set<string>();
  const seenIds = new Set<string>();
  for (const combo of combos) {
    const validation = validateSubjectQuestionSet(
      combo.program,
      combo.kelas,
      combo.mataPelajaran,
      INITIAL_BANK_SOAL
    );
    assert.equal(
      validation.valid15,
      true,
      `${combo.program} K${combo.kelas} ${combo.mataPelajaran} invalid: ${validation.issues.join('; ')}`
    );
    assert.equal(validation.hasAllKeys, true);

    const setQuestions = INITIAL_BANK_SOAL.filter(
      (q) =>
        q.program === combo.program &&
        q.kelas === combo.kelas &&
        q.mataPelajaran === combo.mataPelajaran
    );
    const keyCounts: Record<ChoiceKey, number> = { A: 0, B: 0, C: 0, D: 0 };
    for (const q of setQuestions) {
      assert.ok(!seenIds.has(q.idSoal), `Duplicate idSoal: ${q.idSoal}`);
      seenIds.add(q.idSoal);
      const distinctOptions = new Set([
        q.pilihanA.trim(),
        q.pilihanB.trim(),
        q.pilihanC.trim(),
        q.pilihanD.trim(),
      ]);
      assert.equal(distinctOptions.size, 4, `Duplicate choice options in ${q.idSoal}`);
      assert.ok(q.pembahasan.trim().length > 5, `Missing explanation for ${q.idSoal}`);
      assert.ok(q.sumberReferensi.trim().length > 5, `Missing source for ${q.idSoal}`);
      const key = `${q.pertanyaan.trim()}__${q.pilihanA.trim()}`;
      assert.ok(!seenQuestions.has(key), `Duplicate question across classes/subjects: ${q.idSoal}`);
      seenQuestions.add(key);
      keyCounts[q.kunciJawaban]++;
    }
    assert.ok(keyCounts.A >= 3 && keyCounts.B >= 3 && keyCounts.C >= 3 && keyCounts.D >= 3,
      `Unbalanced keys in ${combo.program} K${combo.kelas} ${combo.mataPelajaran}: ${JSON.stringify(keyCounts)}`);
  }
});

test('questions keep fixed deterministic order 1..15 and stripKeysForStudent omits answers', () => {
  const sample = INITIAL_BANK_SOAL.filter(
    (q) => q.program === 'Paket B' && q.kelas === 8 && q.mataPelajaran === 'Matematika'
  );
  const reversed = [...sample].reverse();
  const sorted = sortQuestionsFixedOrder(reversed);
  assert.deepEqual(
    sorted.map((q) => q.nomorSoal),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]
  );

  const safeForStudent = stripKeysForStudent(sorted);
  assert.equal(safeForStudent.length, 15);
  assert.equal('kunciJawaban' in safeForStudent[0], false);
  assert.equal('pembahasan' in safeForStudent[0], false);
});

test('grading formula (benar / 15) * 100 and passing threshold 70', () => {
  const sample = sortQuestionsFixedOrder(
    INITIAL_BANK_SOAL.filter(
      (q) => q.program === 'Paket A' && q.kelas === 4 && q.mataPelajaran === 'Matematika'
    )
  );
  assert.equal(sample.length, QUESTIONS_PER_SUBJECT);

  const makeAnswers = (correctCount: number, wrongCount: number) => {
    const map: Record<string, ChoiceKey | ''> = {};
    sample.forEach((q, i) => {
      if (i < correctCount) {
        map[String(q.nomorSoal)] = q.kunciJawaban;
      } else if (i < correctCount + wrongCount) {
        map[String(q.nomorSoal)] = q.kunciJawaban === 'A' ? 'B' : 'A';
      } else {
        map[String(q.nomorSoal)] = '';
      }
    });
    return map;
  };

  const perfect = gradeExamAnswers(sample, makeAnswers(15, 0), 70);
  assert.equal(perfect.nilai, 100);
  assert.equal(perfect.statusKelulusan, 'LULUS');
  assert.equal(formatScoreIndo(perfect.nilai), '100');

  const twelve = gradeExamAnswers(sample, makeAnswers(12, 3), 70);
  assert.equal(twelve.nilai, 80);
  assert.equal(twelve.statusKelulusan, 'LULUS');

  const ten = gradeExamAnswers(sample, makeAnswers(10, 2), 70);
  assert.equal(ten.nilai, 66.67);
  assert.equal(ten.jumlahKosong, 3);
  assert.equal(ten.statusKelulusan, 'REMEDIAL');
  assert.equal(formatScoreIndo(ten.nilai), '66,67');

  const eight = gradeExamAnswers(sample, makeAnswers(8, 7), 70);
  assert.equal(eight.nilai, 53.33);
  assert.equal(eight.statusKelulusan, 'REMEDIAL');

  const keyMap = Object.fromEntries(sample.map((q) => [String(q.nomorSoal), q.kunciJawaban]));
  const fromMap = gradeExamFromKeyMap(keyMap, makeAnswers(12, 3), 70);
  assert.equal(fromMap.nilai, 80);
  assert.equal(fromMap.jumlahBenar, 12);
  assert.equal(fromMap.statusKelulusan, 'LULUS');
});

test('remedial attempt preserves first attempt and calculates best score accurately', () => {
  const base: Omit<
    ExamAttemptRecord,
    'idTransaksi' | 'nilai' | 'statusKelulusan' | 'jenisUjian' | 'percobaanKe'
  > = {
    timestamp: '2026-11-23T08:00:00Z',
    namaLengkap: 'Budi Santoso',
    ttl: 'Bekasi, 10 Mei 2011',
    nis: 'PB-08-999',
    program: 'Paket B',
    kelas: 8,
    mataPelajaran: 'Matematika',
    jumlahBenar: 8,
    jumlahSalah: 7,
    jumlahKosong: 0,
    jawabanSiswa: {},
    kunciJawaban: {},
    durasiPengerjaanDetik: 600,
  };

  const attempts: ExamAttemptRecord[] = [
    {
      ...base,
      idTransaksi: 'TRX-1',
      nilai: 53.33,
      statusKelulusan: 'REMEDIAL',
      jenisUjian: 'Utama',
      percobaanKe: 1,
    },
    {
      ...base,
      idTransaksi: 'TRX-2',
      jumlahBenar: 12,
      jumlahSalah: 3,
      nilai: 80,
      statusKelulusan: 'LULUS',
      jenisUjian: 'Remedial',
      percobaanKe: 2,
    },
  ];

  const summaries = computeStudentSubjectSummaries(attempts, 'PB-08-999', 'Paket B', 8, 70);
  const math = summaries.find((s) => s.mataPelajaran === 'Matematika');
  assert.ok(math);
  assert.equal(math.status, 'Lulus');
  assert.equal(math.nilaiTerbaik, 80);
  assert.equal(math.percobaanTerakhir, 2);

  const bestMap = computeBestAttemptByKey(attempts);
  const entry = bestMap.get('pb-08-999__Paket B__8__Matematika');
  assert.ok(entry);
  assert.equal(entry.totalAttempts, 2);
  assert.equal(entry.bestScore, 80);
});

test('student identity validation rejects empty fields and mismatched subjects', () => {
  assert.equal(
    validateStudentIdentity({
      namaLengkap: '',
      ttl: 'Bekasi, 1 Mei 2012',
      nis: '001',
      program: 'Paket A',
      kelas: 4,
      mataPelajaran: 'IPA',
    }).valid,
    false
  );
  assert.equal(
    validateStudentIdentity({
      namaLengkap: 'Ani',
      ttl: 'Bekasi, 1 Mei 2012',
      nis: '001',
      program: 'Paket A',
      kelas: 4,
      mataPelajaran: 'Bahasa Inggris',
    }).valid,
    false
  );
  assert.equal(
    validateStudentIdentity({
      namaLengkap: 'Ani',
      ttl: 'Bekasi, 1 Mei 2012',
      nis: '001',
      program: 'Paket C',
      kelas: 12,
      mataPelajaran: 'IPS',
    }).valid,
    true
  );
  assert.equal(
    validateStudentIdentity({
      namaLengkap: 'Ani',
      ttl: 'Bekasi, 1 Mei 2012',
      nis: '001',
      program: 'Paket C',
      kelas: 10,
      mataPelajaran: 'PAI',
    }).valid,
    true
  );
});

test('CSV generation and parsing roundtrip preserves commas and quotes', () => {
  const csv = generateCsvContent(
    ['Nama', 'Catatan'],
    [['Siti, M.Pd', 'Jawaban "A" benar']]
  );
  const parsed = parseCsvRows(csv);
  assert.equal(parsed.length, 2);
  assert.deepEqual(parsed[1], ['Siti, M.Pd', 'Jawaban "A" benar']);
});

test('salted scrypt password hashing verifies correct password and rejects wrong one', () => {
  const { salt, hash } = hashPasswordWithSalt('Muzakki#2026');
  assert.equal(verifyPasswordWithSalt('Muzakki#2026', salt, hash), true);
  assert.equal(verifyPasswordWithSalt('SalahPassword', salt, hash), false);
});

test('GAS bundle .gs and .html files have unique base names, valid syntax, and valid Index.html includes', async () => {
  const vm = await import('node:vm');
  const codeFiles = GAS_FILES.filter(
    (f) => f.filename.endsWith('.gs') || f.filename.endsWith('.html')
  );
  const baseNames = new Set<string>();
  for (const file of codeFiles) {
    const base = file.filename.replace(/\.(gs|html)$/, '').toLowerCase();
    assert.ok(
      !baseNames.has(base),
      `Duplicate GAS base filename detected: ${file.filename}`
    );
    baseNames.add(base);

    if (file.filename.endsWith('.gs')) {
      assert.doesNotThrow(
        () => new vm.Script(file.code, { filename: file.filename }),
        `Syntax error in ${file.filename}`
      );
    }
  }

  const configGs = GAS_FILES.find((f) => f.filename === 'Config.gs');
  const codeGs = GAS_FILES.find((f) => f.filename === 'Code.gs');
  const scriptHtml = GAS_FILES.find((f) => f.filename === 'Script.html');
  assert.ok(configGs?.code.includes('extractSpreadsheetId_'));
  assert.ok(codeGs?.code.includes('function setupSemua()'));
  assert.ok(codeGs?.code.includes('function onOpen()'));
  assert.ok(scriptHtml);
  const innerJs = scriptHtml.code.replace(/^<script>/, '').replace(/<\/script>\s*$/, '');
  assert.doesNotThrow(
    () => new vm.Script(innerJs, { filename: 'Script.html' }),
    'Syntax error in Script.html'
  );
  const combinedGs = GAS_FILES.filter((f) => f.filename.endsWith('.gs'))
    .map((f) => f.code)
    .join('\n\n');
  assert.doesNotThrow(
    () => new vm.Script(combinedGs, { filename: 'Kode.gs' }),
    'Syntax error in combined Kode.gs'
  );

  const indexHtml = GAS_FILES.find((f) => f.filename === 'Index.html');
  assert.ok(indexHtml);
  const htmlBases = new Set(
    GAS_FILES.filter((f) => f.filename.endsWith('.html')).map((f) =>
      f.filename.replace(/\.html$/, '')
    )
  );
  const includeMatches = [...indexHtml.code.matchAll(/include\('([^']+)'\)/g)].map((m) => m[1]);
  assert.ok(includeMatches.length >= 6);
  for (const inc of includeMatches) {
    assert.ok(htmlBases.has(inc), `Index.html include('${inc}') missing matching .html file`);
  }
});
