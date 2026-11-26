import { ArrowLeft, CheckCircle2, RotateCcw, XCircle } from 'lucide-react';
import type { ExamSubmitResponse } from '../types/exam';
import { formatScoreIndo } from '../utils/examLogic';
import { BrandLogo } from './BrandLogo';

interface ResultViewProps {
  result: ExamSubmitResponse;
  batasKelulusan: number;
  logoUrl?: string;
  onStartRemedial: () => Promise<void>;
  onBackToPortal: () => void;
}

export function ResultView({
  result,
  batasKelulusan,
  logoUrl,
  onStartRemedial,
  onBackToPortal,
}: ResultViewProps) {
  const { attempt, corrections, canRemedial, bestScore } = result;
  const isPassed = attempt.statusKelulusan === 'LULUS';

  return (
    <div className="min-h-screen bg-[#F5F7F6] text-[#263238] py-6 sm:py-10 px-4">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Top Result Summary Card */}
        <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-100">
            <div className="flex items-center gap-3.5">
              <BrandLogo size="md" src={logoUrl} />
              <div>
                <p className="text-xs font-medium text-slate-500">
                  {attempt.program} · Kelas {attempt.kelas} · {attempt.jenisUjian} Ke-{attempt.percobaanKe}
                </p>
                <h1 className="font-display text-xl sm:text-2xl font-bold text-[#263238]">
                  Hasil Ujian — {attempt.mataPelajaran}
                </h1>
              </div>
            </div>

            <div
              className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold whitespace-nowrap shrink-0 ${
                isPassed
                  ? 'bg-[#E8F5E9] text-[#146c43] border border-[#198754]/30'
                  : 'bg-amber-50 text-amber-900 border border-amber-300'
              }`}
            >
              {isPassed ? (
                <CheckCircle2 className="h-5 w-5 text-[#198754]" />
              ) : (
                <XCircle className="h-5 w-5 text-amber-700" />
              )}
              STATUS: {attempt.statusKelulusan}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-center">
            <div className="md:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div>
                <div className="text-xs text-slate-500">Nama Lengkap</div>
                <div className="font-semibold text-[#263238]">{attempt.namaLengkap}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">NIS / Nomor Ujian</div>
                <div className="font-semibold font-mono text-[#263238]">{attempt.nis}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Tempat, Tanggal Lahir</div>
                <div className="font-semibold text-[#263238]">{attempt.ttl}</div>
              </div>
              <div>
                <div className="text-xs text-slate-500">ID Transaksi Nilai</div>
                <div className="font-mono text-xs text-slate-700">{attempt.idTransaksi}</div>
              </div>
            </div>

            <div className="rounded-2xl bg-[#F5F7F6] border border-slate-200 p-5 text-center space-y-1">
              <div className="text-xs font-medium text-slate-500">Nilai Akhir Ujian</div>
              <div
                className={`font-display text-4xl font-extrabold tabular-nums ${
                  isPassed ? 'text-[#198754]' : 'text-amber-700'
                }`}
              >
                {formatScoreIndo(attempt.nilai)}
              </div>
              <div className="text-xs text-slate-500 tabular-nums">
                Batas Lulus: {batasKelulusan} · Terbaik: {formatScoreIndo(bestScore)}
              </div>
            </div>
          </div>

          {/* Correct / Wrong / Unanswered Strip */}
          <div className="grid grid-cols-3 gap-3 pt-2">
            <div className="rounded-xl bg-[#E8F5E9] border border-[#198754]/20 p-3.5 text-center">
              <div className="text-xs font-medium text-[#146c43]">Jumlah Benar</div>
              <div className="font-display text-2xl font-bold text-[#198754] tabular-nums">
                {attempt.jumlahBenar}
              </div>
            </div>
            <div className="rounded-xl bg-red-50 border border-red-200 p-3.5 text-center">
              <div className="text-xs font-medium text-red-800">Jumlah Salah</div>
              <div className="font-display text-2xl font-bold text-red-700 tabular-nums">
                {attempt.jumlahSalah}
              </div>
            </div>
            <div className="rounded-xl bg-slate-100 border border-slate-200 p-3.5 text-center">
              <div className="text-xs font-medium text-slate-600">Tidak Dijawab</div>
              <div className="font-display text-2xl font-bold text-slate-700 tabular-nums">
                {attempt.jumlahKosong}
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onBackToPortal}
              className="min-h-[46px] px-5 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-sm font-semibold text-[#263238] inline-flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <ArrowLeft className="h-4 w-4" />
              Kerjakan Mata Pelajaran Lain
            </button>
            {canRemedial && (
              <button
                type="button"
                onClick={onStartRemedial}
                className="min-h-[48px] px-6 py-2.5 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap"
              >
                <RotateCcw className="h-4 w-4" />
                Kerjakan Remedial
              </button>
            )}
          </div>
        </section>

        {/* Per-Question Correction Table */}
        <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-8 shadow-xs space-y-4">
          <div>
            <h2 className="font-display text-lg font-bold text-[#263238]">
              Tabel Koreksi Jawaban (Nomor 1–15)
            </h2>
            <p className="text-sm text-slate-600">
              Perbandingan jawaban Anda dengan kunci jawaban resmi bank soal untuk evaluasi belajar.
            </p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-semibold text-slate-500">
                  <th className="py-3 px-3">Nomor</th>
                  <th className="py-3 px-3">Jawaban Siswa</th>
                  <th className="py-3 px-3">Kunci Jawaban</th>
                  <th className="py-3 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {corrections.map((c) => {
                  const statusStyle =
                    c.status === 'Benar'
                      ? 'text-[#146c43]'
                      : c.status === 'Salah'
                        ? 'text-red-700'
                        : 'text-slate-500';
                  return (
                    <tr key={c.nomor} className="hover:bg-slate-50/70">
                      <td className="py-3 px-3 font-mono font-semibold text-[#263238]">
                        {c.nomor}
                      </td>
                      <td className="py-3 px-3 font-mono font-semibold">
                        {c.jawabanSiswa || '—'}
                      </td>
                      <td className="py-3 px-3 font-mono font-semibold text-[#198754]">
                        {c.kunciJawaban}
                      </td>
                      <td className="py-3 px-3">
                        <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${statusStyle}`}>
                          {c.status === 'Benar' ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : c.status === 'Salah' ? (
                            <XCircle className="h-3.5 w-3.5" />
                          ) : null}
                          {c.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
