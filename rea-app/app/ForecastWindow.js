'use client';

import { useId } from 'react';
import { forecastWindowSeries } from '../lib/forecast-window.mjs';

export function SeriesChart({ observed, forecast, unit }) {
  const interval = forecast.every(p => Number.isFinite(p.p10) && Number.isFinite(p.p90));
  const points = [...observed, ...forecast];
  const first = points[0], end = points[points.length - 1], cutoff = observed[observed.length - 1];
  const time = p => Date.parse(p.date + 'T00:00:00Z');
  const x = p => 74 + 414 * ((time(p) - time(first)) / (time(end) - time(first)));
  let low = first.value, high = low;
  for (const p of points) { low = Math.min(low, p.value); high = Math.max(high, p.value); }
  if (interval) for (const p of forecast) { low = Math.min(low, p.p10); high = Math.max(high, p.p90); }
  const scale = Math.max(Math.abs(high), Math.abs(low)) || 1;
  const y = p => high === low ? 76 : 130 - 106 * ((p.value / scale - low / scale) / (high / scale - low / scale));
  const coords = list => list.map(p => [x(p), y(p)].join(',')).join(' ');
  return <figure style={{ margin: '12px 0' }}>
    <figcaption>관측 실선 · 예측 점선{interval && ' · 음영 P10–P90 예측구간'} · 단위 {unit}</figcaption>
    <svg viewBox="0 0 512 150" style={{ width: '100%', maxWidth: 600 }} role="img" aria-label={'날짜별 관측과 예측, 단위 ' + unit}>
      <text x="4" y={high === low ? 80 : 26} fontSize="13">{high.toLocaleString('ko-KR', { maximumSignificantDigits: 4 })}</text>
      {low !== high && <text x="4" y="134" fontSize="13">{low.toLocaleString('ko-KR', { maximumSignificantDigits: 4 })}</text>}
      <line x1="74" x2="488" y1="130" y2="130" style={{stroke:"var(--chart-grid)"}}/>
      <line x1={x(cutoff)} x2={x(cutoff)} y1="10" y2="142" style={{stroke:"var(--chart-muted)"}} />
      {interval && <polygon style={{fill:"var(--accent-line)"}} fillOpacity="0.22" points={coords([
        ...forecast.map(p => ({date:p.date,value:p.p90})),
        ...forecast.slice().reverse().map(p => ({date:p.date,value:p.p10}))
      ])}/>}
      <polyline points={coords(observed)} fill="none" style={{stroke:"var(--chart-ink)"}} strokeWidth="3"/>
      <circle cx={x(cutoff)} cy={y(cutoff)} r="4" style={{fill:"var(--chart-ink)"}}/>
      <polyline points={coords([cutoff, ...forecast])} fill="none" style={{stroke:"var(--accent-line)"}} strokeWidth="3" strokeDasharray="7 5"/>
    </svg>
    <p>{first.date} – {end.date} · 관측 종료 {cutoff.date} · 예측 시작 {forecast[0].date}</p>
    {interval ? <>
      <details><summary>예측 {forecast.length}주 · 중앙값과 구간 보기</summary>
        <table style={{overflowWrap: 'anywhere'}}><thead><tr><th>날짜</th><th>구분</th><th>중앙값 P50 ({unit})</th><th>하한 P10 ({unit})</th><th>상한 P90 ({unit})</th></tr></thead>
          <tbody>{forecast.map(p => <tr key={p.date}><td>{p.date}</td><td>예측</td><td>{p.value}</td><td>{p.p10}</td><td>{p.p90}</td></tr>)}</tbody></table>
      </details>
      <details><summary>관측 이력 {observed.length}행 보기</summary>
        <table><thead><tr><th>관측 날짜</th><th>값 ({unit})</th></tr></thead>
          <tbody>{observed.map(p => <tr key={p.date}><td>{p.date}</td><td>{p.value}</td></tr>)}</tbody></table>
      </details>
    </> : <details><summary>날짜별 값 보기</summary><table><thead><tr><th>날짜</th><th>구분</th><th>값 ({unit})</th></tr></thead>
      <tbody>{points.map((p, i) => <tr key={p.date}><td>{p.date}</td><td>{i < observed.length ? '관측' : '예측'}</td><td>{p.value}</td></tr>)}</tbody></table></details>}
  </figure>;
}

export default function ForecastWindow({ request, evidence }) {
  const title = useId();
  const series = forecastWindowSeries(request, evidence);
  return <div aria-labelledby={title} role="region"><h3 id={title}>예측 결과</h3>
    {request && <p>요청 {request.id} · 입력판 {request.input_version}</p>}
    {series ? <SeriesChart {...series}/> : <p role="status">{request ? '현재 실행 결과 · 확인된 결과 없음' : '미실행'} · 이 요청과 입력판에 대응하는 전문 적합 응답과 표시 가능한 엔진 결과를 확인하지 못했습니다.</p>}
    <details><summary>오프라인 예시 보기</summary><h4>차트 읽기 예시 · 합성 자료</h4>
      <SeriesChart unit="건" observed={[{ date: '2024-01-01', value: 3 }, { date: '2024-01-02', value: 5 }]}
        forecast={[{ date: '2024-01-03', value: 4 }]}/></details>
  </div>;
}
