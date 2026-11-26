import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromCache,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
  type Timestamp,
} from 'firebase/firestore';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  OperationType,
  auth,
  db,
  handleFirestoreError,
  isAuthorizedAdminUser,
} from '../firebase';
import {
  INITIAL_BANK_SOAL,
  INITIAL_PENGATURAN,
} from '../data/questions/index';
import type {
  AdminDashboardStats,
  AppConfig,
  ChoiceKey,
  ErrorLogRecord,
  ExamAttemptRecord,
  ExamSubmitResponse,
  ProgramId,
  QuestionRecord,
  StudentIdentity,
  StudentQuestion,
  StudentRosterRecord,
  SubjectValidationResult,
} from '../types/exam';
import {
  GRADES_BY_PROGRAM,
  QUESTIONS_PER_SUBJECT,
  computeBestAttemptByKey,
  generateCsvContent,
  getAllCurriculumCombinations,
  getSubjectsForProgram,
  gradeExamFromKeyMap,
  isValidProgramClassSubject,
  parseCsvRows,
  sortQuestionsFixedOrder,
  stripKeysForStudent,
  validateStudentIdentity,
  validateSubjectQuestionSet,
} from './examLogic';
import type {
  AdminDashboardPayload,
  ExamQuestionsPayload,
  RecapRow,
  RosterMonitoringRow,
  StudentProgressItem,
  SubjectAvailabilityItem,
} from './api';
import {
  buildBuiltInAnswerKeysFallback,
  buildBuiltInAvailabilityFallback,
  buildBuiltInExamPaperFallback,
  isAutomatedTestRecord,
  isLegacyDummyStudent,
  isPermissionDeniedError,
  isTransientFirestoreReadError,
  withReadTimeout,
} from './mobileResilience';

// ==================== DETERMINISTIC SAFE IDs & VOLUMETRIC GUARDS ====================

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function toSafeDocId(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 1 && trimmed.length <= 100 && /^[a-zA-Z0-9_\-]+$/.test(trimmed)) {
    return trimmed;
  }
  const slug =
    trimmed
      .replace(/[^a-zA-Z0-9_\-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 80) || 'doc';
  return `${slug}_${fnv1aHex(trimmed)}`;
}

export function gradeDocId(program: ProgramId, kelas: number): string {
  return toSafeDocId(`${program.replace(/\s+/g, '')}_${kelas}`);
}

export function subjectSetId(program: ProgramId, kelas: number, mataPelajaran: string): string {
  return toSafeDocId(`${program.replace(/\s+/g, '')}_${kelas}_${mataPelajaran}`);
}

export function nisDocId(nis: string): string {
  return toSafeDocId(nis.trim().toLowerCase());
}

export function progressDocId(nis: string, program: ProgramId, kelas: number): string {
  return toSafeDocId(`${nis.trim().toLowerCase()}__${program}__${kelas}`);
}

function clampStr(value: unknown, maxLen: number): string {
  return String(value ?? '').trim().slice(0, maxLen);
}

interface StoredSubjectProgressEntry {
  bestScore: number;
  lastScore: number;
  attemptCount: number;
  lastStatus: 'LULUS' | 'REMEDIAL';
  lastSubmissionId: string;
}

interface StoredStudentProgressDoc {
  nisLower: string;
  program: ProgramId;
  kelas: number;
  subjects: Record<string, StoredSubjectProgressEntry>;
  updatedAt?: Timestamp;
}

interface StoredExamPaperDoc {
  setId: string;
  program: ProgramId;
  kelas: number;
  mataPelajaran: string;
  statusAktif: boolean;
  questions: StudentQuestion[];
}

interface StoredExamKeysDoc {
  setId: string;
  program: ProgramId;
  kelas: number;
  mataPelajaran: string;
  keys: Record<string, ChoiceKey>;
}

interface StoredAvailabilityDoc {
  gradeId: string;
  program: ProgramId;
  kelas: number;
  subjects: Record<string, number>;
}

// ==================== SEEDING & ADMIN GUARD ====================

let seedingPromise: Promise<void> | null = null;

async function requireVerifiedAdmin(): Promise<void> {
  const user = auth.currentUser;
  const ok = await isAuthorizedAdminUser(user);
  if (!ok) {
    throw new Error('Sesi admin tidak valid atau belum masuk dengan akun Google admin.');
  }
  await ensureFirestoreSeeded();
}

