# 독립 검증 인계

먼저 manifest.json 자체를 전달된 SHA-256과 비교하고 sha256 항목과 dependencies 항목을 각각 이 폴더 기준으로 검산하세요. 포함된 실제 CPU 결과는 제작자 증거입니다. 후속 독립 실행은 새 리뷰 경로에만 기록하세요.

- 일반 진입점은 dispatch.py이며 인자는 엔진명, CSV 경로, 선택 시 확보한 원본 SHA-256, 승인된 계획 JSON입니다. 필요하면 --through-week YYYY-MM-DD를 지정합니다. 모델 실행에는 기존 ../forecast_v1/.local/venv/bin/python을 사용하세요. 엔진·집계·모델 준비 디렉터리는 읽기만 합니다.
- 재현하려면 현재 폴더에서 아래 두 명령을 실행합니다. OUT은 쓰기 허가된 새 리뷰 경로의 절대경로이며 home, tmp, hf 하위 폴더도 그 안에 미리 만듭니다. run_evidence.py는 기존 결과가 있으면 덮어쓰지 않습니다.

```sh
env -i HOME="$OUT/home" TMPDIR="$OUT/tmp" PATH=/usr/bin:/bin HF_HOME="$OUT/hf" HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 ../forecast_v1/.local/venv/bin/python -I -B run_evidence.py "$OUT"
env -i HOME="$OUT/home" TMPDIR="$OUT/tmp" PATH=/usr/bin:/bin ../forecast_v1/.local/venv/bin/python -I -B test_dispatch.py -v
```

- 재현 산출물은 evidence의 동명 JSON과 비교하세요. test_dispatch.py는 동결된 제작자 evidence를 읽습니다. 독립 사례는 다른 합성 CSV에서 월요일 경계, 관측 0과 마지막 주 결측, 같은 컷오프의 실제 모델 입력 해시를 검증할 수 있습니다.
- 상위 제공자 선택, 제품 앱 연결과 사용자 데이터 처리는 후속 통합 범위입니다. 모델 준비가 누락된 환경은 미가용으로 기록하세요. 출력 필드는 RESULT_CONTRACT.md에 정의했습니다.
