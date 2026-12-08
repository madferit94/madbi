'use client';

import {useState} from 'react';
import {useRouter} from 'next/navigation';
import {SAMPLES} from '../lib/samples.mjs';

// Header ‘예시 데이터’: creates an analysis from a bundled synthetic CSV.
export default function SampleData({className}) {
  const [open,setOpen] = useState(false);
  const [busy,setBusy] = useState('');
  const [error,setError] = useState('');
  const router = useRouter();
  async function load(name) {
    setBusy(name); setError('');
    try {
      const csv = await fetch('/api/samples/' + name, {cache:'no-store'}).then(r=>{ if (!r.ok) throw Error(); return r.blob(); });
      const id = crypto.randomUUID();
      const res = await fetch('/api/csv-analyses', {method:'POST', body:csv,
        headers:{'x-analysis-id':id, 'x-csv-name':encodeURIComponent(SAMPLES[name].file), ...(SAMPLES[name].large ? {'x-csv-large':'1'} : {})}});
      const body = await res.json();
      if (!res.ok || body.id !== id) throw Error(body.error);
      setOpen(false); router.push('/analysis/' + id);
    } catch (failure) { setError(failure.message || '예시 데이터를 열지 못했습니다.'); }
    finally { setBusy(''); }
  }
  return <span className="sample-menu">
    <button type="button" className={className} aria-expanded={open} onClick={()=>setOpen(!open)}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/></svg>
      예시 데이터</button>
    {open && <div className="sample-pop" role="menu">
      <small>합성한 예시 데이터로 새 분석을 엽니다 (실제 데이터 아님)</small>
      {Object.entries(SAMPLES).map(([name, s])=><button type="button" role="menuitem" key={name} disabled={Boolean(busy)} onClick={()=>load(name)}>
        <b>{s.label}</b><small>{busy === name ? '여는 중…' : s.note}</small></button>)}
      {error && <small role="alert">{error}</small>}
    </div>}
  </span>;
}
