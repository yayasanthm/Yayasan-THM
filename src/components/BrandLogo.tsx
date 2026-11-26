import { useEffect, useState } from 'react';
import { GraduationCap } from 'lucide-react';

export const DEFAULT_LOGO_URL = '/assets/aistudio/logo_pkbm_32f2ac04.jpg';

const RETIRED_DEFAULT_LOGO = '/src/assets/images/logo_pkbm_muzakki_1795421763966.jpg';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  src?: string;
  alt?: string;
}

export function BrandLogo({ size = 'md', src, alt = 'Logo PKBM Muzakki' }: BrandLogoProps) {
  const trimmed = src?.trim() ?? '';
  const effectiveSrc =
    trimmed !== '' && trimmed !== RETIRED_DEFAULT_LOGO ? trimmed : DEFAULT_LOGO_URL;
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [effectiveSrc]);

  const dims =
    size === 'sm'
      ? 'h-9 w-9 rounded-lg'
      : size === 'lg'
        ? 'h-16 w-16 rounded-2xl'
        : 'h-12 w-12 rounded-xl';

  if (imgFailed) {
    return (
      <div
        className={`${dims} shrink-0 bg-[#E8F5E9] border border-[#198754]/20 flex items-center justify-center text-[#198754]`}
        aria-label={alt}
      >
        <GraduationCap className={size === 'sm' ? 'h-5 w-5' : size === 'lg' ? 'h-8 w-8' : 'h-6 w-6'} />
      </div>
    );
  }

  return (
    <img
      src={effectiveSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setImgFailed(true)}
      className={`${dims} shrink-0 object-contain p-0.5 border border-slate-200 bg-white`}
    />
  );
}
