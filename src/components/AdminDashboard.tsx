import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Download,
  Eye,
  FileCode2,
  FileSpreadsheet,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Trash2,
  Upload,
  UserCheck,
  UserX,
  Users,
  X,
} from 'lucide-react';
import type { AppConfig, ProgramId, StudentRosterRecord } from '../types/exam';
import {
  api,
  formatFriendlyError,
  type AdminDashboardPayload,
  type RecapRow,
} from '../utils/api';
import {
  PROGRAM_LIST,
  formatScoreIndo,
  getGradesForProgram,
  getSubjectsForProgram,
} from '../utils/examLogic';
import { BrandLogo } from './BrandLogo';
import { AdminQuestionBankTab } from './admin/AdminQuestionBankTab';
import { AdminGasExportTab } from './admin/AdminGasExportTab';
import { AdminSheetsSyncTab } from './admin/AdminSheetsSyncTab';

type AdminTab =
  | 'dashboard'
  | 'peserta'
  | 'rekap'
  | 'hasil'
  | 'lulus'
  | 'remedial'
  | 'belum'
  | 'bank-soal'
  | 'pengaturan'
  | 'sheets'
  | 'akun-admin'
  | 'gas';

interface AdminDashboardProps {
  token: string;
  username: string;
  adminEmail?: string;
  onLogout: () => void;
  onSessionExpired?: () => void;
  onConfigUpdated: (cfg: AppConfig) => void;
}

const MENU_ITEMS: Array<{ id: AdminTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'peserta', label: 'Data Peserta', icon: Users },
  { id: 'rekap', label: 'Rekap Nilai', icon: ClipboardList },
  { id: 'hasil', label: 'Hasil Ujian', icon: CheckCircle2 },
  { id: 'lulus', label: 'Peserta Lulus', icon: UserCheck },
  { id: 'remedial', label: 'Peserta Remedial', icon: AlertCircle },
  { id: 'belum', label: 'Belum Ujian', icon: UserX },
  { id: 'bank-soal', label: 'Bank Soal', icon: BookOpen },
  { id: 'pengaturan', label: 'Pengaturan Ujian', icon: Settings },
  { id: 'sheets', label: 'Sinkron Google Sheets', icon: FileSpreadsheet },
  { id: 'akun-admin', label: 'Akun Admin', icon: KeyRound },
  { id: 'gas', label: 'Apps Script (Opsional)', icon: FileCode2 },
];

