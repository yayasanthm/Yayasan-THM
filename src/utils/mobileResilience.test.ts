import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBuiltInAnswerKeysFallback,
  buildBuiltInAvailabilityFallback,
  buildBuiltInExamPaperFallback,
  isAutomatedTestRecord,
  isLegacyDummyStudent,
  isPermissionDeniedError,
  isTransientFirestoreReadError,
  parseStoredActiveExam,
  withReadTimeout,
} from './mobileResilience';
import { INITIAL_DATA_PESERTA } from '../data/questions/index';
import { getAllCurriculumCombinations } from './examLogic';

test('error classifiers distinguish permission-denied from transient offline/network errors', () => {
  assert.equal(
    isPermissionDeniedError(new Error('Missing or insufficient permissions.')),
    true
  );
  assert.equal(
    isPermissionDeniedError(
      new Error(JSON.stringify({ error: 'permission-denied', operationType: 'get' }))
    ),
    true
  );
  assert.equal(
    isTransientFirestoreReadError(new Error('Missing or insufficient permissions.')),
    false
  );

  assert.equal(
    isTransientFirestoreReadError(new Error('Failed to get document because the client is offline.')),
    true
  );
  assert.equal(
    isTransientFirestoreReadError({ code: 'unavailable', message: 'Service unavailable' }),
    true
  );
  assert.equal(
    isTransientFirestoreReadError(new Error('Firestore read timeout after 8000ms')),
    true
  );
});

test('withReadTimeout rejects stalled reads and resolves timely reads', async () => {
  const fast = await withReadTimeout(Promise.resolve('ok'), 200, 'fast');
  assert.equal(fast, 'ok');

  await assert.rejects(
    () => withReadTimeout(new Promise(() => {}), 20, 'stalled'),
    /timeout after 20ms/
  );
});

test('parseStoredActiveExam discards corrupted or empty sessions and preserves valid sessions', () => {
  assert.equal(parseStoredActiveExam(null), null);
  assert.equal(parseStoredActiveExam('{bad json'), null);
  assert.equal(
    parseStoredActiveExam(
      JSON.stringify({
        identity: { program: 'Paket B', kelas: 7, mataPelajaran: 'IPS' },
        questions: [],
      })
    ),
    null
  );

  const valid = parseStoredActiveExam(
    JSON.stringify({
      identity: {
        namaLengkap: 'Siswa Satu',
        ttl: 'Jakarta, 1 Jan 2010',
        nis: '001',
        program: 'Paket B',
        kelas: 7,
        mataPelajaran: 'IPS',
      },
      questions: [
        {
          idSoal: 'Q1',
          program: 'Paket B',
          kelas: 7,
          mataPelajaran: 'IPS',
          nomorSoal: 1,
          narasi: '',
          pertanyaan: 'Contoh soal?',
          pilihanA: 'A',
          pilihanB: 'B',
          pilihanC: 'C',
          pilihanD: 'D',
        },
      ],
      currentIndex: 5,
    })
  );
  assert.ok(valid);
  assert.equal(valid.questions.length, 1);
  assert.equal(valid.currentIndex, 0);
});

test('built-in fallbacks produce valid 15-question papers and keys for all 54 subjects', () => {
  const combos = getAllCurriculumCombinations();
  assert.equal(combos.length, 54);
  for (const combo of combos) {
    const questions = buildBuiltInExamPaperFallback(
      combo.program,
      combo.kelas,
      combo.mataPelajaran
    );
    assert.equal(questions.length, 15);
    const keys = buildBuiltInAnswerKeysFallback(
      combo.program,
      combo.kelas,
      combo.mataPelajaran
    );
    assert.equal(Object.keys(keys).length, 15);
  }

  const avail = buildBuiltInAvailabilityFallback('Paket B', 7);
  assert.equal(avail.length, 7);
  assert.ok(avail.every((item) => item.tersedia && item.jumlahSoal === 15));
});

test('no dummy student roster is seeded and legacy dummy/test detectors match only dummy rows', () => {
  assert.equal(INITIAL_DATA_PESERTA.length, 0);
  assert.equal(isLegacyDummyStudent('PA-04-001', 'Ahmad Fauzan'), true);
  assert.equal(isLegacyDummyStudent('PA-04-001', 'Peserta Asli'), false);
  assert.equal(isAutomatedTestRecord('CLOUD-TEST-123', 'Test'), true);
  assert.equal(isAutomatedTestRecord('2026001', 'Siti Nurhaliza'), false);
});
