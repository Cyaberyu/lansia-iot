interface LanSiaLogoProps {
  className?: string;
}

/**
 * Brand mark LanSia IoT — selaras 100% dengan wajah karakter Kakek 3D Digital Twin
 * & ikon launcher Aplikasi Android Caregiver.
 */
export function LanSiaLogo({ className = 'h-9 w-9 shrink-0' }: LanSiaLogoProps) {
  return (
    <span
      className={`inline-flex items-center justify-center overflow-hidden rounded-xl border border-emerald-200 bg-[#FAF6EA] p-0.5 ${className}`}
    >
      <img
        src="/favicon.png"
        alt="Logo LanSia IoT"
        className="h-full w-full rounded-lg object-cover"
      />
    </span>
  );
}
