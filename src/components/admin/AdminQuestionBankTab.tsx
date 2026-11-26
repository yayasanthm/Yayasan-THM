import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ChoiceKey, ProgramId, QuestionRecord, SubjectValidationResult } from '../../types/exam';
import { api, formatFriendlyError } from '../../utils/api';
import {
  PROGRAM_LIST,
  generateCsvContent,
  getGradesForProgram,
  getSubjectSubtitle,
  getSubjectsForProgram,
} from '../../utils/examLogic';

interface AdminQuestionBankTabProps {
  token: string;
  onNotice: (msg: string, isError?: boolean) => void;
}

export function AdminQuestionBankTab({ token, onNotice }: AdminQuestionBankTabProps) {
  const [program, setProgram] = useState<ProgramId>('Paket B');
  const [kelas, setKelas] = useState<number>(8);
  const [mataPelajaran, setMataPelajaran] = useState<string>('Matematika');

  const [questions, setQuestions] = useState<QuestionRecord[]>([]);
  const [validations, setValidations] = useState<SubjectValidationResult[]>([]);
  const [loading, setLoading] = useState(false);

  const [editing, setEditing] = useState<QuestionRecord | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [csvImportText, setCsvImportText] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const validGrades = getGradesForProgram(program);
    if (!validGrades.includes(kelas)) {
      setKelas(validGrades[0]);
    }
    const validSubjects = getSubjectsForProgram(program);
    if (!validSubjects.includes(mataPelajaran)) {
      setMataPelajaran(validSubjects[0]);
    }
  }, [program, kelas, mataPelajaran]);

  async function loadBank() {
    setLoading(true);
    try {
      const res = await api.getAdminQuestions(token, { program, kelas, mataPelajaran });
      setQuestions(res.questions);
      setValidations(res.validations);
    } catch (err) {
      onNotice(formatFriendlyError(err, 'Gagal memuat bank soal.'), true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadBank();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [program, kelas, mataPelajaran, token]);

  const currentValidation = validations.find(
    (v) => v.program === program && v.kelas === kelas && v.mataPelajaran === mataPelajaran
  );
  const isSubjectActive =
    questions.length > 0 && questions.every((q) => q.statusAktif);

  function openNewQuestionModal() {
    const usedNums = new Set(questions.map((q) => q.nomorSoal));
    let nextNum = 1;
    for (let i = 1; i <= 15; i++) {
      if (!usedNums.has(i)) {
        nextNum = i;
        break;
      }
    }
    setEditing({
      idSoal: '',
      program,
      kelas,
      mataPelajaran,
      nomorSoal: nextNum,
      narasi: '',
      pertanyaan: '',
      pilihanA: '',
      pilihanB: '',
      pilihanC: '',
      pilihanD: '',
      kunciJawaban: 'A',
      pembahasan: '',
      sumberReferensi: 'Disusun mengacu Capaian Pembelajaran Kurikulum Merdeka (PKBM)',
      tahunReferensi: '2024/2025',
      statusAktif: false,
    });
  }

  async function handleSaveQuestion(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      await api.saveQuestion(token, editing);
      onNotice(`Soal nomor ${editing.nomorSoal} berhasil disimpan.`);
      setEditing(null);
      await loadBank();
    } catch (err) {
      onNotice(formatFriendlyError(err, 'Gagal menyimpan soal.'), true);
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteQuestion(idSoal: string) {
    setSaving(true);
    try {
      await api.deleteQuestion(token, idSoal);
      onNotice('Soal berhasil dihapus. Mata pelajaran dinonaktifkan sementara jika jumlah soal bukan 15.');
      setDeletingId(null);
      await loadBank();
    } catch (err) {
      onNotice(formatFriendlyError(err, 'Gagal menghapus soal.'), true);
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleSubjectActivation() {
    try {
      await api.setSubjectActivation(
        token,
        program,
        kelas,
        mataPelajaran,
        !isSubjectActive
      );
      onNotice(
        !isSubjectActive
          ? `${program} Kelas ${kelas} ${mataPelajaran} diaktifkan untuk ujian.`
          : `${program} Kelas ${kelas} ${mataPelajaran} dinonaktifkan.`
      );
      await loadBank();
    } catch (err) {
      onNotice(formatFriendlyError(err, 'Gagal mengubah status aktif.'), true);
    }
  }

  async function handleDownloadAllQuestionsCsv() {
    try {
      const all = await api.getAdminQuestions(token);
      const headers = [
        'ID Soal',
        'Program',
        'Kelas',
        'Mata Pelajaran',
        'Nomor Soal',
        'Narasi / Bacaan',
        'Pertanyaan',
        'Pilihan A',
        'Pilihan B',
        'Pilihan C',
        'Pilihan D',
        'Kunci Jawaban',
        'Pembahasan',
        'Sumber Referensi',
        'Tahun Referensi',
        'Status Aktif',
      ];
      const rows = all.questions.map((q) => [
        q.idSoal,
        q.program,
        q.kelas,
        q.mataPelajaran,
        q.nomorSoal,
        q.narasi,
        q.pertanyaan,
        q.pilihanA,
        q.pilihanB,
        q.pilihanC,
        q.pilihanD,
        q.kunciJawaban,
        q.pembahasan,
        q.sumberReferensi,
        q.tahunReferensi,
        q.statusAktif ? 'TRUE' : 'FALSE',
      ]);
      const csv = generateCsvContent(headers, rows);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'BANK_SOAL_PKBM_MUZAKKI_LENGKAP.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotice(`Berhasil mengunduh ${all.questions.length} soal format Google Spreadsheet CSV.`);
    } catch (err) {
      onNotice(formatFriendlyError(err, 'Gagal mengekspor CSV bank soal.'), true);
    }
  }

  function handleDownloadCsvTemplate() {
    const headers = [
      'Program',
      'Kelas',
      'Mata Pelajaran',
      'Nomor Soal',
      'Narasi / Bacaan',
      'Pertanyaan',
      'Pilihan A',
      'Pilihan B',
      'Pilihan C',
      'Pilihan D',
      'Kunci Jawaban',
      'Pembahasan',
      'Sumber Referensi',
      'Tahun Referensi',
    ];
    const sampleRow = [
      program,
      kelas,
      mataPelajaran,
      1,
      'Teks bacaan atau studi kasus pendukung soal (kosongkan jika tidak ada).',
      'Contoh pertanyaan pilihan ganda untuk kelas ini?',
      'Pilihan jawaban A',
      'Pilihan jawaban B',
      'Pilihan jawaban C',
      'Pilihan jawaban D',
      'A',
      'Penjelasan singkat mengapa jawaban A benar.',
      'Modul Kurikulum Merdeka PKBM',
      '2024/2025',
    ];
    const csv = generateCsvContent(headers, [sampleRow]);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'TEMPLATE_IMPOR_BANK_SOAL.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function handleCsvFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setCsvImportText(String(reader.result || ''));
    };
    reader.readAsText(file, 'utf-8');
  }

  async function handleSubmitCsvImport() {
    if (!csvImportText.trim()) {
      onNotice('Pilih file CSV atau tempel isi CSV terlebih dahulu.', true);
      return;
    }
    setSaving(true);
    try {
      const res = await api.importQuestionsCsv(token, csvImportText);
      onNotice(`Impor selesai: ${res.imported} soal diimpor, ${res.skipped} baris dilewati.`);
      setShowImportModal(false);
      setCsvImportText('');
      await loadBank();
    } catch (err) {
      onNotice(formatFriendlyError(err, 'Gagal mengimpor CSV.'), true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header & Spreadsheet Tools */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
        <div className="space-y-3">
          <div>
            <h2 className="font-display text-lg font-bold text-[#263238]">
              Pengelolaan Bank Soal (Wajib 15 Soal per Mapel/Kelas)
            </h2>
            <p className="text-sm text-slate-600">
              Urutan soal tetap 1–15 dan tidak diacak. Mata pelajaran hanya dapat diaktifkan jika memiliki tepat 15 soal valid berkunci lengkap.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleDownloadCsvTemplate}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-[#263238] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-4 w-4 text-[#198754]" />
              Template CSV
            </button>
            <button
              type="button"
              onClick={handleDownloadAllQuestionsCsv}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-[#263238] inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="h-4 w-4 text-[#198754]" />
              Unduh Semua Soal (CSV)
            </button>
            <button
              type="button"
              onClick={() => setShowImportModal(true)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-[#198754] bg-[#E8F5E9] hover:bg-[#198754] hover:text-white text-xs font-semibold text-[#146c43] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Upload className="h-4 w-4" />
              Impor CSV Spreadsheet
            </button>
            <button
              type="button"
              onClick={openNewQuestionModal}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Tambah Soal
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
          <div>
            <label htmlFor="qb-program" className="block text-xs font-semibold text-slate-600 mb-1">
              Program Paket
            </label>
            <select
              id="qb-program"
              value={program}
              onChange={(e) => setProgram(e.target.value as ProgramId)}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
            >
              {PROGRAM_LIST.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="qb-kelas" className="block text-xs font-semibold text-slate-600 mb-1">
              Tingkat Kelas
            </label>
            <select
              id="qb-kelas"
              value={kelas}
              onChange={(e) => setKelas(Number(e.target.value))}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
            >
              {getGradesForProgram(program).map((g) => (
                <option key={g} value={g}>
                  Kelas {g}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="qb-mapel" className="block text-xs font-semibold text-slate-600 mb-1">
              Mata Pelajaran
            </label>
            <select
              id="qb-mapel"
              value={mataPelajaran}
              onChange={(e) => setMataPelajaran(e.target.value)}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
            >
              {getSubjectsForProgram(program).map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* 15-Question Validation Banner */}
      {currentValidation && (
        <div
          className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
            currentValidation.valid15
              ? 'bg-[#E8F5E9] border-[#198754]/30 text-[#146c43]'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <div className="flex items-start gap-3">
            {currentValidation.valid15 ? (
              <CheckCircle2 className="h-5 w-5 text-[#198754] shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="h-5 w-5 text-amber-700 shrink-0 mt-0.5" />
            )}
            <div className="text-sm">
              <div className="font-bold">
                {program} Kelas {kelas} — {mataPelajaran}
                {getSubjectSubtitle(program, mataPelajaran)
                  ? ` (${getSubjectSubtitle(program, mataPelajaran)})`
                  : ''}{' '}
                ({currentValidation.totalSoal}/15 Soal · {currentValidation.soalAktif} Aktif)
              </div>
              {currentValidation.valid15 ? (
                <p className="text-xs mt-0.5">
                  Valid: tepat 15 soal lengkap nomor 1–15 dan seluruh kunci jawaban tersedia.
                </p>
              ) : (
                <p className="text-xs mt-0.5">{currentValidation.issues.join(' ')}</p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={handleToggleSubjectActivation}
            className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 ${
              isSubjectActive
                ? 'bg-white border border-slate-300 text-[#263238] hover:bg-slate-50'
                : 'bg-[#198754] text-white hover:bg-[#146c43]'
            }`}
          >
            {isSubjectActive ? 'Nonaktifkan Mata Pelajaran' : 'Aktifkan Mata Pelajaran'}
          </button>
        </div>
      )}

      {/* Question List */}
      <div className="space-y-3">
        {loading ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
            Memuat daftar soal...
          </div>
        ) : questions.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center text-sm text-slate-500">
            Belum ada soal pada filter ini. Klik Tambah Soal atau Impor CSV.
          </div>
        ) : (
          questions.map((q) => (
            <article
              key={q.idSoal}
              className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                <div className="text-xs font-medium text-slate-500 tabular-nums">
                  <strong className="text-[#198754] font-bold text-sm">Nomor {q.nomorSoal}</strong>{' '}
                  · ID {q.idSoal} · Kunci: <strong className="text-[#263238]">{q.kunciJawaban}</strong> ·{' '}
                  {q.statusAktif ? 'Aktif' : 'Nonaktif'}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditing({ ...q })}
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-slate-300 text-xs font-semibold text-[#263238] hover:bg-slate-50 inline-flex items-center gap-1.5"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeletingId(q.idSoal)}
                    className="min-h-[36px] px-3 py-1 rounded-lg border border-red-200 text-xs font-semibold text-red-700 hover:bg-red-50 inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Hapus
                  </button>
                </div>
              </div>

              {q.narasi && q.narasi.trim() !== '' && (
                <div className="rounded-xl bg-[#F8FBF9] border border-slate-200 p-3 text-xs sm:text-sm text-slate-700 whitespace-pre-line">
                  {q.narasi}
                </div>
              )}

              <p className="font-semibold text-sm sm:text-base text-[#263238]">
                {q.pertanyaan}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs sm:text-sm">
                {(['A', 'B', 'C', 'D'] as ChoiceKey[]).map((key) => {
                  const text =
                    key === 'A'
                      ? q.pilihanA
                      : key === 'B'
                        ? q.pilihanB
                        : key === 'C'
                          ? q.pilihanC
                          : q.pilihanD;
                  const isKey = q.kunciJawaban === key;
                  return (
                    <div
                      key={key}
                      className={`rounded-lg px-3 py-2 border ${
                        isKey
                          ? 'bg-[#E8F5E9] border-[#198754]/40 text-[#146c43] font-semibold'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      <strong>{key}.</strong> {text}
                    </div>
                  );
                })}
              </div>

              <div className="text-xs text-slate-600 pt-1 space-y-1">
                <div>
                  <strong>Pembahasan:</strong> {q.pembahasan || '-'}
                </div>
                <div className="text-slate-500">
                  Sumber: {q.sumberReferensi} · Tahun: {q.tahunReferensi}
                </div>
              </div>
            </article>
          ))
        )}
      </div>

      {/* Add / Edit Question Modal */}
      {editing && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
        >
          <form
            onSubmit={handleSaveQuestion}
            className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-xl my-8 max-h-[90vh] overflow-y-auto"
          >
            <h3 className="font-display text-lg font-bold text-[#263238]">
              {editing.idSoal ? `Edit Soal Nomor ${editing.nomorSoal}` : 'Tambah Soal Baru'}
            </h3>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
              <div>
                <label className="block text-xs font-semibold mb-1">Nomor (1–15)</label>
                <input
                  type="number"
                  min={1}
                  max={15}
                  value={editing.nomorSoal}
                  onChange={(e) => setEditing({ ...editing, nomorSoal: Number(e.target.value) })}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Kunci Jawaban</label>
                <select
                  value={editing.kunciJawaban}
                  onChange={(e) =>
                    setEditing({ ...editing, kunciJawaban: e.target.value as ChoiceKey })
                  }
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
                >
                  <option value="A">A</option>
                  <option value="B">B</option>
                  <option value="C">C</option>
                  <option value="D">D</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="block text-xs font-semibold mb-1">Tahun Referensi</label>
                <input
                  type="text"
                  value={editing.tahunReferensi}
                  onChange={(e) => setEditing({ ...editing, tahunReferensi: e.target.value })}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">
                Narasi / Bacaan Pendukung (Opsional, tampil utuh sebelum soal)
              </label>
              <textarea
                rows={3}
                value={editing.narasi}
                onChange={(e) => setEditing({ ...editing, narasi: e.target.value })}
                className="w-full rounded-xl border border-slate-300 p-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Pertanyaan</label>
              <textarea
                rows={2}
                value={editing.pertanyaan}
                onChange={(e) => setEditing({ ...editing, pertanyaan: e.target.value })}
                className="w-full rounded-xl border border-slate-300 p-3 text-sm"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Pilihan A</label>
                <input
                  type="text"
                  value={editing.pilihanA}
                  onChange={(e) => setEditing({ ...editing, pilihanA: e.target.value })}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Pilihan B</label>
                <input
                  type="text"
                  value={editing.pilihanB}
                  onChange={(e) => setEditing({ ...editing, pilihanB: e.target.value })}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Pilihan C</label>
                <input
                  type="text"
                  value={editing.pilihanC}
                  onChange={(e) => setEditing({ ...editing, pilihanC: e.target.value })}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Pilihan D</label>
                <input
                  type="text"
                  value={editing.pilihanD}
                  onChange={(e) => setEditing({ ...editing, pilihanD: e.target.value })}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Pembahasan / Penjelasan Admin</label>
              <textarea
                rows={2}
                value={editing.pembahasan}
                onChange={(e) => setEditing({ ...editing, pembahasan: e.target.value })}
                className="w-full rounded-xl border border-slate-300 p-3 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Sumber Referensi</label>
              <input
                type="text"
                value={editing.sumberReferensi}
                onChange={(e) => setEditing({ ...editing, sumberReferensi: e.target.value })}
                className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-sm font-semibold disabled:opacity-60"
              >
                {saving ? 'Menyimpan...' : 'Simpan Soal'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Question Confirm Modal */}
      {deletingId && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-display text-lg font-bold text-[#263238]">Hapus Soal Ini?</h3>
            <p className="text-sm text-slate-600">
              Menghapus soal akan membuat jumlah soal kurang dari 15 sehingga mata pelajaran otomatis dinonaktifkan sampai dilengkapi kembali menjadi 15 soal.
            </p>
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeletingId(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => handleDeleteQuestion(deletingId)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold"
              >
                Ya, Hapus Soal
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CSV Import Modal */}
      {showImportModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full p-6 space-y-4">
            <h3 className="font-display text-lg font-bold text-[#263238]">
              Impor Bank Soal dari CSV Google Spreadsheet
            </h3>
            <p className="text-sm text-slate-600">
              Unggah file `.csv` hasil ekspor Google Spreadsheet menggunakan format Template CSV Bank Soal. Soal dengan Program, Kelas, Mapel, dan Nomor yang sama akan diperbarui otomatis.
            </p>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleCsvFileUpload}
              className="block w-full text-sm text-slate-600 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-[#E8F5E9] file:text-[#146c43]"
            />
            <textarea
              rows={5}
              value={csvImportText}
              onChange={(e) => setCsvImportText(e.target.value)}
              placeholder="Atau tempel teks CSV di sini..."
              className="w-full rounded-xl border border-slate-300 p-3 text-xs font-mono"
            />
            <div className="flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
              >
                Tutup
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleSubmitCsvImport}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-sm font-semibold disabled:opacity-60"
              >
                {saving ? 'Mengimpor...' : 'Proses Impor CSV'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