export function AdminDashboard({
  token,
  username,
  adminEmail = '',
  onLogout,
  onSessionExpired,
  onConfigUpdated,
}: AdminDashboardProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [data, setData] = useState<AdminDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ text: string; isError: boolean } | null>(null);

  // Recap & monitoring filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterProgram, setFilterProgram] = useState<string>('ALL');
  const [filterKelas, setFilterKelas] = useState<string>('ALL');
  const [filterMapel, setFilterMapel] = useState<string>('ALL');
  const [filterStatus, setFilterStatus] = useState<string>('ALL');
  const [sortScore, setSortScore] = useState<'desc' | 'asc' | 'none'>('desc');

  // Modals
  const [detailRow, setDetailRow] = useState<RecapRow | null>(null);
  const [editingStudent, setEditingStudent] = useState<StudentRosterRecord | null>(null);
  const [cleanupMode, setCleanupMode] = useState<'dummy-only' | 'all-exam-data' | null>(null);
  const [cleaningData, setCleaningData] = useState(false);

  // Settings state
  const [configDraft, setConfigDraft] = useState<AppConfig | null>(null);
  const [savingConfig, setSavingConfig] = useState(false);

  function showNotice(text: string, isError = false) {
    setNotice({ text, isError });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  }

  async function refreshDashboard() {
    setLoading(true);
    try {
      const payload = await api.getAdminDashboard(token);
      setData(payload);
      setConfigDraft(payload.config);
      onConfigUpdated(payload.config);
    } catch (err) {
      const friendly = formatFriendlyError(err, 'Gagal memuat dashboard.');
      if (friendly.toLowerCase().includes('sesi admin tidak valid') && onSessionExpired) {
        onSessionExpired();
        return;
      }
      showNotice(friendly, true);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshDashboard();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const filteredRecap = useMemo(() => {
    if (!data) return [];
    let list = [...data.recapRows];
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      list = list.filter(
        (r) =>
          r.namaLengkap.toLowerCase().includes(q) ||
          r.nis.toLowerCase().includes(q) ||
          r.mataPelajaran.toLowerCase().includes(q)
      );
    }
    if (filterProgram !== 'ALL') {
      list = list.filter((r) => r.program === filterProgram);
    }
    if (filterKelas !== 'ALL') {
      list = list.filter((r) => r.kelas === Number(filterKelas));
    }
    if (filterMapel !== 'ALL') {
      list = list.filter((r) => r.mataPelajaran === filterMapel);
    }
    if (filterStatus !== 'ALL') {
      list = list.filter((r) => r.statusTerbaik === filterStatus);
    }
    if (sortScore === 'desc') {
      list.sort((a, b) => b.nilaiTerbaik - a.nilaiTerbaik);
    } else if (sortScore === 'asc') {
      list.sort((a, b) => a.nilaiTerbaik - b.nilaiTerbaik);
    }
    return list;
  }, [data, searchQuery, filterProgram, filterKelas, filterMapel, filterStatus, sortScore]);

  const allAvailableSubjects = useMemo(() => {
    const set = new Set<string>();
    for (const p of PROGRAM_LIST) {
      for (const s of getSubjectsForProgram(p)) set.add(s);
    }
    return Array.from(set);
  }, []);

  async function handleSaveStudent(e: FormEvent) {
    e.preventDefault();
    if (!editingStudent) return;
    try {
      await api.saveRoster(token, editingStudent);
      showNotice(`Data peserta ${editingStudent.namaLengkap} berhasil disimpan.`);
      setEditingStudent(null);
      await refreshDashboard();
    } catch (err) {
      showNotice(formatFriendlyError(err, 'Gagal menyimpan peserta.'), true);
    }
  }

  async function handleDeleteStudent(nis: string) {
    try {
      await api.deleteRoster(token, nis);
      showNotice(`Peserta NIS ${nis} dihapus dari daftar peserta.`);
      await refreshDashboard();
    } catch (err) {
      showNotice(formatFriendlyError(err, 'Gagal menghapus peserta.'), true);
    }
  }

  async function handleConfirmCleanup() {
    if (!cleanupMode) return;
    setCleaningData(true);
    try {
      const res = await api.cleanupTestData(token, cleanupMode);
      setCleanupMode(null);
      showNotice(
        `Pembersihan selesai: ${res.deletedRoster} data peserta dan ${res.deletedAttempts} riwayat ujian dihapus dari cloud.`
      );
      await refreshDashboard();
    } catch (err) {
      showNotice(formatFriendlyError(err, 'Gagal membersihkan data uji coba.'), true);
    } finally {
      setCleaningData(false);
    }
  }

  async function handleToggleSpecialRemedial(student: StudentRosterRecord) {
    try {
      await api.saveRoster(token, {
        nis: student.nis,
        namaLengkap: student.namaLengkap,
        ttl: student.ttl,
        program: student.program,
        kelas: student.kelas,
        izinRemedialKhusus: !student.izinRemedialKhusus,
      });
      showNotice(
        `Izin remedial khusus untuk ${student.namaLengkap} ${
          !student.izinRemedialKhusus ? 'diaktifkan' : 'dinonaktifkan'
        }.`
      );
      await refreshDashboard();
    } catch (err) {
      showNotice(formatFriendlyError(err, 'Gagal mengubah izin remedial.'), true);
    }
  }

  function handleLogoFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !configDraft) return;
    if (!/^image\/(png|jpeg|jpg|webp|gif)$/i.test(file.type)) {
      showNotice('Pilih file gambar berformat PNG, JPG, atau WebP.', true);
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showNotice('Ukuran file gambar maksimal 5 MB.', true);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const rawDataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!rawDataUrl) return;
      const img = new Image();
      img.onload = () => {
        const tryCompress = (maxDim: number, useJpeg: boolean, quality: number): string => {
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const width = Math.max(1, Math.round(img.width * scale));
          const height = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return rawDataUrl;
          ctx.drawImage(img, 0, 0, width, height);
          return useJpeg
            ? canvas.toDataURL('image/jpeg', quality)
            : canvas.toDataURL('image/png');
        };

        let compressed = tryCompress(320, false, 0.9);
        if (compressed.length > 320_000) {
          compressed = tryCompress(320, true, 0.85);
        }
        if (compressed.length > 320_000) {
          compressed = tryCompress(220, true, 0.78);
        }
        if (compressed.length > 380_000) {
          showNotice('Gambar terlalu besar setelah dikompresi. Gunakan gambar lain atau URL https://.', true);
          return;
        }
        setConfigDraft((prev) => (prev ? { ...prev, logoUrl: compressed } : prev));
        showNotice('Pratinjau logo diperbarui. Klik "Simpan Pengaturan Ujian" untuk menerapkan.');
      };
      img.onerror = () => {
        showNotice('File gambar tidak dapat dibaca.', true);
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  }

  async function handleSaveConfig(e: FormEvent) {
    e.preventDefault();
    if (!configDraft) return;
    setSavingConfig(true);
    try {
      const res = await api.updateConfig(token, configDraft);
      setConfigDraft(res.config);
      onConfigUpdated(res.config);
      showNotice('Pengaturan ujian dan logo berhasil disimpan permanen ke cloud.');
      await refreshDashboard();
    } catch (err) {
      showNotice(formatFriendlyError(err, 'Gagal menyimpan pengaturan.'), true);
    } finally {
      setSavingConfig(false);
    }
  }

  function renderFilterBar(hideStatusFilter = false) {
    return (
      <div className="bg-white border border-slate-200 rounded-2xl p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="lg:col-span-2 relative">
          <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari nama, NIS, atau mapel..."
            aria-label="Cari peserta atau mapel"
            className="w-full min-h-[40px] rounded-xl border border-slate-300 pl-9 pr-3 text-sm"
          />
        </div>
        <select
          value={filterProgram}
          onChange={(e) => {
            setFilterProgram(e.target.value);
            setFilterKelas('ALL');
          }}
          aria-label="Filter Program"
          className="min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
        >
          <option value="ALL">Semua Program</option>
          {PROGRAM_LIST.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
        <select
          value={filterKelas}
          onChange={(e) => setFilterKelas(e.target.value)}
          aria-label="Filter Kelas"
          className="min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
        >
          <option value="ALL">Semua Kelas</option>
          {[4, 5, 6, 7, 8, 9, 10, 11, 12].map((g) => (
            <option key={g} value={String(g)}>
              Kelas {g}
            </option>
          ))}
        </select>
        <select
          value={filterMapel}
          onChange={(e) => setFilterMapel(e.target.value)}
          aria-label="Filter Mata Pelajaran"
          className="min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
        >
          <option value="ALL">Semua Mapel</option>
          {allAvailableSubjects.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        {!hideStatusFilter ? (
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            aria-label="Filter Status"
            className="min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
          >
            <option value="ALL">Semua Status</option>
            <option value="LULUS">LULUS</option>
            <option value="REMEDIAL">REMEDIAL</option>
          </select>
        ) : (
          <select
            value={sortScore}
            onChange={(e) => setSortScore(e.target.value as 'desc' | 'asc')}
            aria-label="Urutkan Nilai"
            className="min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
          >
            <option value="desc">Nilai Tertinggi</option>
            <option value="asc">Nilai Terendah</option>
          </select>
        )}
      </div>
    );
  }

  function renderRecapTable(rows: RecapRow[], title: string, subtitle: string) {
    return (
      <div className="space-y-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-[#263238]">{title}</h2>
            <p className="text-sm text-slate-600">{subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={sortScore}
              onChange={(e) => setSortScore(e.target.value as 'desc' | 'asc')}
              aria-label="Urutkan skor"
              className="min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-semibold bg-white"
            >
              <option value="desc">Urut: Tertinggi</option>
              <option value="asc">Urut: Terendah</option>
            </select>
            <button
              type="button"
              onClick={() => api.downloadRecapCsv(token, 'best')}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              Unduh Rekap (CSV)
            </button>
          </div>
        </div>

        {renderFilterBar(activeTab === 'lulus' || activeTab === 'remedial')}

        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Nama Lengkap</th>
                  <th className="py-3 px-3">NIS</th>
                  <th className="py-3 px-3">Program / Kelas</th>
                  <th className="py-3 px-3">Mata Pelajaran</th>
                  <th className="py-3 px-3">Nilai Terbaik</th>
                  <th className="py-3 px-3">Percobaan</th>
                  <th className="py-3 px-3">Status</th>
                  <th className="py-3 px-4 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      Tidak ada data nilai yang sesuai dengan filter saat ini.
                    </td>
                  </tr>
                ) : (
                  rows.map((r) => (
                    <tr key={`${r.nis}-${r.program}-${r.kelas}-${r.mataPelajaran}`} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-[#263238]">{r.namaLengkap}</td>
                      <td className="py-3 px-3 font-mono text-xs">{r.nis}</td>
                      <td className="py-3 px-3 text-slate-600">
                        {r.program} · Kls {r.kelas}
                      </td>
                      <td className="py-3 px-3">{r.mataPelajaran}</td>
                      <td className="py-3 px-3 font-mono font-bold text-[#263238]">
                        {formatScoreIndo(r.nilaiTerbaik)}
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600">
                        {r.totalPercobaan}x ({r.jenisUjian})
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                            r.statusTerbaik === 'LULUS'
                              ? 'text-[#146c43]'
                              : 'text-amber-700'
                          }`}
                        >
                          {r.statusTerbaik === 'LULUS' ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : (
                            <AlertCircle className="h-3.5 w-3.5" />
                          )}
                          {r.statusTerbaik}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => setDetailRow(r)}
                          className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-300 hover:bg-slate-50 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          Detail
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F5F7F6] text-[#263238] flex flex-col lg:flex-row">
      {/* Mobile Admin Bar */}
      <header className="lg:hidden bg-white border-b border-slate-200 px-4 h-16 flex items-center justify-between sticky top-0 z-30">
        <div className="flex items-center gap-2.5">
          <BrandLogo size="sm" src={data?.config.logoUrl} />
          <span className="font-display font-bold text-sm text-[#263238]">Admin PKBM Muzakki</span>
        </div>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          aria-label="Toggle Menu Admin"
          className="min-h-[42px] px-3 rounded-xl border border-slate-300 inline-flex items-center gap-1.5 text-xs font-semibold"
        >
          {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          Menu
        </button>
      </header>

      {/* Sidebar */}
      <aside
        className={`${
          mobileMenuOpen ? 'block' : 'hidden'
        } lg:block lg:w-64 shrink-0 bg-white border-r border-slate-200 lg:min-h-screen flex flex-col justify-between`}
      >
        <div className="p-4 space-y-5">
          <div className="hidden lg:flex items-center gap-3 pb-4 border-b border-slate-100">
            <BrandLogo size="sm" src={data?.config.logoUrl} />
            <div className="min-w-0">
              <div className="font-display font-bold text-sm text-[#263238] truncate">
                Admin PKBM Muzakki
              </div>
              <div className="text-xs text-slate-500 truncate">Akun: {username}</div>
            </div>
          </div>

          <nav className="space-y-1" aria-label="Navigasi Admin">
            {MENU_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`w-full min-h-[42px] px-3.5 py-2 rounded-xl flex items-center gap-2.5 text-sm transition-colors text-left ${
                    active
                      ? 'bg-[#E8F5E9] text-[#146c43] font-semibold'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-[#263238]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={onLogout}
              className="w-full min-h-[42px] px-3.5 py-2 rounded-xl flex items-center gap-2.5 text-sm font-semibold text-red-700 hover:bg-red-50 transition-colors"
            >
              <LogOut className="h-4 w-4 shrink-0" />
              Keluar (Logout)
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 space-y-6 max-w-6xl">
        {/* Top Utility Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-[#263238]">
              {MENU_ITEMS.find((m) => m.id === activeTab)?.label}
            </h1>
            <p className="text-xs text-slate-500">
              {data?.config.namaPkbm || 'PKBM Muzakki'} · {data?.config.tahunPelajaran} ·{' '}
              {data?.config.semester}
            </p>
          </div>
          <button
            type="button"
            onClick={refreshDashboard}
            disabled={loading}
            className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-[#263238] inline-flex items-center gap-2 self-start sm:self-auto whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Segarkan Data
          </button>
        </div>

        {notice && (
          <div
            role="status"
            className={`rounded-xl px-4 py-3 text-sm border ${
              notice.isError
                ? 'bg-red-50 border-red-200 text-red-900'
                : 'bg-[#E8F5E9] border-[#198754]/30 text-[#146c43]'
            }`}
          >
            {notice.text}
          </div>
        )}

        {/* TAB 1: DASHBOARD */}
        {activeTab === 'dashboard' && data && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
              {[
                { label: 'Total Peserta', value: data.stats.totalPeserta },
                { label: 'Pengiriman', value: data.stats.totalPengiriman },
                { label: 'Sudah Ujian', value: data.stats.totalSudahUjian },
                { label: 'Belum Ujian', value: data.stats.totalBelumUjian },
                { label: 'Lulus', value: data.stats.totalLulus, highlight: 'green' },
                { label: 'Remedial', value: data.stats.totalRemedial, highlight: 'amber' },
                {
                  label: 'Rata-rata',
                  value: formatScoreIndo(data.stats.rataRataNilai),
                },
              ].map((card) => (
                <div
                  key={card.label}
                  className="bg-white border border-slate-200 rounded-2xl p-4 space-y-1"
                >
                  <div className="text-xs text-slate-500">{card.label}</div>
                  <div
                    className={`font-display text-2xl font-bold tabular-nums ${
                      card.highlight === 'green'
                        ? 'text-[#198754]'
                        : card.highlight === 'amber'
                          ? 'text-amber-700'
                          : 'text-[#263238]'
                    }`}
                  >
                    {card.value}
                  </div>
                </div>
              ))}
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-[#263238]">
                  Pengiriman Nilai Terbaru
                </h2>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveTab('sheets')}
                    className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#E8F5E9] hover:bg-[#198754] text-[#146c43] hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Sinkron Google Sheets
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('rekap')}
                    className="text-xs font-semibold text-[#198754] hover:underline"
                  >
                    Lihat Rekap Lengkap
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                      <th className="py-2.5 px-3">Nama</th>
                      <th className="py-2.5 px-3">Program &amp; Kelas</th>
                      <th className="py-2.5 px-3">Mata Pelajaran</th>
                      <th className="py-2.5 px-3">Nilai</th>
                      <th className="py-2.5 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {data.attempts.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          Belum ada peserta yang mengirimkan jawaban ujian.
                        </td>
                      </tr>
                    ) : (
                      data.attempts.slice(0, 8).map((a) => (
                        <tr key={a.idTransaksi}>
                          <td className="py-2.5 px-3 font-semibold">{a.namaLengkap}</td>
                          <td className="py-2.5 px-3 text-slate-600">
                            {a.program} · Kls {a.kelas}
                          </td>
                          <td className="py-2.5 px-3">{a.mataPelajaran}</td>
                          <td className="py-2.5 px-3 font-mono font-bold">
                            {formatScoreIndo(a.nilai)}
                          </td>
                          <td className="py-2.5 px-3">
                            <span
                              className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                                a.statusKelulusan === 'LULUS'
                                  ? 'text-[#146c43]'
                                  : 'text-amber-700'
                              }`}
                            >
                              {a.statusKelulusan === 'LULUS' ? (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              ) : (
                                <AlertCircle className="h-3.5 w-3.5" />
                              )}
                              {a.statusKelulusan}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: DATA PESERTA */}
        {activeTab === 'peserta' && data && (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-bold text-[#263238]">
                  Daftar Peserta Didik ({data.roster.length})
                </h2>
                <p className="text-sm text-slate-600">
                  Kelola daftar peserta, pantau jumlah mapel selesai, dan atur izin remedial khusus bagi peserta lulus.
                </p>
              </div>
                <div className="flex flex-wrap items-center gap-2">
                  {(data.roster.length > 0 || data.attempts.length > 0) && (
                    <button
                      type="button"
                      onClick={() => setCleanupMode('all-exam-data')}
                      className="min-h-[42px] px-3.5 py-2 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Trash2 className="h-4 w-4" />
                      Kosongkan Data Uji Coba
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setEditingStudent({
                        nis: '',
                        namaLengkap: '',
                        ttl: '',
                        program: 'Paket B',
                        kelas: 8,
                        izinRemedialKhusus: false,
                      })
                    }
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" />
                    Tambah Peserta
                  </button>
                </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">NIS</th>
                      <th className="py-3 px-3">Nama Lengkap</th>
                      <th className="py-3 px-3">Program / Kelas</th>
                      <th className="py-3 px-3">Progres Mapel</th>
                      <th className="py-3 px-3">Rata-rata</th>
                      <th className="py-3 px-3">Izin Remedial Khusus</th>
                      <th className="py-3 px-4 text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {data.roster.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-500">
                          Belum ada data peserta didik. Peserta otomatis tercatat saat mengirimkan ujian atau dapat ditambahkan lewat tombol Tambah Peserta.
                        </td>
                      </tr>
                    ) : (
                      data.roster.map((s) => (
                      <tr key={s.nis} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono text-xs font-semibold">{s.nis}</td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-[#263238]">{s.namaLengkap}</div>
                          <div className="text-xs text-slate-500">{s.ttl}</div>
                        </td>
                        <td className="py-3 px-3 text-slate-600">
                          {s.program} · Kls {s.kelas}
                        </td>
                        <td className="py-3 px-3">
                          {s.jumlahMapelDikerjakan}/{s.totalMapelKelas} mapel
                        </td>
                        <td className="py-3 px-3 font-mono font-semibold">
                          {s.rataRataTerbaik !== null ? formatScoreIndo(s.rataRataTerbaik) : '—'}
                        </td>
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            onClick={() => handleToggleSpecialRemedial(s)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                              s.izinRemedialKhusus
                                ? 'bg-[#E8F5E9] border-[#198754]/40 text-[#146c43]'
                                : 'bg-white border-slate-300 text-slate-600'
                            }`}
                          >
                            {s.izinRemedialKhusus ? 'Diizinkan' : 'Tidak'}
                          </button>
                        </td>
                        <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              setEditingStudent({
                                nis: s.nis,
                                namaLengkap: s.namaLengkap,
                                ttl: s.ttl,
                                program: s.program,
                                kelas: s.kelas,
                                izinRemedialKhusus: s.izinRemedialKhusus,
                              })
                            }
                            className="px-2.5 py-1 rounded-lg border border-slate-300 text-xs font-semibold hover:bg-slate-50"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteStudent(s.nis)}
                            className="px-2.5 py-1 rounded-lg border border-red-200 text-xs font-semibold text-red-700 hover:bg-red-50 inline-flex items-center gap-1"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Hapus
                          </button>
                        </td>
                      </tr>
                    ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: REKAP NILAI */}
        {activeTab === 'rekap' &&
          data &&
          renderRecapTable(
            filteredRecap,
            'Rekap Nilai Terbaik Peserta',
            'Mengambil nilai tertinggi dari seluruh percobaan (Utama & Remedial) pada setiap mata pelajaran.'
          )}

        {/* TAB 4: HASIL UJIAN (LOG SEMUA PERCOBAAN) */}
        {activeTab === 'hasil' && data && (
          <div className="space-y-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-bold text-[#263238]">
                  Riwayat Semua Pengiriman Jawaban ({data.attempts.length})
                </h2>
                <p className="text-sm text-slate-600">
                  Seluruh percobaan utama maupun remedial tercatat lengkap di DATABASE_NILAI.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {data.attempts.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCleanupMode('all-exam-data')}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Trash2 className="h-4 w-4" />
                    Reset Riwayat Nilai
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => api.downloadRecapCsv(token, 'all')}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="h-4 w-4" />
                  Unduh Semua Log (CSV)
                </button>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                      <th className="py-3 px-4">ID Transaksi</th>
                      <th className="py-3 px-3">Peserta</th>
                      <th className="py-3 px-3">Kelas &amp; Mapel</th>
                      <th className="py-3 px-3">Jenis / Ke-</th>
                      <th className="py-3 px-3">B / S / K</th>
                      <th className="py-3 px-3">Nilai</th>
                      <th className="py-3 px-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {data.attempts.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-500">
                          Belum ada riwayat pengiriman ujian.
                        </td>
                      </tr>
                    ) : (
                      data.attempts.map((a) => (
                        <tr key={a.idTransaksi}>
                          <td className="py-3 px-4 font-mono text-xs">{a.idTransaksi}</td>
                          <td className="py-3 px-3">
                            <div className="font-semibold">{a.namaLengkap}</div>
                            <div className="text-xs text-slate-500 font-mono">{a.nis}</div>
                          </td>
                          <td className="py-3 px-3">
                            {a.program} Kls {a.kelas} · {a.mataPelajaran}
                          </td>
                          <td className="py-3 px-3 text-xs">
                            {a.jenisUjian} Ke-{a.percobaanKe}
                          </td>
                          <td className="py-3 px-3 font-mono text-xs">
                            {a.jumlahBenar} / {a.jumlahSalah} / {a.jumlahKosong}
                          </td>
                          <td className="py-3 px-3 font-mono font-bold">
                            {formatScoreIndo(a.nilai)}
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
                                a.statusKelulusan === 'LULUS'
                                  ? 'text-[#146c43]'
                                  : 'text-amber-700'
                              }`}
                            >
                              {a.statusKelulusan === 'LULUS' ? (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              ) : (
                                <AlertCircle className="h-3.5 w-3.5" />
                              )}
                              {a.statusKelulusan}
                            </span>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: PESERTA LULUS */}
        {activeTab === 'lulus' &&
          data &&
          renderRecapTable(
            filteredRecap.filter((r) => r.statusTerbaik === 'LULUS'),
            'Daftar Peserta Lulus',
            `Menampilkan hasil ujian yang memenuhi batas kelulusan minimal ${data.config.batasKelulusan}.`
          )}

        {/* TAB 6: PESERTA REMEDIAL */}
        {activeTab === 'remedial' &&
          data &&
          renderRecapTable(
            filteredRecap.filter((r) => r.statusTerbaik === 'REMEDIAL'),
            'Daftar Peserta Remedial',
            `Menampilkan peserta dengan nilai terbaik di bawah batas kelulusan ${data.config.batasKelulusan}.`
          )}

        {/* TAB 7: BELUM UJIAN */}
        {activeTab === 'belum' && data && (
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div>
              <h2 className="font-display text-lg font-bold text-[#263238]">
                Peserta Belum Menyelesaikan Seluruh Mata Pelajaran
              </h2>
              <p className="text-sm text-slate-600">
                Memantau peserta terdaftar di DATA_PESERTA yang belum mengerjakan sama sekali atau belum lengkap seluruh mapel kelasnya.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">NIS</th>
                    <th className="py-3 px-3">Nama Lengkap</th>
                    <th className="py-3 px-3">Program / Kelas</th>
                    <th className="py-3 px-3">Dikerjakan</th>
                    <th className="py-3 px-3">Keterangan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {data.roster.filter((r) => !r.selesaiSemuaMapel).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        {data.roster.length === 0
                          ? 'Belum ada data peserta terdaftar.'
                          : 'Seluruh peserta terdaftar sudah menyelesaikan semua mata pelajaran.'}
                      </td>
                    </tr>
                  ) : (
                    data.roster
                      .filter((r) => !r.selesaiSemuaMapel)
                      .map((r) => (
                        <tr key={r.nis}>
                          <td className="py-3 px-4 font-mono text-xs font-semibold">{r.nis}</td>
                          <td className="py-3 px-3 font-semibold">{r.namaLengkap}</td>
                          <td className="py-3 px-3">
                            {r.program} · Kelas {r.kelas}
                          </td>
                          <td className="py-3 px-3">
                            {r.jumlahMapelDikerjakan} / {r.totalMapelKelas} mapel
                          </td>
                          <td className="py-3 px-3">
                            <span className="text-xs font-medium text-slate-600">
                              {r.jumlahMapelDikerjakan === 0
                                ? 'Belum Ujian Sama Sekali'
                                : 'Belum Lengkap Semua Mapel'}
                            </span>
                          </td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB 8: BANK SOAL */}
        {activeTab === 'bank-soal' && (
          <AdminQuestionBankTab token={token} onNotice={showNotice} />
        )}

        {/* TAB 9: PENGATURAN UJIAN */}
        {activeTab === 'pengaturan' && configDraft && (
          <form
            onSubmit={handleSaveConfig}
            className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5 max-w-2xl"
          >
            <h2 className="font-display text-lg font-bold text-[#263238]">
              Pengaturan Ujian, Kelulusan &amp; Logo Lembaga
            </h2>

            {/* Logo Upload & URL Section */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
              <div className="text-xs font-semibold text-slate-700">Logo Lembaga (PKBM)</div>
              <div className="flex flex-col sm:flex-row sm:items-center gap-4">
                <BrandLogo size="lg" src={configDraft.logoUrl} />
                <div className="flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="min-h-[38px] px-3.5 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-xs font-semibold text-[#263238] inline-flex items-center gap-1.5 cursor-pointer">
                      <Upload className="h-3.5 w-3.5 text-[#198754]" />
                      Unggah Gambar Logo
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        onChange={handleLogoFileChange}
                        className="sr-only"
                      />
                    </label>
                    {configDraft.logoUrl ? (
                      <button
                        type="button"
                        onClick={() => setConfigDraft({ ...configDraft, logoUrl: '' })}
                        className="min-h-[38px] px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-xs font-semibold text-slate-600 inline-flex items-center gap-1.5"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reset ke Default
                      </button>
                    ) : null}
                  </div>
                  <input
                    type="text"
                    value={configDraft.logoUrl?.startsWith('data:') ? '' : configDraft.logoUrl || ''}
                    onChange={(e) =>
                      setConfigDraft({ ...configDraft, logoUrl: e.target.value })
                    }
                    placeholder="Atau tempel tautan URL logo (https://...) — kosongkan untuk logo bawaan"
                    className="w-full min-h-[38px] rounded-xl border border-slate-300 bg-white px-3 text-xs"
                  />
                  <p className="text-[11px] text-slate-500">
                    Format didukung: PNG, JPG, WebP. Setelah memilih file atau mengisi URL, klik{' '}
                    <strong>Simpan Pengaturan Ujian</strong> di bawah.
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Nama Lembaga PKBM
                </label>
                <input
                  type="text"
                  value={configDraft.namaPkbm}
                  onChange={(e) =>
                    setConfigDraft({ ...configDraft, namaPkbm: e.target.value })
                  }
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Tahun Pelajaran
                </label>
                <input
                  type="text"
                  value={configDraft.tahunPelajaran}
                  onChange={(e) =>
                    setConfigDraft({ ...configDraft, tahunPelajaran: e.target.value })
                  }
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Semester
                </label>
                <input
                  type="text"
                  value={configDraft.semester}
                  onChange={(e) =>
                    setConfigDraft({ ...configDraft, semester: e.target.value })
                  }
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Batas Kelulusan (KKM)
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={configDraft.batasKelulusan}
                  onChange={(e) =>
                    setConfigDraft({
                      ...configDraft,
                      batasKelulusan: Number(e.target.value),
                    })
                  }
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 tabular-nums"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Durasi Ujian (Menit)
                </label>
                <input
                  type="number"
                  min={5}
                  max={300}
                  value={configDraft.durasiUjianMenit}
                  onChange={(e) =>
                    setConfigDraft({
                      ...configDraft,
                      durasiUjianMenit: Number(e.target.value),
                    })
                  }
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 tabular-nums"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Status Ujian
                </label>
                <select
                  value={configDraft.statusUjian}
                  onChange={(e) =>
                    setConfigDraft({
                      ...configDraft,
                      statusUjian: e.target.value as 'Aktif' | 'Nonaktif',
                    })
                  }
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 bg-white"
                >
                  <option value="Aktif">Aktif</option>
                  <option value="Nonaktif">Nonaktif</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Pengaturan Remedial
              </label>
              <select
                value={configDraft.pengaturanRemedial}
                onChange={(e) =>
                  setConfigDraft({
                    ...configDraft,
                    pengaturanRemedial: e.target.value as AppConfig['pengaturanRemedial'],
                  })
                }
                className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
              >
                <option value="Otomatis Jika Di Bawah Batas">
                  Otomatis Jika Di Bawah Batas
                </option>
                <option value="Terbuka Dengan Izin">Terbuka Dengan Izin Admin</option>
                <option value="Tutup">Tutup Sementara</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Informasi Aplikasi (Tampil di Beranda Siswa)
              </label>
              <textarea
                rows={3}
                value={configDraft.informasiAplikasi}
                onChange={(e) =>
                  setConfigDraft({ ...configDraft, informasiAplikasi: e.target.value })
                }
                className="w-full rounded-xl border border-slate-300 p-3 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={savingConfig}
              className="min-h-[44px] px-6 py-2 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-sm font-semibold disabled:opacity-60"
            >
              {savingConfig ? 'Menyimpan...' : 'Simpan Pengaturan Ujian'}
            </button>
          </form>
        )}

        {/* TAB 10: SINKRON GOOGLE SHEETS */}
        {activeTab === 'sheets' && data && (
          <AdminSheetsSyncTab dashboard={data} onNotice={showNotice} />
        )}

        {/* TAB 11: AKUN ADMIN GOOGLE */}
        {activeTab === 'akun-admin' && (
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4 max-w-lg">
            <h2 className="font-display text-lg font-bold text-[#263238]">
              Akun Google Admin &amp; Penyimpanan Cloud
            </h2>
            <div className="rounded-xl bg-[#E8F5E9] border border-[#198754]/30 p-4 space-y-1.5 text-sm">
              <div className="font-semibold text-[#146c43]">Terhubung ke Database Cloud Firebase</div>
              <p className="text-xs text-[#146c43]/90">
                Seluruh nilai peserta dari berbagai HP, data peserta didik, bank soal, dan logo lembaga kini tersimpan permanen secara online meskipun aplikasi ditutup.
              </p>
            </div>
            <div className="space-y-2 text-sm border-t border-slate-100 pt-3">
              <div>
                <span className="text-xs text-slate-500 block">Nama Tampilan</span>
                <span className="font-semibold text-[#263238]">{username}</span>
              </div>
              {adminEmail && (
                <div>
                  <span className="text-xs text-slate-500 block">Email Google Terverifikasi</span>
                  <span className="font-mono text-xs font-semibold text-[#263238]">{adminEmail}</span>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[42px] px-4 py-2 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold inline-flex items-center gap-2"
            >
              <LogOut className="h-4 w-4" />
              Keluar dari Akun Admin
            </button>
          </div>
        )}

        {/* TAB 12: APPS SCRIPT EXPORT */}
        {activeTab === 'gas' && <AdminGasExportTab />}
      </main>

      {/* Answer Detail & Remedial History Modal */}
      {detailRow && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h3 className="font-display text-lg font-bold text-[#263238]">
                  Detail Jawaban &amp; Riwayat Percobaan
                </h3>
                <p className="text-xs text-slate-600">
                  {detailRow.namaLengkap} ({detailRow.nis}) · {detailRow.program} Kelas{' '}
                  {detailRow.kelas} · {detailRow.mataPelajaran}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailRow(null)}
                aria-label="Tutup detail"
                className="p-2 rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-600">
                Riwayat Percobaan ({detailRow.riwayatPercobaan.length} kali):
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {detailRow.riwayatPercobaan.map((att) => (
                  <div
                    key={att.idTransaksi}
                    className="rounded-xl border border-slate-200 p-3 flex items-center justify-between"
                  >
                    <div>
                      <div className="font-semibold">
                        {att.jenisUjian} Ke-{att.percobaanKe}
                      </div>
                      <div className="text-slate-500">
                        Benar {att.jumlahBenar}/15
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="font-mono font-bold text-sm">
                        {formatScoreIndo(att.nilai)}
                      </div>
                      <div className="text-[11px] font-semibold">
                        {att.statusKelulusan}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-slate-500">
                    <th className="py-2 px-2">No</th>
                    <th className="py-2 px-2">Jawaban</th>
                    <th className="py-2 px-2">Kunci</th>
                    <th className="py-2 px-2">Hasil</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {Array.from({ length: 15 }, (_, idx) => idx + 1).map((num) => {
                    const ans = detailRow.jawabanSiswa[String(num)] || '';
                    const key = detailRow.kunciJawaban[String(num)] || '';
                    const status = !ans ? 'Kosong' : ans === key ? 'Benar' : 'Salah';
                    return (
                      <tr key={num}>
                        <td className="py-1.5 px-2 font-mono">{num}</td>
                        <td className="py-1.5 px-2 font-mono">{ans || '—'}</td>
                        <td className="py-1.5 px-2 font-mono text-[#198754]">{key}</td>
                        <td className="py-1.5 px-2 font-semibold">{status}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Add/Edit Student Roster Modal */}
      {editingStudent && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSaveStudent}
            className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4"
          >
            <h3 className="font-display text-lg font-bold text-[#263238]">
              Data Peserta Didik
            </h3>
            <div>
              <label className="block text-xs font-semibold mb-1">NIS / Nomor Ujian</label>
              <input
                type="text"
                value={editingStudent.nis}
                onChange={(e) => setEditingStudent({ ...editingStudent, nis: e.target.value })}
                required
                className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Nama Lengkap</label>
              <input
                type="text"
                value={editingStudent.namaLengkap}
                onChange={(e) =>
                  setEditingStudent({ ...editingStudent, namaLengkap: e.target.value })
                }
                required
                className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Tempat, Tanggal Lahir</label>
              <input
                type="text"
                value={editingStudent.ttl}
                onChange={(e) => setEditingStudent({ ...editingStudent, ttl: e.target.value })}
                required
                className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Program</label>
                <select
                  value={editingStudent.program}
                  onChange={(e) => {
                    const p = e.target.value as ProgramId;
                    setEditingStudent({
                      ...editingStudent,
                      program: p,
                      kelas: getGradesForProgram(p)[0],
                    });
                  }}
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                >
                  {PROGRAM_LIST.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Kelas</label>
                <select
                  value={editingStudent.kelas}
                  onChange={(e) =>
                    setEditingStudent({ ...editingStudent, kelas: Number(e.target.value) })
                  }
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                >
                  {getGradesForProgram(editingStudent.program).map((g) => (
                    <option key={g} value={g}>
                      Kelas {g}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setEditingStudent(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
              >
                Batal
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-5 py-2 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-sm font-semibold"
              >
                Simpan Peserta
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Cleanup Confirmation Modal */}
      {cleanupMode && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <h3 className="font-display text-lg font-bold text-[#263238]">
              Kosongkan Data Peserta &amp; Riwayat Uji Coba?
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Tindakan ini akan menghapus seluruh data peserta dan riwayat pengiriman nilai yang tersimpan saat ini agar database siap bersih untuk ujian resmi. Bank soal, logo, dan pengaturan ujian tidak akan terhapus.
            </p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={cleaningData}
                onClick={() => setCleanupMode(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={cleaningData}
                onClick={handleConfirmCleanup}
                className="min-h-[40px] px-5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold disabled:opacity-60"
              >
                {cleaningData ? 'Menghapus...' : 'Ya, Kosongkan Sekarang'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
