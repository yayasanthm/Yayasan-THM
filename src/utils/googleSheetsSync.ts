import type { AdminDashboardPayload } from './api';

export const TARGET_SHEET_TABS = [
  'REKAP_NILAI',
  'DATABASE_NILAI',
  'DATA_PESERTA',
  'RINGKASAN',
] as const;

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  spreadsheetTitle: string;
  spreadsheetUrl: string;
  sheetTitles: string[];
}

export interface SheetSyncPayload {
  sheets: Array<{
    title: (typeof TARGET_SHEET_TABS)[number];
    rows: Array<Array<string | number>>;
  }>;
}

export interface SyncResultSummary {
  spreadsheetId: string;
  spreadsheetTitle: string;
  spreadsheetUrl: string;
  syncedAt: string;
  counts: {
    recapRows: number;
    attempts: number;
    roster: number;
  };
}

export function extractSpreadsheetId(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Masukkan tautan URL Google Spreadsheet atau ID Spreadsheet terlebih dahulu.');
  }

  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
  if (urlMatch && urlMatch[1]) {
    if (urlMatch[1].length < 10 || urlMatch[1].length > 128) {
      throw new Error('ID Spreadsheet di dalam URL tidak valid.');
    }
    return urlMatch[1];
  }

  if (/^[a-zA-Z0-9_-]{10,128}$/.test(trimmed)) {
    return trimmed;
  }

  throw new Error(
    'Format URL atau ID Google Spreadsheet tidak valid. Tempel link lengkap dari browser (contoh: https://docs.google.com/spreadsheets/d/...).'
  );
}

export function formatSheetRange(sheetTitle: string, cellRange: string): string {
  const safeTitle = sheetTitle.replace(/'/g, "''");
  return `'${safeTitle}'!${cellRange}`;
}

export function buildSheetsSyncData(
  dashboard: AdminDashboardPayload,
  syncedAtIso = new Date().toISOString()
): SheetSyncPayload {
  const recapHeader: Array<string | number> = [
    'No',
    'NIS / Nomor Ujian',
    'Nama Lengkap',
    'Tempat, Tanggal Lahir',
    'Program',
    'Kelas',
    'Mata Pelajaran',
    'Nilai Terbaik',
    'Nilai Terakhir',
    'Jumlah Percobaan',
    'Status Kelulusan',
    'ID Transaksi Terbaik',
    'Waktu Submit',
  ];

  const recapRows = dashboard.recapRows.map((r, idx) => [
    idx + 1,
    r.nis,
    r.namaLengkap,
    r.ttl,
    r.program,
    r.kelas,
    r.mataPelajaran,
    r.nilaiTerbaik,
    r.nilaiTerakhir,
    r.totalPercobaan,
    r.statusTerbaik,
    r.idTransaksi,
    r.timestamp,
  ]);

  const attemptsHeader: Array<string | number> = [
    'ID Transaksi',
    'Waktu Submit',
    'NIS / Nomor Ujian',
    'Nama Lengkap',
    'TTL',
    'Program',
    'Kelas',
    'Mata Pelajaran',
    'Jenis Ujian',
    'Percobaan Ke',
    'Benar',
    'Salah',
    'Kosong',
    'Nilai',
    'Status',
    'Durasi (Detik)',
  ];

  const attemptRows = dashboard.attempts.map((a) => [
    a.idTransaksi,
    a.timestamp,
    a.nis,
    a.namaLengkap,
    a.ttl,
    a.program,
    a.kelas,
    a.mataPelajaran,
    a.jenisUjian,
    a.percobaanKe,
    a.jumlahBenar,
    a.jumlahSalah,
    a.jumlahKosong,
    a.nilai,
    a.statusKelulusan,
    a.durasiPengerjaanDetik,
  ]);

  const rosterHeader: Array<string | number> = [
    'NIS / Nomor Ujian',
    'Nama Lengkap',
    'Tempat, Tanggal Lahir',
    'Program',
    'Kelas',
    'Mapel Dikerjakan',
    'Total Mapel Kelas',
    'Mapel Lulus',
    'Mapel Remedial',
    'Rata-rata Terbaik',
    'Izin Remedial Khusus',
  ];

  const rosterRows = dashboard.roster.map((p) => [
    p.nis,
    p.namaLengkap,
    p.ttl,
    p.program,
    p.kelas,
    p.jumlahMapelDikerjakan,
    p.totalMapelKelas,
    p.jumlahMapelLulus,
    p.jumlahMapelRemedial,
    p.rataRataTerbaik !== null ? p.rataRataTerbaik : '',
    p.izinRemedialKhusus ? 'Ya' : 'Tidak',
  ]);

  const summaryRows: Array<Array<string | number>> = [
    ['Keterangan', 'Nilai'],
    ['Nama Lembaga', dashboard.config.namaPkbm],
    ['Tahun Pelajaran', dashboard.config.tahunPelajaran],
    ['Semester', dashboard.config.semester],
    ['Batas Kelulusan (KKM)', dashboard.config.batasKelulusan],
    ['Total Peserta Terdaftar', dashboard.stats.totalPeserta],
    ['Total Pengiriman Ujian', dashboard.stats.totalPengiriman],
    ['Peserta Sudah Ujian', dashboard.stats.totalSudahUjian],
    ['Peserta Belum Ujian', dashboard.stats.totalBelumUjian],
    ['Mapel Lulus (Rekap)', dashboard.stats.totalLulus],
    ['Mapel Remedial (Rekap)', dashboard.stats.totalRemedial],
    ['Rata-rata Nilai Terbaik', dashboard.stats.rataRataNilai],
    ['Terakhir Disinkronkan', syncedAtIso],
  ];

  return {
    sheets: [
      { title: 'REKAP_NILAI', rows: [recapHeader, ...recapRows] },
      { title: 'DATABASE_NILAI', rows: [attemptsHeader, ...attemptRows] },
      { title: 'DATA_PESERTA', rows: [rosterHeader, ...rosterRows] },
      { title: 'RINGKASAN', rows: summaryRows },
    ],
  };
}

async function parseGoogleApiError(res: Response, fallback: string): Promise<Error> {
  try {
    const body = (await res.json()) as {
      error?: { code?: number; message?: string; status?: string };
    };
    const status = res.status;
    if (status === 401) {
      return new Error(
        'Sesi akses Google Sheets telah kedaluwarsa. Klik tombol masuk Google di halaman ini untuk menyegarkan izin.'
      );
    }
    if (status === 403) {
      return new Error(
        'Akun Google Anda tidak memiliki izin akses/edit pada Spreadsheet tersebut atau izin Google Sheets belum disetujui.'
      );
    }
    if (status === 404) {
      return new Error(
        'Google Spreadsheet tidak ditemukan. Periksa kembali link atau ID Spreadsheet Anda.'
      );
    }
    return new Error(body.error?.message || fallback);
  } catch {
    return new Error(fallback);
  }
}

export async function fetchSpreadsheetInfo(
  accessToken: string,
  spreadsheetId: string
): Promise<SpreadsheetMetadata> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=spreadsheetId,spreadsheetUrl,properties.title,sheets.properties.title`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    throw await parseGoogleApiError(res, 'Gagal membaca metadata Google Spreadsheet.');
  }
  const data = (await res.json()) as {
    spreadsheetId?: string;
    spreadsheetUrl?: string;
    properties?: { title?: string };
    sheets?: Array<{ properties?: { title?: string } }>;
  };

  return {
    spreadsheetId: data.spreadsheetId || spreadsheetId,
    spreadsheetTitle: data.properties?.title || 'Google Spreadsheet',
    spreadsheetUrl:
      data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    sheetTitles: (data.sheets || [])
      .map((s) => s.properties?.title || '')
      .filter((t) => t !== ''),
  };
}

export async function createPkbmSpreadsheet(
  accessToken: string,
  title: string
): Promise<SpreadsheetMetadata> {
  const res = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: { title },
      sheets: TARGET_SHEET_TABS.map((sheetTitle) => ({
        properties: { title: sheetTitle },
      })),
    }),
  });

  if (!res.ok) {
    throw await parseGoogleApiError(res, 'Gagal membuat Google Spreadsheet baru.');
  }

  const data = (await res.json()) as {
    spreadsheetId: string;
    spreadsheetUrl: string;
    properties?: { title?: string };
  };

  return {
    spreadsheetId: data.spreadsheetId,
    spreadsheetTitle: data.properties?.title || title,
    spreadsheetUrl:
      data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${data.spreadsheetId}/edit`,
    sheetTitles: [...TARGET_SHEET_TABS],
  };
}

