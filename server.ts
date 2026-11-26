import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import { pkbmDb } from './src/server/database';
import type { ChoiceKey, ProgramId, QuestionRecord } from './src/types/exam';
import {
  formatScoreIndo,
  generateCsvContent,
  parseCsvRows,
} from './src/utils/examLogic';

const PORT = Number(process.env.PORT || 3000);

function getBearerToken(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return undefined;
  return header.slice('Bearer '.length).trim();
}

async function requireAdminAuth(req: Request, res: Response, next: NextFunction) {
  const token = getBearerToken(req);
  const admin = await pkbmDb.validateSessionTokenAsync(token);
  if (!admin) {
    res.status(401).json({ error: 'Sesi admin tidak valid atau telah berakhir. Silakan login kembali.' });
    return;
  }
  (req as Request & { adminUsername: string; mustChangePassword: boolean }).adminUsername =
    admin.username;
  (req as Request & { mustChangePassword: boolean }).mustChangePassword =
    admin.mustChangePassword;
  next();
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  // ==================== PUBLIC / STUDENT ROUTES ====================

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'pkbm-muzakki-ujian' });
  });

  app.get('/api/config', async (_req, res) => {
    try {
      const config = await pkbmDb.getPublicConfig();
      res.json(config);
    } catch (err) {
      await pkbmDb.logError('GET /api/config', String(err));
      res.status(500).json({ error: 'Gagal memuat konfigurasi aplikasi.' });
    }
  });

  app.get('/api/subjects/availability', async (req, res) => {
    try {
      const program = String(req.query.program || '') as ProgramId;
      const kelas = Number(req.query.kelas);
      if (!program || Number.isNaN(kelas)) {
        res.status(400).json({ error: 'Parameter program dan kelas wajib diisi.' });
        return;
      }
      const list = await pkbmDb.getSubjectAvailability(program, kelas);
      res.json({ subjects: list });
    } catch (err) {
      await pkbmDb.logError('GET /api/subjects/availability', String(err));
      res.status(500).json({ error: 'Gagal memeriksa ketersediaan mata pelajaran.' });
    }
  });

  app.get('/api/student/progress', async (req, res) => {
    try {
      const nis = String(req.query.nis || '');
      const program = String(req.query.program || '') as ProgramId;
      const kelas = Number(req.query.kelas);
      if (!nis.trim() || !program || Number.isNaN(kelas)) {
        res.status(400).json({ error: 'NIS, program, dan kelas diperlukan.' });
        return;
      }
      const progress = await pkbmDb.getStudentProgress(nis, program, kelas);
      res.json(progress);
    } catch (err) {
      await pkbmDb.logError('GET /api/student/progress', String(err));
      res.status(500).json({ error: 'Gagal memuat status mata pelajaran peserta.' });
    }
  });

  app.get('/api/exam/questions', async (req, res) => {
    try {
      const program = String(req.query.program || '') as ProgramId;
      const kelas = Number(req.query.kelas);
      const mataPelajaran = String(req.query.mataPelajaran || '');
      const nis = req.query.nis ? String(req.query.nis) : undefined;

      const payload = await pkbmDb.getQuestionsForExam(program, kelas, mataPelajaran, nis);
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengambil soal ujian.';
      await pkbmDb.logError('GET /api/exam/questions', String(err));
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/exam/submit', async (req, res) => {
    try {
      const { identity, answers, durasiPengerjaanDetik, submissionId } = req.body ?? {};
      const result = await pkbmDb.submitExam({
        identity,
        answers: answers ?? {},
        durasiPengerjaanDetik: Number(durasiPengerjaanDetik ?? 0),
        submissionId: String(submissionId ?? ''),
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menyimpan jawaban ujian.';
      await pkbmDb.logError('POST /api/exam/submit', String(err));
      res.status(400).json({ error: msg });
    }
  });

  // ==================== ADMIN AUTH ROUTES ====================

  app.post('/api/admin/login', async (req, res) => {
    try {
      const { username, password } = req.body ?? {};
      const session = await pkbmDb.loginAdmin(String(username || ''), String(password || ''));
      res.json(session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Login gagal.';
      res.status(401).json({ error: msg });
    }
  });

  app.post('/api/admin/logout', (req, res) => {
    pkbmDb.logoutAdmin(getBearerToken(req));
    res.json({ ok: true });
  });

  app.get('/api/admin/session', requireAdminAuth, (req, res) => {
    const ext = req as Request & { adminUsername: string; mustChangePassword: boolean };
    res.json({
      username: ext.adminUsername,
      mustChangePassword: ext.mustChangePassword,
    });
  });

  app.post('/api/admin/change-password', requireAdminAuth, async (req, res) => {
    try {
      const ext = req as Request & { adminUsername: string };
      const { oldPassword, newPassword } = req.body ?? {};
      await pkbmDb.changeAdminPassword(
        ext.adminUsername,
        String(oldPassword || ''),
        String(newPassword || '')
      );
      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengubah password.';
      res.status(400).json({ error: msg });
    }
  });

  // ==================== ADMIN PROTECTED ROUTES ====================

  app.get('/api/admin/dashboard', requireAdminAuth, async (_req, res) => {
    try {
      const data = await pkbmDb.getAdminDashboardData();
      res.json(data);
    } catch (err) {
      await pkbmDb.logError('GET /api/admin/dashboard', String(err));
      res.status(500).json({ error: 'Gagal memuat data dashboard admin.' });
    }
  });

  app.post('/api/admin/roster', requireAdminAuth, async (req, res) => {
    try {
      const roster = await pkbmDb.saveStudentRoster(req.body);
      res.json({ roster });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal menyimpan data peserta.',
      });
    }
  });

  app.delete('/api/admin/roster/:nis', requireAdminAuth, async (req, res) => {
    try {
      await pkbmDb.deleteStudentRoster(req.params.nis);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal menghapus peserta.',
      });
    }
  });

  app.get('/api/admin/questions', requireAdminAuth, async (req, res) => {
    try {
      const program = req.query.program ? (String(req.query.program) as ProgramId) : undefined;
      const kelas = req.query.kelas ? Number(req.query.kelas) : undefined;
      const mataPelajaran = req.query.mataPelajaran
        ? String(req.query.mataPelajaran)
        : undefined;
      const result = await pkbmDb.getQuestionBankAdmin({ program, kelas, mataPelajaran });
      res.json(result);
    } catch (err) {
      await pkbmDb.logError('GET /api/admin/questions', String(err));
      res.status(500).json({ error: 'Gagal memuat bank soal.' });
    }
  });

  app.post('/api/admin/questions', requireAdminAuth, async (req, res) => {
    try {
      const saved = await pkbmDb.saveOrUpdateQuestion(req.body as QuestionRecord);
      res.json({ question: saved });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal menyimpan soal.',
      });
    }
  });

  app.delete('/api/admin/questions/:idSoal', requireAdminAuth, async (req, res) => {
    try {
      await pkbmDb.deleteQuestion(req.params.idSoal);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal menghapus soal.',
      });
    }
  });

  app.post('/api/admin/questions/activate', requireAdminAuth, async (req, res) => {
    try {
      const { program, kelas, mataPelajaran, active } = req.body ?? {};
      await pkbmDb.setSubjectActivation(
        program as ProgramId,
        Number(kelas),
        String(mataPelajaran),
        Boolean(active)
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal mengubah status aktif mata pelajaran.',
      });
    }
  });

  app.post('/api/admin/questions/import-csv', requireAdminAuth, async (req, res) => {
    try {
      const csvText = String(req.body?.csvText || '');
      const rows = parseCsvRows(csvText);
      if (rows.length < 2) {
        res.status(400).json({ error: 'File CSV kosong atau tidak memiliki baris data.' });
        return;
      }
      const header = rows[0].map((h) => h.toLowerCase());
      const findCol = (keywords: string[]) =>
        header.findIndex((h) => keywords.some((k) => h.includes(k)));

      const idxProgram = findCol(['program']);
      const idxKelas = findCol(['kelas']);
      const idxMapel = findCol(['mata pelajaran', 'mapel']);
      const idxNomor = findCol(['nomor']);
      const idxNarasi = findCol(['narasi']);
      const idxPertanyaan = findCol(['pertanyaan']);
      const idxA = findCol(['pilihan a']);
      const idxB = findCol(['pilihan b']);
      const idxC = findCol(['pilihan c']);
      const idxD = findCol(['pilihan d']);
      const idxKunci = findCol(['kunci']);
      const idxPembahasan = findCol(['pembahasan']);
      const idxSumber = findCol(['sumber']);
      const idxTahun = findCol(['tahun']);

      if (
        idxProgram === -1 ||
        idxKelas === -1 ||
        idxMapel === -1 ||
        idxNomor === -1 ||
        idxPertanyaan === -1 ||
        idxKunci === -1
      ) {
        res.status(400).json({
          error:
            'Header CSV tidak sesuai template BANK_SOAL. Unduh template CSV terlebih dahulu.',
        });
        return;
      }

      const parsedQuestions: QuestionRecord[] = rows.slice(1).map((r, i) => ({
        idSoal: `IMP-${Date.now()}-${i + 1}`,
        program: (r[idxProgram] || 'Paket A') as ProgramId,
        kelas: Number(r[idxKelas] || 0),
        mataPelajaran: r[idxMapel] || '',
        nomorSoal: Number(r[idxNomor] || 0),
        narasi: idxNarasi >= 0 ? r[idxNarasi] || '' : '',
        pertanyaan: r[idxPertanyaan] || '',
        pilihanA: idxA >= 0 ? r[idxA] || '' : '',
        pilihanB: idxB >= 0 ? r[idxB] || '' : '',
        pilihanC: idxC >= 0 ? r[idxC] || '' : '',
        pilihanD: idxD >= 0 ? r[idxD] || '' : '',
        kunciJawaban: ((r[idxKunci] || '').trim().toUpperCase() as ChoiceKey) || 'A',
        pembahasan: idxPembahasan >= 0 ? r[idxPembahasan] || '' : '',
        sumberReferensi:
          idxSumber >= 0 ? r[idxSumber] || 'Impor Spreadsheet' : 'Impor Spreadsheet',
        tahunReferensi: idxTahun >= 0 ? r[idxTahun] || '2024/2025' : '2024/2025',
        statusAktif: false,
      }));

      const result = await pkbmDb.importQuestionsBulk(parsedQuestions);
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal mengimpor CSV soal.',
      });
    }
  });

  app.post('/api/admin/config', requireAdminAuth, async (req, res) => {
    try {
      const updated = await pkbmDb.updateConfig(req.body);
      res.json({ config: updated });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Gagal memperbarui pengaturan.',
      });
    }
  });

  app.get('/api/admin/export/recap.csv', requireAdminAuth, async (req, res) => {
    try {
      const data = await pkbmDb.getAdminDashboardData();
      const mode = String(req.query.mode || 'best');

      if (mode === 'all') {
        const headers = [
          'ID Transaksi',
          'Timestamp',
          'Nama Lengkap',
          'TTL',
          'NIS/Nomor Ujian',
          'Program',
          'Kelas',
          'Mata Pelajaran',
          'Jumlah Benar',
          'Jumlah Salah',
          'Jumlah Kosong',
          'Nilai',
          'Status Kelulusan',
          'Jenis Ujian',
          'Percobaan Ke',
          'Jawaban Siswa',
          'Kunci Jawaban',
          'Durasi (Detik)',
        ];
        const rows = data.attempts.map((a) => [
          a.idTransaksi,
          a.timestamp,
          a.namaLengkap,
          a.ttl,
          a.nis,
          a.program,
          a.kelas,
          a.mataPelajaran,
          a.jumlahBenar,
          a.jumlahSalah,
          a.jumlahKosong,
          formatScoreIndo(a.nilai),
          a.statusKelulusan,
          a.jenisUjian,
          a.percobaanKe,
          JSON.stringify(a.jawabanSiswa),
          JSON.stringify(a.kunciJawaban),
          a.durasiPengerjaanDetik,
        ]);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          'attachment; filename="DATABASE_NILAI_PKBM_MUZAKKI.csv"'
        );
        res.send(generateCsvContent(headers, rows));
        return;
      }

      const headers = [
        'No',
        'Nama Lengkap',
        'NIS/Nomor Ujian',
        'Program',
        'Kelas',
        'Mata Pelajaran',
        'Nilai Terbaik',
        'Nilai Terakhir',
        'Total Percobaan',
        'Status Kelulusan',
        'Tanggal Terakhir',
      ];
      const rows = data.recapRows.map((r, i) => [
        i + 1,
        r.namaLengkap,
        r.nis,
        r.program,
        r.kelas,
        r.mataPelajaran,
        formatScoreIndo(r.nilaiTerbaik),
        formatScoreIndo(r.nilaiTerakhir),
        r.totalPercobaan,
        r.statusTerbaik,
        r.timestamp,
      ]);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="REKAP_NILAI_PKBM_MUZAKKI.csv"'
      );
      res.send(generateCsvContent(headers, rows));
    } catch (err) {
      await pkbmDb.logError('GET /api/admin/export/recap.csv', String(err));
      res.status(500).json({ error: 'Gagal mengekspor CSV nilai.' });
    }
  });

  // ==================== VITE / STATIC SERVING ====================

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sistem Ulangan Semester PKBM Muzakki berjalan di http://localhost:${PORT}`);
  });
}

startServer();
