'use client';

// How full the agent's context window is, from the CLI's own usage report.
// Without a known window (Antigravity) only the token count is shown.
const compact = n => n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + 'M' : n >= 1e3 ? Math.round(n / 1e3) + 'k' : String(n);

export function contextLevel(usage) {
  if (!usage?.window || !Number.isFinite(usage.used)) return null;
  return Math.min(1, usage.used / usage.window);
}

export default function ContextMeter({usage, label = '컨텍스트'}) {
  if (!usage || !Number.isFinite(usage.used)) return null;
  const level = contextLevel(usage);
  const pct = level === null ? null : Math.round(level * 100);
  const tone = level === null ? 'unknown' : level >= .85 ? 'danger' : level >= .7 ? 'warn' : 'ok';
  const r = 7, c = 2 * Math.PI * r;
  const title = `${label}: ${usage.used.toLocaleString('ko-KR')} 토큰` +
    (usage.window ? ` / ${usage.window.toLocaleString('ko-KR')} (${pct}%)` : ' (창 크기 미공개)') + (usage.model ? ` · ${usage.model}` : '');
  return <span className={'context-meter is-' + tone} title={title} aria-label={title}>
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
      <circle cx="9" cy="9" r={r} fill="none" strokeWidth="2.4" style={{stroke:'var(--surface-3)'}}/>
      {level !== null && <circle cx="9" cy="9" r={r} fill="none" strokeWidth="2.4" strokeLinecap="round"
        strokeDasharray={`${c * level} ${c}`} transform="rotate(-90 9 9)" className="context-arc"/>}
    </svg>
    {pct !== null ? `${pct}%` : compact(usage.used)}
    <small>{pct !== null ? `${compact(usage.used)} / ${compact(usage.window)}` : '토큰'}</small>
  </span>;
}
