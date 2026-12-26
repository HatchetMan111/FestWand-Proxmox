interface LogoMarkProps {
  size?: number
  className?: string
}

export function LogoMark({ size = 38, className }: LogoMarkProps) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
    >
      <rect width="48" height="48" rx="14" fill="#17130f" />
      <g transform="rotate(-5 24 24)">
        <rect x="10" y="12" width="28" height="24" rx="6" fill="#f7f1e7" />
        <rect x="13" y="15" width="22" height="17" rx="3.5" fill="#ff8a4c" />
        <circle cx="28.5" cy="20" r="2.9" fill="#fff6dc" />
        <path d="M13 28.5c4-5 8-6.2 11.5-2.2l2.8 3 3-2c2-1.3 4-1 6 .8v4H13z" fill="#2b1712" />
      </g>
      <path
        d="M38.2 6.8c.6 2.8 1.2 3.4 4 4-2.8.6-3.4 1.2-4 4-.6-2.8-1.2-3.4-4-4 2.8-.6 3.4-1.2 4-4z"
        fill="#fff6dc"
      />
    </svg>
  )
}
