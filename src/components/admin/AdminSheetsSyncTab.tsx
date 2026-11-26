import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  Link2,
  PlusCircle,
  RefreshCw,
  Unlink,
} from 'lucide-react';
import {
  authorizeGoogleSheetsToken,
  getSheetsAccessToken,
  subscribeSheetsAccessToken,
} from '../../firebase';
import {
  api,
  formatFriendlyError,
  type AdminDashboardPayload,
  type SheetIntegrationSettings,
} from '../../utils/api';
import {
  TARGET_SHEET_TABS,
  createPkbmSpreadsheet,
  extractSpreadsheetId,
  fetchSpreadsheetInfo,
  syncDashboardToGoogleSheet,
} from '../../utils/googleSheetsSync';

interface AdminSheetsSyncTabProps {
  dashboard: AdminDashboardPayload;
  onNotice: (text: string, isError?: boolean) => void;
}

export function AdminSheetsSyncTab({
  dashboard,
  onNotice,
}: AdminSheetsSyncTabProps) {
  const [accessToken, setAccessToken] = useState<string | null>(() => getSheetsAccessToken());
  const [authorizing, setAuthorizing] = useState(false);

  const [linked, setLinked] = useState<SheetIntegrationSettings | null>(null);
  const [loadingLink, setLoadingLink] = useState(true);

  const [newSheetTitle, setNewSheetTitle] = useState(
    `Nilai Ulangan ${dashboard.config.namaPkbm || 'PKBM Muzakki'} (${dashboard.config.tahunPelajaran || '2025/2026'})`
  );
  const [existingUrlInput, setExistingUrlInput] = useState('');

  const [creating, setCreating] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);

  const [confirmAction, setConfirmAction] = useState<'sync' | 'disconnect' | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeSheetsAccessToken((token) => {
      setAccessToken(token);
    });
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingLink(true);
    api
      .getSheetIntegration()
      .then((res) => {
        if (active) setLinked(res);
      })
      .catch(() => {
        // Non-fatal if not configured yet
      })
      .finally(() => {
        if (active) setLoadingLink(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function ensureTokenInteractive(): Promise<string | null> {
    const existing = getSheetsAccessToken();
    if (existing) return existing;
    setAuthorizing(true);
    try {
      const fresh = await authorizeGoogleSheetsToken();
      setAccessToken(fresh);
      return fresh;
    } catch (err) {
      onNotice(formatFriendlyError(err, 'Gagal menghubungkan izin Google Sheets.'), true);
      return null;
    } finally {
      setAuthorizing(false);
    }
  }

  async function handleAuthorizeClick() {
    const tok = await ensureTokenInteractive();
    if (tok) {
      onNotice('Akses Google Sheets aktif untuk sesi ini.');
    }
  }

  async function handleCreateSpreadsheet(e: FormEvent) {
    e.preventDefault();
    const title = newSheetTitle.trim() || 'Nilai Ulangan Semester PKBM Muzakki';
    const tok = await ensureTokenInteractive();
    if (!tok) return;

    setCreating(true);
    try {
      const created = await createPkbmSpreadsheet(tok, title);
      const saved = await api.saveSheetIntegration({
        spreadsheetId: created.spreadsheetId,
        spreadsheetTitle: created.spreadsheetTitle,
        spreadsheetUrl: created.spreadsheetUrl,
        lastSyncedAt: '',
      });
      setLinked(saved);
      onNotice(`Spreadsheet baru "${saved.spreadsheetTitle}" berhasil dibuat dan dihubungkan.`);
    } catch (err) {
      onNotice(formatFriendlyError(err, 'Gagal membuat Google Spreadsheet baru.'), true);
    } finally {
      setCreating(false);
    }
  }

  async function handleConnectExisting(e: FormEvent) {
    e.preventDefault();
    let spreadsheetId = '';
    try {
      spreadsheetId = extractSpreadsheetId(existingUrlInput);
    } catch (err) {
      onNotice(formatFriendlyError(err, 'Link Spreadsheet tidak valid.'), true);
      return;
    }

    const tok = await ensureTokenInteractive();
    if (!tok) return;

    setConnecting(true);
    try {
      const meta = await fetchSpreadsheetInfo(tok, spreadsheetId);
      const saved = await api.saveSheetIntegration({
        spreadsheetId: meta.spreadsheetId,
        spreadsheetTitle: meta.spreadsheetTitle,
        spreadsheetUrl: meta.spreadsheetUrl,
        lastSyncedAt: '',
      });
      setLinked(saved);
      setExistingUrlInput('');
      onNotice(`Spreadsheet "${saved.spreadsheetTitle}" berhasil terhubung.`);
    } catch (err) {
      onNotice(formatFriendlyError(err, 'Gagal menghubungkan ke Spreadsheet tersebut.'), true);
    } finally {
      setConnecting(false);
    }
  }

  async function executeConfirmedSync() {
    if (!linked) return;
    setConfirmAction(null);
    const tok = await ensureTokenInteractive();
    if (!tok) return;

    setSyncing(true);
    try {
      const result = await syncDashboardToGoogleSheet(tok, linked.spreadsheetId, dashboard);
      const saved = await api.saveSheetIntegration({
        spreadsheetId: result.spreadsheetId,
        spreadsheetTitle: result.spreadsheetTitle,
        spreadsheetUrl: result.spreadsheetUrl,
        lastSyncedAt: result.syncedAt,
      });
      setLinked(saved);
      onNotice(
        `Berhasil menyinkronkan ${result.counts.recapRows} rekap nilai, ${result.counts.attempts} riwayat pengiriman, dan ${result.counts.roster} peserta ke "${result.spreadsheetTitle}".`
      );
    } catch (err) {
      const msg = formatFriendlyError(err, 'Gagal menyinkronkan data ke Google Sheets.');
      if (msg.toLowerCase().includes('kedaluwarsa')) {
        setAccessToken(null);
      }
      onNotice(msg, true);
    } finally {
      setSyncing(false);
    }
  }

  async function executeConfirmedDisconnect() {
    setConfirmAction(null);
    try {
      await api.clearSheetIntegration();
      setLinked(null);
      onNotice('Tautan Google Spreadsheet telah dilepas dari aplikasi.');
    } catch (err) {
      onNotice(formatFriendlyError(err, 'Gagal melepas tautan Spreadsheet.'), true);
    }
  }

  const formattedLastSync = linked?.lastSyncedAt
    ? new Date(linked.lastSyncedAt).toLocaleString('id-ID', {
        dateStyle: 'medium',
        timeStyle: 'short',
      })
    : 'Belum pernah disinkronkan';

  return (
    <div className="space-y-5 max-w-4xl">
      {/* Intro & Session Google Auth Banner */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="h-10 w-10 rounded-xl bg-[#E8F5E9] text-[#198754] flex items-center justify-center shrink-0">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-bold text-[#263238]">
                Sinkronisasi Langsung ke Google Sheets
              </h2>
              <p className="text-sm text-slate-600">
                Hubungkan atau buat file Google Spreadsheet langsung dari sini tanpa perlu menyalin kode Apps Script manual.
              </p>
            </div>
          </div>
        </div>

        {!accessToken ? (
          <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="text-xs sm:text-sm text-amber-900 space-y-1">
              <div className="font-semibold">Hubungkan Izin Google Sheets untuk Sesi Ini</div>
              <p className="text-amber-800/90">
                Masuk kembali dengan akun Google Admin untuk mengizinkan aplikasi membaca dan menulis ke Google Spreadsheet Anda.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAuthorizeClick}
              disabled={authorizing}
              className="gsi-material-button inline-flex items-center gap-3 min-h-[42px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[#1f1f1f] text-sm font-medium shadow-2xs transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <span className="h-5 w-5 shrink-0 inline-block">
                <svg
                  version="1.1"
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 48 48"
                  style={{ display: 'block', width: '100%', height: '100%' }}
                >
                  <path
                    fill="#EA4335"
                    d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                  />
                  <path
                    fill="#4285F4"
                    d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                  />
                  <path
                    fill="#34A853"
                    d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                  />
                  <path fill="none" d="M0 0h48v48H0z" />
                </svg>
              </span>
              <span>{authorizing ? 'Menghubungkan...' : 'Sign in with Google'}</span>
            </button>
          </div>
        ) : (
          <div className="rounded-xl bg-[#E8F5E9] border border-[#198754]/30 px-4 py-3 flex items-center gap-2.5 text-xs sm:text-sm text-[#146c43]">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              Izin Google Sheets aktif. Anda siap membuat spreadsheet baru atau menyinkronkan data sekarang.
            </span>
          </div>
        )}
      </div>

      {/* Connected Spreadsheet Status Card OR Setup Cards */}
      {loadingLink ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 text-sm text-slate-500">
          Memeriksa konfigurasi Google Spreadsheet tersimpan...
        </div>
      ) : linked ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-100">
            <div className="space-y-1">
              <div className="text-xs font-semibold text-[#198754]">
                Spreadsheet Terhubung Permanen
              </div>
              <h3 className="font-display text-lg font-bold text-[#263238]">
                {linked.spreadsheetTitle}
              </h3>
              <p className="text-xs font-mono text-slate-500 break-all">
                ID: {linked.spreadsheetId}
              </p>
              <p className="text-xs text-slate-600">
                Sinkronisasi terakhir: <strong>{formattedLastSync}</strong>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <a
                href={linked.spreadsheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-[#263238] inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Buka Spreadsheet
              </a>
              <button
                type="button"
                onClick={() => setConfirmAction('disconnect')}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-red-200 bg-white hover:bg-red-50 text-xs font-semibold text-red-700 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Unlink className="h-3.5 w-3.5" />
                Ganti / Putus
              </button>
            </div>
          </div>

          {/* Data snapshot preview */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-slate-500">Tab REKAP_NILAI</div>
              <div className="font-display text-lg font-bold text-[#263238] tabular-nums">
                {dashboard.recapRows.length} baris
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-slate-500">Tab DATABASE_NILAI</div>
              <div className="font-display text-lg font-bold text-[#263238] tabular-nums">
                {dashboard.attempts.length} log
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-slate-500">Tab DATA_PESERTA</div>
              <div className="font-display text-lg font-bold text-[#263238] tabular-nums">
                {dashboard.roster.length} peserta
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
              <div className="text-slate-500">Tab RINGKASAN</div>
              <div className="font-display text-lg font-bold text-[#263238]">
                Statistik PKBM
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <p className="text-xs text-slate-500">
              Seluruh nilai peserta dari HP mana pun sudah tersimpan otomatis di cloud. Klik tombol di kanan kapan pun untuk mengirim data terbaru ke Google Spreadsheet.
            </p>
            <button
              type="button"
              onClick={() => setConfirmAction('sync')}
              disabled={syncing}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Menyinkronkan...' : 'Sinkronkan Nilai Sekarang'}
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Option A: Auto-create Spreadsheet */}
          <form
            onSubmit={handleCreateSpreadsheet}
            className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 flex flex-col justify-between"
          >
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#198754]">
                <PlusCircle className="h-4 w-4" />
                Cara Termudah (Disarankan)
              </div>
              <h3 className="font-display text-base font-bold text-[#263238]">
                Buat Google Spreadsheet Baru Otomatis
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Aplikasi akan otomatis membuat file spreadsheet baru di Google Drive Anda lengkap dengan 4 tab siap pakai: <code className="font-mono">REKAP_NILAI</code>, <code className="font-mono">DATABASE_NILAI</code>, <code className="font-mono">DATA_PESERTA</code>, dan <code className="font-mono">RINGKASAN</code>.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Judul Spreadsheet Baru
                </label>
                <input
                  type="text"
                  value={newSheetTitle}
                  onChange={(e) => setNewSheetTitle(e.target.value)}
                  required
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-sm"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={creating}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <PlusCircle className="h-4 w-4" />
              {creating ? 'Membuat Spreadsheet...' : 'Buat & Hubungkan Spreadsheet Baru'}
            </button>
          </form>

          {/* Option B: Link Existing Spreadsheet */}
          <form
            onSubmit={handleConnectExisting}
            className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 flex flex-col justify-between"
          >
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600">
                <Link2 className="h-4 w-4" />
                Sudah Punya File Spreadsheet?
              </div>
              <h3 className="font-display text-base font-bold text-[#263238]">
                Hubungkan Google Spreadsheet yang Sudah Ada
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Tempel link Google Spreadsheet milik Anda. Tab lain yang sudah ada di file tersebut tidak akan dihapus; aplikasi hanya mengelola 4 tab nilai PKBM Muzakki.
              </p>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  URL atau ID Google Spreadsheet
                </label>
                <input
                  type="text"
                  value={existingUrlInput}
                  onChange={(e) => setExistingUrlInput(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  required
                  className="w-full min-h-[40px] rounded-xl border border-slate-300 px-3 text-xs font-mono"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={connecting}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-[#263238] text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <Link2 className="h-4 w-4 text-[#198754]" />
              {connecting ? 'Menghubungkan...' : 'Hubungkan Spreadsheet Ini'}
            </button>
          </form>
        </div>
      )}

      {/* Mandatory Confirmation Modal before Syncing/Overwriting or Disconnecting */}
      {confirmAction === 'sync' && linked && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-sync-title"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="h-6 w-6 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 id="confirm-sync-title" className="font-display text-lg font-bold text-[#263238]">
                  Konfirmasi Pembaruan Google Sheets
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Tindakan ini akan memperbarui dan menimpa isi 4 tab (<code className="font-mono text-xs">{TARGET_SHEET_TABS.join(', ')}</code>) di spreadsheet{' '}
                  <strong>{linked.spreadsheetTitle}</strong> dengan data terbaru:
                </p>
              </div>
            </div>
            <ul className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs text-slate-700 space-y-1">
              <li>
                • Rekap Nilai Terbaik: <strong>{dashboard.recapRows.length} baris</strong>
              </li>
              <li>
                • Riwayat Pengiriman Ujian: <strong>{dashboard.attempts.length} baris</strong>
              </li>
              <li>
                • Data Peserta Didik: <strong>{dashboard.roster.length} peserta</strong>
              </li>
            </ul>
            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold text-[#263238] hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={executeConfirmedSync}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-sm font-semibold"
              >
                Ya, Sinkronkan ke Google Sheets
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmAction === 'disconnect' && linked && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-disconnect-title"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-start gap-3">
              <Unlink className="h-6 w-6 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <h3 id="confirm-disconnect-title" className="font-display text-lg font-bold text-[#263238]">
                  Putus Tautan Google Spreadsheet?
                </h3>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Tautan ke <strong>{linked.spreadsheetTitle}</strong> akan dilepas dari pengaturan aplikasi. File Google Spreadsheet Anda di Google Drive tidak akan terhapus.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold text-[#263238] hover:bg-slate-50"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={executeConfirmedDisconnect}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold"
              >
                Ya, Putus Tautan
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
