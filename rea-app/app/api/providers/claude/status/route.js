// This describes Mad BI's supported authentication path, not the user's CLI login state.
export function GET() {
  return Response.json({
    providerId: 'claude',
    status: 'unsupported',
    reasonCode: 'subscription_login_unavailable_for_app_chat',
    reason: 'Mad BI 대화창에서 Claude 구독 계정으로 로그인해 질문을 보내는 연결 방식은 지원되지 않습니다.',
    canLogin: false,
    canSend: false,
    documentationUrl: 'https://code.claude.com/docs/en/legal-and-compliance',
  }, { headers: { 'Cache-Control': 'no-store' } });
}
