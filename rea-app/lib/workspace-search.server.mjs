import {existingConnection,listAnalyses} from './analyses.js';
import {sources} from './sources.js';
import {listRuns,readReport} from './analysis-agent.server.mjs';
import {listPages} from './wiki.server.mjs';

const fold = text => text.normalize('NFC').toLowerCase();
export async function searchWorkspace(query) {
  const terms = [...new Set(fold(query).split(/\s+/).filter(Boolean))];
  const matches = [];
  function match(kind,title,body,location,target) {
    const content = [title,body].join(' ').normalize('NFC').replace(/\s+/g,' ').trim();
    const lower = fold(content), positions = terms.map(term=>lower.indexOf(term));
    if (positions.some(i=>i<0)) return;
    const start = Math.max(0,Math.min(...positions)-40);
    matches.push({kind,title,location,target,snippet:(start?'…':'')+content.slice(start,start+170),
      score:terms.filter(term=>fold(title).includes(term)).length});
  }
  const visible = new Set((await listAnalyses()).map(row => row.id));
  if (visible.size) {
    const db = await existingConnection();
    // Search all saved IDs, including those hidden from the home screen.
    const result = await db.runAndReadAll(`SELECT id::VARCHAR AS id, source_id,
      coalesce(json_extract_string(csv_file,'$.name'),json_extract_string(csv_snapshot,'$.name')) AS filename
      FROM (SELECT * FROM main.analyses UNION ALL BY NAME SELECT NULL::VARCHAR AS csv_snapshot,NULL::VARCHAR AS csv_file WHERE FALSE)
      ORDER BY created_at DESC,id`);
    for (const {id,source_id,filename} of result.getRowObjects()) {
      if (!visible.has(id)) continue;
      const name = filename ?? sources.find(s=>s.id===source_id)?.name ?? source_id;
      const base = '/analysis/'+id;
      match('분석',name,id,'',base);
      const runs = await listRuns(id);
      for (const [i,r] of runs.entries()) {
        const note = r.kind==='note';
        const body = [r.question,r.text,r.answer,r.note,r.specialistAnswer,...(r.steps ?? []).map(s=>s.code)].filter(Boolean).join(' ');
        match(note?'메모':'셀',r.title || (note?'메모':'분석 셀'),body,name+' · 셀 '+(i+1),base+'?cell='+r.id);
      }
      const report = await readReport(id);
      if (report?.text) match('보고서',report.text.match(/^#\s+(.+)$/m)?.[1] ?? name+' 보고서',report.text,name,base+'?view=report');
    }
  }
  for (const p of await listPages()) match('위키',p.title,[...p.tags,p.body].join(' '),p.status ?? '',p.slug);
  return matches.sort((a,b)=>b.score-a.score).map(({score,...hit})=>hit);
}
