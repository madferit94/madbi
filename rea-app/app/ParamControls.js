'use client';

// One analysis parameter as an input widget. A parameter may carry a control:
// {kind:'select', options:[…]} or {kind:'slider', min, max, step}. Without one it
// is a plain box (date picker for dates). onChange follows typing or dragging;
// onCommit fires when the value is settled (choice made, slider released, Enter).
export function ParamControl({p, onChange, onCommit, disabled}) {
  const c = p.control;
  if (c?.kind === 'select') {
    const options = c.options.includes(p.value) ? c.options : [p.value, ...c.options];
    return <select value={p.value} disabled={disabled} aria-label={p.label || p.name}
      onChange={e=>{ onChange(e.target.value); onCommit?.(e.target.value); }}>
      {options.map(o=><option key={o} value={o}>{o}</option>)}</select>;
  }
  if (c?.kind === 'slider') {
    const settle = e => onCommit?.(e.target.value);
    return <span className="param-slider"><input type="range" min={c.min} max={c.max} step={c.step} value={p.value} disabled={disabled}
      aria-label={p.label || p.name} onChange={e=>onChange(e.target.value)} onPointerUp={settle} onKeyUp={settle} onBlur={settle}/>
      <output>{p.value}</output></span>;
  }
  if (p.type === 'date') return <input type="date" value={p.value} disabled={disabled} aria-label={p.label || p.name}
    onChange={e=>{ onChange(e.target.value); if (e.target.value) onCommit?.(e.target.value); }}/>;
  return <input value={p.value} size={Math.max(4, p.value.length + 1)} disabled={disabled} aria-label={p.label || p.name}
    inputMode={p.type === 'number' ? 'decimal' : undefined} onChange={e=>onChange(e.target.value)}
    onKeyDown={e=>{ if (e.key === 'Enter') { e.preventDefault(); onCommit?.(e.target.value); } }}/>;
}

// Draft from the ‘+ 파라미터’ form → the stored parameter, or a message saying what is missing.
export function paramFromDraft(d) {
  const base = {name:d.name, ...(d.label ? {label:d.label} : {})};
  if (d.type === 'select') {
    // Values picked from the source column are kept as a list (a value may contain a comma).
    const options = [...new Set(Array.isArray(d.picked) ? d.picked : d.options.split(',').map(s=>s.trim()).filter(Boolean))];
    if (options.length < 2) return {error:'선택 목록에는 값을 두 개 이상 넣어 주세요(쉼표로 적거나 아래에서 골라요).'};
    if (options.length > 60) return {error:'선택 목록에는 값을 60개까지 넣을 수 있습니다.'};
    const numeric = options.every(o=>o !== '' && Number.isFinite(Number(o)));
    return {param:{...base, type:numeric ? 'number' : 'text', value:options.includes(d.value) ? d.value : options[0], control:{kind:'select', options}}};
  }
  if (d.type === 'slider') {
    const min = Number(d.min), max = Number(d.max), step = Number(d.step || 1);
    if (![min,max,step].every(Number.isFinite) || d.min === '' || d.max === '' || min >= max || step <= 0) return {error:'슬라이더의 최소·최대·간격을 숫자로 적어 주세요(최소 < 최대).'};
    const value = Number.isFinite(Number(d.value)) && d.value !== '' ? Math.min(max, Math.max(min, Number(d.value))) : min;
    return {param:{...base, type:'number', value:String(value), control:{kind:'slider', min, max, step}}};
  }
  if (!d.value) return {error:'값을 적어 주세요.'};
  return {param:{...base, type:d.type, value:d.value}};
}
