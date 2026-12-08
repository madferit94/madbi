'use client';

import {useEffect,useRef,useState} from 'react';

const endpoint = '/api/providers/codex/app-login';
const labels = {
  unavailable:'앱 전용 로그인 연결이 준비되지 않았습니다.',
  login_required:'이 앱에서 Codex 로그인이 필요합니다.',
  signed_out:'로그아웃 상태입니다.',
  starting:'공식 로그인 준비 중입니다.',
  awaiting_user:'공식 로그인 후 계정 상태를 다시 확인해 주세요.',
  signed_in:'앱 전용 계정 로그인이 확인됐습니다.',
  failed:'로그인 처리에 실패했습니다.',
  unconfirmed:'계정 상태를 확인하지 못했습니다.',
  busy:'계정 요청을 처리하고 있습니다.'
};
const stages = {
  native_connect:'앱 전용 실행기 연결',
  native_scope:'앱 전용 작업 폴더 확인',
  native_binary:'공식 실행 파일 검증',
  native_spawn:'공식 실행기 시작',
  cleanup:'실행기 종료 확인',
  initialize:'Codex 초기화',
  account_read:'앱 계정 조회',
  login_start:'공식 로그인 요청',
  login_url:'공식 로그인 주소 검증'
};
const outcomes = {
  timeout:'응답 시간 초과', closed:'연결 종료', rejected:'거절',
  mismatch:'기대 상태와 불일치', protocol_error:'응답 형식 오류',
  unexpected_notice:'예상하지 않은 알림',
  exited_before_output:'실행기가 출력 없이 비정상 종료'
};
function failureDetail(stage) {
  if (!Object.hasOwn(stages,stage?.step) || !Object.hasOwn(outcomes,stage?.cause)) return null;
  return stages[stage.step]+' · '+outcomes[stage.cause];
}
function officialLink(value) {
  try {
    const url = new URL(value);
    const redirects = url.searchParams.getAll('redirect_uri');
    if (redirects.length !== 1) return null;
    const callback = new URL(redirects[0]);
    if (url.origin === 'https://auth.openai.com' && url.pathname === '/oauth/authorize' &&
        !url.username && !url.password && !url.hash && callback.protocol === 'http:' &&
        callback.hostname === '127.0.0.1' && callback.port && callback.pathname === '/auth/callback' &&
        !callback.username && !callback.password && !callback.search && !callback.hash) return url.href;
  } catch {}
  return null;
}

export default function CodexAppLogin({onAccountChange, sharedStatus}) {
  const [account,setAccount] = useState(null);
  const [pending,setPending] = useState(false);
  const [link,setLink] = useState(null);
  const [usesNativeNavigation,setUsesNativeNavigation] = useState(false);
  const active = useRef(null);
  const localStatus = useRef(null);
  const lastStatus = sharedStatus ?? localStatus;

  async function request(action) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true);
    if (action) setLink(null);
    try {
      const options = {cache:'no-store',mode:'same-origin',redirect:'error',credentials:'same-origin',
        signal:controller.signal};
      if (action) Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({action})});
      const response = await fetch(endpoint,options);
      const data = await response.json();
      if (active.current !== controller) return;
      if (data?.provider !== 'codex' || data.canSend !== false || !Object.hasOwn(labels,data.status) ||
          typeof data.canStart !== 'boolean' || typeof data.canLogout !== 'boolean' ||
          (!response.ok && ['signed_in','awaiting_user','signed_out'].includes(data.status))) throw Error();
      const status = data.status;
      if (status !== 'awaiting_user') setLink(null);
      if (lastStatus.current !== status && (lastStatus.current === 'signed_in' || status === 'signed_in')) onAccountChange();
      lastStatus.current = status;
      setAccount({status,canStart:data.canStart,canLogout:data.canLogout,
        detail:status==='unconfirmed' ? failureDetail(data.stage) : null});
      if (response.ok && action === 'start' && status === 'awaiting_user') {
        const href = officialLink(data.authUrl);
        if (!href) throw Error();
        setLink(href);
      }
    } catch {
      if (active.current !== controller) return;
      if (lastStatus.current === 'signed_in') onAccountChange();
      setLink(null);
      lastStatus.current = 'unconfirmed';
      setAccount({status:'unconfirmed',detail:'앱 로그인 응답을 읽지 못했습니다.'});
    } finally {
      if (active.current === controller) { active.current = null; setPending(false); }
    }
  }
  useEffect(()=>{
    setUsesNativeNavigation(window.__madbiNativeLoginNavigation === true);
    request();
    return ()=>{ active.current?.abort(); active.current = null; };
  },[]);

  return <div aria-label="Codex 앱 로그인">
    <p role="status">{account ? labels[account.status] : '앱 계정 상태 확인 중입니다.'}</p>
    {account?.detail && <p>{account.detail}</p>}
    {account?.status === 'login_required' && !account.canStart &&
      <p>공식 로그인 실행 경로는 아직 준비되지 않았습니다.</p>}
    {account?.canStart && <button type="button" disabled={pending} onClick={()=>request('start')}>공식 로그인 준비</button>}
    {link && <a href={link} target={usesNativeNavigation ? '_self' : '_blank'}
      rel="noopener noreferrer" referrerPolicy="no-referrer">공식 로그인 페이지 열기</a>}
    {account?.canLogout && <button type="button" disabled={pending} onClick={()=>request('logout')}>앱 로그아웃</button>}
    <button type="button" disabled={pending} onClick={()=>request()}>계정 상태 다시 확인</button>
  </div>;
}
