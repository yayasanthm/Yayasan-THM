import { useState } from 'react';
import { Check, Copy, Download, FileCode2 } from 'lucide-react';
import { GAS_FILES } from '../../data/gasBundle';

export function buildCombinedBackendGs(): string {
  return GAS_FILES.filter((f) => f.filename.endsWith('.gs'))
    .map((f) => `// ============================================================\n// FILE: ${f.filename}\n// ============================================================\n${f.code.trim()}`)
    .join('\n\n');
}

export function AdminGasExportTab() {
  const [selectedFile, setSelectedFile] = useState(GAS_FILES[0].filename);
  const [copied, setCopied] = useState(false);
  const [copiedAllGs, setCopiedAllGs] = useState(false);

  const active = GAS_FILES.find((f) => f.filename === selectedFile) ?? GAS_FILES[0];

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(active.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored if blocked
    }
  }

  async function handleCopyCombinedBackend() {
    try {
      await navigator.clipboard.writeText(buildCombinedBackendGs());
      setCopiedAllGs(true);
      window.setTimeout(() => setCopiedAllGs(false), 2200);
    } catch {
      // Clipboard fallback ignored if blocked
    }
  }

  function handleDownloadFile() {
    const blob = new Blob([active.code], { type: 'text/plain;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = active.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold text-[#263238]">
            Paket Kode Google Apps Script (.gs &amp; .html) + Panduan Instalasi
          </h2>
          <button
            type="button"
            onClick={handleCopyCombinedBackend}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
          >
            {copiedAllGs ? (
              <>
                <Check className="h-4 w-4" />
                Semua .gs Tersalin (Tempel ke Kode.gs)
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                Salin Semua Backend (1 File Kode.gs)
              </>
            )}
          </button>
        </div>
        <p className="text-sm text-slate-600">
          <strong>Cara tercepat agar langsung konek ke Sheet:</strong> Buka Google Spreadsheet Anda &rarr; klik{' '}
          <strong>Ekstensi &gt; Apps Script</strong> &rarr; klik tombol hijau{' '}
          <strong>Salin Semua Backend (1 File Kode.gs)</strong> di atas lalu tempel menggantikan isi <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">Kode.gs</code>, tekan{' '}
          <strong>Ctrl+S</strong>, pilih fungsi <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">setupSemua</code> lalu klik <strong>Jalankan</strong>. Setelah itu salin 7 file <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded">.html</code> di bawah.
        </p>
        <p className="text-xs text-[#146c43] bg-[#E8F5E9] border border-[#198754]/20 rounded-xl px-3.5 py-2.5">
          <strong>Info Penamaan Apps Script:</strong> Di Google Apps Script, file <code className="font-mono">.gs</code> dan <code className="font-mono">.html</code> tidak boleh memakai nama dasar yang sama. Oleh karena itu seluruh file tampilan HTML menggunakan nama unik (<code className="font-mono">ExamView.html</code>, <code className="font-mono">AdminView.html</code>, <code className="font-mono">StudentView.html</code>, <code className="font-mono">ResultView.html</code>) agar bisa langsung disimpan tanpa bentrok dengan <code className="font-mono">Exam.gs</code> dan <code className="font-mono">Admin.gs</code>.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* File List */}
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-3 space-y-1 max-h-[540px] overflow-y-auto">
          {GAS_FILES.map((file) => {
            const isSel = file.filename === active.filename;
            return (
              <button
                key={file.filename}
                type="button"
                onClick={() => setSelectedFile(file.filename)}
                className={`w-full text-left px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-2 text-sm transition-colors ${
                  isSel
                    ? 'bg-[#E8F5E9] text-[#146c43] font-semibold'
                    : 'hover:bg-slate-50 text-[#263238]'
                }`}
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <FileCode2 className="h-4 w-4 shrink-0 text-[#198754]" />
                  <span className="truncate font-mono text-xs sm:text-sm">{file.filename}</span>
                </span>
                <span className="text-[11px] text-slate-500 shrink-0">
                  {file.filename.endsWith('.gs')
                    ? '.gs'
                    : file.filename.endsWith('.html')
                      ? '.html'
                      : '.md'}
                </span>
              </button>
            );
          })}
        </div>

        {/* File Viewer */}
        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div>
              <div className="font-mono text-sm font-bold text-[#263238]">{active.filename}</div>
              <p className="text-xs text-slate-600 mt-0.5">{active.description}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleCopy}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-semibold text-[#263238] inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#198754]" />
                    Tersalin
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Salin Kode
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleDownloadFile}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Unduh
              </button>
            </div>
          </div>

          <pre className="bg-slate-900 text-slate-100 rounded-xl p-4 text-xs font-mono overflow-x-auto max-h-[430px] leading-relaxed">
            <code>{active.code}</code>
          </pre>
        </div>
      </div>
    </div>
  );
}
