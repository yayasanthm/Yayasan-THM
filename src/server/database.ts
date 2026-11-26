import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AdminDashboardStats,
  AdminUserRecord,
  AppConfig,
  ChoiceKey,
  ExamAttemptRecord,
  ExamSubmitResponse,
  PkbmDatabaseSchema,
  ProgramId,
  QuestionRecord,
  StudentIdentity,
  StudentRosterRecord,
} from '../types/exam';
import {
  INITIAL_BANK_SOAL,
  INITIAL_DATA_PESERTA,
  INITIAL_PENGATURAN,
} from '../data/questions/index';
import {
  QUESTIONS_PER_SUBJECT,
  computeBestAttemptByKey,
  getAllCurriculumCombinations,
  gradeExamAnswers,
  isValidProgramClassSubject,
  sortQuestionsFixedOrder,
  validateStudentIdentity,
  validateSubjectQuestionSet,
} from '../utils/examLogic';
import {
  hashPasswordWithSalt,
  signStatelessToken,
  verifyPasswordWithSalt,
  verifyStatelessToken,
} from '../utils/authCrypto';

const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'data', 'pkbm_database.json');

interface SessionEntry {
  username: string;
  expiresAt: number;
}

export class PkbmDatabase {
  private dbPath: string;
  private writeQueue: Promise<unknown> = Promise.resolve();
  private revokedTokens = new Set<string>();
  private cache: PkbmDatabaseSchema | null = null;

  constructor(dbPath: string = DEFAULT_DB_PATH) {
    this.dbPath = dbPath;
  }

