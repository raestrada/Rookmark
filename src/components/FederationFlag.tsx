import { cx } from '../lib/utils'

type FlagSpec =
  | { type: 'v3'; colors: [string, string, string] }
  | { type: 'h3'; colors: [string, string, string]; emblem?: 'circle' | 'sun' | 'star' }
  | { type: 'h2'; colors: [string, string] }
  | { type: 'v2'; colors: [string, string] }
  | { type: 'chi' }
  | { type: 'bra' }
  | { type: 'usa' }
  | { type: 'cub' }
  | { type: 'pur' }
  | { type: 'uru' }
  | { type: 'pan' }
  | { type: 'eng' }
  | { type: 'fid' }
  | { type: 'can' }
  | { type: 'jpn' }
  | { type: 'chn' }
  | { type: 'nor' }
  | { type: 'swe' }
  | { type: 'sui' }
  | { type: 'tur' }

const FLAGS: Record<string, FlagSpec> = {
  CHI: { type: 'chi' },
  CHL: { type: 'chi' },
  PER: { type: 'v3', colors: ['#D91023', '#FFFFFF', '#D91023'] },
  ECU: { type: 'h3', colors: ['#FFD100', '#034EA2', '#ED1C24'], emblem: 'circle' },
  ARG: { type: 'h3', colors: ['#74ACDF', '#FFFFFF', '#74ACDF'], emblem: 'sun' },
  COL: { type: 'h3', colors: ['#FCD116', '#003893', '#CE1126'] },
  BRA: { type: 'bra' },
  VEN: { type: 'h3', colors: ['#CF142B', '#00247D', '#FFCC00'] },
  URU: { type: 'uru' },
  PAR: { type: 'h3', colors: ['#D52B1E', '#FFFFFF', '#0038A8'], emblem: 'circle' },
  BOL: { type: 'h3', colors: ['#D52B1E', '#F9E300', '#007934'] },
  MEX: { type: 'v3', colors: ['#006847', '#FFFFFF', '#CE1126'] },
  USA: { type: 'usa' },
  CAN: { type: 'can' },
  CUB: { type: 'cub' },
  PUR: { type: 'pur' },
  PAN: { type: 'pan' },
  CRC: { type: 'h3', colors: ['#002B7F', '#FFFFFF', '#CE1126'] },
  GUA: { type: 'v3', colors: ['#4997D0', '#FFFFFF', '#4997D0'] },
  ESA: { type: 'h3', colors: ['#0F47AF', '#FFFFFF', '#0F47AF'], emblem: 'circle' },
  HON: { type: 'h3', colors: ['#0073CF', '#FFFFFF', '#0073CF'] },
  NIC: { type: 'h3', colors: ['#0067C6', '#FFFFFF', '#0067C6'] },
  DOM: { type: 'pan' },
  ESP: { type: 'h3', colors: ['#AA151B', '#F1BF00', '#AA151B'] },
  POR: { type: 'v2', colors: ['#006600', '#FF0000'] },
  FRA: { type: 'v3', colors: ['#0055A4', '#FFFFFF', '#EF4135'] },
  GER: { type: 'h3', colors: ['#111111', '#DD0000', '#FFCE00'] },
  ITA: { type: 'v3', colors: ['#009246', '#FFFFFF', '#CE2B37'] },
  NED: { type: 'h3', colors: ['#AE1C28', '#FFFFFF', '#21468B'] },
  POL: { type: 'h2', colors: ['#FFFFFF', '#DC143C'] },
  UKR: { type: 'h2', colors: ['#0057B7', '#FFD700'] },
  RUS: { type: 'h3', colors: ['#FFFFFF', '#0039A6', '#D52B1E'] },
  HUN: { type: 'h3', colors: ['#CE2939', '#FFFFFF', '#477050'] },
  ROU: { type: 'v3', colors: ['#002B7F', '#FCD116', '#CE1126'] },
  BUL: { type: 'h3', colors: ['#FFFFFF', '#00966E', '#D62612'] },
  SRB: { type: 'h3', colors: ['#C6363C', '#0C4076', '#FFFFFF'] },
  CRO: { type: 'h3', colors: ['#FF0000', '#FFFFFF', '#171796'] },
  ARM: { type: 'h3', colors: ['#D90012', '#0033A0', '#F2A800'] },
  AZE: { type: 'h3', colors: ['#00B5E2', '#EF3340', '#509E2F'], emblem: 'star' },
  GEO: { type: 'eng' },
  ENG: { type: 'eng' },
  NOR: { type: 'nor' },
  SWE: { type: 'swe' },
  SUI: { type: 'sui' },
  TUR: { type: 'tur' },
  IND: { type: 'h3', colors: ['#FF9933', '#FFFFFF', '#138808'], emblem: 'circle' },
  CHN: { type: 'chn' },
  JPN: { type: 'jpn' },
  UZB: { type: 'h3', colors: ['#0099B5', '#FFFFFF', '#1EB53A'] },
  KAZ: { type: 'h3', colors: ['#00AFCA', '#FEC50C', '#00AFCA'] },
  ISR: { type: 'h3', colors: ['#FFFFFF', '#0038B8', '#FFFFFF'] },
  FID: { type: 'fid' }
}

