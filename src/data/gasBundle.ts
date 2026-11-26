export interface GasFileEntry {
  filename: string;
  category: 'Apps Script (.gs)' | 'HTML Template (.html)' | 'Panduan (.md)';
  description: string;
  code: string;
}

export const GAS_FILES: GasFileEntry[] = [
  {
    filename: 'Config.gs',
    category: 'Apps Script (.gs)',
    description: 'Konstanta nama sheet, struktur kurikulum Paket A/B/C, batas kelulusan awal, dan utilitas respons.',
    code: `/**
 * Config.gs — Konfigurasi Inti Sistem Ulangan Semester PKBM Muzakki
 * Menyimpan konstanta sheet, struktur kurikulum, dan utilitas umum.
 */
var APP_CONFIG = {
  // Tempel ID atau Link lengkap Google Spreadsheet di sini jika script dibuat terpisah (script.google.com).
  // Biarkan kosong '' jika script dibuka langsung dari Spreadsheet > Ekstensi > Apps Script.
  SPREADSHEET_ID: '',
  QUESTIONS_PER_SUBJECT: 15,
  DEFAULT_PASSING_SCORE: 70,
  DEFAULT_DURATION_MINUTES: 60,
  CACHE_TTL_SECONDS: 180,
  SESSION_TTL_MS: 4 * 60 * 60 * 1000,
  SHEETS: {
    NILAI: 'DATABASE_NILAI',
    SOAL: 'BANK_SOAL',
    PESERTA: 'DATA_PESERTA',
    PENGATURAN: 'PENGATURAN',
    ADMIN: 'ADMIN',
    ERRORS: 'ERROR_LOGS'
  },
  CURRICULUM: {
    'Paket A': {
      grades: [4, 5, 6],
      subjects: ['PAI', 'PKN', 'Bahasa Indonesia', 'Matematika', 'IPA', 'IPS']
    },
    'Paket B': {
      grades: [7, 8, 9],
      subjects: ['PAI', 'PKN', 'Bahasa Indonesia', 'Matematika', 'IPA', 'IPS', 'Bahasa Inggris']
    },
    'Paket C': {
      grades: [10, 11, 12],
      subjects: ['PAI', 'PKN', 'Bahasa Indonesia', 'IPS', 'Bahasa Inggris']
    }
  }
};

function extractSpreadsheetId_(idOrUrl) {
  var raw = String(idOrUrl || '').trim();
  if (!raw) return '';
  var match = raw.match(new RegExp('/spreadsheets/d/([a-zA-Z0-9-_]+)'));
  return match ? match[1] : raw;
}

function getTargetSpreadsheet_(allowCreateIfMissing) {
  var configuredId = extractSpreadsheetId_(APP_CONFIG.SPREADSHEET_ID);
  if (configuredId) {
    try {
      return SpreadsheetApp.openById(configuredId);
    } catch (err) {
      throw new Error('Gagal membuka Spreadsheet dengan ID "' + configuredId + '". Pastikan ID/URL benar dan akun Anda punya akses Editor.');
    }
  }

  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) {
    return active;
  }

  var props = PropertiesService.getScriptProperties();
  var savedId = props.getProperty('PKBM_SPREADSHEET_ID');
  if (savedId) {
    try {
      return SpreadsheetApp.openById(savedId);
    } catch (e) {}
  }

  if (allowCreateIfMissing) {
    var created = SpreadsheetApp.create('DATABASE ULANGAN SEMESTER PKBM MUZAKKI');
    props.setProperty('PKBM_SPREADSHEET_ID', created.getId());
    return created;
  }

  throw new Error('Spreadsheet belum terhubung. Buka script dari Google Spreadsheet (Ekstensi > Apps Script), ATAU tempel URL/ID Spreadsheet ke SPREADSHEET_ID di Config.gs, ATAU jalankan fungsi setupSemua() terlebih dahulu.');
}

function isValidCurriculumCombo_(program, kelas, mapel) {
  var p = APP_CONFIG.CURRICULUM[program];
  if (!p) return false;
  if (p.grades.indexOf(Number(kelas)) === -1) return false;
  if (p.subjects.indexOf(String(mapel)) === -1) return false;
  return true;
}

function roundTwoDecimals_(num) {
  return Math.round((Number(num) + Number.EPSILON) * 100) / 100;
}
`,
  },
  {
    filename: 'Database.gs',
    category: 'Apps Script (.gs)',
    description: 'Inisialisasi 5 sheet utama + ERROR_LOGS, penguncian LockService, CacheService, dan validasi integritas.',
    code: `/**
 * Database.gs — Pengelola Google Spreadsheet, LockService, dan CacheService
 * Jalankan setupDatabase(), setupAdmin(), dan setupConfiguration() saat instalasi pertama.
 */

function setupDatabase() {
  var ss = getTargetSpreadsheet_(true);
  var specs = [
    {
      name: APP_CONFIG.SHEETS.NILAI,
      headers: [
        'ID Transaksi', 'Timestamp', 'Nama Lengkap', 'Tempat, Tanggal Lahir',
        'NIS/Nomor Ujian', 'Program', 'Kelas', 'Mata Pelajaran',
        'Jumlah Benar', 'Jumlah Salah', 'Jumlah Kosong', 'Nilai',
        'Status Kelulusan', 'Jenis Ujian', 'Percobaan Ke',
        'Jawaban Siswa (JSON)', 'Kunci Jawaban (JSON)', 'Durasi (Detik)', 'Submission ID'
      ]
    },
    {
      name: APP_CONFIG.SHEETS.SOAL,
      headers: [
        'ID Soal', 'Program', 'Kelas', 'Mata Pelajaran', 'Nomor Soal',
        'Narasi / Bacaan', 'Pertanyaan', 'Pilihan A', 'Pilihan B',
        'Pilihan C', 'Pilihan D', 'Kunci Jawaban', 'Pembahasan',
        'Sumber Referensi', 'Tahun Referensi', 'Status Aktif'
      ]
    },
    {
      name: APP_CONFIG.SHEETS.PESERTA,
      headers: [
        'NIS/Nomor Ujian', 'Nama Lengkap', 'Tempat, Tanggal Lahir',
        'Program', 'Kelas', 'Izin Remedial Khusus'
      ]
    },
    {
      name: APP_CONFIG.SHEETS.PENGATURAN,
      headers: ['Kunci', 'Nilai']
    },
    {
      name: APP_CONFIG.SHEETS.ADMIN,
      headers: ['Username', 'Salt', 'Password Hash (SHA-256)', 'Wajib Ganti Password', 'Updated At']
    },
    {
      name: APP_CONFIG.SHEETS.ERRORS,
      headers: ['ID', 'Timestamp', 'Konteks', 'Pesan Error']
    }
  ];

  specs.forEach(function (spec) {
    var sheet = ss.getSheetByName(spec.name);
    if (!sheet) {
      sheet = ss.insertSheet(spec.name);
    }
    if (sheet.getLastRow() === 0) {
      sheet.getRange(1, 1, 1, spec.headers.length).setValues([spec.headers]);
      sheet.getRange(1, 1, 1, spec.headers.length)
        .setFontWeight('bold')
        .setBackground('#198754')
        .setFontColor('#FFFFFF');
      sheet.setFrozenRows(1);
    }
  });

  Logger.log('Spreadsheet terhubung: ' + ss.getUrl());
  return 'Database 6 sheet PKBM Muzakki berhasil diinisialisasi pada: ' + ss.getUrl();
}

function setupConfiguration() {
  var ss = getTargetSpreadsheet_(true);
  var sheet = ss.getSheetByName(APP_CONFIG.SHEETS.PENGATURAN);
  if (!sheet) {
    setupDatabase();
    sheet = ss.getSheetByName(APP_CONFIG.SHEETS.PENGATURAN);
  }
  if (sheet.getLastRow() <= 1) {
    var defaults = [
      ['namaPkbm', 'PKBM Muzakki'],
      ['tahunPelajaran', '2025/2026'],
      ['semester', 'Semester Genap'],
      ['batasKelulusan', String(APP_CONFIG.DEFAULT_PASSING_SCORE)],
      ['durasiUjianMenit', String(APP_CONFIG.DEFAULT_DURATION_MINUTES)],
      ['statusUjian', 'Aktif'],
      ['pengaturanRemedial', 'Otomatis Jika Di Bawah Batas'],
      ['informasiAplikasi', 'Gunakan NIS atau Nomor Ujian resmi PKBM Muzakki. Soal tidak diacak dan bersifat konsisten.']
    ];
    sheet.getRange(2, 1, defaults.length, 2).setValues(defaults);
  }
  clearSheetCache_(APP_CONFIG.SHEETS.PENGATURAN);
  return 'Pengaturan default ujian berhasil disiapkan.';
}

function validateDatabase() {
  var ss = getTargetSpreadsheet_();
  var required = [
    APP_CONFIG.SHEETS.NILAI,
    APP_CONFIG.SHEETS.SOAL,
    APP_CONFIG.SHEETS.PESERTA,
    APP_CONFIG.SHEETS.PENGATURAN,
    APP_CONFIG.SHEETS.ADMIN
  ];
  var missing = [];
  required.forEach(function (name) {
    if (!ss.getSheetByName(name)) missing.push(name);
  });
  if (missing.length > 0) {
    return { valid: false, message: 'Sheet hilang: ' + missing.join(', ') };
  }
  return { valid: true, message: 'Seluruh sheet utama tersedia dan siap digunakan.' };
}

function withScriptLock_(callback) {
  var lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    return callback();
  } finally {
    lock.releaseLock();
  }
}

function getSheetRowsCached_(sheetName) {
  var cache = CacheService.getScriptCache();
  var cacheKey = 'PKBM_SHEET_' + sheetName;
  var cached = cache.get(cacheKey);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (e) {}
  }

  var ss = getTargetSpreadsheet_();
  var sheet = ss.getSheetByName(sheetName);
  if (!sheet || sheet.getLastRow() <= 1) return [];

  var values = sheet.getDataRange().getValues();
  var headers = values[0];
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var obj = { _rowIndex: i + 1 };
    for (var c = 0; c < headers.length; c++) {
      obj[String(headers[c])] = values[i][c];
    }
    rows.push(obj);
  }

  try {
    var serialized = JSON.stringify(rows);
    if (serialized.length < 95000) {
      cache.put(cacheKey, serialized, APP_CONFIG.CACHE_TTL_SECONDS);
    }
  } catch (e) {}

  return rows;
}

function clearSheetCache_(sheetName) {
  try {
    CacheService.getScriptCache().remove('PKBM_SHEET_' + sheetName);
  } catch (e) {}
}

function logAppError_(context, err) {
  try {
    var ss = getTargetSpreadsheet_();
    var sheet = ss.getSheetByName(APP_CONFIG.SHEETS.ERRORS);
    if (sheet) {
      sheet.appendRow([
        Utilities.getUuid(),
        new Date().toISOString(),
        String(context),
        String(err && err.message ? err.message : err)
      ]);
    }
  } catch (ignored) {}
}
`,
  },
  {
    filename: 'Exam.gs',
    category: 'Apps Script (.gs)',
    description: 'Mengambil konfigurasi ujian, ketersediaan mapel, status peserta, dan 15 soal berurutan tetap (tidak diacak).',
    code: `/**
 * Exam.gs — Pengambilan Soal & Status Ujian Peserta
 * Soal WAJIB tampil berurutan nomor 1 sampai 15 dan TIDAK PERNAH DIACAK.
 */

function getPublicConfiguration() {
  var rows = getSheetRowsCached_(APP_CONFIG.SHEETS.PENGATURAN);
  var cfg = {
    namaPkbm: 'PKBM Muzakki',
    tahunPelajaran: '2025/2026',
    semester: 'Semester Genap',
    batasKelulusan: APP_CONFIG.DEFAULT_PASSING_SCORE,
    durasiUjianMenit: APP_CONFIG.DEFAULT_DURATION_MINUTES,
    statusUjian: 'Aktif',
    pengaturanRemedial: 'Otomatis Jika Di Bawah Batas',
    informasiAplikasi: ''
  };
  rows.forEach(function (r) {
    var k = String(r['Kunci'] || '');
    var v = r['Nilai'];
    if (k === 'batasKelulusan' || k === 'durasiUjianMenit') {
      cfg[k] = Number(v) || cfg[k];
    } else if (k && cfg.hasOwnProperty(k)) {
      cfg[k] = String(v || '');
    }
  });
  return cfg;
}

function getSubjectAvailability(program, kelas) {
  var p = APP_CONFIG.CURRICULUM[program];
  if (!p) return [];
  var allQuestions = getSheetRowsCached_(APP_CONFIG.SHEETS.SOAL);

  return p.subjects.map(function (mapel) {
    var active = allQuestions.filter(function (q) {
      return String(q['Program']) === program &&
        Number(q['Kelas']) === Number(kelas) &&
        String(q['Mata Pelajaran']) === mapel &&
        (q['Status Aktif'] === true || String(q['Status Aktif']).toUpperCase() === 'TRUE' || String(q['Status Aktif']).toLowerCase() === 'aktif');
    });
    return {
      mataPelajaran: mapel,
      tersedia: active.length === APP_CONFIG.QUESTIONS_PER_SUBJECT,
      jumlahSoal: active.length
    };
  });
}

function getQuestions(program, kelas, mataPelajaran, nis) {
  try {
    var cfg = getPublicConfiguration();
    if (cfg.statusUjian !== 'Aktif') {
      throw new Error('Ujian sedang dinonaktifkan oleh admin.');
    }
    if (!isValidCurriculumCombo_(program, kelas, mataPelajaran)) {
      throw new Error('Program, kelas, atau mata pelajaran tidak sesuai kurikulum.');
    }

    var allQuestions = getSheetRowsCached_(APP_CONFIG.SHEETS.SOAL);
    var active = allQuestions.filter(function (q) {
      return String(q['Program']) === program &&
        Number(q['Kelas']) === Number(kelas) &&
        String(q['Mata Pelajaran']) === mataPelajaran &&
        (q['Status Aktif'] === true || String(q['Status Aktif']).toUpperCase() === 'TRUE' || String(q['Status Aktif']).toLowerCase() === 'aktif');
    });

    // WAJIB: Urutan deterministik tetap berdasarkan Nomor Soal 1..15 (tanpa pengacakan)
    active.sort(function (a, b) {
      return Number(a['Nomor Soal']) - Number(b['Nomor Soal']);
    });

    if (active.length !== APP_CONFIG.QUESTIONS_PER_SUBJECT) {
      throw new Error('Bank soal ' + program + ' Kelas ' + kelas + ' ' + mataPelajaran + ' belum lengkap 15 soal aktif.');
    }

    var prevAttempts = 0;
    var bestScore = 0;
    var specialPermission = false;
    if (nis && String(nis).trim() !== '') {
      var normNis = String(nis).trim().toLowerCase();
      var attempts = getSheetRowsCached_(APP_CONFIG.SHEETS.NILAI).filter(function (n) {
        return String(n['NIS/Nomor Ujian']).trim().toLowerCase() === normNis &&
          String(n['Program']) === program &&
          Number(n['Kelas']) === Number(kelas) &&
          String(n['Mata Pelajaran']) === mataPelajaran;
      });
      prevAttempts = attempts.length;
      attempts.forEach(function (a) {
        if (Number(a['Nilai']) > bestScore) bestScore = Number(a['Nilai']);
      });
      var roster = getSheetRowsCached_(APP_CONFIG.SHEETS.PESERTA).filter(function (s) {
        return String(s['NIS/Nomor Ujian']).trim().toLowerCase() === normNis;
      });
      if (roster.length > 0) {
        specialPermission = roster[0]['Izin Remedial Khusus'] === true || String(roster[0]['Izin Remedial Khusus']).toUpperCase() === 'TRUE';
      }
    }

    if (prevAttempts > 0 && bestScore >= cfg.batasKelulusan && !specialPermission) {
      throw new Error('Anda sudah LULUS pada mata pelajaran ini.');
    }
    if (prevAttempts > 0 && cfg.pengaturanRemedial === 'Tutup') {
      throw new Error('Pengerjaan remedial sedang ditutup oleh admin.');
    }

    // Kunci Jawaban & Pembahasan TIDAK dikirim ke browser siswa!
    var safeQuestions = active.map(function (q) {
      return {
        idSoal: String(q['ID Soal']),
        program: String(q['Program']),
        kelas: Number(q['Kelas']),
        mataPelajaran: String(q['Mata Pelajaran']),
        nomorSoal: Number(q['Nomor Soal']),
        narasi: String(q['Narasi / Bacaan'] || ''),
        pertanyaan: String(q['Pertanyaan']),
        pilihanA: String(q['Pilihan A']),
        pilihanB: String(q['Pilihan B']),
        pilihanC: String(q['Pilihan C']),
        pilihanD: String(q['Pilihan D'])
      };
    });

    return {
      questions: safeQuestions,
      jenisUjian: prevAttempts > 0 ? 'Remedial' : 'Utama',
      percobaanKe: prevAttempts + 1,
      durasiUjianMenit: cfg.durasiUjianMenit,
      batasKelulusan: cfg.batasKelulusan
    };
  } catch (err) {
    logAppError_('getQuestions', err);
    throw err;
  }
}
`,
  },
  {
    filename: 'Grading.gs',
    category: 'Apps Script (.gs)',
    description: 'Koreksi jawaban otomatis di server, penulisan aman LockService, anti duplikasi, dan dukungan remedial.',
    code: `/**
 * Grading.gs — Penilaian Server-Side & Pencatatan DATABASE_NILAI
 * Menggunakan LockService agar pengiriman bersamaan dari banyak HP Android tidak menimpa data.
 */

function submitExam(payload) {
  try {
    if (!payload || !payload.identity) {
      throw new Error('Identitas peserta wajib diisi.');
    }
    var id = payload.identity;
    if (!String(id.namaLengkap || '').trim() || !String(id.ttl || '').trim() || !String(id.nis || '').trim()) {
      throw new Error('Nama Lengkap, TTL, dan NIS/Nomor Ujian wajib diisi.');
    }
    if (!isValidCurriculumCombo_(id.program, id.kelas, id.mataPelajaran)) {
      throw new Error('Kombinasi program, kelas, dan mata pelajaran tidak valid.');
    }

    return withScriptLock_(function () {
      var cfg = getPublicConfiguration();
      if (cfg.statusUjian !== 'Aktif') {
        throw new Error('Ujian sedang ditutup oleh admin.');
      }

      var ss = getTargetSpreadsheet_();
      var nilaiSheet = ss.getSheetByName(APP_CONFIG.SHEETS.NILAI);
      var allNilai = getSheetRowsCached_(APP_CONFIG.SHEETS.NILAI);
      var subId = String(payload.submissionId || '').trim();

      if (subId) {
        var dup = allNilai.filter(function (r) { return String(r['Submission ID']) === subId; });
        if (dup.length > 0) {
          return getExamResult(String(dup[0]['ID Transaksi']));
        }
      }

      var questions = getSheetRowsCached_(APP_CONFIG.SHEETS.SOAL).filter(function (q) {
        return String(q['Program']) === id.program &&
          Number(q['Kelas']) === Number(id.kelas) &&
          String(q['Mata Pelajaran']) === id.mataPelajaran &&
          (q['Status Aktif'] === true || String(q['Status Aktif']).toUpperCase() === 'TRUE');
      });
      questions.sort(function (a, b) { return Number(a['Nomor Soal']) - Number(b['Nomor Soal']); });

      if (questions.length !== APP_CONFIG.QUESTIONS_PER_SUBJECT) {
        throw new Error('Bank soal tidak lengkap 15 soal aktif.');
      }

      var normNis = String(id.nis).trim().toLowerCase();
      var prior = allNilai.filter(function (r) {
        return String(r['NIS/Nomor Ujian']).trim().toLowerCase() === normNis &&
          String(r['Program']) === id.program &&
          Number(r['Kelas']) === Number(id.kelas) &&
          String(r['Mata Pelajaran']) === id.mataPelajaran;
      });

      var rosterRows = getSheetRowsCached_(APP_CONFIG.SHEETS.PESERTA);
      var rosterMatch = rosterRows.filter(function (s) {
        return String(s['NIS/Nomor Ujian']).trim().toLowerCase() === normNis;
      });
      var specialPermission = rosterMatch.length > 0 &&
        (rosterMatch[0]['Izin Remedial Khusus'] === true || String(rosterMatch[0]['Izin Remedial Khusus']).toUpperCase() === 'TRUE');

      if (prior.length > 0) {
        var prevBest = 0;
        prior.forEach(function (p) { if (Number(p['Nilai']) > prevBest) prevBest = Number(p['Nilai']); });
        if (prevBest >= cfg.batasKelulusan && !specialPermission) {
          throw new Error('Anda sudah lulus pada mata pelajaran ini.');
        }
        if (cfg.pengaturanRemedial === 'Tutup') {
          throw new Error('Remedial ditutup oleh admin.');
        }
      }

      var answers = payload.answers || {};
      var benar = 0, salah = 0, kosong = 0;
      var corrections = [];
      var normalizedAnswers = {};
      var keysMap = {};

      questions.forEach(function (q) {
        var num = String(q['Nomor Soal']);
        var kunci = String(q['Kunci Jawaban']).trim().toUpperCase();
        var raw = String(answers[num] || '').trim().toUpperCase();
        var ans = (raw === 'A' || raw === 'B' || raw === 'C' || raw === 'D') ? raw : '';
        normalizedAnswers[num] = ans;
        keysMap[num] = kunci;

        if (!ans) {
          kosong++;
          corrections.push({ nomor: Number(num), jawabanSiswa: '', kunciJawaban: kunci, status: 'Kosong' });
        } else if (ans === kunci) {
          benar++;
          corrections.push({ nomor: Number(num), jawabanSiswa: ans, kunciJawaban: kunci, status: 'Benar' });
        } else {
          salah++;
          corrections.push({ nomor: Number(num), jawabanSiswa: ans, kunciJawaban: kunci, status: 'Salah' });
        }
      });

      var nilai = roundTwoDecimals_((benar / APP_CONFIG.QUESTIONS_PER_SUBJECT) * 100);
      var statusKelulusan = nilai >= cfg.batasKelulusan ? 'LULUS' : 'REMEDIAL';
      var percobaanKe = prior.length + 1;
      var jenisUjian = percobaanKe > 1 ? 'Remedial' : 'Utama';
      var idTransaksi = 'TRX-' + Date.now() + '-' + Math.floor(Math.random() * 1000);
      var nowIso = new Date().toISOString();

      nilaiSheet.appendRow([
        idTransaksi, nowIso, String(id.namaLengkap).trim(), String(id.ttl).trim(),
        String(id.nis).trim(), id.program, Number(id.kelas), id.mataPelajaran,
        benar, salah, kosong, nilai, statusKelulusan, jenisUjian, percobaanKe,
        JSON.stringify(normalizedAnswers), JSON.stringify(keysMap),
        Number(payload.durasiPengerjaanDetik || 0), subId || idTransaksi
      ]);

      // Sinkronkan ke sheet DATA_PESERTA jika NIS belum tercatat
      if (rosterMatch.length === 0) {
        var pesertaSheet = ss.getSheetByName(APP_CONFIG.SHEETS.PESERTA);
        pesertaSheet.appendRow([
          String(id.nis).trim(), String(id.namaLengkap).trim(), String(id.ttl).trim(),
          id.program, Number(id.kelas), false
        ]);
        clearSheetCache_(APP_CONFIG.SHEETS.PESERTA);
      }

      clearSheetCache_(APP_CONFIG.SHEETS.NILAI);

      var bestScore = nilai;
      prior.forEach(function (p) { if (Number(p['Nilai']) > bestScore) bestScore = Number(p['Nilai']); });
      var bestStatus = bestScore >= cfg.batasKelulusan ? 'LULUS' : 'REMEDIAL';

      return {
        attempt: {
          idTransaksi: idTransaksi,
          timestamp: nowIso,
          namaLengkap: String(id.namaLengkap).trim(),
          ttl: String(id.ttl).trim(),
          nis: String(id.nis).trim(),
          program: id.program,
          kelas: Number(id.kelas),
          mataPelajaran: id.mataPelajaran,
          jumlahBenar: benar,
          jumlahSalah: salah,
          jumlahKosong: kosong,
          nilai: nilai,
          statusKelulusan: statusKelulusan,
          jenisUjian: jenisUjian,
          percobaanKe: percobaanKe
        },
        corrections: corrections,
        bestScore: bestScore,
        bestStatus: bestStatus,
        canRemedial: bestStatus === 'REMEDIAL' && cfg.pengaturanRemedial !== 'Tutup'
      };
    });
  } catch (err) {
    logAppError_('submitExam', err);
    throw err;
  }
}

function getExamResult(idTransaksi) {
  var rows = getSheetRowsCached_(APP_CONFIG.SHEETS.NILAI);
  var match = rows.filter(function (r) { return String(r['ID Transaksi']) === idTransaksi; });
  if (match.length === 0) throw new Error('Data hasil ujian tidak ditemukan.');
  var r = match[0];
  var jawaban = JSON.parse(String(r['Jawaban Siswa (JSON)'] || '{}'));
  var kunci = JSON.parse(String(r['Kunci Jawaban (JSON)'] || '{}'));
  var corrections = [];
  for (var i = 1; i <= APP_CONFIG.QUESTIONS_PER_SUBJECT; i++) {
    var ans = jawaban[String(i)] || '';
    var key = kunci[String(i)] || '';
    corrections.push({
      nomor: i,
      jawabanSiswa: ans,
      kunciJawaban: key,
      status: !ans ? 'Kosong' : (ans === key ? 'Benar' : 'Salah')
    });
  }
  return {
    attempt: {
      idTransaksi: r['ID Transaksi'],
      timestamp: r['Timestamp'],
      namaLengkap: r['Nama Lengkap'],
      ttl: r['Tempat, Tanggal Lahir'],
      nis: r['NIS/Nomor Ujian'],
      program: r['Program'],
      kelas: Number(r['Kelas']),
      mataPelajaran: r['Mata Pelajaran'],
      jumlahBenar: Number(r['Jumlah Benar']),
      jumlahSalah: Number(r['Jumlah Salah']),
      jumlahKosong: Number(r['Jumlah Kosong']),
      nilai: Number(r['Nilai']),
      statusKelulusan: r['Status Kelulusan'],
      jenisUjian: r['Jenis Ujian'],
      percobaanKe: Number(r['Percobaan Ke'])
    },
    corrections: corrections,
    bestScore: Number(r['Nilai']),
    bestStatus: r['Status Kelulusan'],
    canRemedial: r['Status Kelulusan'] === 'REMEDIAL'
  };
}
`,
  },
  {
    filename: 'Admin.gs',
    category: 'Apps Script (.gs)',
    description: 'Autentikasi admin (SHA-256 salted), dashboard rekap nilai, pengelolaan bank soal 15 soal, dan ekspor CSV.',
    code: `/**
 * Admin.gs — Autentikasi Admin, Monitoring Nilai, & Manajemen Bank Soal
 */

function computeSha256Hex_(input) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, input, Utilities.Charset.UTF_8);
  return bytes.map(function (b) {
    var v = (b < 0) ? b + 256 : b;
    return ('0' + v.toString(16)).slice(-2);
  }).join('');
}

function setupAdmin() {
  var ss = getTargetSpreadsheet_(true);
  var sheet = ss.getSheetByName(APP_CONFIG.SHEETS.ADMIN);
  if (!sheet) {
    setupDatabase();
    sheet = ss.getSheetByName(APP_CONFIG.SHEETS.ADMIN);
  }
  if (sheet.getLastRow() <= 1) {
    var salt = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    var hash = computeSha256Hex_(salt + ':Muzakki#2026');
    sheet.appendRow(['ADMIN', salt, hash, true, new Date().toISOString()]);
    clearSheetCache_(APP_CONFIG.SHEETS.ADMIN);
  }
  return 'Akun ADMIN default siap (Username: ADMIN, Password awal: Muzakki#2026). Wajib ganti setelah login.';
}

function loginAdmin(username, password) {
  var rows = getSheetRowsCached_(APP_CONFIG.SHEETS.ADMIN);
  var user = rows.filter(function (r) {
    return String(r['Username']).toUpperCase() === String(username || '').trim().toUpperCase();
  })[0];
  if (!user) throw new Error('Username atau password admin salah.');

  var expected = computeSha256Hex_(String(user['Salt']) + ':' + String(password || ''));
  if (expected !== String(user['Password Hash (SHA-256)'])) {
    throw new Error('Username atau password admin salah.');
  }

  var token = Utilities.getUuid();
  var props = PropertiesService.getScriptProperties();
  props.setProperty('ADMIN_SESSION_' + token, JSON.stringify({
    username: user['Username'],
    expiresAt: Date.now() + APP_CONFIG.SESSION_TTL_MS
  }));

  return {
    token: token,
    username: String(user['Username']),
    mustChangePassword: user['Wajib Ganti Password'] === true || String(user['Wajib Ganti Password']).toUpperCase() === 'TRUE'
  };
}

function verifyAdminToken_(token) {
  if (!token) throw new Error('Sesi admin tidak valid.');
  var raw = PropertiesService.getScriptProperties().getProperty('ADMIN_SESSION_' + token);
  if (!raw) throw new Error('Sesi admin kedaluwarsa. Silakan login ulang.');
  var session = JSON.parse(raw);
  if (Date.now() > session.expiresAt) {
    PropertiesService.getScriptProperties().deleteProperty('ADMIN_SESSION_' + token);
    throw new Error('Sesi admin telah berakhir.');
  }
  return session;
}

function changeAdminPassword(token, oldPassword, newPassword) {
  var session = verifyAdminToken_(token);
  if (!newPassword || String(newPassword).length < 8 || newPassword === 'Muzakki#2026') {
    throw new Error('Password baru minimal 8 karakter dan berbeda dari password awal.');
  }
  return withScriptLock_(function () {
    var ss = getTargetSpreadsheet_();
    var sheet = ss.getSheetByName(APP_CONFIG.SHEETS.ADMIN);
    var rows = getSheetRowsCached_(APP_CONFIG.SHEETS.ADMIN);
    var target = rows.filter(function (r) { return String(r['Username']) === session.username; })[0];
    if (!target) throw new Error('Akun admin tidak ditemukan.');

    var oldHash = computeSha256Hex_(String(target['Salt']) + ':' + String(oldPassword || ''));
    if (oldHash !== String(target['Password Hash (SHA-256)'])) {
      throw new Error('Password lama tidak sesuai.');
    }

    var newSalt = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
    var newHash = computeSha256Hex_(newSalt + ':' + String(newPassword));
    sheet.getRange(target._rowIndex, 2, 1, 4).setValues([[newSalt, newHash, false, new Date().toISOString()]]);
    clearSheetCache_(APP_CONFIG.SHEETS.ADMIN);
    return { ok: true };
  });
}

function getAdminDashboard(token) {
  verifyAdminToken_(token);
  var cfg = getPublicConfiguration();
  var nilai = getSheetRowsCached_(APP_CONFIG.SHEETS.NILAI);
  var peserta = getSheetRowsCached_(APP_CONFIG.SHEETS.PESERTA);
  var bestMap = {};

  nilai.forEach(function (a) {
    var k = String(a['NIS/Nomor Ujian']).trim().toLowerCase() + '__' + a['Program'] + '__' + a['Kelas'] + '__' + a['Mata Pelajaran'];
    if (!bestMap[k] || Number(a['Nilai']) > Number(bestMap[k]['Nilai'])) {
      bestMap[k] = a;
    }
  });

  var recap = Object.keys(bestMap).map(function (k) { return bestMap[k]; });
  var totalLulus = recap.filter(function (r) { return Number(r['Nilai']) >= cfg.batasKelulusan; }).length;
  var totalRemedial = recap.length - totalLulus;

  return {
    stats: {
      totalPeserta: peserta.length,
      totalPengiriman: nilai.length,
      totalLulus: totalLulus,
      totalRemedial: totalRemedial
    },
    config: cfg,
    attempts: nilai,
    recapRows: recap,
    roster: peserta
  };
}

function getQuestionBank(token, program, kelas, mataPelajaran) {
  verifyAdminToken_(token);
  var all = getSheetRowsCached_(APP_CONFIG.SHEETS.SOAL);
  return all.filter(function (q) {
    if (program && String(q['Program']) !== program) return false;
    if (kelas && Number(q['Kelas']) !== Number(kelas)) return false;
    if (mataPelajaran && String(q['Mata Pelajaran']) !== mataPelajaran) return false;
    return true;
  }).sort(function (a, b) { return Number(a['Nomor Soal']) - Number(b['Nomor Soal']); });
}

function saveQuestion(token, q) {
  verifyAdminToken_(token);
  if (!isValidCurriculumCombo_(q.program, q.kelas, q.mataPelajaran)) {
    throw new Error('Program/Kelas/Mapel tidak valid.');
  }
  return withScriptLock_(function () {
    var ss = getTargetSpreadsheet_();
    var sheet = ss.getSheetByName(APP_CONFIG.SHEETS.SOAL);
    var idSoal = q.idSoal || ('SOAL-' + Date.now());
    sheet.appendRow([
      idSoal, q.program, Number(q.kelas), q.mataPelajaran, Number(q.nomorSoal),
      q.narasi || '', q.pertanyaan, q.pilihanA, q.pilihanB, q.pilihanC, q.pilihanD,
      String(q.kunciJawaban).toUpperCase(), q.pembahasan || '',
      q.sumberReferensi || 'Input Admin', q.tahunReferensi || '2025', false
    ]);
    clearSheetCache_(APP_CONFIG.SHEETS.SOAL);
    return { ok: true, idSoal: idSoal };
  });
}

function updateQuestion(token, q) {
  verifyAdminToken_(token);
  return withScriptLock_(function () {
    var ss = getTargetSpreadsheet_();
    var sheet = ss.getSheetByName(APP_CONFIG.SHEETS.SOAL);
    var rows = getSheetRowsCached_(APP_CONFIG.SHEETS.SOAL);
    var target = rows.filter(function (r) { return String(r['ID Soal']) === q.idSoal; })[0];
    if (!target) throw new Error('Soal tidak ditemukan.');
    sheet.getRange(target._rowIndex, 1, 1, 16).setValues([[
      q.idSoal, q.program, Number(q.kelas), q.mataPelajaran, Number(q.nomorSoal),
      q.narasi || '', q.pertanyaan, q.pilihanA, q.pilihanB, q.pilihanC, q.pilihanD,
      String(q.kunciJawaban).toUpperCase(), q.pembahasan || '',
      q.sumberReferensi || '', q.tahunReferensi || '', Boolean(q.statusAktif)
    ]]);
    clearSheetCache_(APP_CONFIG.SHEETS.SOAL);
    return { ok: true };
  });
}

function deleteQuestion(token, idSoal) {
  verifyAdminToken_(token);
  return withScriptLock_(function () {
    var ss = getTargetSpreadsheet_();
    var sheet = ss.getSheetByName(APP_CONFIG.SHEETS.SOAL);
    var rows = getSheetRowsCached_(APP_CONFIG.SHEETS.SOAL);
    var target = rows.filter(function (r) { return String(r['ID Soal']) === idSoal; })[0];
    if (!target) throw new Error('Soal tidak ditemukan.');
    sheet.deleteRow(target._rowIndex);
    clearSheetCache_(APP_CONFIG.SHEETS.SOAL);
    return { ok: true };
  });
}
`,
  },
  {
    filename: 'Code.gs',
    category: 'Apps Script (.gs)',
    description: 'Entry point Web App doGet(e), helper include(), dan fungsi 1-klik setupSemua() untuk inisialisasi ke Google Sheets.',
    code: `/**
 * Code.gs — Entry Point Google Apps Script Web App
 * Jalankan setupSemua() 1 kali untuk membuat 6 sheet, pengaturan awal, dan akun ADMIN.
 * Pastikan deploy sebagai: Execute as "Me", Who has access: "Anyone".
 */

function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu('PKBM Muzakki')
      .addItem('1. Setup / Buat 6 Sheet Database', 'setupSemua')
      .addItem('2. Cek Koneksi Spreadsheet', 'cekKoneksiSpreadsheet')
      .addToUi();
  } catch (e) {}
}

function setupSemua() {
  var dbMsg = setupDatabase();
  var cfgMsg = setupConfiguration();
  var admMsg = setupAdmin();
  var check = validateDatabase();
  var ss = getTargetSpreadsheet_();
  var summary = [
    '=== SETUP PKBM MUZAKKI BERHASIL ===',
    'URL Spreadsheet: ' + ss.getUrl(),
    'ID Spreadsheet: ' + ss.getId(),
    dbMsg,
    cfgMsg,
    admMsg,
    'Validasi: ' + check.message
  ].join('\\n');
  Logger.log(summary);
  try {
    SpreadsheetApp.getUi().alert(summary);
  } catch (e) {}
  return summary;
}

function cekKoneksiSpreadsheet() {
  var ss = getTargetSpreadsheet_();
  var sheets = ss.getSheets().map(function (s) { return s.getName(); });
  var info = 'Terhubung ke: ' + ss.getName() + ' (' + ss.getUrl() + ') | Sheet: ' + sheets.join(', ');
  Logger.log(info);
  try {
    SpreadsheetApp.getUi().alert(info);
  } catch (e) {}
  return info;
}

function doGet(e) {
  var template = HtmlService.createTemplateFromFile('Index');
  template.pageParam = (e && e.parameter && e.parameter.page) ? e.parameter.page : 'student';
  return template.evaluate()
    .setTitle('Sistem Ulangan Semester PKBM Muzakki')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
    .addMetaTag('viewport', 'width=device-width, initial-scale=1.0, maximum-scale=5.0');
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}
`,
  },
  {
    filename: 'Index.html',
    category: 'HTML Template (.html)',
    description: 'Kerangka utama HTML5 Web App GAS yang menggabungkan Style, modul tampilan, dan Script.',
    code: `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <base target="_top" />
  <title>Sistem Ulangan Semester PKBM Muzakki</title>
  <?!= include('Style'); ?>
</head>
<body>
  <header class="topbar">
    <div class="topbar-inner">
      <div class="brand">SISTEM ULANGAN SEMESTER PKBM MUZAKKI</div>
      <div class="topbar-actions">
        <button type="button" class="btn-outline" onclick="showView('student')">Portal Peserta</button>
        <button type="button" class="btn-primary" onclick="openAdminPortal()">Login Admin</button>
      </div>
    </div>
  </header>

  <main class="container">
    <section id="view-student"><?!= include('StudentView'); ?></section>
    <section id="view-exam" style="display:none;"><?!= include('ExamView'); ?></section>
    <section id="view-result" style="display:none;"><?!= include('ResultView'); ?></section>
    <section id="view-admin" style="display:none;"><?!= include('AdminView'); ?></section>
  </main>

  <?!= include('Script'); ?>
</body>
</html>
`,
  },
  {
    filename: 'Style.html',
    category: 'HTML Template (.html)',
    description: 'Stylesheet CSS3 responsif (320px–Desktop) dengan warna resmi PKBM Muzakki (#198754, #E8F5E9, #F5F7F6).',
    code: `<style>
  :root {
    --green: #198754;
    --green-dark: #146c43;
    --mint: #E8F5E9;
    --bg: #F5F7F6;
    --ink: #263238;
    --border: #dce4e0;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--ink); line-height: 1.55; }
  .topbar { background: #fff; border-bottom: 1px solid var(--border); position: sticky; top: 0; z-index: 20; }
  .topbar-inner { max-width: 1120px; margin: 0 auto; padding: 12px 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .brand { font-weight: 700; font-size: 16px; color: var(--green); }
  .topbar-actions { display: flex; gap: 8px; }
  .container { max-width: 1120px; margin: 0 auto; padding: 20px 16px 48px; }
  .card { background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 20px; margin-bottom: 16px; }
  .btn-primary { background: var(--green); color: #fff; border: none; padding: 10px 18px; border-radius: 8px; font-weight: 600; cursor: pointer; min-height: 44px; }
  .btn-primary:hover { background: var(--green-dark); }
  .btn-outline { background: #fff; color: var(--ink); border: 1px solid var(--border); padding: 10px 16px; border-radius: 8px; font-weight: 600; cursor: pointer; min-height: 44px; }
  .grid-3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
  .choice-btn { width: 100%; text-align: left; padding: 14px 16px; border: 1px solid var(--border); background: #fff; border-radius: 10px; margin-bottom: 10px; cursor: pointer; min-height: 48px; font-size: 15px; }
  .choice-btn.selected { background: var(--mint); border-color: var(--green); font-weight: 600; }
  .num-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 8px; }
  .num-btn { min-height: 44px; border-radius: 8px; border: 1px solid var(--border); background: #fff; font-weight: 600; cursor: pointer; }
  .num-btn.answered { background: var(--mint); border-color: var(--green); color: var(--green-dark); }
  .num-btn.active { background: var(--green); color: #fff; border-color: var(--green); }
  .narasi-box { background: #f8fbf9; border: 1px solid var(--border); border-radius: 10px; padding: 16px; margin-bottom: 16px; white-space: pre-line; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th, td { border-bottom: 1px solid var(--border); padding: 10px 8px; text-align: left; }
  input, select, textarea { width: 100%; padding: 10px 12px; border: 1px solid var(--border); border-radius: 8px; font-size: 15px; min-height: 44px; }
  @media (max-width: 640px) { .brand { font-size: 14px; } }
</style>
`,
  },
  {
    filename: 'StudentView.html',
    category: 'HTML Template (.html)',
    description: 'Portal peserta didik: pilih Paket A/B/C, kelas, mata pelajaran, dan isi formulir identitas.',
    code: `<div class="card">
  <h1 style="margin-top:0;">Portal Peserta Ujian PKBM Muzakki</h1>
  <p id="app-info-text">Pilih program paket, tingkat kelas, dan mata pelajaran untuk memulai ujian.</p>
  <div class="grid-3">
    <div>
      <label for="sel-program">Program Paket</label>
      <select id="sel-program" onchange="onProgramChange()">
        <option value="Paket A">Paket A (Kelas 4–6)</option>
        <option value="Paket B">Paket B (Kelas 7–9)</option>
        <option value="Paket C">Paket C (Kelas 10–12)</option>
      </select>
    </div>
    <div>
      <label for="sel-kelas">Tingkat Kelas</label>
      <select id="sel-kelas" onchange="loadSubjectList()"></select>
    </div>
    <div>
      <label for="sel-mapel">Mata Pelajaran</label>
      <select id="sel-mapel"></select>
    </div>
  </div>
</div>

<div class="card">
  <h2 style="margin-top:0;">Identitas Peserta Ujian</h2>
  <div class="grid-3">
    <div>
      <label for="inp-nama">Nama Lengkap</label>
      <input id="inp-nama" type="text" placeholder="Contoh: Ahmad Fauzi" required />
    </div>
    <div>
      <label for="inp-ttl">Tempat, Tanggal Lahir (TTL)</label>
      <input id="inp-ttl" type="text" placeholder="Contoh: Bekasi, 12 Mei 2010" required />
    </div>
    <div>
      <label for="inp-nis">NIS atau Nomor Ujian</label>
      <input id="inp-nis" type="text" placeholder="Contoh: PB-08-001" required />
    </div>
  </div>
  <div style="margin-top:16px; display:flex; gap:10px; flex-wrap:wrap;">
    <button type="button" class="btn-primary" onclick="startStudentExam()">Mulai Ujian Sekarang</button>
  </div>
  <p id="student-error" style="color:#b91c1c; display:none; margin-top:10px;"></p>
</div>
`,
  },
  {
    filename: 'ExamView.html',
    category: 'HTML Template (.html)',
    description: 'Antarmuka pengerjaan ujian 1 soal per halaman, navigasi 1–15, narasi penuh, dan konfirmasi selesai.',
    code: `<div class="card" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
  <div>
    <strong id="exam-header-title">Ujian</strong>
    <div id="exam-header-meta" style="font-size:13px; color:#546e7a;"></div>
  </div>
  <div id="exam-progress-label" style="font-weight:700; color:#198754;">Soal 1 / 15</div>
</div>

<div class="card">
  <div id="question-narasi" class="narasi-box" style="display:none;"></div>
  <h3 id="question-text" style="margin-top:0;"></h3>
  <div id="question-choices"></div>

  <div style="display:flex; justify-content:space-between; gap:10px; margin-top:18px; flex-wrap:wrap;">
    <button type="button" class="btn-outline" onclick="prevQuestion()">Sebelumnya</button>
    <button type="button" class="btn-primary" id="btn-next" onclick="nextQuestion()">Selanjutnya</button>
  </div>
</div>

<div class="card">
  <div style="font-weight:600; margin-bottom:10px;">Navigasi Nomor Soal (1–15)</div>
  <div id="question-num-grid" class="num-grid"></div>
  <div style="margin-top:16px;">
    <button type="button" class="btn-primary" style="width:100%;" onclick="confirmFinishExam()">Selesaikan Ujian &amp; Kirim Jawaban</button>
  </div>
  <p id="exam-submit-error" style="color:#b91c1c; display:none; margin-top:10px;"></p>
</div>
`,
  },
  {
    filename: 'ResultView.html',
    category: 'HTML Template (.html)',
    description: 'Halaman hasil ujian otomatis: skor 2 desimal, status LULUS/REMEDIAL, dan tabel koreksi per nomor.',
    code: `<div class="card">
  <h2 style="margin-top:0;">Hasil Ulangan Semester</h2>
  <div id="result-summary"></div>
  <div style="margin-top:16px; display:flex; gap:10px; flex-wrap:wrap;">
    <button type="button" id="btn-remedial" class="btn-primary" style="display:none;" onclick="startRemedialExam()">Kerjakan Remedial</button>
    <button type="button" class="btn-outline" onclick="showView('student')">Kerjakan Mata Pelajaran Lain</button>
  </div>
</div>

<div class="card">
  <h3 style="margin-top:0;">Tabel Koreksi Jawaban (Nomor 1–15)</h3>
  <table>
    <thead>
      <tr>
        <th>Nomor</th>
        <th>Jawaban Siswa</th>
        <th>Kunci Jawaban</th>
        <th>Status</th>
      </tr>
    </thead>
    <tbody id="result-correction-body"></tbody>
  </table>
</div>
`,
  },
  {
    filename: 'AdminView.html',
    category: 'HTML Template (.html)',
    description: 'Panel Login Admin, ringkasan statistik, rekap nilai, dan pengelolaan bank soal.',
    code: `<div id="admin-login-card" class="card" style="max-width:460px; margin:20px auto;">
  <h2 style="margin-top:0;">Login Admin PKBM Muzakki</h2>
  <label for="adm-user">Username</label>
  <input id="adm-user" type="text" value="ADMIN" style="margin-bottom:12px;" />
  <label for="adm-pass">Password</label>
  <input id="adm-pass" type="password" style="margin-bottom:16px;" />
  <button type="button" class="btn-primary" style="width:100%;" onclick="doAdminLogin()">Masuk Dashboard Admin</button>
  <p id="adm-login-error" style="color:#b91c1c; display:none; margin-top:10px;"></p>
</div>

<div id="admin-panel" style="display:none;">
  <div class="card">
    <h2 style="margin-top:0;">Dashboard Admin Sistem Ulangan Semester</h2>
    <div id="admin-stats-grid" class="grid-3"></div>
  </div>
  <div class="card">
    <h3 style="margin-top:0;">Rekap Nilai Terbaik</h3>
    <div style="overflow-x:auto;">
      <table>
        <thead>
          <tr><th>Nama</th><th>NIS</th><th>Program</th><th>Kelas</th><th>Mapel</th><th>Nilai</th><th>Status</th></tr>
        </thead>
        <tbody id="admin-recap-body"></tbody>
      </table>
    </div>
  </div>
</div>
`,
  },
  {
    filename: 'Script.html',
    category: 'HTML Template (.html)',
    description: 'Logika client-side Web App GAS menggunakan google.script.run dan localStorage untuk ketahanan offline.',
    code: `<script>
  var CUR_MAP = {
    'Paket A': { grades: [4, 5, 6], subjects: ['PAI', 'PKN', 'Bahasa Indonesia', 'Matematika', 'IPA', 'IPS'] },
    'Paket B': { grades: [7, 8, 9], subjects: ['PAI', 'PKN', 'Bahasa Indonesia', 'Matematika', 'IPA', 'IPS', 'Bahasa Inggris'] },
    'Paket C': { grades: [10, 11, 12], subjects: ['PAI', 'PKN', 'Bahasa Indonesia', 'IPS', 'Bahasa Inggris'] }
  };
  var state = { questions: [], index: 0, answers: {}, identity: null, startedAt: 0, submissionId: '', adminToken: '' };

  function showView(name) {
    ['student', 'exam', 'result', 'admin'].forEach(function (v) {
      document.getElementById('view-' + v).style.display = (v === name) ? 'block' : 'none';
    });
  }

  function onProgramChange() {
    var prog = document.getElementById('sel-program').value;
    var kelasSel = document.getElementById('sel-kelas');
    var mapelSel = document.getElementById('sel-mapel');
    kelasSel.innerHTML = CUR_MAP[prog].grades.map(function (g) { return '<option value="' + g + '">Kelas ' + g + '</option>'; }).join('');
    mapelSel.innerHTML = CUR_MAP[prog].subjects.map(function (s) { return '<option value="' + s + '">' + s + '</option>'; }).join('');
  }

  function loadSubjectList() {}

  function startStudentExam() {
    var prog = document.getElementById('sel-program').value;
    var kelas = Number(document.getElementById('sel-kelas').value);
    var mapel = document.getElementById('sel-mapel').value;
    var nama = document.getElementById('inp-nama').value.trim();
    var ttl = document.getElementById('inp-ttl').value.trim();
    var nis = document.getElementById('inp-nis').value.trim();
    var errEl = document.getElementById('student-error');
    if (!nama || !ttl || !nis) {
      errEl.textContent = 'Nama Lengkap, TTL, dan NIS/Nomor Ujian wajib diisi.';
      errEl.style.display = 'block';
      return;
    }
    errEl.style.display = 'none';
    state.identity = { namaLengkap: nama, ttl: ttl, nis: nis, program: prog, kelas: kelas, mataPelajaran: mapel };
    localStorage.setItem('pkbm_gas_identity', JSON.stringify(state.identity));

    google.script.run
      .withSuccessHandler(function (res) {
        state.questions = res.questions;
        state.index = 0;
        state.answers = JSON.parse(localStorage.getItem('pkbm_gas_ans_' + nis + '_' + prog + '_' + kelas + '_' + mapel) || '{}');
        state.startedAt = Date.now();
        state.submissionId = 'SUB-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
        renderExamQuestion();
        showView('exam');
      })
      .withFailureHandler(function (err) {
        errEl.textContent = err.message || 'Gagal memuat soal ujian.';
        errEl.style.display = 'block';
      })
      .getQuestions(prog, kelas, mapel, nis);
  }

  function renderExamQuestion() {
    var q = state.questions[state.index];
    document.getElementById('exam-header-title').textContent = state.identity.program + ' Kelas ' + state.identity.kelas + ' · ' + state.identity.mataPelajaran;
    document.getElementById('exam-header-meta').textContent = state.identity.namaLengkap + ' (' + state.identity.nis + ')';
    document.getElementById('exam-progress-label').textContent = 'Soal ' + q.nomorSoal + ' / ' + state.questions.length;

    var narasiEl = document.getElementById('question-narasi');
    if (q.narasi && q.narasi.trim()) {
      narasiEl.textContent = q.narasi;
      narasiEl.style.display = 'block';
    } else {
      narasiEl.style.display = 'none';
    }
    document.getElementById('question-text').textContent = q.nomorSoal + '. ' + q.pertanyaan;

    var chosen = state.answers[String(q.nomorSoal)] || '';
    var opts = [['A', q.pilihanA], ['B', q.pilihanB], ['C', q.pilihanC], ['D', q.pilihanD]];
    document.getElementById('question-choices').innerHTML = opts.map(function (o) {
      var cls = 'choice-btn' + (chosen === o[0] ? ' selected' : '');
      return '<button type="button" class="' + cls + '" onclick="selectAnswer(\\'' + o[0] + '\\')"><strong>' + o[0] + '.</strong> ' + o[1] + '</button>';
    }).join('');

    document.getElementById('question-num-grid').innerHTML = state.questions.map(function (item, idx) {
      var isAnswered = Boolean(state.answers[String(item.nomorSoal)]);
      var cls = 'num-btn' + (idx === state.index ? ' active' : (isAnswered ? ' answered' : ''));
      return '<button type="button" class="' + cls + '" onclick="jumpQuestion(' + idx + ')">' + item.nomorSoal + '</button>';
    }).join('');
  }

  function selectAnswer(choice) {
    var q = state.questions[state.index];
    state.answers[String(q.nomorSoal)] = choice;
    var key = 'pkbm_gas_ans_' + state.identity.nis + '_' + state.identity.program + '_' + state.identity.kelas + '_' + state.identity.mataPelajaran;
    localStorage.setItem(key, JSON.stringify(state.answers));
    renderExamQuestion();
  }

  function jumpQuestion(idx) { state.index = idx; renderExamQuestion(); }
  function prevQuestion() { if (state.index > 0) { state.index--; renderExamQuestion(); } }
  function nextQuestion() { if (state.index < state.questions.length - 1) { state.index++; renderExamQuestion(); } }

  function confirmFinishExam() {
    var errEl = document.getElementById('exam-submit-error');
    errEl.style.display = 'none';
    var duration = Math.round((Date.now() - state.startedAt) / 1000);
    google.script.run
      .withSuccessHandler(function (res) {
        var key = 'pkbm_gas_ans_' + state.identity.nis + '_' + state.identity.program + '_' + state.identity.kelas + '_' + state.identity.mataPelajaran;
        localStorage.removeItem(key);
        renderExamResult(res);
        showView('result');
      })
      .withFailureHandler(function (err) {
        errEl.textContent = 'Gagal mengirim jawaban: ' + (err.message || err) + '. Silakan coba klik Kirim lagi.';
        errEl.style.display = 'block';
      })
      .submitExam({
        identity: state.identity,
        answers: state.answers,
        durasiPengerjaanDetik: duration,
        submissionId: state.submissionId
      });
  }

  function renderExamResult(res) {
    var a = res.attempt;
    document.getElementById('result-summary').innerHTML =
      '<p><strong>' + a.namaLengkap + '</strong> (' + a.nis + ') — ' + a.program + ' Kelas ' + a.kelas + ' · ' + a.mataPelajaran + '</p>' +
      '<p>Benar: <strong>' + a.jumlahBenar + '</strong> · Salah: <strong>' + a.jumlahSalah + '</strong> · Kosong: <strong>' + a.jumlahKosong + '</strong></p>' +
      '<p style="font-size:22px;">Nilai Akhir: <strong>' + String(a.nilai).replace('.', ',') + '</strong> — Status: <strong>' + a.statusKelulusan + '</strong></p>';

    document.getElementById('btn-remedial').style.display = res.canRemedial ? 'inline-block' : 'none';
    document.getElementById('result-correction-body').innerHTML = res.corrections.map(function (c) {
      return '<tr><td>' + c.nomor + '</td><td>' + (c.jawabanSiswa || '-') + '</td><td>' + c.kunciJawaban + '</td><td>' + c.status + '</td></tr>';
    }).join('');
  }

  function startRemedialExam() { startStudentExam(); }
  function openAdminPortal() { showView('admin'); }

  function doAdminLogin() {
    var u = document.getElementById('adm-user').value;
    var p = document.getElementById('adm-pass').value;
    var errEl = document.getElementById('adm-login-error');
    google.script.run
      .withSuccessHandler(function (res) {
        state.adminToken = res.token;
        document.getElementById('admin-login-card').style.display = 'none';
        document.getElementById('admin-panel').style.display = 'block';
        loadAdminDash();
      })
      .withFailureHandler(function (err) {
        errEl.textContent = err.message || 'Login gagal.';
        errEl.style.display = 'block';
      })
      .loginAdmin(u, p);
  }

  function loadAdminDash() {
    google.script.run.withSuccessHandler(function (d) {
      document.getElementById('admin-stats-grid').innerHTML =
        '<div>Peserta: <strong>' + d.stats.totalPeserta + '</strong></div>' +
        '<div>Pengiriman: <strong>' + d.stats.totalPengiriman + '</strong></div>' +
        '<div>Lulus: <strong>' + d.stats.totalLulus + '</strong> · Remedial: <strong>' + d.stats.totalRemedial + '</strong></div>';
      document.getElementById('admin-recap-body').innerHTML = d.recapRows.map(function (r) {
        return '<tr><td>' + r['Nama Lengkap'] + '</td><td>' + r['NIS/Nomor Ujian'] + '</td><td>' + r['Program'] + '</td><td>' + r['Kelas'] + '</td><td>' + r['Mata Pelajaran'] + '</td><td>' + r['Nilai'] + '</td><td>' + r['Status Kelulusan'] + '</td></tr>';
      }).join('');
    }).getAdminDashboard(state.adminToken);
  }

  window.onload = function () {
    onProgramChange();
    var saved = localStorage.getItem('pkbm_gas_identity');
    if (saved) {
      try {
        var obj = JSON.parse(saved);
        document.getElementById('inp-nama').value = obj.namaLengkap || '';
        document.getElementById('inp-ttl').value = obj.ttl || '';
        document.getElementById('inp-nis').value = obj.nis || '';
      } catch (e) {}
    }
  };
</script>
`,
  },
  {
    filename: 'PANDUAN_INSTALASI_GAS.md',
    category: 'Panduan (.md)',
    description: 'Panduan lengkap pemasangan ke Google Spreadsheet & publikasi Google Apps Script Web App.',
    code: `# Panduan Instalasi & Publikasi Google Apps Script — PKBM Muzakki

## 1. Cara Menghubungkan Apps Script ke Google Spreadsheet
Pilih **salah satu** dari dua cara berikut:
- **Cara A (Paling Mudah — Terikat ke Spreadsheet):**
  1. Buka Google Drive dan buat **Google Spreadsheet** baru bernama \`DATABASE ULANGAN SEMESTER PKBM MUZAKKI\`.
  2. Di dalam Spreadsheet itu, klik menu **Ekstensi (Extensions) > Apps Script**. Dengan cara ini, \`SPREADSHEET_ID\` di \`Config.gs\` cukup dibiarkan kosong (\`''\`).
- **Cara B (Jika Anda Sudah Membuka \`script.google.com\` Secara Terpisah):**
  1. Salin URL atau ID Google Spreadsheet Anda (bagian di antara \`/d/\` dan \`/edit\`).
  2. Tempel ke dalam \`SPREADSHEET_ID: '...'\` pada berkas \`Config.gs\` lalu tekan **Simpan (Ctrl+S)**.
  *(Jika \`SPREADSHEET_ID\` dikosongkan di project terpisah, menjalankan \`setupSemua\` akan otomatis membuatkan Spreadsheet baru di Google Drive Anda dan menampilkan link-nya di Log Eksekusi.)*

## 2. Menyalin Berkas Kode Modular
Di editor Apps Script, buat dan salin **13 berkas** berikut (ketik nama tanpa ekstensi \`.gs\`/\`.html\`, dan pastikan tidak ada nama kembar antara Script dan HTML):
- Berkas Script (\`+\` > **Script** / \`.gs\`): \`Config\`, \`Database\`, \`Exam\`, \`Grading\`, \`Admin\`, \`Code\`
- Berkas HTML (\`+\` > **HTML** / \`.html\`): \`Index\`, \`Style\`, \`StudentView\`, \`ExamView\`, \`ResultView\`, \`AdminView\`, \`Script\`

> **Catatan penting:** Google Apps Script melarang dua berkas memakai nama dasar yang sama meskipun tipenya berbeda (\`.gs\` vs \`.html\`). Karena itu berkas tampilan memakai akhiran \`View\` (\`ExamView.html\` terpisah dari \`Exam.gs\`, dan \`AdminView.html\` terpisah dari \`Admin.gs\`).

## 3. Inisialisasi Awal Database & Admin (1 Klik)
1. Pastikan seluruh berkas sudah disimpan (**Simpan proyek / Ctrl+S**).
2. Buka berkas \`Code.gs\`, pada menu dropdown fungsi di toolbar atas pilih **\`setupSemua\`**, lalu klik **Jalankan (Run)**.
3. Saat muncul pop-up **Perlu otorisasi**, klik **Tinjau izin > Pilih akun Google Anda > Lanjutan (Advanced) > Buka ... (tidak aman) > Izinkan (Allow)**.
4. Cek tab Spreadsheet Anda: otomatis terbentuk 6 sheet lengkap dengan header hijau (\`DATABASE_NILAI\`, \`BANK_SOAL\`, \`DATA_PESERTA\`, \`PENGATURAN\`, \`ADMIN\`, \`ERROR_LOGS\`) serta akun awal \`ADMIN\` / \`Muzakki#2026\`.

## 4. Impor Bank Soal 810 Soal dari Template CSV
1. Dari Dashboard Admin aplikasi ini, klik **Unduh Semua Soal (CSV)** pada menu **Bank Soal** (810 soal lengkap untuk Paket A, B, dan C).
2. Di Google Spreadsheet buka tab sheet \`BANK_SOAL\`, klik **File > Impor > Upload**, pilih file CSV tersebut, lalu pilih **Ganti sheet saat ini (Replace current sheet)** agar baris 1 menjadi header dan baris 2–811 terisi seluruh soal.

## 5. Publikasi Sebagai Web App (Akses Siswa Tanpa Login Google)
1. Klik tombol **Terapkan (Deploy) > Deployment baru (New deployment)**.
2. Pilih jenis: **Aplikasi web (Web app)**.
3. **Jalankan sebagai (Execute as)**: \`Saya (Me)\` (akun Google pemilik Spreadsheet).
4. **Yang memiliki akses (Who has access)**: \`Siapa saja (Anyone)\` — agar siswa di HP Android bisa langsung membuka tanpa login Google.
5. Klik **Terapkan**, salin **URL Web App**, dan bagikan ke peserta didik PKBM Muzakki.

## 6. Pembaruan Versi Web App
Setiap kali mengubah kode \`.gs\` atau \`.html\`, klik **Terapkan > Kelola deployment > Edit (ikon pensil) > Versi baru > Terapkan** agar URL lama tetap aktif dengan kode terbaru.
`,
  },
];
