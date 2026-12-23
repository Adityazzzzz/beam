export function BeamLogo({ size = 26 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="Beam"
      className="shrink-0"
    >
      <rect width="32" height="32" rx="9" fill="#09090b" className="dark:fill-white" />
      <path
        d="M9.5 22L22 9.5M22 9.5H14M22 9.5V17.5"
        stroke="#ffffff"
        className="dark:stroke-[#09090b]"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="9.5" cy="22" r="2.1" fill="#ffffff" className="dark:fill-[#09090b]" />
    </svg>
  );
}
