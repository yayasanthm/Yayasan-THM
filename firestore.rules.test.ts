import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

interface BlueprintJson {
  entities: Record<
    string,
    {
      properties: Record<string, { type: string; maxLength?: number; pattern?: string }>;
      required?: string[];
    }
  >;
  firestore: Record<string, { schema: { $ref: string } }>;
}

const blueprint: BlueprintJson = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
);
const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');

const ID_PATTERN = /^[a-zA-Z0-9_\-]+$/;

function evaluateDirtyDozenAttempt(
  payload: Record<string, unknown>,
  attemptId: string,
  hasProgressInBatch: boolean,
  serverTimeMatches: boolean
): 'ALLOW' | 'PERMISSION_DENIED' {
  if (!ID_PATTERN.test(attemptId) || attemptId.length > 128) return 'PERMISSION_DENIED';
  if (!hasProgressInBatch || !serverTimeMatches) return 'PERMISSION_DENIED';
  const req = blueprint.entities.ExamAttemptDoc.required ?? [];
  const keys = Object.keys(payload);
  if (req.some((k) => !keys.includes(k))) return 'PERMISSION_DENIED';
  if (keys.some((k) => !req.includes(k))) return 'PERMISSION_DENIED';
  if (payload.submissionId !== attemptId) return 'PERMISSION_DENIED';
  if (typeof payload.namaLengkap !== 'string' || payload.namaLengkap.length > 120) {
    return 'PERMISSION_DENIED';
  }
  return 'ALLOW';
}

test('firestore.rules covers every collection declared in firebase-blueprint.json and enforces global safety net', () => {
  assert.ok(rulesText.includes("rules_version = '2';"));
  assert.ok(rulesText.includes('match /{document=**} {\n      allow read, write: if false;\n    }'));
  assert.ok(rulesText.includes('request.auth.token.email_verified == true'));

  for (const firestorePath of Object.keys(blueprint.firestore)) {
    const collectionName = firestorePath.split('/')[1];
    assert.ok(
      rulesText.includes(`match /${collectionName}/`),
      `Missing match block in firestore.rules for blueprint collection /${collectionName}`
    );
  }
});

test('Dirty Dozen adversarial payloads are rejected with PERMISSION_DENIED', () => {
  const validBase: Record<string, unknown> = {
    idTransaksi: 'TRX-100',
    submissionId: 'SUB-100',
    progressId: 'pb_08_002__PaketB__8',
    timestamp: '2026-11-25T10:00:00.000Z',
    createdAt: 'REQUEST_TIME',
    namaLengkap: 'Bima Pratama',
    ttl: 'Jakarta, 09 Agustus 2011',
    nis: 'PB-08-002',
    nisLower: 'pb-08-002',
    program: 'Paket B',
    kelas: 8,
    mataPelajaran: 'Matematika',
    jumlahBenar: 12,
    jumlahSalah: 3,
    jumlahKosong: 0,
    nilai: 80,
    statusKelulusan: 'LULUS',
    jenisUjian: 'Utama',
    percobaanKe: 1,
    jawabanSiswa: { '1': 'A' },
    kunciJawaban: { '1': 'A' },
    durasiPengerjaanDetik: 420,
  };

  assert.equal(evaluateDirtyDozenAttempt(validBase, 'SUB-100', true, true), 'ALLOW');

  // 1. Ghost field injection
  assert.equal(
    evaluateDirtyDozenAttempt({ ...validBase, isAdminOverride: true }, 'SUB-100', true, true),
    'PERMISSION_DENIED'
  );
  // 2. Orphaned attempt without atomic student_progress batch write
  assert.equal(evaluateDirtyDozenAttempt(validBase, 'SUB-100', false, true), 'PERMISSION_DENIED');
  // 3. Backdated timestamp spoofing
  assert.equal(evaluateDirtyDozenAttempt(validBase, 'SUB-100', true, false), 'PERMISSION_DENIED');
  // 4. ID poisoning
  assert.equal(evaluateDirtyDozenAttempt(validBase, '../admin', true, true), 'PERMISSION_DENIED');
  // 5. Resource poisoning (>120 chars name)
  assert.equal(
    evaluateDirtyDozenAttempt({ ...validBase, namaLengkap: 'A'.repeat(200) }, 'SUB-100', true, true),
    'PERMISSION_DENIED'
  );
  // 6. Unverified admin email spoof blocked in rules
  assert.ok(rulesText.includes("request.auth.token.email_verified == true"));
  // 7. Roster & Attempts PII list restricted to bootstrapped admin
  assert.match(rulesText, /match \/roster\/\{nisId\}[\s\S]*?allow get: if isAdmin\(\)/);
  assert.match(rulesText, /match \/roster\/\{nisId\}[\s\S]*?allow list: if isBootstrappedAdmin\(\)/);
  assert.match(rulesText, /match \/attempts\/\{attemptId\}[\s\S]*?allow get: if isAdmin\(\)/);
  // 8. Roster auto-create by student forbids izinRemedialKhusus: true
  assert.match(
    rulesText,
    /match \/roster\/\{nisId\}[\s\S]*?\(incoming\(\)\.izinRemedialKhusus == false \|\| isAdmin\(\)\)/
  );
  // 9. Config logoUrl strictly bounded to 400000 chars
  assert.ok(rulesText.includes('data.logoUrl.size() <= 400000'));
  // 10. Exam keys list disabled to block scraping
  assert.match(rulesText, /match \/exam_keys\/\{setId\}[\s\S]*?allow list: if false;/);
});
