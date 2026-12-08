'use client';

import {useEffect} from 'react';

// A separate print tree keeps notebook controls, chat and hidden panels off the PDF.
// kind 'notebook' prints the tree from build(); the app shell only knows report/dashboard,
// so it is sent as a report (the save dialog's file name can be changed).
export default function PdfExport({kind, build, label = 'PDF로 저장', className = 'small'}) {
  useEffect(()=>()=>document.getElementById('madbi-print')?.remove(),[]);
  function prepare(event) {
    const report = kind === 'report';
    const node = build ? build() : report ? event.currentTarget.closest('.report-view')?.querySelector('.report-body')
      : event.currentTarget.closest('.dashboard');
    if (!node) return;
    document.getElementById('madbi-print')?.remove();
    const copy = node.cloneNode(true);
    copy.id = 'madbi-print';
    // Number cards for saved round metrics are buttons on screen; on paper they are plain cards.
    copy.querySelectorAll('button.dash-round-card').forEach(card=>{
      const plain = document.createElement('div'); plain.className = card.className; plain.innerHTML = card.innerHTML; card.replaceWith(plain); });
    copy.querySelectorAll('.dash-live,.filter-editor').forEach(live=>live.remove());
    // A card can land on another page than the filter and input lines: repeat them under each cell card.
    const scope = [...copy.querySelectorAll('.dash-inputs-note')].map(n=>n.textContent.trim()).filter(Boolean).join(' · ');
    if (scope) copy.querySelectorAll('.dash-card').forEach(card=>{
      const p = document.createElement('p'); p.className = 'print-scope'; p.textContent = scope; card.appendChild(p); });
    copy.querySelectorAll('.dash-export,.chart-toolbar,.chart-tooltip,.chart-tip,button').forEach(control=>{
      if (control.classList.contains('link')) control.replaceWith(control.textContent);
      else control.remove();
    });
    document.body.appendChild(copy);
    if (!window.__madbiNativeLoginNavigation) window.print();
  }
  return <button type="button" className={className} data-madbi-pdf={kind === 'notebook' ? 'report' : kind} onClick={prepare}>{label}</button>;
}