export async function ensureFirestoreSeeded(): Promise<void> {
  if (seedingPromise) return seedingPromise;

  seedingPromise = (async () => {
    const user = auth.currentUser;
    if (!user || !user.emailVerified) return;

    // Register bootstrapped admin doc if missing
    if ((user.email || '').toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
      const adminRef = doc(db, 'admins', user.uid);
      try {
        const adminSnap = await getDoc(adminRef);
        if (!adminSnap.exists()) {
          await setDoc(adminRef, {
            uid: toSafeDocId(user.uid),
            email: clampStr(user.email, 254),
            displayName: clampStr(user.displayName || 'Admin PKBM Muzakki', 120),
            role: 'admin',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `admins/${user.uid}`);
      }
    }

    const configRef = doc(db, 'config', 'public');
    const sampleAvailRef = doc(db, 'availability', gradeDocId('Paket B', 7));
    let configExists = false;
    let derivedSeeded = false;
    try {
      const [configSnap, availSnap] = await Promise.all([
        getDoc(configRef),
        getDoc(sampleAvailRef),
      ]);
      configExists = configSnap.exists();
      derivedSeeded = availSnap.exists();
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, 'config/public');
    }

    if (!configExists || !derivedSeeded) {
      if (!derivedSeeded) {
        const existingQuestionsSnap = await getDocs(collection(db, 'questions_admin')).catch((err) =>
          handleFirestoreError(err, OperationType.LIST, 'questions_admin')
        );

        let sourceQuestions: QuestionRecord[] = [];
        if (existingQuestionsSnap.empty) {
          // Seed 810 questions in chunks of 300
          const chunkSize = 300;
          for (let i = 0; i < INITIAL_BANK_SOAL.length; i += chunkSize) {
            const slice = INITIAL_BANK_SOAL.slice(i, i + chunkSize);
            const qBatch = writeBatch(db);
            for (const q of slice) {
              const docId = toSafeDocId(q.idSoal);
              qBatch.set(doc(db, 'questions_admin', docId), {
                idSoal: docId,
                program: q.program,
                kelas: q.kelas,
                mataPelajaran: clampStr(q.mataPelajaran, 64),
                nomorSoal: q.nomorSoal,
                narasi: clampStr(q.narasi, 4000),
                pertanyaan: clampStr(q.pertanyaan, 2000),
                pilihanA: clampStr(q.pilihanA, 1000),
                pilihanB: clampStr(q.pilihanB, 1000),
                pilihanC: clampStr(q.pilihanC, 1000),
                pilihanD: clampStr(q.pilihanD, 1000),
                kunciJawaban: q.kunciJawaban,
                pembahasan: clampStr(q.pembahasan, 2000),
                sumberReferensi: clampStr(q.sumberReferensi, 500),
                tahunReferensi: clampStr(q.tahunReferensi, 32),
                statusAktif: Boolean(q.statusAktif),
                updatedAt: serverTimestamp(),
              });
            }
            await qBatch.commit().catch((err) =>
              handleFirestoreError(err, OperationType.WRITE, 'questions_admin')
            );
          }
          sourceQuestions = INITIAL_BANK_SOAL;
        } else {
          sourceQuestions = existingQuestionsSnap.docs.map((d) => {
            const raw = d.data() as Record<string, unknown>;
            return {
              idSoal: String(raw.idSoal || d.id),
              program: raw.program as ProgramId,
              kelas: Number(raw.kelas),
              mataPelajaran: String(raw.mataPelajaran || ''),
              nomorSoal: Number(raw.nomorSoal),
              narasi: String(raw.narasi || ''),
              pertanyaan: String(raw.pertanyaan || ''),
              pilihanA: String(raw.pilihanA || ''),
              pilihanB: String(raw.pilihanB || ''),
              pilihanC: String(raw.pilihanC || ''),
              pilihanD: String(raw.pilihanD || ''),
              kunciJawaban: raw.kunciJawaban as ChoiceKey,
              pembahasan: String(raw.pembahasan || ''),
              sumberReferensi: String(raw.sumberReferensi || ''),
              tahunReferensi: String(raw.tahunReferensi || ''),
              statusAktif: Boolean(raw.statusAktif),
            };
          });
        }

        // Seed exam_papers (54), exam_keys (54), availability (9)
        await syncAllDerivedQuestionCollections(sourceQuestions);
      }

      // Write public config LAST so configExists is never true before questions & exam_papers exist
      if (!configExists) {
        try {
          await setDoc(configRef, {
            namaPkbm: clampStr(INITIAL_PENGATURAN.namaPkbm, 120),
            tahunPelajaran: clampStr(INITIAL_PENGATURAN.tahunPelajaran, 32),
            semester: clampStr(INITIAL_PENGATURAN.semester, 32),
            batasKelulusan: INITIAL_PENGATURAN.batasKelulusan,
            durasiUjianMenit: INITIAL_PENGATURAN.durasiUjianMenit,
            statusUjian: INITIAL_PENGATURAN.statusUjian,
            pengaturanRemedial: INITIAL_PENGATURAN.pengaturanRemedial,
            informasiAplikasi: clampStr(INITIAL_PENGATURAN.informasiAplikasi, 1000),
            logoUrl: clampStr(INITIAL_PENGATURAN.logoUrl || '', 400000),
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, 'config/public');
        }
      }
    }
  })().finally(() => {
    seedingPromise = null;
  });

  return seedingPromise;
}

async function syncAllDerivedQuestionCollections(allQuestions: QuestionRecord[]): Promise<void> {
  const combos = getAllCurriculumCombinations();
  const batch = writeBatch(db);
  let ops = 0;

  const commitIfNeeded = async (b: ReturnType<typeof writeBatch>) => {
    await b.commit().catch((err) =>
      handleFirestoreError(err, OperationType.WRITE, 'exam_papers')
    );
  };

  let activeBatch = batch;

  for (const combo of combos) {
    const subset = sortQuestionsFixedOrder(
      allQuestions.filter(
        (q) =>
          q.program === combo.program &&
          q.kelas === combo.kelas &&
          q.mataPelajaran === combo.mataPelajaran
      )
    );
    const setId = subjectSetId(combo.program, combo.kelas, combo.mataPelajaran);
    const check = validateSubjectQuestionSet(
      combo.program,
      combo.kelas,
      combo.mataPelajaran,
      subset
    );
    const allActive =
      check.valid15 && check.hasAllKeys && subset.every((q) => q.statusAktif);

    if (subset.length > 0) {
      activeBatch.set(doc(db, 'exam_papers', setId), {
        setId,
        program: combo.program,
        kelas: combo.kelas,
        mataPelajaran: combo.mataPelajaran,
        statusAktif: allActive,
        questions: stripKeysForStudent(subset),
        updatedAt: serverTimestamp(),
      });
      ops++;
    } else {
      activeBatch.delete(doc(db, 'exam_papers', setId));
      ops++;
    }

    const keysMap: Record<string, ChoiceKey> = {};
    for (const q of subset) {
      keysMap[String(q.nomorSoal)] = q.kunciJawaban;
    }
    activeBatch.set(doc(db, 'exam_keys', setId), {
      setId,
      program: combo.program,
      kelas: combo.kelas,
      mataPelajaran: combo.mataPelajaran,
      keys: keysMap,
      updatedAt: serverTimestamp(),
    });
    ops++;

    if (ops >= 350) {
      await commitIfNeeded(activeBatch);
      activeBatch = writeBatch(db);
      ops = 0;
    }
  }

  for (const program of Object.keys(GRADES_BY_PROGRAM) as ProgramId[]) {
    for (const kelas of GRADES_BY_PROGRAM[program]) {
      const subjectsMap: Record<string, number> = {};
      for (const mapel of getSubjectsForProgram(program)) {
        const activeSubset = allQuestions.filter(
          (q) =>
            q.program === program &&
            q.kelas === kelas &&
            q.mataPelajaran === mapel &&
            q.statusAktif
        );
        const val = validateSubjectQuestionSet(program, kelas, mapel, activeSubset);
        subjectsMap[mapel] = val.valid15 && val.hasAllKeys ? QUESTIONS_PER_SUBJECT : activeSubset.length;
      }
      const gId = gradeDocId(program, kelas);
      activeBatch.set(doc(db, 'availability', gId), {
        gradeId: gId,
        program,
        kelas,
        subjects: subjectsMap,
        updatedAt: serverTimestamp(),
      });
      ops++;
    }
  }

  if (ops > 0) {
    await commitIfNeeded(activeBatch);
  }
}

async function syncDerivedForProgramGrade(
  program: ProgramId,
  kelas: number,
  mataPelajaran: string,
  allQuestions: QuestionRecord[]
): Promise<void> {
  const subset = sortQuestionsFixedOrder(
    allQuestions.filter(
      (q) =>
        q.program === program &&
        q.kelas === kelas &&
        q.mataPelajaran === mataPelajaran
    )
  );
  const setId = subjectSetId(program, kelas, mataPelajaran);
  const check = validateSubjectQuestionSet(program, kelas, mataPelajaran, subset);
  const allActive =
    check.valid15 && check.hasAllKeys && subset.every((q) => q.statusAktif);

  const batch = writeBatch(db);
  if (subset.length > 0) {
    batch.set(doc(db, 'exam_papers', setId), {
      setId,
      program,
      kelas,
      mataPelajaran,
      statusAktif: allActive,
      questions: stripKeysForStudent(subset),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.delete(doc(db, 'exam_papers', setId));
  }

  const keysMap: Record<string, ChoiceKey> = {};
  for (const q of subset) {
    keysMap[String(q.nomorSoal)] = q.kunciJawaban;
  }
  batch.set(doc(db, 'exam_keys', setId), {
    setId,
    program,
    kelas,
    mataPelajaran,
    keys: keysMap,
    updatedAt: serverTimestamp(),
  });

  const subjectsMap: Record<string, number> = {};
  for (const mapel of getSubjectsForProgram(program)) {
    const activeSubset = allQuestions.filter(
      (q) =>
        q.program === program &&
        q.kelas === kelas &&
        q.mataPelajaran === mapel &&
        q.statusAktif
    );
    const val = validateSubjectQuestionSet(program, kelas, mapel, activeSubset);
    subjectsMap[mapel] = val.valid15 && val.hasAllKeys ? QUESTIONS_PER_SUBJECT : activeSubset.length;
  }
  const gId = gradeDocId(program, kelas);
  batch.set(doc(db, 'availability', gId), {
    gradeId: gId,
    program,
    kelas,
    subjects: subjectsMap,
    updatedAt: serverTimestamp(),
  });

  await batch.commit().catch((err) =>
    handleFirestoreError(err, OperationType.WRITE, `exam_papers/${setId}`)
  );
}

// ==================== PUBLIC / STUDENT OPERATIONS ====================

async function readDocResilient(
  ref: DocumentReference<DocumentData>,
  path: string,
  timeoutMs = 8000
): Promise<{ snap: DocumentSnapshot<DocumentData> | null; transientFailure: boolean }> {
  try {
    const snap = await withReadTimeout(getDoc(ref), timeoutMs, path);
    return { snap, transientFailure: false };
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      throw err;
    }
    if (isTransientFirestoreReadError(err)) {
      try {
        const cachedSnap = await getDocFromCache(ref);
        return { snap: cachedSnap, transientFailure: false };
      } catch {
        return { snap: null, transientFailure: true };
      }
    }
    handleFirestoreError(err, OperationType.GET, path);
  }
}

async function fetchConfigWithPresence(): Promise<{ config: AppConfig; seeded: boolean }> {
  const path = 'config/public';
  try {
    const { snap } = await readDocResilient(doc(db, 'config', 'public'), path, 8000);
    if (!snap || !snap.exists()) {
      return { config: { ...INITIAL_PENGATURAN }, seeded: false };
    }
    const raw = snap.data() as Partial<AppConfig>;
    return {
      config: {
        ...INITIAL_PENGATURAN,
        ...raw,
      },
      seeded: true,
    };
  } catch {
    return { config: { ...INITIAL_PENGATURAN }, seeded: false };
  }
}

export const firestoreDb = {
  async getConfig(): Promise<AppConfig> {
    const { config } = await fetchConfigWithPresence();
    return config;
  },

  async getSubjectAvailability(
    program: ProgramId,
    kelas: number
  ): Promise<{ subjects: SubjectAvailabilityItem[] }> {
    const gId = gradeDocId(program, kelas);
    const subjects = getSubjectsForProgram(program);
    try {
      const { snap } = await readDocResilient(
        doc(db, 'availability', gId),
        `availability/${gId}`,
        8000
      );
      if (snap && snap.exists()) {
        const data = snap.data() as StoredAvailabilityDoc;
        if (data.subjects && Object.keys(data.subjects).length > 0) {
          return {
            subjects: subjects.map((mataPelajaran) => {
              const count = Number(data.subjects?.[mataPelajaran] ?? 0);
              return {
                mataPelajaran,
                tersedia: count === QUESTIONS_PER_SUBJECT,
                jumlahSoal: count,
              };
            }),
          };
        }
      }
    } catch {
      // Fallback gracefully when Firestore availability cannot be reached from student browser
    }

    // Fallback to built-in seed when Firestore has not yet been initialized or is temporarily unreachable
    return {
      subjects: buildBuiltInAvailabilityFallback(program, kelas),
    };
  },

  async getStudentProgress(
    nis: string,
    program: ProgramId,
    kelas: number
  ): Promise<{
    batasKelulusan: number;
    izinRemedialKhusus: boolean;
    subjects: StudentProgressItem[];
  }> {
    const pId = progressDocId(nis, program, kelas);
    const nId = nisDocId(nis);

    const [{ config }, progRes, grantRes] = await Promise.all([
      fetchConfigWithPresence(),
      readDocResilient(doc(db, 'student_progress', pId), `student_progress/${pId}`, 8000).catch(
        () => ({ snap: null, transientFailure: true })
      ),
      readDocResilient(doc(db, 'remedial_grants', nId), `remedial_grants/${nId}`, 8000).catch(
        () => ({ snap: null, transientFailure: true })
      ),
    ]);

    const progData =
      progRes.snap && progRes.snap.exists()
        ? (progRes.snap.data() as StoredStudentProgressDoc)
        : null;
    const izinRemedialKhusus =
      grantRes.snap && grantRes.snap.exists()
        ? Boolean(grantRes.snap.data().izinRemedialKhusus)
        : false;
    const batas = config.batasKelulusan;

    const subjects: StudentProgressItem[] = getSubjectsForProgram(program).map(
      (mataPelajaran) => {
        const entry = progData?.subjects?.[mataPelajaran];
        if (!entry || entry.attemptCount <= 0) {
          return {
            mataPelajaran,
            status: 'Belum dikerjakan',
            nilaiTerakhir: null,
            nilaiTerbaik: null,
            percobaanTerakhir: 0,
            canRemedial: false,
          };
        }
        const passed = entry.bestScore >= batas;
        const canRemedial =
          config.pengaturanRemedial !== 'Tutup' && (!passed || izinRemedialKhusus);
        return {
          mataPelajaran,
          status: passed ? 'Lulus' : 'Remedial',
          nilaiTerakhir: entry.lastScore,
          nilaiTerbaik: entry.bestScore,
          percobaanTerakhir: entry.attemptCount,
          canRemedial,
        };
      }
    );

    return {
      batasKelulusan: batas,
      izinRemedialKhusus,
      subjects,
    };
  },

  async getExamQuestions(
    program: ProgramId,
    kelas: number,
    mataPelajaran: string,
    nis?: string
  ): Promise<ExamQuestionsPayload> {
    if (!isValidProgramClassSubject(program, kelas, mataPelajaran)) {
      throw new Error('Kombinasi program, kelas, dan mata pelajaran tidak valid.');
    }

    const { config, seeded } = await fetchConfigWithPresence();
    if (config.statusUjian !== 'Aktif') {
      throw new Error('Status ujian saat ini sedang dinonaktifkan oleh admin.');
    }

    const setId = subjectSetId(program, kelas, mataPelajaran);
    const gId = gradeDocId(program, kelas);
    let questions: StudentQuestion[] = [];

    let paperSnap: DocumentSnapshot<DocumentData> | null = null;
    let paperTransientFailure = false;
    try {
      const readRes = await readDocResilient(
        doc(db, 'exam_papers', setId),
        `exam_papers/${setId}`,
        8000
      );
      paperSnap = readRes.snap;
      paperTransientFailure = readRes.transientFailure;
    } catch (err) {
      // Inactive exam_papers returns permission-denied when student tries direct get
      if (isPermissionDeniedError(err)) {
        throw new Error(
          `Bank soal ${program} Kelas ${kelas} ${mataPelajaran} sedang dinonaktifkan oleh admin.`
        );
      }
      paperTransientFailure = true;
    }

    if (paperSnap && paperSnap.exists()) {
      const paper = paperSnap.data() as StoredExamPaperDoc;
      if (!paper.statusAktif || !Array.isArray(paper.questions) || paper.questions.length !== QUESTIONS_PER_SUBJECT) {
        throw new Error(
          `Bank soal ${program} Kelas ${kelas} ${mataPelajaran} belum lengkap 15 soal aktif.`
        );
      }
      questions = sortQuestionsFixedOrder(paper.questions);
    } else if (paperTransientFailure || !seeded) {
      // Mobile offline / timeout or unseeded DB: load built-in verified 15-question set
      questions = buildBuiltInExamPaperFallback(program, kelas, mataPelajaran);
    } else {
      // config/public exists, yet exam_papers/{setId} is absent:
      // Check availability to distinguish admin deletion (<15) from incomplete seeding
      const availRes = await readDocResilient(
        doc(db, 'availability', gId),
        `availability/${gId}`,
        5000
      ).catch(() => ({ snap: null, transientFailure: true }));
      if (availRes.snap && availRes.snap.exists()) {
        const availData = availRes.snap.data() as StoredAvailabilityDoc;
        const count = Number(availData.subjects?.[mataPelajaran] ?? 0);
        if (count !== QUESTIONS_PER_SUBJECT) {
          throw new Error(
            `Bank soal ${program} Kelas ${kelas} ${mataPelajaran} belum lengkap 15 soal aktif.`
          );
        }
      }
      questions = buildBuiltInExamPaperFallback(program, kelas, mataPelajaran);
    }

    let previousAttempts = 0;
    let alreadyPassed = false;
    let izinRemedialKhusus = false;

    if (nis && nis.trim()) {
      const pId = progressDocId(nis, program, kelas);
      const nId = nisDocId(nis);
      const [progRes, grantRes] = await Promise.all([
        readDocResilient(
          doc(db, 'student_progress', pId),
          `student_progress/${pId}`,
          6000
        ).catch(() => ({ snap: null, transientFailure: true })),
        readDocResilient(
          doc(db, 'remedial_grants', nId),
          `remedial_grants/${nId}`,
          6000
        ).catch(() => ({ snap: null, transientFailure: true })),
      ]);
      if (progRes.snap && progRes.snap.exists()) {
        const entry = (progRes.snap.data() as StoredStudentProgressDoc).subjects?.[mataPelajaran];
        if (entry) {
          previousAttempts = entry.attemptCount;
          alreadyPassed = entry.bestScore >= config.batasKelulusan;
        }
      }
      if (grantRes.snap && grantRes.snap.exists()) {
        izinRemedialKhusus = Boolean(grantRes.snap.data().izinRemedialKhusus);
      }
    }

    if (previousAttempts > 0 && alreadyPassed && !izinRemedialKhusus) {
      throw new Error(
        'Anda sudah dinyatakan LULUS pada mata pelajaran ini. Hubungi admin apabila memerlukan izin remedial khusus.'
      );
    }
    if (previousAttempts > 0 && config.pengaturanRemedial === 'Tutup') {
      throw new Error('Fitur remedial saat ini sedang ditutup oleh admin.');
    }

    return {
      questions,
      jenisUjian: previousAttempts > 0 ? 'Remedial' : 'Utama',
      percobaanKe: previousAttempts + 1,
      durasiUjianMenit: config.durasiUjianMenit,
      batasKelulusan: config.batasKelulusan,
    };
  },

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

    const { namaLengkap, ttl, nis, program, kelas, mataPelajaran } = payload.identity;
    const cleanNis = clampStr(nis, 64);
    const nisLower = cleanNis.toLowerCase();
    const cleanNama = clampStr(namaLengkap, 120);
    const cleanTtl = clampStr(ttl, 120);
    const attemptId = toSafeDocId(payload.submissionId.trim());
    const pId = progressDocId(cleanNis, program, kelas);
    const nId = nisDocId(cleanNis);
    const setId = subjectSetId(program, kelas, mataPelajaran);

    const [{ config, seeded }, progSnap, grantSnap, keysSnap] = await Promise.all([
      fetchConfigWithPresence(),
      withReadTimeout(
        getDoc(doc(db, 'student_progress', pId)),
        10000,
        `student_progress/${pId}`
      ).catch((err) => handleFirestoreError(err, OperationType.GET, `student_progress/${pId}`)),
      withReadTimeout(
        getDoc(doc(db, 'remedial_grants', nId)),
        10000,
        `remedial_grants/${nId}`
      ).catch((err) => handleFirestoreError(err, OperationType.GET, `remedial_grants/${nId}`)),
      withReadTimeout(
        getDoc(doc(db, 'exam_keys', setId)),
        8000,
        `exam_keys/${setId}`
      ).catch(() => null),
    ]);

    if (config.statusUjian !== 'Aktif') {
      throw new Error('Ujian sedang ditutup oleh admin.');
    }

    let answerKeysMap: Record<string, ChoiceKey> = {};
    if (keysSnap && keysSnap.exists()) {
      answerKeysMap = (keysSnap.data() as StoredExamKeysDoc).keys || {};
    } else if (!seeded || !keysSnap) {
      answerKeysMap = buildBuiltInAnswerKeysFallback(program, kelas, mataPelajaran);
    } else {
      answerKeysMap = buildBuiltInAnswerKeysFallback(program, kelas, mataPelajaran);
    }

    if (Object.keys(answerKeysMap).length !== QUESTIONS_PER_SUBJECT) {
      throw new Error('Bank soal tidak lengkap 15 soal aktif.');
    }

    const existingProgress = progSnap.exists()
      ? (progSnap.data() as StoredStudentProgressDoc)
      : null;
    const prevSubjectEntry = existingProgress?.subjects?.[mataPelajaran];
    const hasSpecialPermission = grantSnap.exists()
      ? Boolean(grantSnap.data().izinRemedialKhusus)
      : false;

    // Grade answers
    const graded = gradeExamFromKeyMap(
      answerKeysMap,
      payload.answers ?? {},
      config.batasKelulusan
    );

    // Idempotent retry handling if attempt already committed
    if (prevSubjectEntry && prevSubjectEntry.lastSubmissionId === attemptId) {
      const bestScore = prevSubjectEntry.bestScore;
      const bestStatus = bestScore >= config.batasKelulusan ? 'LULUS' : 'REMEDIAL';
      return {
        attempt: {
          idTransaksi: attemptId,
          timestamp: new Date().toISOString(),
          namaLengkap: cleanNama,
          ttl: cleanTtl,
          nis: cleanNis,
          program,
          kelas,
          mataPelajaran,
          jumlahBenar: graded.jumlahBenar,
          jumlahSalah: graded.jumlahSalah,
          jumlahKosong: graded.jumlahKosong,
          nilai: graded.nilai,
          statusKelulusan: graded.statusKelulusan,
          jenisUjian: prevSubjectEntry.attemptCount > 1 ? 'Remedial' : 'Utama',
          percobaanKe: prevSubjectEntry.attemptCount,
          jawabanSiswa: graded.normalizedAnswers,
          kunciJawaban: graded.cleanKeysMap,
          durasiPengerjaanDetik: Math.min(86400, Math.max(0, Math.round(payload.durasiPengerjaanDetik || 0))),
          submissionId: attemptId,
        },
        corrections: graded.corrections,
        bestScore,
        bestStatus,
        canRemedial:
          (bestStatus === 'REMEDIAL' || hasSpecialPermission) &&
          config.pengaturanRemedial !== 'Tutup',
      };
    }

    const priorCount = prevSubjectEntry?.attemptCount ?? 0;
    if (priorCount > 0) {
      const prevBest = prevSubjectEntry?.bestScore ?? 0;
      if (prevBest >= config.batasKelulusan && !hasSpecialPermission) {
        throw new Error('Anda sudah lulus pada mata pelajaran ini.');
      }
      if (config.pengaturanRemedial === 'Tutup') {
        throw new Error('Pengerjaan remedial sedang ditutup oleh admin.');
      }
    }

    const percobaanKe = priorCount + 1;
    const jenisUjian = percobaanKe > 1 ? 'Remedial' : 'Utama';
    const timestamp = new Date().toISOString();
    const idTransaksi = toSafeDocId(
      `TRX-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`
    );
    const durasi = Math.min(86400, Math.max(0, Math.round(payload.durasiPengerjaanDetik || 0)));

    const bestScore = Math.max(prevSubjectEntry?.bestScore ?? 0, graded.nilai);
    const bestStatus = bestScore >= config.batasKelulusan ? 'LULUS' : 'REMEDIAL';

    const nextSubjects: Record<string, StoredSubjectProgressEntry> = {
      ...(existingProgress?.subjects ?? {}),
      [mataPelajaran]: {
        bestScore,
        lastScore: graded.nilai,
        attemptCount: percobaanKe,
        lastStatus: graded.statusKelulusan,
        lastSubmissionId: attemptId,
      },
    };

    const batch = writeBatch(db);
    batch.set(doc(db, 'attempts', attemptId), {
      idTransaksi,
      submissionId: attemptId,
      progressId: pId,
      timestamp,
      createdAt: serverTimestamp(),
      namaLengkap: cleanNama,
      ttl: cleanTtl,
      nis: cleanNis,
      nisLower,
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
      kunciJawaban: graded.cleanKeysMap,
      durasiPengerjaanDetik: durasi,
    });

    const progressRef = doc(db, 'student_progress', pId);
    if (existingProgress) {
      batch.update(progressRef, {
        subjects: nextSubjects,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(progressRef, {
        nisLower,
        program,
        kelas,
        subjects: nextSubjects,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit().catch((err) =>
      handleFirestoreError(err, OperationType.WRITE, `attempts/${attemptId}`)
    );

    // Auto-sync roster entry without exposing existing PII or overwriting izinRemedialKhusus
    const rosterRef = doc(db, 'roster', nId);
    try {
      await setDoc(rosterRef, {
        nis: cleanNis,
        namaLengkap: cleanNama,
        ttl: cleanTtl,
        program,
        kelas,
        izinRemedialKhusus: hasSpecialPermission,
        updatedAt: serverTimestamp(),
      });
    } catch {
      await updateDoc(rosterRef, {
        namaLengkap: cleanNama,
        ttl: cleanTtl,
        program,
        kelas,
        updatedAt: serverTimestamp(),
      }).catch((updErr) =>
        handleFirestoreError(updErr, OperationType.UPDATE, `roster/${nId}`)
      );
    }

    const attemptRecord: ExamAttemptRecord = {
      idTransaksi,
      timestamp,
      namaLengkap: cleanNama,
      ttl: cleanTtl,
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
      kunciJawaban: graded.cleanKeysMap,
      durasiPengerjaanDetik: durasi,
      submissionId: attemptId,
    };

    return {
      attempt: attemptRecord,
      corrections: graded.corrections,
      bestScore,
      bestStatus,
      canRemedial:
        (bestStatus === 'REMEDIAL' || hasSpecialPermission) &&
        config.pengaturanRemedial !== 'Tutup',
    };
  },

  // ==================== ADMIN DASHBOARD & CRUD ====================

  async getAdminDashboard(): Promise<AdminDashboardPayload> {
    await requireVerifiedAdmin();

    const [{ config }, attemptsSnap, rosterSnap, logsSnap] = await Promise.all([
      fetchConfigWithPresence(),
      getDocs(collection(db, 'attempts')).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, 'attempts')
      ),
      getDocs(collection(db, 'roster')).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, 'roster')
      ),
      getDocs(collection(db, 'error_logs')).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, 'error_logs')
      ),
    ]);

    const attempts: ExamAttemptRecord[] = attemptsSnap.docs
      .map((d) => {
        const raw = d.data() as Record<string, unknown>;
        return {
          idTransaksi: String(raw.idTransaksi || d.id),
          timestamp: String(raw.timestamp || ''),
          namaLengkap: String(raw.namaLengkap || ''),
          ttl: String(raw.ttl || ''),
          nis: String(raw.nis || ''),
          program: raw.program as ProgramId,
          kelas: Number(raw.kelas),
          mataPelajaran: String(raw.mataPelajaran || ''),
          jumlahBenar: Number(raw.jumlahBenar || 0),
          jumlahSalah: Number(raw.jumlahSalah || 0),
          jumlahKosong: Number(raw.jumlahKosong || 0),
          nilai: Number(raw.nilai || 0),
          statusKelulusan: raw.statusKelulusan as 'LULUS' | 'REMEDIAL',
          jenisUjian: raw.jenisUjian as 'Utama' | 'Remedial',
          percobaanKe: Number(raw.percobaanKe || 1),
          jawabanSiswa: (raw.jawabanSiswa || {}) as Record<string, ChoiceKey | ''>,
          kunciJawaban: (raw.kunciJawaban || {}) as Record<string, ChoiceKey>,
          durasiPengerjaanDetik: Number(raw.durasiPengerjaanDetik || 0),
          submissionId: String(raw.submissionId || d.id),
        };
      })
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp));

    let rosterDocs: StudentRosterRecord[] = rosterSnap.docs.map((d) => {
      const raw = d.data() as Record<string, unknown>;
      return {
        nis: String(raw.nis || ''),
        namaLengkap: String(raw.namaLengkap || ''),
        ttl: String(raw.ttl || ''),
        program: raw.program as ProgramId,
        kelas: Number(raw.kelas),
        izinRemedialKhusus: Boolean(raw.izinRemedialKhusus),
      };
    });

    // Auto-remove untouched legacy dummy roster entries from earlier seeding
    const attemptedNisSet = new Set(attempts.map((a) => a.nis.trim().toLowerCase()));
    const untouchedDummyDocs = rosterDocs.filter(
      (r) =>
        isLegacyDummyStudent(r.nis, r.namaLengkap) &&
        !attemptedNisSet.has(r.nis.trim().toLowerCase())
    );
    if (untouchedDummyDocs.length > 0) {
      const pruneBatch = writeBatch(db);
      for (const dummy of untouchedDummyDocs) {
        const nId = nisDocId(dummy.nis);
        pruneBatch.delete(doc(db, 'roster', nId));
        pruneBatch.delete(doc(db, 'remedial_grants', nId));
      }
      await pruneBatch.commit().catch(() => {});
      const prunedNis = new Set(untouchedDummyDocs.map((d) => d.nis.trim().toLowerCase()));
      rosterDocs = rosterDocs.filter((r) => !prunedNis.has(r.nis.trim().toLowerCase()));
    }

    const errorLogs: ErrorLogRecord[] = logsSnap.docs
      .map((d) => {
        const raw = d.data() as Record<string, unknown>;
        return {
          id: String(raw.id || d.id),
          timestamp: String(raw.timestamp || ''),
          context: String(raw.context || ''),
          message: String(raw.message || ''),
        };
      })
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
      .slice(0, 30);

    const batas = config.batasKelulusan;
    const bestMap = computeBestAttemptByKey(attempts);

    const uniqueSubmittedNis = new Set(attempts.map((a) => a.nis.trim().toLowerCase()));
    const totalPeserta = rosterDocs.length;
    const totalSudahUjian = rosterDocs.filter((p) =>
      uniqueSubmittedNis.has(p.nis.trim().toLowerCase())
    ).length;
    const totalBelumUjian = Math.max(0, totalPeserta - totalSudahUjian);

    const recapRows: RecapRow[] = Array.from(bestMap.values()).map((entry) => {
      const bestPassed = entry.bestScore >= batas;
      const latest = entry.allAttempts[entry.allAttempts.length - 1];
      return {
        ...entry.bestAttempt,
        nilaiTerbaik: entry.bestScore,
        nilaiTerakhir: latest.nilai,
        totalPercobaan: entry.totalAttempts,
        statusTerbaik: bestPassed ? 'LULUS' : 'REMEDIAL',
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
      totalPengiriman: attempts.length,
      totalSudahUjian,
      totalBelumUjian,
      totalLulus,
      totalRemedial,
      rataRataNilai,
    };

    const roster: RosterMonitoringRow[] = rosterDocs
      .map((p) => {
        const norm = p.nis.trim().toLowerCase();
        const studentAttempts = attempts.filter(
          (a) => a.nis.trim().toLowerCase() === norm
        );
        const expectedSubjects = getSubjectsForProgram(p.program).length;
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
          selesaiSemuaMapel:
            attemptedSubjects.size >= expectedSubjects && expectedSubjects > 0,
          rataRataTerbaik:
            bestSubjectScores.length > 0
              ? Math.round(
                  (bestSubjectScores.reduce((acc, s) => acc + s.best, 0) /
                    bestSubjectScores.length) *
                    100
                ) / 100
              : null,
        };
      })
      .sort((a, b) => a.namaLengkap.localeCompare(b.namaLengkap));

    return {
      stats,
      config,
      attempts,
      recapRows,
      roster,
      errorLogs,
    };
  },

  async saveRoster(student: StudentRosterRecord): Promise<{ roster: StudentRosterRecord[] }> {
    await requireVerifiedAdmin();
    const cleanNis = clampStr(student.nis, 64);
    const cleanNama = clampStr(student.namaLengkap, 120);
    const cleanTtl = clampStr(student.ttl, 120);
    if (!cleanNis || !cleanNama || !cleanTtl) {
      throw new Error('NIS, Nama Lengkap, dan TTL wajib diisi.');
    }

    const nId = nisDocId(cleanNis);
    const batch = writeBatch(db);
    batch.set(doc(db, 'roster', nId), {
      nis: cleanNis,
      namaLengkap: cleanNama,
      ttl: cleanTtl,
      program: student.program,
      kelas: Number(student.kelas),
      izinRemedialKhusus: Boolean(student.izinRemedialKhusus),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'remedial_grants', nId), {
      nisLower: cleanNis.toLowerCase(),
      izinRemedialKhusus: Boolean(student.izinRemedialKhusus),
      updatedAt: serverTimestamp(),
    });
    await batch.commit().catch((err) =>
      handleFirestoreError(err, OperationType.WRITE, `roster/${nId}`)
    );

    const rosterSnap = await getDocs(collection(db, 'roster')).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, 'roster')
    );
    return {
      roster: rosterSnap.docs.map((d) => d.data() as StudentRosterRecord),
    };
  },

  async deleteRoster(nis: string): Promise<{ ok: boolean }> {
    await requireVerifiedAdmin();
    const nId = nisDocId(nis);
    const batch = writeBatch(db);
    batch.delete(doc(db, 'roster', nId));
    batch.delete(doc(db, 'remedial_grants', nId));
    await batch.commit().catch((err) =>
      handleFirestoreError(err, OperationType.DELETE, `roster/${nId}`)
    );
    return { ok: true };
  },

  async getAdminQuestions(filters?: {
    program?: ProgramId;
    kelas?: number;
    mataPelajaran?: string;
  }): Promise<{
    questions: QuestionRecord[];
    validations: SubjectValidationResult[];
  }> {
    await requireVerifiedAdmin();
    const snap = await getDocs(collection(db, 'questions_admin')).catch((err) =>
      handleFirestoreError(err, OperationType.LIST, 'questions_admin')
    );
    const all: QuestionRecord[] = snap.docs.map((d) => {
      const raw = d.data() as Record<string, unknown>;
      return {
        idSoal: String(raw.idSoal || d.id),
        program: raw.program as ProgramId,
        kelas: Number(raw.kelas),
        mataPelajaran: String(raw.mataPelajaran || ''),
        nomorSoal: Number(raw.nomorSoal),
        narasi: String(raw.narasi || ''),
        pertanyaan: String(raw.pertanyaan || ''),
        pilihanA: String(raw.pilihanA || ''),
        pilihanB: String(raw.pilihanB || ''),
        pilihanC: String(raw.pilihanC || ''),
        pilihanD: String(raw.pilihanD || ''),
        kunciJawaban: raw.kunciJawaban as ChoiceKey,
        pembahasan: String(raw.pembahasan || ''),
        sumberReferensi: String(raw.sumberReferensi || ''),
        tahunReferensi: String(raw.tahunReferensi || ''),
        statusAktif: Boolean(raw.statusAktif),
      };
    });

    let list = all;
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
        all.filter(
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
  },

  async saveQuestion(question: QuestionRecord): Promise<{ question: QuestionRecord }> {
    await requireVerifiedAdmin();
    if (!isValidProgramClassSubject(question.program, question.kelas, question.mataPelajaran)) {
      throw new Error('Program, Kelas, atau Mata Pelajaran tidak sesuai struktur kurikulum.');
    }
    if (question.nomorSoal < 1 || question.nomorSoal > 15) {
      throw new Error('Nomor soal harus di antara 1 sampai 15.');
    }
    if (!['A', 'B', 'C', 'D'].includes(question.kunciJawaban)) {
      throw new Error('Kunci jawaban wajib diisi A, B, C, atau D.');
    }
    if (
      !question.pertanyaan.trim() ||
      !question.pilihanA.trim() ||
      !question.pilihanB.trim() ||
      !question.pilihanC.trim() ||
      !question.pilihanD.trim()
    ) {
      throw new Error('Pertanyaan dan seluruh pilihan A–D tidak boleh kosong.');
    }

    const { questions: all } = await this.getAdminQuestions();
    const idSoal = toSafeDocId(
      question.idSoal?.trim() ||
        `${question.program.replace(/\s+/g, '')}-K${question.kelas}-${Date.now()}`
    );

    const existingSameId = all.find((q) => q.idSoal === idSoal);
    if (!existingSameId) {
      const dup = all.find(
        (q) =>
          q.program === question.program &&
          q.kelas === question.kelas &&
          q.mataPelajaran === question.mataPelajaran &&
          q.nomorSoal === question.nomorSoal
      );
      if (dup) {
        throw new Error(
          `Nomor soal ${question.nomorSoal} sudah ada pada ${question.program} Kelas ${question.kelas} ${question.mataPelajaran}. Edit soal tersebut atau pilih nomor lain.`
        );
      }
    }

    const clean: QuestionRecord = {
      idSoal,
      program: question.program,
      kelas: Number(question.kelas),
      mataPelajaran: clampStr(question.mataPelajaran, 64),
      nomorSoal: Number(question.nomorSoal),
      narasi: clampStr(question.narasi, 4000),
      pertanyaan: clampStr(question.pertanyaan, 2000),
      pilihanA: clampStr(question.pilihanA, 1000),
      pilihanB: clampStr(question.pilihanB, 1000),
      pilihanC: clampStr(question.pilihanC, 1000),
      pilihanD: clampStr(question.pilihanD, 1000),
      kunciJawaban: question.kunciJawaban,
      pembahasan: clampStr(question.pembahasan, 2000),
      sumberReferensi: clampStr(question.sumberReferensi || 'Input Manual Admin PKBM', 500),
      tahunReferensi: clampStr(question.tahunReferensi || '2024/2025', 32),
      statusAktif: Boolean(question.statusAktif),
    };

    const siblingSet = all.filter(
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

    await setDoc(doc(db, 'questions_admin', clean.idSoal), {
      ...clean,
      updatedAt: serverTimestamp(),
    }).catch((err) =>
      handleFirestoreError(err, OperationType.WRITE, `questions_admin/${clean.idSoal}`)
    );

    const updatedAll = [...all.filter((q) => q.idSoal !== clean.idSoal), clean];
    await syncDerivedForProgramGrade(
      clean.program,
      clean.kelas,
      clean.mataPelajaran,
      updatedAll
    );

    return { question: clean };
  },

  async deleteQuestion(idSoal: string): Promise<{ ok: boolean }> {
    await requireVerifiedAdmin();
    const { questions: all } = await this.getAdminQuestions();
    const safeId = toSafeDocId(idSoal);
    const target = all.find((q) => q.idSoal === safeId || q.idSoal === idSoal);
    if (!target) {
      throw new Error('Soal tidak ditemukan.');
    }

    const remaining = all.filter((q) => q.idSoal !== target.idSoal);
    const batch = writeBatch(db);
    batch.delete(doc(db, 'questions_admin', toSafeDocId(target.idSoal)));
    for (const q of remaining) {
      if (
        q.program === target.program &&
        q.kelas === target.kelas &&
        q.mataPelajaran === target.mataPelajaran &&
        q.statusAktif
      ) {
        q.statusAktif = false;
        batch.update(doc(db, 'questions_admin', toSafeDocId(q.idSoal)), {
          statusAktif: false,
          updatedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit().catch((err) =>
      handleFirestoreError(err, OperationType.DELETE, `questions_admin/${target.idSoal}`)
    );

    await syncDerivedForProgramGrade(
      target.program,
      target.kelas,
      target.mataPelajaran,
      remaining
    );
    return { ok: true };
  },

  async setSubjectActivation(
    program: ProgramId,
    kelas: number,
    mataPelajaran: string,
    active: boolean
  ): Promise<{ ok: boolean }> {
    await requireVerifiedAdmin();
    const { questions: all } = await this.getAdminQuestions();
    const targetSet = all.filter(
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

    const batch = writeBatch(db);
    for (const q of targetSet) {
      q.statusAktif = active;
      batch.update(doc(db, 'questions_admin', toSafeDocId(q.idSoal)), {
        statusAktif: active,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit().catch((err) =>
      handleFirestoreError(err, OperationType.UPDATE, 'questions_admin')
    );

    await syncDerivedForProgramGrade(program, kelas, mataPelajaran, all);
    return { ok: true };
  },

  async importQuestionsCsv(csvText: string): Promise<{ imported: number; skipped: number }> {
    await requireVerifiedAdmin();
    const rows = parseCsvRows(csvText || '');
    if (rows.length < 2) {
      throw new Error('File CSV kosong atau tidak memiliki baris data soal.');
    }

    const header = rows[0].map((h) => h.toLowerCase().trim());
    const hasIdCol = header[0] === 'id soal' || header[0] === 'idsoal';
    const offset = hasIdCol ? 1 : 0;

    const { questions: all } = await this.getAdminQuestions();
    let imported = 0;
    let skipped = 0;
    const touchedCombos = new Set<string>();
    const working = [...all];

    const chunkOps: QuestionRecord[] = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const program = (r[offset] || '').trim() as ProgramId;
      const kelas = Number((r[offset + 1] || '').trim());
      const mataPelajaran = clampStr(r[offset + 2] || '', 64);
      const nomorSoal = Number((r[offset + 3] || '').trim());
      const narasi = clampStr(r[offset + 4] || '', 4000);
      const pertanyaan = clampStr(r[offset + 5] || '', 2000);
      const pilihanA = clampStr(r[offset + 6] || '', 1000);
      const pilihanB = clampStr(r[offset + 7] || '', 1000);
      const pilihanC = clampStr(r[offset + 8] || '', 1000);
      const pilihanD = clampStr(r[offset + 9] || '', 1000);
      const kunciJawaban = (r[offset + 10] || '').trim().toUpperCase() as ChoiceKey;
      const pembahasan = clampStr(r[offset + 11] || '', 2000);
      const sumberReferensi = clampStr(r[offset + 12] || 'Impor CSV Google Spreadsheet', 500);
      const tahunReferensi = clampStr(r[offset + 13] || '2024/2025', 32);

      if (
        !isValidProgramClassSubject(program, kelas, mataPelajaran) ||
        nomorSoal < 1 ||
        nomorSoal > 15 ||
        !['A', 'B', 'C', 'D'].includes(kunciJawaban) ||
        !pertanyaan ||
        !pilihanA ||
        !pilihanB ||
        !pilihanC ||
        !pilihanD
      ) {
        skipped++;
        continue;
      }

      const existingIdx = working.findIndex(
        (q) =>
          q.program === program &&
          q.kelas === kelas &&
          q.mataPelajaran === mataPelajaran &&
          q.nomorSoal === nomorSoal
      );

      const idSoal =
        existingIdx !== -1
          ? toSafeDocId(working[existingIdx].idSoal)
          : toSafeDocId(
              (hasIdCol && r[0]?.trim()) ||
                `${program.replace(/\s+/g, '')}-K${kelas}-${mataPelajaran
                  .replace(/\s+/g, '')
                  .slice(0, 6)
                  .toUpperCase()}-${String(nomorSoal).padStart(2, '0')}`
            );

      const record: QuestionRecord = {
        idSoal,
        program,
        kelas,
        mataPelajaran,
        nomorSoal,
        narasi,
        pertanyaan,
        pilihanA,
        pilihanB,
        pilihanC,
        pilihanD,
        kunciJawaban,
        pembahasan,
        sumberReferensi,
        tahunReferensi,
        statusAktif: existingIdx !== -1 ? working[existingIdx].statusAktif : true,
      };

      if (existingIdx !== -1) {
        working[existingIdx] = record;
      } else {
        working.push(record);
      }
      chunkOps.push(record);
      touchedCombos.add(`${program}__${kelas}__${mataPelajaran}`);
      imported++;
    }

    for (let i = 0; i < chunkOps.length; i += 300) {
      const slice = chunkOps.slice(i, i + 300);
      const batch = writeBatch(db);
      for (const rec of slice) {
        batch.set(doc(db, 'questions_admin', rec.idSoal), {
          ...rec,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit().catch((err) =>
        handleFirestoreError(err, OperationType.WRITE, 'questions_admin')
      );
    }

    for (const key of touchedCombos) {
      const [programStr, kelasStr, mataPelajaran] = key.split('__');
      await syncDerivedForProgramGrade(
        programStr as ProgramId,
        Number(kelasStr),
        mataPelajaran,
        working
      );
    }

    return { imported, skipped };
  },

  async updateConfig(next: Partial<AppConfig>): Promise<{ config: AppConfig }> {
    await requireVerifiedAdmin();
    const { config: current } = await fetchConfigWithPresence();

    const batas = Number(next.batasKelulusan ?? current.batasKelulusan);
    if (Number.isNaN(batas) || batas < 1 || batas > 100) {
      throw new Error('Batas kelulusan harus antara 1 sampai 100.');
    }
    const durasi = Number(next.durasiUjianMenit ?? current.durasiUjianMenit);
    if (Number.isNaN(durasi) || durasi < 5 || durasi > 300) {
      throw new Error('Durasi ujian harus antara 5 sampai 300 menit.');
    }

    let sanitizedLogoUrl = current.logoUrl ?? '';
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
        if (trimmed.length > 400_000) {
          throw new Error('Ukuran file logo melebihi batas 350 KB. Pilih gambar lebih kecil.');
        }
        sanitizedLogoUrl = trimmed;
      } else {
        throw new Error(
          'Format logo tidak valid. Gunakan file gambar PNG/JPG/WebP atau tautan URL https://.'
        );
      }
    }

    const updated: AppConfig = {
      namaPkbm: clampStr(next.namaPkbm ?? current.namaPkbm, 120) || 'PKBM Muzakki',
      tahunPelajaran: clampStr(next.tahunPelajaran ?? current.tahunPelajaran, 32) || '2025/2026',
      semester: clampStr(next.semester ?? current.semester, 32) || 'Ganjil',
      batasKelulusan: batas,
      durasiUjianMenit: durasi,
      statusUjian: next.statusUjian ?? current.statusUjian,
      pengaturanRemedial: next.pengaturanRemedial ?? current.pengaturanRemedial,
      informasiAplikasi: clampStr(
        next.informasiAplikasi ?? current.informasiAplikasi,
        1000
      ),
      logoUrl: sanitizedLogoUrl,
    };

    await setDoc(doc(db, 'config', 'public'), {
      ...updated,
      updatedAt: serverTimestamp(),
    }).catch((err) =>
      handleFirestoreError(err, OperationType.WRITE, 'config/public')
    );

    return { config: updated };
  },

  async downloadRecapCsv(mode: 'best' | 'all'): Promise<void> {
    const dash = await this.getAdminDashboard();
    let csv: string;
    if (mode === 'all') {
      const headers = [
        'ID Transaksi',
        'Timestamp',
        'Nama Lengkap',
        'TTL',
        'NIS',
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
        'Durasi (Detik)',
      ];
      const rows = dash.attempts.map((a) => [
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
        a.nilai,
        a.statusKelulusan,
        a.jenisUjian,
        a.percobaanKe,
        a.durasiPengerjaanDetik,
      ]);
      csv = generateCsvContent(headers, rows);
    } else {
      const headers = [
        'NIS',
        'Nama Lengkap',
        'TTL',
        'Program',
        'Kelas',
        'Mata Pelajaran',
        'Nilai Terbaik',
        'Nilai Terakhir',
        'Total Percobaan',
        'Status Kelulusan',
        'ID Transaksi Terbaik',
        'Waktu Ujian',
      ];
      const rows = dash.recapRows.map((r) => [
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
      csv = generateCsvContent(headers, rows);
    }

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      mode === 'all'
        ? 'DATABASE_NILAI_PKBM_MUZAKKI.csv'
        : 'REKAP_NILAI_PKBM_MUZAKKI.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },

  async getSheetIntegration(): Promise<{
    spreadsheetId: string;
    spreadsheetTitle: string;
    spreadsheetUrl: string;
    lastSyncedAt: string;
  } | null> {
    await requireVerifiedAdmin();
    const ref = doc(db, 'integrations', 'google_sheets');
    const snap = await getDoc(ref).catch((err) =>
      handleFirestoreError(err, OperationType.GET, 'integrations/google_sheets')
    );
    if (!snap.exists()) return null;
    const raw = snap.data() as Record<string, unknown>;
    return {
      spreadsheetId: String(raw.spreadsheetId || ''),
      spreadsheetTitle: String(raw.spreadsheetTitle || ''),
      spreadsheetUrl: String(raw.spreadsheetUrl || ''),
      lastSyncedAt: String(raw.lastSyncedAt || ''),
    };
  },

  async saveSheetIntegration(settings: {
    spreadsheetId: string;
    spreadsheetTitle: string;
    spreadsheetUrl: string;
    lastSyncedAt?: string;
  }): Promise<{
    spreadsheetId: string;
    spreadsheetTitle: string;
    spreadsheetUrl: string;
    lastSyncedAt: string;
  }> {
    await requireVerifiedAdmin();
    const clean = {
      docId: 'google_sheets',
      spreadsheetId: clampStr(settings.spreadsheetId, 128),
      spreadsheetTitle: clampStr(settings.spreadsheetTitle, 200),
      spreadsheetUrl: clampStr(settings.spreadsheetUrl, 300),
      lastSyncedAt: clampStr(settings.lastSyncedAt || '', 64),
      updatedAt: serverTimestamp(),
    };
    if (!clean.spreadsheetId) {
      throw new Error('ID Spreadsheet wajib diisi.');
    }
    await setDoc(doc(db, 'integrations', 'google_sheets'), clean).catch((err) =>
      handleFirestoreError(err, OperationType.WRITE, 'integrations/google_sheets')
    );
    return {
      spreadsheetId: clean.spreadsheetId,
      spreadsheetTitle: clean.spreadsheetTitle,
      spreadsheetUrl: clean.spreadsheetUrl,
      lastSyncedAt: clean.lastSyncedAt,
    };
  },

  async clearSheetIntegration(): Promise<{ ok: boolean }> {
    await requireVerifiedAdmin();
    await deleteDoc(doc(db, 'integrations', 'google_sheets')).catch((err) =>
      handleFirestoreError(err, OperationType.DELETE, 'integrations/google_sheets')
    );
    return { ok: true };
  },

  async cleanupTestData(
    mode: 'dummy-only' | 'all-exam-data'
  ): Promise<{ deletedRoster: number; deletedAttempts: number; deletedProgress: number }> {
    await requireVerifiedAdmin();

    const [attemptsSnap, rosterSnap, progressSnap, grantsSnap, logsSnap] = await Promise.all([
      getDocs(collection(db, 'attempts')).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, 'attempts')
      ),
      getDocs(collection(db, 'roster')).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, 'roster')
      ),
      getDocs(collection(db, 'student_progress')).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, 'student_progress')
      ),
      getDocs(collection(db, 'remedial_grants')).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, 'remedial_grants')
      ),
      getDocs(collection(db, 'error_logs')).catch((err) =>
        handleFirestoreError(err, OperationType.LIST, 'error_logs')
      ),
    ]);

    const refsToDelete: DocumentReference<DocumentData>[] = [];
    let deletedRoster = 0;
    let deletedAttempts = 0;
    let deletedProgress = 0;
    const dummyNisLower = new Set<string>();

    if (mode === 'all-exam-data') {
      for (const d of attemptsSnap.docs) {
        refsToDelete.push(d.ref);
        deletedAttempts++;
      }
      for (const d of rosterSnap.docs) {
        refsToDelete.push(d.ref);
        deletedRoster++;
      }
      for (const d of progressSnap.docs) {
        refsToDelete.push(d.ref);
        deletedProgress++;
      }
      for (const d of grantsSnap.docs) {
        refsToDelete.push(d.ref);
      }
      for (const d of logsSnap.docs) {
        refsToDelete.push(d.ref);
      }
    } else {
      for (const d of rosterSnap.docs) {
        const raw = d.data() as Record<string, unknown>;
        const nis = String(raw.nis || '');
        const nama = String(raw.namaLengkap || '');
        if (isAutomatedTestRecord(nis, nama)) {
          refsToDelete.push(d.ref);
          refsToDelete.push(doc(db, 'remedial_grants', d.id));
          dummyNisLower.add(nis.trim().toLowerCase());
          deletedRoster++;
        }
      }
      for (const d of attemptsSnap.docs) {
        const raw = d.data() as Record<string, unknown>;
        const nis = String(raw.nis || '');
        const nama = String(raw.namaLengkap || '');
        if (isAutomatedTestRecord(nis, nama)) {
          refsToDelete.push(d.ref);
          dummyNisLower.add(nis.trim().toLowerCase());
          deletedAttempts++;
        }
      }
      for (const d of progressSnap.docs) {
        const raw = d.data() as Record<string, unknown>;
        const nisLower = String(raw.nisLower || '').trim().toLowerCase();
        if (dummyNisLower.has(nisLower) || isAutomatedTestRecord(nisLower, '')) {
          refsToDelete.push(d.ref);
          deletedProgress++;
        }
      }
      for (const d of logsSnap.docs) {
        refsToDelete.push(d.ref);
      }
    }

    for (let i = 0; i < refsToDelete.length; i += 350) {
      const slice = refsToDelete.slice(i, i + 350);
      const batch = writeBatch(db);
      for (const ref of slice) {
        batch.delete(ref);
      }
      await batch.commit().catch((err) =>
        handleFirestoreError(err, OperationType.DELETE, 'cleanupTestData')
      );
    }

    return { deletedRoster, deletedAttempts, deletedProgress };
  },
};
