'use client';

import {Fragment} from 'react';

// Small Markdown subset shared by the wiki, chat answers and analysis answers:
// headings, lists, quotes, tables, fenced code, **bold**, `code`, [[wiki links]].
function Inline({text, onLink}) {
  const parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`|\[\[[^\]]+\]\])/g);
  return parts.map((part,i)=>{
    if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={i}>{part.slice(2,-2)}</strong>;
    if (/^`[^`]+`$/.test(part)) return <code key={i}>{part.slice(1,-1)}</code>;
    const link = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(part);
    if (link) return <button type="button" className="link" key={i} onClick={()=>onLink?.(link[1])}>{link[2] ?? link[1]}</button>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}
// Headings, lists, quotes, tables, fenced code and paragraphs — enough for notes.
export function Markdown({text, onLink}) {
  const lines = String(text).split('\n');
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('```')) {
      const code = [];
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
      out.push(<pre key={i}>{code.join('\n')}</pre>); continue;
    }
    if (/^\|.*\|$/.test(line.trim())) {
      const rows = [];
      for (; i < lines.length && /^\|.*\|$/.test(lines[i].trim()); i++) rows.push(lines[i].trim().slice(1,-1).split('|').map(c=>c.trim()));
      i--;
      const [head, ...rest] = rows;
      const body = rest.filter(r=>!r.every(c=>/^:?-{2,}:?$/.test(c)));
      out.push(<div className="grid" key={i}><table><thead><tr>{head.map((c,j)=><th key={j}>{c}</th>)}</tr></thead>
        <tbody>{body.map((r,k)=><tr key={k}>{r.map((c,j)=><td key={j}>{c}</td>)}</tr>)}</tbody></table></div>); continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) { const H = 'h' + Math.min(4, heading[1].length + 1); out.push(<H key={i}><Inline text={heading[2]} onLink={onLink}/></H>); continue; }
    if (/^\s*[-*]\s+/.test(line) || /^\s*\d+\.\s+/.test(line)) {
      const items = [];
      for (; i < lines.length && (/^\s*[-*]\s+/.test(lines[i]) || /^\s*\d+\.\s+/.test(lines[i])); i++) items.push(lines[i].replace(/^\s*(?:[-*]|\d+\.)\s+/, ''));
      i--;
      out.push(<ul key={i}>{items.map((t,k)=><li key={k}><Inline text={t} onLink={onLink}/></li>)}</ul>); continue;
    }
    if (line.startsWith('>')) { out.push(<blockquote key={i}><Inline text={line.replace(/^>\s?/,'')} onLink={onLink}/></blockquote>); continue; }
    if (line.trim()) out.push(<p key={i}><Inline text={line} onLink={onLink}/></p>);
  }
  return <div className="wiki-body">{out}</div>;
}

