import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSheetsSyncData,
  extractSpreadsheetId,
  formatSheetRange,
} from './googleSheetsSync';
import type { AdminDashboardPayload } from './api';
import { INITIAL_PENGATURAN } from '../data/questions/index';

test('extractSpreadsheetId parses full Google Sheets URLs and raw IDs accurately', () => {
  assert.equal(
    extractSpreadsheetId(
      'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0'
    ),
    '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'
  );
  assert.equal(
    extractSpreadsheetId('1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'),
    '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms'
  );
  assert.throws(() => extractSpreadsheetId(''));
  assert.throws(() => extractSpreadsheetId('https://example.com/not-a-sheet'));
});

test('formatSheetRange escapes single quotes and wraps sheet tab name safely', () => {
  assert.equal(formatSheetRange('REKAP_NILAI', 'A1'), "'REKAP_NILAI'!A1");
  assert.equal(formatSheetRange("Nilai 'Semester'", 'A1:Z10'), "'Nilai ''Semester'''!A1:Z10");
});

test('buildSheetsSyncData formats recap, attempts, roster, and summary tabs', () => {
  const samplePayload: AdminDashboardPayload = {
    stats: {
      totalPeserta: 1,
      totalPengiriman: 1,
      totalSudahUjian: 1,
      totalBelumUjian: 0,
      totalLulus: 1,
      totalRemedial: 0,
      rataRataNilai: 80,
    },
    config: INITIAL_PENGATURAN,
    attempts: [
      {
        idTransaksi: 'TRX-1',
        submissionId: 'SUB-1',
        timestamp: '2026-11-25T10:00:00.000Z',
        namaLengkap: 'Ahmad Fauzi',
        ttl: 'Bekasi, 12 Mei 2010',
        nis: 'PB-08-001',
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
        durasiPengerjaanDetik: 300,
      },
    ],
    recapRows: [
      {
        idTransaksi: 'TRX-1',
        submissionId: 'SUB-1',
        timestamp: '2026-11-25T10:00:00.000Z',
        namaLengkap: 'Ahmad Fauzi',
        ttl: 'Bekasi, 12 Mei 2010',
        nis: 'PB-08-001',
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
        durasiPengerjaanDetik: 300,
        nilaiTerbaik: 80,
        nilaiTerakhir: 80,
        totalPercobaan: 1,
        statusTerbaik: 'LULUS',
        riwayatPercobaan: [],
      },
    ],
    roster: [
      {
        nis: 'PB-08-001',
        namaLengkap: 'Ahmad Fauzi',
        ttl: 'Bekasi, 12 Mei 2010',
        program: 'Paket B',
        kelas: 8,
        izinRemedialKhusus: false,
        jumlahMapelDikerjakan: 1,
        totalMapelKelas: 7,
        jumlahMapelLulus: 1,
        jumlahMapelRemedial: 0,
        selesaiSemuaMapel: false,
        rataRataTerbaik: 80,
      },
    ],
    errorLogs: [],
  };

  const built = buildSheetsSyncData(samplePayload, '2026-11-25T12:00:00.000Z');
  assert.equal(built.sheets.length, 4);
  assert.equal(built.sheets[0].title, 'REKAP_NILAI');
  assert.equal(built.sheets[0].rows.length, 2);
  assert.equal(built.sheets[0].rows[1][2], 'Ahmad Fauzi');
  assert.equal(built.sheets[1].title, 'DATABASE_NILAI');
  assert.equal(built.sheets[2].title, 'DATA_PESERTA');
  assert.equal(built.sheets[3].title, 'RINGKASAN');
});
