import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PkbmDatabase } from './database';

test('concurrent student exam submissions preserve all records without data loss or overwrites', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pkbm-db-test-'));
  const dbPath = path.join(tmpDir, 'test_db.json');
  const db = new PkbmDatabase(dbPath);

  try {
    const { questions } = await db.getQuestionsForExam('Paket B', 8, 'Matematika');
    assert.equal(questions.length, 15);
    assert.equal('kunciJawaban' in questions[0], false);

    // Fire 10 simultaneous exam submissions from different students
    const submissions = Array.from({ length: 10 }, (_, idx) => {
      const answers: Record<string, 'A' | 'B' | 'C' | 'D'> = {};
      questions.forEach((q) => {
        answers[String(q.nomorSoal)] = idx % 2 === 0 ? 'B' : 'A';
      });
      return db.submitExam({
        identity: {
          namaLengkap: `Peserta Simultan ${idx + 1}`,
          ttl: 'Bekasi, 1 Januari 2011',
          nis: `SIM-${idx + 1}`,
          program: 'Paket B',
          kelas: 8,
          mataPelajaran: 'Matematika',
        },
        answers,
        durasiPengerjaanDetik: 120 + idx,
        submissionId: `sub-concurrent-${idx + 1}`,
      });
    });

    const results = await Promise.all(submissions);
    assert.equal(results.length, 10);

    // Duplicate retry with same submissionId must NOT create an 11th record
    const duplicate = await db.submitExam({
      identity: {
        namaLengkap: 'Peserta Simultan 1',
        ttl: 'Bekasi, 1 Januari 2011',
        nis: 'SIM-1',
        program: 'Paket B',
        kelas: 8,
        mataPelajaran: 'Matematika',
      },
      answers: { '1': 'B' },
      durasiPengerjaanDetik: 120,
      submissionId: 'sub-concurrent-1',
    });
    assert.equal(duplicate.attempt.idTransaksi, results[0].attempt.idTransaksi);

    const dash = await db.getAdminDashboardData();
    assert.equal(dash.attempts.length, 10);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('admin login enforces salted hash and password change flow', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pkbm-auth-test-'));
  const dbPath = path.join(tmpDir, 'auth_db.json');
  const db = new PkbmDatabase(dbPath);

  try {
    await assert.rejects(() => db.loginAdmin('ADMIN', 'Salah123'));
    const session = await db.loginAdmin('ADMIN', 'Muzakki#2026');
    assert.equal(session.mustChangePassword, true);
    assert.ok(db.validateSessionToken(session.token));

    await db.changeAdminPassword('ADMIN', 'Muzakki#2026', 'BaruMuzakki#2027');
    await assert.rejects(() => db.loginAdmin('ADMIN', 'Muzakki#2026'));

    const session2 = await db.loginAdmin('ADMIN', 'BaruMuzakki#2027');
    assert.equal(session2.mustChangePassword, false);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test('updateConfig persists safe custom logoUrl and rejects unsafe protocols', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pkbm-logo-test-'));
  const dbPath = path.join(tmpDir, 'logo_db.json');
  const db = new PkbmDatabase(dbPath);

  try {
    await assert.rejects(() =>
      db.updateConfig({ logoUrl: 'javascript:alert(1)' })
    );
    const updated = await db.updateConfig({
      logoUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    });
    assert.ok(updated.logoUrl?.startsWith('data:image/png;base64,'));
    const pub = await db.getPublicConfig();
    assert.equal(pub.logoUrl, updated.logoUrl);

    const reset = await db.updateConfig({ logoUrl: '' });
    assert.equal(reset.logoUrl, '');
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
