# weekly-engine-result@1

공개 호출은 dispatch(engine, raw, expected_snapshot_sha256, plan, through_week=None)입니다. raw는 선택 시 고정한 CSV bytes이고 expected_snapshot_sha256은 호출자가 보관한 선택 시점 해시입니다. 등록한 엔진명은 timestral-5m, last-observed입니다. 현재 집계·검증은 compute_v1.compute가 담당합니다. 선택적 through_week는 집계 이력에 실제 존재하는 월요일 ISO 날짜이며 그 주까지 포함합니다. 생략하면 마지막 집계 주를 포함합니다. 마지막 주의 영업 마감 여부는 호출자가 판단합니다.

엔진 함수는 format과 history만 있는 weekly-sales@1 객체 하나를 받습니다. 원행, 파일 경로, 지점, 표시용 view는 이 포트로 전달하지 않습니다. history의 월요일은 7일 간격이고 숫자는 십진 문자열, 결측은 null입니다. 모델 입력에서 null은 NaN이 되며 관측값 0은 유지됩니다. Timestral은 동결 어댑터의 최소 이력 64주·유효 관측 32개 조건을 따릅니다. 기준선에는 적어도 한 개의 관측값이 필요합니다.

| 결과 필드 | 의미 |
|---|---|
| format, engine, kind, source | 버전, 명시한 선택, model 또는 baseline, 실제 산출 출처 |
| snapshot_sha256, plan_sha256, input_sha256 | 원본 바이트, 계획 객체, 컷오프까지 엔진에 전달된 객체의 SHA-256 |
| cutoff, weeks, missing | 마지막 입력 월요일, 입력 주 수, 그중 결측 주 수 |
| future | 다음 월요일부터 오름차순 4행. 각 행은 week와 십진 문자열 값 |
| model 결과 | 각 행에 p10, p50, p90. 최상위에 device, precision, revision, checkpoint_sha256, source_commit |
| baseline 결과 | 각 행에 value. 마지막 관측 주의 값을 4회 반복 |

객체 해시는 UTF-8 JSON, 키 정렬, 공백 없는 구분자, ensure_ascii=False로 계산합니다. 같은 CSV라도 컷오프가 바뀌면 입력 해시가 달라질 수 있습니다. 입력·집계·모델 검증이 실패하면 결과 생성을 중단합니다. CLI는 성공 시 stdout에 JSON 한 건, 계약 거절 시 stderr와 비영 종료 코드를 반환합니다.
