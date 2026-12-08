// Only product-owned official routes can appear here. Provider accounts and
// installed software are never consulted when handling this local intent.
export const chatProviders = Object.freeze([
  { id: 'codex', name: 'Codex', mark: '◆', reason: '현재 보호 규칙에서는 Codex 공식 첫 로그인이 보류되어 있습니다.' },
  { id: 'claude', name: 'Claude Code', mark: '●', reason: '분석 앱에 승인된 Claude Code 공식 로그인 경로가 없습니다.' },
  { id: 'antigravity', name: 'Antigravity', mark: '▲', reason: '분석 앱에 승인된 Antigravity 공식 로그인 경로가 없습니다.' },
].map(Object.freeze));

export function requestAccountConnection(providerId) {
  const provider = chatProviders.find(item => item.id === providerId);
  if (!provider) return { status: 'unsupported', reason: '지원 대상 공급자를 선택해 주세요.' };
  // No production login adapter currently meets both support and approval requirements.
  return { status: 'blocked', providerId: provider.id, reason: provider.reason };
}
