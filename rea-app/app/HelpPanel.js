'use client';

import {useEffect, useRef} from 'react';

// A short in-app guide to what MadBI can do (opened from the header "?").
const SECTIONS = [
  ['분석 흐름', ['CSV나 엑셀(.xlsx)을 고르거나 첫 화면에 끌어다 놓기 (엑셀은 시트 선택 · 한글 CP949·12,000·2026.11.01 형식 자동 인식)',
    '올리면 ‘데이터 점검’: 수집 실패 표시, 비어 있는 행, 한 칸에 섞인 값, 중복 행을 먼저 알려 줌(에이전트에게도 전달 — ‘원본 표 정보’를 끄면 전달하지 않음)',
    '오른쪽 대화 칸에 말로 요청 → 에이전트가 SQL·Python을 짜서 이 Mac에서 실행 → 대화에 차트·표·해석 카드, 가운데 노트북에 셀로 저장',
    '“매출 분석해 줘”처럼 넓게 물으면 여러 관점으로 나눠 실행하고 종합 · “지역별 비중을 도넛으로”처럼 구체적이면 그대로 하나 · “방금 그거 분기별로”는 방금 만든 셀을 고침', '처음이면 가운데 ‘자동 탐색’: 질문 몇 개를 골라 셀로(개수는 설정)',
    '차트에 마우스를 올리면 그 지점의 값 표시 · 다시 계산하면 차트가 새 값으로 움직임',
    '셀 아래 ‘이어서 →’ 제안(누르면 대화 칸에 들어감), ‘에이전트에게 수정 요청’, ‘코드 보기’에서 직접 고쳐 다시 실행 — 고치다가 ‘코드에 대해 물어보기’']],
  ['직접 다루기', ['‘+ 코드 셀’: 에이전트 없이 SQL(DuckDB)·Python(pandas) 셀 — 원본은 SQL에서 data · Python에서 df, 앞 셀 cell_01…(Python은 cells["cell_01"]), 추가 표 t_이름, 파라미터 {{이름}}',
    '‘자료 설정’을 펴서 ‘파라미터’ 값을 바꾸고 ‘모두 다시 계산’(에이전트 호출 없음 · 결과가 바뀐 셀의 해석엔 ‘바꾸기 전 결과 기준’ 표시)', '‘차트 바꾸기’로 종류(막대·선·도넛·열 지도·폭포 등)·축 변경, 표 머리 클릭으로 정렬, 셀 머리의 화살표로 접기',
    '셀을 지우면 위에 ‘되돌리기’', '‘+ 데이터 추가’ 또는 분석 화면에 CSV를 끌어다 놓기: 추가 표(t_이름)로 붙여 JOIN·함께 분석',
    '분석 실행 중 ‘← 시작’으로 나가도 계속 진행 — 돌아오면 이어서 보이고, 시작 화면에 ‘분석 중…’ 표시(앱을 끄면 중단되고, 다시 열면 ‘다시 실행’을 물어봄)']],
  ['예측과 깊은 분석', ['MadTime(직접 만든 딥러닝 모델): 순서가 있는 숫자의 다음 값을 예측. 위쪽 ‘MadTime’ 메뉴나 셀의 ‘더 보기 → MadTime으로 예측하기’를 누르면 대화로 설정을 정함',
    '다른 분석은 이름을 몰라도 됨: “두 선수 비교해 줘”, “비슷한 것끼리 묶어 줘”, “이상한 행 찾아 줘”, “무엇이 결과를 좌우해?”처럼 말하면 맞는 전문 에이전트를 제안하고, [실행]을 눌러야 시작함',
    '결과의 ‘검증 미달’은 고장이 아니라 그 자료로는 믿고 쓰기 어렵다는 뜻 · ‘가정과 주의할 점’에 한계가 적혀 있음']],
  ['저장·공유', ['차트 아래 ‘그림으로 저장’: 제목이 붙은 PNG를 다운로드 폴더에 저장', '결과 표 아래 ‘결과 CSV로 저장’·‘새 원본으로 저장’(전처리 결과를 새 분석으로)', '‘내보내기’: 노트북 HTML·코드 숨김 HTML/PDF(발표·공유), 전체 재현 스크립트 .py, Jupyter 노트북 .ipynb', '‘버전’: 지금 상태를 저장하고 되돌리기 · ‘평가’ 탭: 정답을 저장해 두고 에이전트가 같은 답을 내는지 검사',
    '‘보고서’ 탭: 셀 결과만 근거로 요약·발견·한계 → 위키에 저장', '‘위키’: 지표 정의를 적어 두면 에이전트가 따름(Obsidian 폴더 형식)']],
  ['오른쪽 대화 칸', ['Codex · Claude Code · Antigravity — 이 Mac에 로그인된 CLI(각 요금제 한도 사용)',
    '‘분석으로 실행’(기본 켜짐): 질문을 분석으로 실행 · 끄면 글로만 답함', '‘함께 보내는 정보’: 원본 표와 추가 표의 값 예시·앞부분 행, 셀 요약, 위키를 보낼지 선택(열 이름·실행 결과는 분석에 항상 필요)',
    '이 대화에서 만든 셀만 바로 고침 · 다른 셀과 실행에 실패한 수정은 ‘수정 제안’으로 남아 노트북에서 적용/취소(제안은 PDF·HTML 내보내기에 들어가지 않음)', '답에 SQL·Python 코드가 있으면 ‘셀 편집칸으로 →’', '셀의 ‘대화에 첨부’로 결과를 보내 질문(글로 답함)']],
  ['단축키·기타', ['대화 칸 Enter 보내기 · 코드 편집칸 ⌘↵ 실행 · ⌘M 창 최소화 · 왼쪽/대화 칸 경계를 끌어 너비 조절(두 번 누르면 기본값)',
    '모든 계산은 이 Mac 안(SQL은 메모리 DuckDB, Python은 네트워크·파일 쓰기 차단). 에이전트에게는 질문·표 정보·결과 일부만 보냄']],
];

export default function HelpPanel({onClose}) {
  const box = useRef(null);
  useEffect(()=>{ box.current?.focus(); const key = e => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', key); return ()=>window.removeEventListener('keydown', key); },[onClose]);
  return <div className="help-backdrop" onClick={onClose}>
    <section className="help-panel" role="dialog" aria-modal="true" aria-label="MadBI 도움말" tabIndex={-1} ref={box} onClick={e=>e.stopPropagation()}>
      <header><h2>MadBI 도움말</h2><button type="button" className="small" onClick={onClose}>닫기</button></header>
      {SECTIONS.map(([title, items])=><div key={title}><h3>{title}</h3><ul>{items.map(t=><li key={t}>{t}</li>)}</ul></div>)}
    </section>
  </div>;
}
