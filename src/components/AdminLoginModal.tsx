import { useState } from 'react';
import { ArrowLeft, LogIn, ShieldCheck } from 'lucide-react';
import type { User } from 'firebase/auth';
import { BOOTSTRAPPED_ADMIN_EMAIL, signInAdminWithGoogle } from '../firebase';
import { formatFriendlyError } from '../utils/api';
import { BrandLogo } from './BrandLogo';

interface AdminLoginModalProps {
  logoUrl?: string;
  onLoginSuccess: (user: User) => void;
  onCancel: () => void;
}

export function AdminLoginModal({
  logoUrl,
  onLoginSuccess,
  onCancel,
}: AdminLoginModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleGoogleLogin() {
    setError('');
    setLoading(true);
    try {
      const user = await signInAdminWithGoogle();
      onLoginSuccess(user);
    } catch (err) {
      setError(formatFriendlyError(err, 'Gagal masuk dengan akun Google admin.'));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F5F7F6] flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-sm p-6 sm:p-8 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo size="sm" src={logoUrl} />
            <div className="min-w-0">
              <h1 className="font-display text-lg font-bold text-[#263238] leading-snug">
                Login Admin PKBM Muzakki
              </h1>
              <p className="text-xs text-slate-500">
                Akses pengelolaan bank soal, peserta &amp; rekap nilai
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-[#198754] min-h-[40px] px-2 rounded-lg whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4" />
            Kembali
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800"
          >
            {error}
          </div>
        )}

        <div className="rounded-xl bg-[#F8FBF9] border border-[#198754]/20 p-4 text-sm text-slate-700 space-y-2">
          <p>
            Masuk menggunakan akun Google Admin resmi lembaga untuk mengelola soal, data peserta didik, logo lembaga, serta melihat seluruh nilai dari berbagai perangkat secara tersimpan permanen di cloud.
          </p>
          <p className="text-xs text-slate-500">
            Peserta didik <strong>tidak perlu login</strong> untuk mengerjakan ujian di halaman utama.
          </p>
        </div>

        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={loading}
          className="w-full min-h-[48px] inline-flex items-center justify-center gap-2.5 rounded-xl bg-[#198754] hover:bg-[#146c43] text-white font-semibold text-sm px-4 py-3 transition-colors disabled:opacity-60 whitespace-nowrap"
        >
          <LogIn className="h-4 w-4 shrink-0" />
          {loading ? 'Menghubungkan Akun Google...' : 'Masuk dengan Google Admin'}
        </button>

        <div className="pt-3 border-t border-slate-100 flex items-start gap-2.5 text-xs text-slate-500">
          <ShieldCheck className="h-4 w-4 text-[#198754] shrink-0 mt-0.5" />
          <span>
            Hanya akun Google admin terdaftar (<strong className="text-[#263238]">{BOOTSTRAPPED_ADMIN_EMAIL}</strong>) yang dapat membuka dashboard dan mengubah data ujian.
          </span>
        </div>
      </div>
    </div>
  );
}