  private async ensureInitialized(): Promise<PkbmDatabaseSchema> {
    if (this.cache) return this.cache;

    await fs.mkdir(path.dirname(this.dbPath), { recursive: true });
    try {
      const raw = await fs.readFile(this.dbPath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PkbmDatabaseSchema>;
      const healed = this.healSchema(parsed);
      this.cache = healed.db;
      if (healed.changed) {
        await this.persistAtomic(this.cache);
      }
      return this.cache;
    } catch {
      const initial = this.createInitialDatabase();
      await this.persistAtomic(initial);
      this.cache = initial;
      return this.cache;
    }
  }

  private createInitialDatabase(): PkbmDatabaseSchema {
    const { salt, hash } = hashPasswordWithSalt('Muzakki#2026');
    return {
      DATABASE_NILAI: [],
      BANK_SOAL: structuredClone(INITIAL_BANK_SOAL),
      DATA_PESERTA: structuredClone(INITIAL_DATA_PESERTA),
      PENGATURAN: structuredClone(INITIAL_PENGATURAN),
      ADMIN: [
        {
          username: 'ADMIN',
          passwordSalt: salt,
          passwordHash: hash,
          mustChangePassword: true,
          updatedAt: new Date().toISOString(),
        },
      ],
      ERROR_LOGS: [],
    };
  }

  private healSchema(parsed: Partial<PkbmDatabaseSchema>): {
    db: PkbmDatabaseSchema;
    changed: boolean;
  } {
    let changed = false;
    const base = this.createInitialDatabase();

    let bankSoal: QuestionRecord[] =
      Array.isArray(parsed.BANK_SOAL) && parsed.BANK_SOAL.length > 0
        ? parsed.BANK_SOAL
        : ((changed = true), base.BANK_SOAL);

    // Prune questions belonging to curriculum combinations that were removed
    const validOnly = bankSoal.filter((q) =>
      isValidProgramClassSubject(q.program, q.kelas, q.mataPelajaran)
    );
    if (validOnly.length !== bankSoal.length) {
      bankSoal = validOnly;
      changed = true;
    }

    // Repair any legacy colliding or -BAHASA- idSoal entries (e.g. Bahasa Indonesia vs Bahasa Inggris)
    const idCounts = new Map<string, number>();
    for (const q of bankSoal) {
      idCounts.set(q.idSoal, (idCounts.get(q.idSoal) ?? 0) + 1);
    }
    const hasLegacyOrDupIds =
      Array.from(idCounts.values()).some((c) => c > 1) ||
      bankSoal.some((q) => q.idSoal.includes('-BAHASA-'));
    if (hasLegacyOrDupIds) {
      const seedLookup = new Map(
        base.BANK_SOAL.map((s) => [`${s.program}__${s.kelas}__${s.mataPelajaran}__${s.nomorSoal}`, s.idSoal])
      );
      bankSoal = bankSoal.map((q) => {
        if ((idCounts.get(q.idSoal) ?? 0) > 1 || q.idSoal.includes('-BAHASA-')) {
          const cleanId = seedLookup.get(`${q.program}__${q.kelas}__${q.mataPelajaran}__${q.nomorSoal}`);
          if (cleanId && cleanId !== q.idSoal) {
            changed = true;
            return { ...q, idSoal: cleanId };
          }
        }
        return q;
      });
    }

    // Seed any newly introduced curriculum combinations (e.g. PAI for Paket A/B/C)
    for (const combo of getAllCurriculumCombinations()) {
      const existingForCombo = bankSoal.filter(
        (q) =>
          q.program === combo.program &&
          q.kelas === combo.kelas &&
          q.mataPelajaran === combo.mataPelajaran
      );
      if (existingForCombo.length === 0) {
        const seedItems = base.BANK_SOAL.filter(
          (q) =>
            q.program === combo.program &&
            q.kelas === combo.kelas &&
            q.mataPelajaran === combo.mataPelajaran
        );
        if (seedItems.length > 0) {
          bankSoal = [...bankSoal, ...seedItems];
          changed = true;
        }
      }
    }

    const db: PkbmDatabaseSchema = {
      DATABASE_NILAI: Array.isArray(parsed.DATABASE_NILAI)
        ? parsed.DATABASE_NILAI
        : ((changed = true), []),
      BANK_SOAL: bankSoal,
      DATA_PESERTA: Array.isArray(parsed.DATA_PESERTA)
        ? parsed.DATA_PESERTA
        : ((changed = true), base.DATA_PESERTA),
      PENGATURAN: parsed.PENGATURAN
        ? { ...base.PENGATURAN, ...parsed.PENGATURAN }
        : ((changed = true), base.PENGATURAN),
      ADMIN:
        Array.isArray(parsed.ADMIN) && parsed.ADMIN.length > 0
          ? parsed.ADMIN
          : ((changed = true), base.ADMIN),
      ERROR_LOGS: Array.isArray(parsed.ERROR_LOGS) ? parsed.ERROR_LOGS : ((changed = true), []),
    };

    return { db, changed };
  }

  private async persistAtomic(data: PkbmDatabaseSchema): Promise<void> {
    const dir = path.dirname(this.dbPath);
    await fs.mkdir(dir, { recursive: true });
    const tmpPath = `${this.dbPath}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(tmpPath, this.dbPath);
  }

  /** Serializes all mutating writes to guarantee zero lost updates under concurrency (LockService equivalent) */
  private runWithLock<T>(fn: (db: PkbmDatabaseSchema) => Promise<T> | T): Promise<T> {
    const task = this.writeQueue.then(async () => {
      const db = await this.ensureInitialized();
      const result = await fn(db);
      await this.persistAtomic(db);
      return result;
    });
    this.writeQueue = task.then(
      () => undefined,
      () => undefined
    );
    return task;
  }

  async logError(context: string, message: string): Promise<void> {
    try {
      await this.runWithLock((db) => {
        db.ERROR_LOGS.unshift({
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          context,
          message,
        });
        if (db.ERROR_LOGS.length > 100) {
          db.ERROR_LOGS = db.ERROR_LOGS.slice(0, 100);
        }
      });
    } catch {
      // Avoid cascading error throw while logging
    }
  }

  // ==================== PUBLIC / STUDENT OPERATIONS ====================

  async getPublicConfig(): Promise<AppConfig> {
    const db = await this.ensureInitialized();
    return { ...db.PENGATURAN };
  }

  async getSubjectAvailability(program: ProgramId, kelas: number): Promise<
    Array<{
      mataPelajaran: string;
      tersedia: boolean;
      jumlahSoal: number;
    }>
  > {
    const db = await this.ensureInitialized();
    const combos = getAllCurriculumCombinations().filter(
      (c) => c.program === program && c.kelas === kelas
    );
    return combos.map((c) => {
      const activeSet = db.BANK_SOAL.filter(
        (q) =>
          q.program === c.program &&
          q.kelas === c.kelas &&
          q.mataPelajaran === c.mataPelajaran &&
          q.statusAktif
      );
      const val = validateSubjectQuestionSet(c.program, c.kelas, c.mataPelajaran, activeSet);
      return {
        mataPelajaran: c.mataPelajaran,
        tersedia: val.valid15 && val.hasAllKeys,
        jumlahSoal: activeSet.length,
      };
    });
  }

  async getStudentProgress(nis: string, program: ProgramId, kelas: number) {
    const db = await this.ensureInitialized();
    const normalizedNis = nis.trim().toLowerCase();
    const matching = db.DATABASE_NILAI.filter(
      (a) =>
        a.nis.trim().toLowerCase() === normalizedNis &&
        a.program === program &&
        a.kelas === kelas
    );
    const roster = db.DATA_PESERTA.find(
      (s) => s.nis.trim().toLowerCase() === normalizedNis
    );
    const batas = db.PENGATURAN.batasKelulusan;

    const subjects = getAllCurriculumCombinations()
      .filter((c) => c.program === program && c.kelas === kelas)
      .map((c) => {
        const attempts = matching
          .filter((a) => a.mataPelajaran === c.mataPelajaran)
          .sort((a, b) => a.percobaanKe - b.percobaanKe);
        if (attempts.length === 0) {
          return {
            mataPelajaran: c.mataPelajaran,
            status: 'Belum dikerjakan' as const,
            nilaiTerakhir: null,
            nilaiTerbaik: null,
            percobaanTerakhir: 0,
            canRemedial: false,
          };
        }
        const last = attempts[attempts.length - 1];
        const best = Math.max(...attempts.map((x) => x.nilai));
        const passed = best >= batas;
        const canRemedial =
          db.PENGATURAN.pengaturanRemedial !== 'Tutup' &&
          (!passed || Boolean(roster?.izinRemedialKhusus));
        return {
          mataPelajaran: c.mataPelajaran,
          status: passed ? ('Lulus' as const) : ('Remedial' as const),
          nilaiTerakhir: last.nilai,
          nilaiTerbaik: best,
          percobaanTerakhir: last.percobaanKe,
          canRemedial,
        };
      });

    return {
      batasKelulusan: batas,
      izinRemedialKhusus: Boolean(roster?.izinRemedialKhusus),
      subjects,
    };
  }

  async getQuestionsForExam(
    program: ProgramId,
    kelas: number,
    mataPelajaran: string,
    nis?: string
  ) {
    const db = await this.ensureInitialized();
    if (db.PENGATURAN.statusUjian !== 'Aktif') {
      throw new Error('Status ujian saat ini sedang dinonaktifkan oleh admin.');
    }
    if (!isValidProgramClassSubject(program, kelas, mataPelajaran)) {
      throw new Error('Kombinasi program, kelas, dan mata pelajaran tidak valid.');
    }

    const activeQuestions = sortQuestionsFixedOrder(
      db.BANK_SOAL.filter(
        (q) =>
          q.program === program &&
          q.kelas === kelas &&
          q.mataPelajaran === mataPelajaran &&
          q.statusAktif
      )
    );
    const check = validateSubjectQuestionSet(program, kelas, mataPelajaran, activeQuestions);
    if (!check.valid15 || !check.hasAllKeys) {
      throw new Error(
        `Bank soal ${program} Kelas ${kelas} ${mataPelajaran} belum lengkap 15 soal aktif.`
      );
    }

    let previousAttempts = 0;
    let alreadyPassed = false;
    let izinRemedialKhusus = false;

    if (nis && nis.trim()) {
      const normNis = nis.trim().toLowerCase();
      const prev = db.DATABASE_NILAI.filter(
        (a) =>
          a.nis.trim().toLowerCase() === normNis &&
          a.program === program &&
          a.kelas === kelas &&
          a.mataPelajaran === mataPelajaran
      );
      previousAttempts = prev.length;
      if (prev.length > 0) {
        const best = Math.max(...prev.map((x) => x.nilai));
        alreadyPassed = best >= db.PENGATURAN.batasKelulusan;
      }
      const roster = db.DATA_PESERTA.find((s) => s.nis.trim().toLowerCase() === normNis);
      izinRemedialKhusus = Boolean(roster?.izinRemedialKhusus);
    }

    if (previousAttempts > 0 && alreadyPassed && !izinRemedialKhusus) {
      throw new Error(
        'Anda sudah dinyatakan LULUS pada mata pelajaran ini. Hubungi admin apabila memerlukan izin remedial khusus.'
      );
    }
    if (previousAttempts > 0 && db.PENGATURAN.pengaturanRemedial === 'Tutup') {
      throw new Error('Fitur remedial saat ini sedang ditutup oleh admin.');
    }

    // Never return kunciJawaban or pembahasan to student browser!
    return {
      questions: activeQuestions.map((q) => ({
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
      })),
      jenisUjian: previousAttempts > 0 ? ('Remedial' as const) : ('Utama' as const),
      percobaanKe: previousAttempts + 1,
      durasiUjianMenit: db.PENGATURAN.durasiUjianMenit,
      batasKelulusan: db.PENGATURAN.batasKelulusan,
    };
  }

  async submitExam(payload: {
    identity: StudentIdentity;
    answers: Record<string, ChoiceKey | ''>;
    durasiPengerjaanDetik: number;
    submissionId: string;
  }): Promise<ExamSubmitResponse> {
    const idCheck = validateStudentIdentity(payload.identity);
    if (!idCheck.valid) {
      throw new Error(idCheck.errors.join(' '));
    }
    if (!payload.submissionId || !payload.submissionId.trim()) {
      throw new Error('ID pengiriman tidak valid.');
    }

    return this.runWithLock((db) => {
      if (db.PENGATURAN.statusUjian !== 'Aktif') {
        throw new Error('Ujian sedang ditutup oleh admin.');
      }

      // Idempotency check to prevent duplicate submissions
      const existing = db.DATABASE_NILAI.find(
        (r) => r.submissionId === payload.submissionId.trim()
      );
      if (existing) {
        const questions = sortQuestionsFixedOrder(
          db.BANK_SOAL.filter(
            (q) =>
              q.program === existing.program &&
              q.kelas === existing.kelas &&
              q.mataPelajaran === existing.mataPelajaran &&
              q.statusAktif
          )
        );
        const regraded = gradeExamAnswers(
          questions,
          existing.jawabanSiswa,
          db.PENGATURAN.batasKelulusan
        );
        const allForSubject = db.DATABASE_NILAI.filter(
          (a) =>
            a.nis.trim().toLowerCase() === existing.nis.trim().toLowerCase() &&
            a.program === existing.program &&
            a.kelas === existing.kelas &&
            a.mataPelajaran === existing.mataPelajaran
        );
        const bestScore = Math.max(...allForSubject.map((x) => x.nilai));
        const bestStatus = bestScore >= db.PENGATURAN.batasKelulusan ? 'LULUS' : 'REMEDIAL';
        return {
          attempt: existing,
          corrections: regraded.corrections,
          bestScore,
          bestStatus,
          canRemedial:
            bestStatus === 'REMEDIAL' && db.PENGATURAN.pengaturanRemedial !== 'Tutup',
        };
      }

      const { namaLengkap, ttl, nis, program, kelas, mataPelajaran } = payload.identity;
      const cleanNis = nis.trim();
      const normNis = cleanNis.toLowerCase();

      const activeQuestions = sortQuestionsFixedOrder(
        db.BANK_SOAL.filter(
          (q) =>
            q.program === program &&
            q.kelas === kelas &&
            q.mataPelajaran === mataPelajaran &&
            q.statusAktif
        )
      );
      if (activeQuestions.length !== QUESTIONS_PER_SUBJECT) {
        throw new Error('Bank soal tidak lengkap 15 soal aktif.');
      }

      const priorAttempts = db.DATABASE_NILAI.filter(
        (a) =>
          a.nis.trim().toLowerCase() === normNis &&
          a.program === program &&
          a.kelas === kelas &&
          a.mataPelajaran === mataPelajaran
      );

      const rosterIdx = db.DATA_PESERTA.findIndex(
        (s) => s.nis.trim().toLowerCase() === normNis
      );
      const hasSpecialPermission =
        rosterIdx >= 0 ? Boolean(db.DATA_PESERTA[rosterIdx].izinRemedialKhusus) : false;

      if (priorAttempts.length > 0) {
        const prevBest = Math.max(...priorAttempts.map((x) => x.nilai));
        if (prevBest >= db.PENGATURAN.batasKelulusan && !hasSpecialPermission) {
          throw new Error('Anda sudah lulus pada mata pelajaran ini.');
        }
        if (db.PENGATURAN.pengaturanRemedial === 'Tutup') {
          throw new Error('Pengerjaan remedial sedang ditutup oleh admin.');
        }
      }

      // Server-side authoritative grading
      const graded = gradeExamAnswers(
        activeQuestions,
        payload.answers ?? {},
        db.PENGATURAN.batasKelulusan
      );

      const percobaanKe = priorAttempts.length + 1;
      const jenisUjian = percobaanKe > 1 ? 'Remedial' : 'Utama';

      const newAttempt: ExamAttemptRecord = {
        idTransaksi: `TRX-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        timestamp: new Date().toISOString(),
        namaLengkap: namaLengkap.trim(),
        ttl: ttl.trim(),
        nis: cleanNis,
        program,
        kelas,
        mataPelajaran,
        jumlahBenar: graded.jumlahBenar,
        jumlahSalah: graded.jumlahSalah,
        jumlahKosong: graded.jumlahKosong,
        nilai: graded.nilai,
        statusKelulusan: graded.statusKelulusan,
        jenisUjian,
        percobaanKe,
        jawabanSiswa: graded.normalizedAnswers,
        kunciJawaban: graded.answerKeysMap,
        durasiPengerjaanDetik: Math.max(0, Math.round(payload.durasiPengerjaanDetik || 0)),
        submissionId: payload.submissionId.trim(),
      };

      db.DATABASE_NILAI.push(newAttempt);

      // Sync DATA_PESERTA automatically
      if (rosterIdx === -1) {
        db.DATA_PESERTA.push({
          nis: cleanNis,
          namaLengkap: namaLengkap.trim(),
          ttl: ttl.trim(),
          program,
          kelas,
        });
      } else {
        db.DATA_PESERTA[rosterIdx] = {
          ...db.DATA_PESERTA[rosterIdx],
          namaLengkap: namaLengkap.trim(),
          ttl: ttl.trim(),
          program,
          kelas,
        };
      }

      const allAfter = [...priorAttempts, newAttempt];
      const bestScore = Math.max(...allAfter.map((x) => x.nilai));
      const bestStatus = bestScore >= db.PENGATURAN.batasKelulusan ? 'LULUS' : 'REMEDIAL';

      return {
        attempt: newAttempt,
        corrections: graded.corrections,
        bestScore,
        bestStatus,
        canRemedial:
          (bestStatus === 'REMEDIAL' || hasSpecialPermission) &&
          db.PENGATURAN.pengaturanRemedial !== 'Tutup',
      };
    });
  }

  // ==================== ADMIN AUTHENTICATION ====================

  async loginAdmin(username: string, password: string): Promise<{
    token: string;
    username: string;
    mustChangePassword: boolean;
  }> {
    const db = await this.ensureInitialized();
    const user = db.ADMIN.find(
      (a) => a.username.toUpperCase() === username.trim().toUpperCase()
    );
    if (!user || !verifyPasswordWithSalt(password, user.passwordSalt, user.passwordHash)) {
      throw new Error('Username atau password admin salah.');
    }

    const expiresAt = Date.now() + 12 * 60 * 60 * 1000; // 12 hours
    const secret = `${user.passwordSalt}:${user.passwordHash}`;
    const token = signStatelessToken(user.username, expiresAt, secret);

    return {
      token,
      username: user.username,
      mustChangePassword: user.mustChangePassword,
    };
  }

  validateSessionToken(token: string | undefined): AdminUserRecord | null {
    if (!token || !this.cache || this.revokedTokens.has(token)) return null;
    const admins = this.cache.ADMIN;
    const verified = verifyStatelessToken(token, (uname) => {
      const found = admins.find((a) => a.username === uname);
      return found ? `${found.passwordSalt}:${found.passwordHash}` : null;
    });
    if (!verified) return null;
    return admins.find((a) => a.username === verified.username) ?? null;
  }

  async validateSessionTokenAsync(token: string | undefined): Promise<AdminUserRecord | null> {
    if (!token || this.revokedTokens.has(token)) return null;
    await this.ensureInitialized();
    return this.validateSessionToken(token);
  }

  logoutAdmin(token: string | undefined): void {
    if (token) {
      this.revokedTokens.add(token);
    }
  }

  async changeAdminPassword(
    username: string,
    oldPassword: string,
    newPassword: string
  ): Promise<void> {
    if (!newPassword || newPassword.length < 8) {
      throw new Error('Password baru minimal harus terdiri dari 8 karakter.');
    }
    if (newPassword === 'Muzakki#2026') {
      throw new Error('Password baru tidak boleh sama dengan password bawaan awal.');
    }

    await this.runWithLock((db) => {
      const idx = db.ADMIN.findIndex((a) => a.username === username);
      if (idx === -1) throw new Error('Akun admin tidak ditemukan.');
      const user = db.ADMIN[idx];
      if (!verifyPasswordWithSalt(oldPassword, user.passwordSalt, user.passwordHash)) {
        throw new Error('Password lama tidak sesuai.');
      }
      const { salt, hash } = hashPasswordWithSalt(newPassword);
      db.ADMIN[idx] = {
        ...user,
        passwordSalt: salt,
        passwordHash: hash,
        mustChangePassword: false,
        updatedAt: new Date().toISOString(),
      };
    });
  }

  // ==================== ADMIN DASHBOARD & MONITORING ====================

  async getAdminDashboardData() {
    const db = await this.ensureInitialized();
    const batas = db.PENGATURAN.batasKelulusan;
    const bestMap = computeBestAttemptByKey(db.DATABASE_NILAI);

    const uniqueSubmittedNis = new Set(
      db.DATABASE_NILAI.map((a) => a.nis.trim().toLowerCase())
    );
    const totalPeserta = db.DATA_PESERTA.length;
    const totalSudahUjian = db.DATA_PESERTA.filter((p) =>
      uniqueSubmittedNis.has(p.nis.trim().toLowerCase())
    ).length;
    const totalBelumUjian = Math.max(0, totalPeserta - totalSudahUjian);

    // Best-score recap rows
    const recapRows = Array.from(bestMap.values()).map((entry) => {
      const bestPassed = entry.bestScore >= batas;
      const latest = entry.allAttempts[entry.allAttempts.length - 1];
      return {
        ...entry.bestAttempt,
        nilaiTerbaik: entry.bestScore,
        nilaiTerakhir: latest.nilai,
        totalPercobaan: entry.totalAttempts,
        statusTerbaik: bestPassed ? ('LULUS' as const) : ('REMEDIAL' as const),
        riwayatPercobaan: entry.allAttempts,
      };
    });

    const totalLulus = recapRows.filter((r) => r.statusTerbaik === 'LULUS').length;
    const totalRemedial = recapRows.filter((r) => r.statusTerbaik === 'REMEDIAL').length;
    const rataRataNilai =
      recapRows.length > 0
        ? Math.round(
            (recapRows.reduce((acc, r) => acc + r.nilaiTerbaik, 0) / recapRows.length) * 100
          ) / 100
        : 0;

    const stats: AdminDashboardStats = {
      totalPeserta,
      totalPengiriman: db.DATABASE_NILAI.length,
      totalSudahUjian,
      totalBelumUjian,
      totalLulus,
      totalRemedial,
      rataRataNilai,
    };

    const studentMonitoring = db.DATA_PESERTA.map((p) => {
      const norm = p.nis.trim().toLowerCase();
      const studentAttempts = db.DATABASE_NILAI.filter(
        (a) => a.nis.trim().toLowerCase() === norm
      );
      const expectedSubjects = getAllCurriculumCombinations().filter(
        (c) => c.program === p.program && c.kelas === p.kelas
      ).length;
      const attemptedSubjects = new Set(studentAttempts.map((a) => a.mataPelajaran));
      const bestSubjectScores = Array.from(attemptedSubjects).map((mapel) => {
        const sub = studentAttempts.filter((a) => a.mataPelajaran === mapel);
        return {
          mapel,
          best: Math.max(...sub.map((s) => s.nilai)),
        };
      });
      const passedSubjects = bestSubjectScores.filter((s) => s.best >= batas).length;
      const remedialSubjects = bestSubjectScores.filter((s) => s.best < batas).length;

      return {
        ...p,
        jumlahMapelDikerjakan: attemptedSubjects.size,
        totalMapelKelas: expectedSubjects,
        jumlahMapelLulus: passedSubjects,
        jumlahMapelRemedial: remedialSubjects,
        selesaiSemuaMapel: attemptedSubjects.size >= expectedSubjects && expectedSubjects > 0,
        rataRataTerbaik:
          bestSubjectScores.length > 0
            ? Math.round(
                (bestSubjectScores.reduce((acc, s) => acc + s.best, 0) /
                  bestSubjectScores.length) *
                  100
              ) / 100
            : null,
      };
    });

    return {
      stats,
      config: db.PENGATURAN,
      attempts: [...db.DATABASE_NILAI].reverse(),
      recapRows,
      roster: studentMonitoring,
      errorLogs: db.ERROR_LOGS.slice(0, 30),
    };
  }

  // ==================== ADMIN STUDENT ROSTER CRUD ====================

  async saveStudentRoster(student: StudentRosterRecord): Promise<StudentRosterRecord[]> {
    if (!student.nis.trim() || !student.namaLengkap.trim() || !student.ttl.trim()) {
      throw new Error('NIS, Nama Lengkap, dan TTL wajib diisi.');
    }
    return this.runWithLock((db) => {
      const norm = student.nis.trim().toLowerCase();
      const idx = db.DATA_PESERTA.findIndex((s) => s.nis.trim().toLowerCase() === norm);
      const clean: StudentRosterRecord = {
        nis: student.nis.trim(),
        namaLengkap: student.namaLengkap.trim(),
        ttl: student.ttl.trim(),
        program: student.program,
        kelas: Number(student.kelas),
        izinRemedialKhusus: Boolean(student.izinRemedialKhusus),
      };
      if (idx === -1) {
        db.DATA_PESERTA.push(clean);
      } else {
        db.DATA_PESERTA[idx] = clean;
      }
      return db.DATA_PESERTA;
    });
  }

  async deleteStudentRoster(nis: string): Promise<void> {
    await this.runWithLock((db) => {
      const norm = nis.trim().toLowerCase();
      db.DATA_PESERTA = db.DATA_PESERTA.filter((s) => s.nis.trim().toLowerCase() !== norm);
    });
  }

  // ==================== ADMIN BANK SOAL CRUD & VALIDATION ====================

  async getQuestionBankAdmin(filters?: {
    program?: ProgramId;
    kelas?: number;
    mataPelajaran?: string;
  }) {
    const db = await this.ensureInitialized();
    let list = db.BANK_SOAL;
    if (filters?.program) {
      list = list.filter((q) => q.program === filters.program);
    }
    if (filters?.kelas) {
      list = list.filter((q) => q.kelas === filters.kelas);
    }
    if (filters?.mataPelajaran) {
      list = list.filter((q) => q.mataPelajaran === filters.mataPelajaran);
    }
    const validations = getAllCurriculumCombinations().map((c) =>
      validateSubjectQuestionSet(
        c.program,
        c.kelas,
        c.mataPelajaran,
        db.BANK_SOAL.filter(
          (q) =>
            q.program === c.program &&
            q.kelas === c.kelas &&
            q.mataPelajaran === c.mataPelajaran
        )
      )
    );
    return {
      questions: sortQuestionsFixedOrder(list),
      validations,
    };
  }

  async saveOrUpdateQuestion(question: QuestionRecord): Promise<QuestionRecord> {
    if (!isValidProgramClassSubject(question.program, question.kelas, question.mataPelajaran)) {
      throw new Error('Program, Kelas, atau Mata Pelajaran tidak sesuai struktur kurikulum.');
    }
    if (question.nomorSoal < 1 || question.nomorSoal > 15) {
      throw new Error('Nomor soal harus di antara 1 sampai 15.');
    }
    if (!['A', 'B', 'C', 'D'].includes(question.kunciJawaban)) {
      throw new Error('Kunci jawaban wajib diisi A, B, C, atau D.');
    }
    if (!question.pertanyaan.trim() || !question.pilihanA.trim() || !question.pilihanB.trim() || !question.pilihanC.trim() || !question.pilihanD.trim()) {
      throw new Error('Pertanyaan dan seluruh pilihan A–D tidak boleh kosong.');
    }

    return this.runWithLock((db) => {
      const clean: QuestionRecord = {
        ...question,
        idSoal:
          question.idSoal?.trim() ||
          `${question.program.replace(/\s+/g, '')}-K${question.kelas}-${Date.now()}`,
        narasi: question.narasi ?? '',
        pertanyaan: question.pertanyaan.trim(),
        pilihanA: question.pilihanA.trim(),
        pilihanB: question.pilihanB.trim(),
        pilihanC: question.pilihanC.trim(),
        pilihanD: question.pilihanD.trim(),
        pembahasan: question.pembahasan?.trim() || '',
        sumberReferensi: question.sumberReferensi?.trim() || 'Input Manual Admin PKBM',
        tahunReferensi: question.tahunReferensi?.trim() || '2024/2025',
      };

      // Validate activation rule: cannot set statusAktif=true unless full set of 15 valid questions exists
      const siblingSet = db.BANK_SOAL.filter(
        (q) =>
          q.program === clean.program &&
          q.kelas === clean.kelas &&
          q.mataPelajaran === clean.mataPelajaran &&
          q.idSoal !== clean.idSoal
      );
      const proposedSet = [...siblingSet, clean];
      if (clean.statusAktif) {
        const check = validateSubjectQuestionSet(
          clean.program,
          clean.kelas,
          clean.mataPelajaran,
          proposedSet
        );
        if (!check.valid15 || !check.hasAllKeys) {
          clean.statusAktif = false;
        }
      }

      const idx = db.BANK_SOAL.findIndex((q) => q.idSoal === clean.idSoal);
      if (idx === -1) {
        // Ensure no duplicate nomorSoal in same subject
        const dupIdx = db.BANK_SOAL.findIndex(
          (q) =>
            q.program === clean.program &&
            q.kelas === clean.kelas &&
            q.mataPelajaran === clean.mataPelajaran &&
            q.nomorSoal === clean.nomorSoal
        );
        if (dupIdx !== -1) {
          throw new Error(
            `Nomor soal ${clean.nomorSoal} sudah ada pada ${clean.program} Kelas ${clean.kelas} ${clean.mataPelajaran}. Edit soal tersebut atau pilih nomor lain.`
          );
        }
        db.BANK_SOAL.push(clean);
      } else {
        db.BANK_SOAL[idx] = clean;
      }
      return clean;
    });
  }

  async deleteQuestion(idSoal: string): Promise<void> {
    await this.runWithLock((db) => {
      const target = db.BANK_SOAL.find((q) => q.idSoal === idSoal);
      if (!target) {
        throw new Error('Soal tidak ditemukan.');
      }
      db.BANK_SOAL = db.BANK_SOAL.filter((q) => q.idSoal !== idSoal);
      // Since total count is now != 15, auto-deactivate remaining questions in this subject to preserve integrity
      for (const q of db.BANK_SOAL) {
        if (
          q.program === target.program &&
          q.kelas === target.kelas &&
          q.mataPelajaran === target.mataPelajaran
        ) {
          q.statusAktif = false;
        }
      }
    });
  }

  async setSubjectActivation(
    program: ProgramId,
    kelas: number,
    mataPelajaran: string,
    active: boolean
  ): Promise<void> {
    await this.runWithLock((db) => {
      const targetSet = db.BANK_SOAL.filter(
        (q) =>
          q.program === program && q.kelas === kelas && q.mataPelajaran === mataPelajaran
      );
      if (active) {
        const check = validateSubjectQuestionSet(program, kelas, mataPelajaran, targetSet);
        if (!check.valid15 || !check.hasAllKeys) {
          throw new Error(
            `Mata pelajaran tidak dapat diaktifkan: ${check.issues.join(' ')}`
          );
        }
      }
      for (const q of targetSet) {
        q.statusAktif = active;
      }
    });
  }

  async importQuestionsBulk(rows: QuestionRecord[]): Promise<{
    imported: number;
    skipped: number;
  }> {
    return this.runWithLock((db) => {
      let imported = 0;
      let skipped = 0;
      for (const row of rows) {
        if (
          !isValidProgramClassSubject(row.program, row.kelas, row.mataPelajaran) ||
          row.nomorSoal < 1 ||
          row.nomorSoal > 15 ||
          !['A', 'B', 'C', 'D'].includes(row.kunciJawaban) ||
          !row.pertanyaan.trim()
        ) {
          skipped++;
          continue;
        }
        const existingIdx = db.BANK_SOAL.findIndex(
          (q) =>
            q.program === row.program &&
            q.kelas === row.kelas &&
            q.mataPelajaran === row.mataPelajaran &&
            q.nomorSoal === row.nomorSoal
        );
        if (existingIdx !== -1) {
          db.BANK_SOAL[existingIdx] = {
            ...row,
            idSoal: db.BANK_SOAL[existingIdx].idSoal,
          };
        } else {
          db.BANK_SOAL.push(row);
        }
        imported++;
      }

      // Re-validate active status per affected subject
      const combos = getAllCurriculumCombinations();
      for (const c of combos) {
        const subset = db.BANK_SOAL.filter(
          (q) =>
            q.program === c.program &&
            q.kelas === c.kelas &&
            q.mataPelajaran === c.mataPelajaran
        );
        const check = validateSubjectQuestionSet(c.program, c.kelas, c.mataPelajaran, subset);
        if (!check.valid15 || !check.hasAllKeys) {
          for (const q of subset) q.statusAktif = false;
        }
      }

      return { imported, skipped };
    });
  }

  async updateConfig(next: Partial<AppConfig>): Promise<AppConfig> {
    return this.runWithLock((db) => {
      const batas = Number(next.batasKelulusan ?? db.PENGATURAN.batasKelulusan);
      if (Number.isNaN(batas) || batas < 1 || batas > 100) {
        throw new Error('Batas kelulusan harus antara 1 sampai 100.');
      }
      const durasi = Number(next.durasiUjianMenit ?? db.PENGATURAN.durasiUjianMenit);
      if (Number.isNaN(durasi) || durasi < 5 || durasi > 300) {
        throw new Error('Durasi ujian harus antara 5 sampai 300 menit.');
      }

      let sanitizedLogoUrl = db.PENGATURAN.logoUrl ?? '';
      if (typeof next.logoUrl === 'string') {
        const trimmed = next.logoUrl.trim();
        if (trimmed === '') {
          sanitizedLogoUrl = '';
        } else if (
          /^https?:\/\/\S+$/i.test(trimmed) ||
          trimmed.startsWith('/src/') ||
          trimmed.startsWith('/assets/') ||
          /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)
        ) {
          if (trimmed.length > 2_000_000) {
            throw new Error('Ukuran file logo terlalu besar (maksimal 1,5 MB).');
          }
          sanitizedLogoUrl = trimmed;
        } else {
          throw new Error(
            'Format logo tidak valid. Gunakan file gambar PNG/JPG/WebP atau tautan URL https://.'
          );
        }
      }

      db.PENGATURAN = {
        ...db.PENGATURAN,
        ...next,
        batasKelulusan: batas,
        durasiUjianMenit: durasi,
        logoUrl: sanitizedLogoUrl,
      };
      return db.PENGATURAN;
    });
  }
}

export const pkbmDb = new PkbmDatabase();