function renderFlagSvg(spec: FlagSpec, label: string) {
  return (
    <svg
      className="fed-flag"
      viewBox="0 0 24 16"
      width="16"
      height="11"
      role="img"
      aria-label={label}
    >
      <defs>
        <clipPath id="fedClip">
          <rect width="24" height="16" rx="2" />
        </clipPath>
      </defs>
      <g clipPath="url(#fedClip)">
        {spec.type === 'v3' ? (
          <>
            <rect x="0" y="0" width="8" height="16" fill={spec.colors[0]} />
            <rect x="8" y="0" width="8" height="16" fill={spec.colors[1]} />
            <rect x="16" y="0" width="8" height="16" fill={spec.colors[2]} />
          </>
        ) : spec.type === 'v2' ? (
          <>
            <rect x="0" y="0" width="10" height="16" fill={spec.colors[0]} />
            <rect x="10" y="0" width="14" height="16" fill={spec.colors[1]} />
          </>
        ) : spec.type === 'h2' ? (
          <>
            <rect x="0" y="0" width="24" height="8" fill={spec.colors[0]} />
            <rect x="0" y="8" width="24" height="8" fill={spec.colors[1]} />
          </>
        ) : spec.type === 'h3' ? (
          <>
            <rect x="0" y="0" width="24" height="5.34" fill={spec.colors[0]} />
            <rect x="0" y="5.34" width="24" height="5.34" fill={spec.colors[1]} />
            <rect x="0" y="10.66" width="24" height="5.34" fill={spec.colors[2]} />
            {spec.emblem === 'sun' ? <circle cx="12" cy="8" r="1.8" fill="#F6B40E" /> : null}
            {spec.emblem === 'circle' ? <circle cx="12" cy="8" r="1.6" fill="#172a24" opacity="0.55" /> : null}
            {spec.emblem === 'star' ? <circle cx="12" cy="8" r="1.5" fill="#FFFFFF" /> : null}
          </>
        ) : spec.type === 'chi' ? (
          <>
            <rect x="0" y="0" width="24" height="8" fill="#FFFFFF" />
            <rect x="0" y="8" width="24" height="8" fill="#D52B1E" />
            <rect x="0" y="0" width="9" height="8" fill="#0039A6" />
            <circle cx="4.5" cy="4" r="1.7" fill="#FFFFFF" />
          </>
        ) : spec.type === 'bra' ? (
          <>
            <rect width="24" height="16" fill="#009C3B" />
            <polygon points="12,2 21,8 12,14 3,8" fill="#FFDF00" />
            <circle cx="12" cy="8" r="3.2" fill="#002776" />
          </>
        ) : spec.type === 'usa' ? (
          <>
            <rect width="24" height="16" fill="#FFFFFF" />
            <rect y="0" width="24" height="2.3" fill="#B22234" />
            <rect y="4.6" width="24" height="2.3" fill="#B22234" />
            <rect y="9.2" width="24" height="2.3" fill="#B22234" />
            <rect y="13.7" width="24" height="2.3" fill="#B22234" />
            <rect width="11" height="9.2" fill="#3C3B6E" />
          </>
        ) : spec.type === 'cub' || spec.type === 'pur' ? (
          <>
            <rect width="24" height="16" fill="#FFFFFF" />
            <rect y="0" width="24" height="3.2" fill={spec.type === 'cub' ? '#002A8F' : '#ED0000'} />
            <rect y="6.4" width="24" height="3.2" fill={spec.type === 'cub' ? '#002A8F' : '#ED0000'} />
            <rect y="12.8" width="24" height="3.2" fill={spec.type === 'cub' ? '#002A8F' : '#ED0000'} />
            <polygon points="0,0 11,8 0,16" fill={spec.type === 'cub' ? '#CF142B' : '#0050F0'} />
            <circle cx="4" cy="8" r="1.6" fill="#FFFFFF" />
          </>
        ) : spec.type === 'uru' ? (
          <>
            <rect width="24" height="16" fill="#FFFFFF" />
            <rect y="2.2" width="24" height="2" fill="#0038A8" />
            <rect y="6.2" width="24" height="2" fill="#0038A8" />
            <rect y="10.2" width="24" height="2" fill="#0038A8" />
            <rect y="13.8" width="24" height="2.2" fill="#0038A8" />
            <rect width="9" height="8" fill="#FFFFFF" />
            <circle cx="4.5" cy="4" r="2.2" fill="#FCD116" />
          </>
        ) : spec.type === 'pan' ? (
          <>
            <rect x="0" y="0" width="12" height="8" fill="#FFFFFF" />
            <rect x="12" y="0" width="12" height="8" fill="#D21034" />
            <rect x="0" y="8" width="12" height="8" fill="#005293" />
            <rect x="12" y="8" width="12" height="8" fill="#FFFFFF" />
          </>
        ) : spec.type === 'eng' ? (
          <>
            <rect width="24" height="16" fill="#FFFFFF" />
            <rect x="10.2" y="0" width="3.6" height="16" fill="#CE1124" />
            <rect x="0" y="6.2" width="24" height="3.6" fill="#CE1124" />
          </>
        ) : spec.type === 'nor' ? (
          <>
            <rect width="24" height="16" fill="#BA0C2F" />
            <rect x="7" y="0" width="4" height="16" fill="#FFFFFF" />
            <rect x="0" y="6" width="24" height="4" fill="#FFFFFF" />
            <rect x="8" y="0" width="2" height="16" fill="#00205B" />
            <rect x="0" y="7" width="24" height="2" fill="#00205B" />
          </>
        ) : spec.type === 'swe' ? (
          <>
            <rect width="24" height="16" fill="#006AA7" />
            <rect x="7.5" y="0" width="3" height="16" fill="#FECC02" />
            <rect x="0" y="6.5" width="24" height="3" fill="#FECC02" />
          </>
        ) : spec.type === 'sui' ? (
          <>
            <rect width="24" height="16" fill="#D52B1E" />
            <rect x="10.2" y="3.2" width="3.6" height="9.6" fill="#FFFFFF" />
            <rect x="7.2" y="6.2" width="9.6" height="3.6" fill="#FFFFFF" />
          </>
        ) : spec.type === 'tur' ? (
          <>
            <rect width="24" height="16" fill="#E30A17" />
            <circle cx="9.5" cy="8" r="3.6" fill="#FFFFFF" />
            <circle cx="10.6" cy="8" r="2.9" fill="#E30A17" />
          </>
        ) : spec.type === 'can' ? (
          <>
            <rect x="0" y="0" width="6" height="16" fill="#FF0000" />
            <rect x="6" y="0" width="12" height="16" fill="#FFFFFF" />
            <rect x="18" y="0" width="6" height="16" fill="#FF0000" />
            <circle cx="12" cy="8" r="2.5" fill="#FF0000" />
          </>
        ) : spec.type === 'jpn' ? (
          <>
            <rect width="24" height="16" fill="#FFFFFF" />
            <circle cx="12" cy="8" r="4.2" fill="#BC002D" />
          </>
        ) : spec.type === 'chn' ? (
          <>
            <rect width="24" height="16" fill="#DE2910" />
            <circle cx="5.5" cy="5" r="2.2" fill="#FFDE00" />
          </>
        ) : (
          <>
            <rect width="24" height="16" fill="#1E3A5F" />
            <circle cx="12" cy="8" r="4" fill="none" stroke="#FFFFFF" strokeWidth="1.4" />
          </>
        )}
      </g>
      <rect
        x="0.35"
        y="0.35"
        width="23.3"
        height="15.3"
        rx="1.8"
        fill="none"
        stroke="rgba(17,42,36,0.22)"
        strokeWidth="0.7"
      />
    </svg>
  )
}

export function FederationFlag({
  code,
  showCode = true,
  className
}: {
  code: string | null | undefined
  showCode?: boolean
  className?: string
}) {
  const clean = code?.trim().toUpperCase()
  if (!clean || clean === '—' || clean === '-') {
    return showCode ? <span className={className}>—</span> : null
  }
  const spec = FLAGS[clean]
  return (
    <span className={cx('fed-inline', className)} title={clean}>
      {spec ? renderFlagSvg(spec, clean) : null}
      {showCode ? <span>{clean}</span> : null}
    </span>
  )
}
