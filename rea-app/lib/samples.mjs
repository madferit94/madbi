// Synthetic example datasets (deterministic). Clearly named as examples so
// they are never mistaken for real business data.
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const iso = d => d.toISOString().slice(0, 10);

export const SAMPLES = {
  weekly_sales: { file: '예시_주간매출.csv', label: '주간 매출 (104주 · 지역 4 · 채널 2)', note: 'Timestral 예측·백테스트 시연용' },
  orders: { file: '예시_주문.csv', label: '주문 내역 (8,000건 · 상품 24종)', note: '집계·전처리·차트 시연용 · 큰 파일 경로(DuckDB)', large: true },
};

export function sampleCsv(name) {
  const r = rng(name === 'weekly_sales' ? 20261201 : 7);
  if (name === 'weekly_sales') {
    const regions = { 서울: 1.0, 부산: 0.62, 대구: 0.45, 광주: 0.38 }, channels = { 온라인: 0.58, 매장: 0.42 };
    const lines = ['week,region,channel,sales,orders'];
    const start = Date.UTC(2024, 11, 2); // a Monday
    for (let w = 0; w < 104; w++) {
      const week = iso(new Date(start + w * 7 * 86400000));
      const trend = 1 + w * 0.004, season = 1 + 0.18 * Math.sin((w / 52) * 2 * Math.PI - 0.6) + (w % 52 >= 47 ? 0.22 : 0);
      for (const [region, rw] of Object.entries(regions)) for (const [channel, cw] of Object.entries(channels)) {
        const sales = Math.round(1200 * rw * cw * trend * season * (0.9 + r() * 0.2));
        lines.push(`${week},${region},${channel},${sales},${Math.round(sales / (38 + r() * 6))}`);
      }
    }
    return lines.join('\n') + '\n';
  }
  if (name === 'orders') {
    const cats = { 음료: ['아메리카노', '라떼', '콜드브루', '녹차', '스무디', '에이드'], 베이커리: ['크루아상', '베이글', '스콘', '머핀', '식빵', '케이크'],
      굿즈: ['텀블러', '머그', '에코백', '키링', '원두 200g', '드립백'], 간편식: ['샌드위치', '샐러드', '파니니', '수프', '요거트', '그래놀라'] };
    const price = { 음료: [3500, 6500], 베이커리: [2800, 7000], 굿즈: [8000, 32000], 간편식: [5500, 9800] };
    const stores = ['강남점', '홍대점', '판교점', '해운대점', '대전점'];
    const lines = ['order_id,order_date,store,category,product,quantity,unit_price,discount_rate,member'];
    const start = Date.UTC(2025, 0, 1);
    for (let i = 1; i <= 8000; i++) {
      const day = Math.floor(r() * 365), cat = Object.keys(cats)[Math.floor(r() ** 1.4 * 4)];
      const product = cats[cat][Math.floor(r() * 6)], [lo, hi] = price[cat];
      const unit = Math.round((lo + r() * (hi - lo)) / 100) * 100;
      const discount = r() < 0.2 ? [0.05, 0.1, 0.2][Math.floor(r() * 3)] : 0;
      lines.push(`O${String(i).padStart(5, '0')},${iso(new Date(start + day * 86400000))},${stores[Math.floor(r() ** 1.2 * 5)]},${cat},${product},${1 + Math.floor(r() ** 2 * 4)},${unit},${discount},${r() < 0.55 ? 'Y' : 'N'}`);
    }
    return lines.join('\n') + '\n';
  }
  return null;
}