export async function syncDashboardToGoogleSheet(
  accessToken: string,
  spreadsheetId: string,
  dashboard: AdminDashboardPayload
): Promise<SyncResultSummary> {
  // Always inspect actual sheet tabs first before writing
  const meta = await fetchSpreadsheetInfo(accessToken, spreadsheetId);
  const existingSet = new Set(meta.sheetTitles);
  const missingTabs = TARGET_SHEET_TABS.filter((tab) => !existingSet.has(tab));

  if (missingTabs.length > 0) {
    const addRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: missingTabs.map((tabTitle) => ({
            addSheet: { properties: { title: tabTitle } },
          })),
        }),
      }
    );
    if (!addRes.ok) {
      throw await parseGoogleApiError(addRes, 'Gagal membuat tab lembar kerja di Google Spreadsheet.');
    }
  }

  const syncedAt = new Date().toISOString();
  const payload = buildSheetsSyncData(dashboard, syncedAt);

  // Clear previous rows in the 4 managed tabs first so deleted/old rows never linger
  const clearRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchClear`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ranges: TARGET_SHEET_TABS.map((tab) => formatSheetRange(tab, 'A1:Z10000')),
      }),
    }
  );
  if (!clearRes.ok) {
    throw await parseGoogleApiError(clearRes, 'Gagal membersihkan rentang sel di Spreadsheet.');
  }

  // Write fresh headers + rows in one batchUpdate call
  const writeRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: payload.sheets.map((s) => ({
          range: formatSheetRange(s.title, 'A1'),
          values: s.rows,
        })),
      }),
    }
  );
  if (!writeRes.ok) {
    throw await parseGoogleApiError(writeRes, 'Gagal menulis data nilai ke Google Spreadsheet.');
  }

  return {
    spreadsheetId: meta.spreadsheetId,
    spreadsheetTitle: meta.spreadsheetTitle,
    spreadsheetUrl: meta.spreadsheetUrl,
    syncedAt,
    counts: {
      recapRows: dashboard.recapRows.length,
      attempts: dashboard.attempts.length,
      roster: dashboard.roster.length,
    },
  };
}
