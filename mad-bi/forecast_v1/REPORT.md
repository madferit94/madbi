# Mad-BI Timestral-5M CPU 예측 결과

Mistral의 공식 **Timestral-5M 실제 가중치**를 Mac arm64 CPU에서 실행했습니다. 독립 생성한 합성 80주에는 관측 77주, 결측 3주가 있습니다. 전체 80주를 본 다음 4주와, 앞 76주만 본 평가용 4주를 별도로 산출했습니다. 각각 매 주 21개 분위수가 유한하고 오름차순입니다. 정렬로 교차를 숨기지 않고 입력 그대로 검사합니다.

| 미래 월요일 | P10 | P50 | P90 |
|---|---:|---:|---:|
| 2025-07-14 | 250.78 | 261.56 | 272.95 |
| 2025-07-21 | 254.44 | 267.89 | 281.28 |
| 2025-07-28 | 259.58 | 273.54 | 287.08 |
| 2025-08-04 | 265.92 | 280.15 | 294.10 |

표는 읽기 위해 소수 둘째 자리로 반올림했습니다. 원 FP32 결과를 십진 문자열로 보존한 기록은 `evidence/synthetic-result.json`입니다. 입력의 십진 문자열은 집계에서 받은 관측값이며, 모델 출력의 문자열 표기가 계산의 정확한 십진 연산을 뜻하지는 않습니다.

- 과거 구간은 2025-06-09까지의 76주이고, 평가값은 그 다음 4주입니다. 마지막 관측값을 고정한 기준선과 Timestral에 같은 과거만 주었습니다. 평가 관측값 294.12, 297.34, 254.35, 257.57에 대해 MAE는 Timestral P50 **12.6434**, 기준선 **19.885**입니다. 계산은 네 주의 절대오차 합을 4로 나눴습니다. 이 한 합성 분할로 일반 우위나 구간 보정은 판정하지 않습니다.
- 한 번 실제 실행한 CPU 단일 스레드 구간에서 모델 로드 136.07ms, 첫 76주 예측 53.09ms, 이어 실행한 80주 예측 5.12ms, 기준선 약 0.0035ms를 기록했습니다. Python import와 다운로드 시간은 제외했습니다. 첫 실행과 이어 실행의 입력 길이·준비 상태가 달라 일반적인 지연 시간 비교에는 쓰기 어렵습니다.
- `weekly-sales@1`의 `history`만 사용합니다. 월요일 ISO 날짜, 중복 없는 오름차순과 7일 간격을 확인합니다. 십진 문자열은 Decimal로 읽고 모델 입력에서 FP32로 변환합니다. `null`은 NaN으로 전달하며 실제 숫자 0과 구별됩니다. `view`는 표시용입니다. 이 후보는 64–32768주, 관측 32개 이상을 요구하고 값 크기를 제한합니다. 마지막 주가 미완성인지 자동 판정하지 않으므로 앱의 확정 주 선택은 별도입니다. [주간 교환 계약](../compute_v1/INTERCHANGE.md)

## 출처와 라이선스

- 가중치 `mistralai/Timestral-5M`, 리비전 `bdd20cfc15a3fea0e4cb5ccef37f8d3ca7aa335f`. `model.safetensors` 20,843,960바이트의 SHA-256은 `7ace108c4987e7f2a99a75a445240019d1d31c2117139d1bd05ffdfd25aca738`로, 공식 Git LFS 메타데이터와 일치합니다. 설정과 라이선스는 공식 Git blob에 대조하고 SHA-256도 기록했습니다. [공식 모델 저장소 고정판](https://huggingface.co/mistralai/Timestral-5M/tree/bdd20cfc15a3fea0e4cb5ccef37f8d3ca7aa335f)
- 체크포인트는 **Modified MIT**입니다. 귀속 고지 조건과 전월 회사 또는 고용주의 월간 글로벌 연결매출 2,000만 USD 초과 사용 제한이 붙습니다. [가중치 라이선스 고정판](https://huggingface.co/mistralai/Timestral-5M/blob/bdd20cfc15a3fea0e4cb5ccef37f8d3ca7aa335f/LICENSE)
- 추론 소스는 Mistral Git 커밋 `a534bdbd244d64f3d9d743f46c7bf6fc330ed4ff`, Apache-2.0입니다. 공식 커밋의 Git 트리로 `src/timestral/*.py`와 라이선스 블롭을 대조했습니다. 각 로컬 파일 SHA는 `evidence/provenance.json`에 있습니다. 로더는 로컬 경로의 safetensors와 strict state dict를 사용합니다. [고정 추론 소스](https://github.com/mistralai/timestral/tree/a534bdbd244d64f3d9d743f46c7bf6fc330ed4ff)
- 가중치·환경·다운로드 코드 아카이브는 배포에서 제외하는 프로젝트 로컬 `.local/`에만 있습니다. 매니페스트는 소스와 증거를 결속하며 설치 파일은 포함하지 않습니다.

## 재실행과 증거

Python 3.11.4/macOS arm64에서 새 venv를 썼습니다. 공식 소스의 범위는 Python ≥3.10, torch ≥2.4, numpy ≥1.24, safetensors ≥0.4, huggingface_hub ≥0.23입니다. 실제 고정 직접 의존성과 전체 해석 버전은 `requirements.txt` 및 `evidence/requirements-lock.txt`에 있습니다. `pip check` 통과. 설치는 별도 프로젝트 venv에 `pip --isolated --disable-pip-version-check install --no-cache-dir --only-binary=:all: --index-url https://pypi.org/simple -r requirements.txt`로 수행했습니다.

이미 준비된 이 워크스페이스에서는 다음 명령을 실행합니다. 결과 파일은 새 이름이어야 합니다.

```sh
cd mad-bi/forecast_v1
python3 -B -m unittest -v
env -i HOME="$PWD/.local/empty-home" PATH=/usr/bin:/bin HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 HF_HOME="$PWD/.local/hf-cache" .local/venv/bin/python -B forecast.py --synthetic --backtest --output evidence/reproduction-new.json
```

다른 로컬 검증 복사본에서는 공식 고정 리비전의 `config.json`과 `model.safetensors`를 `.local/checkpoint/`에 받고, 같은 Git 커밋의 GitHub 공개 ZIP을 `.local/upstream.zip`에 둡니다. `python3 -B provenance.py`는 공식 트리와 비교해 소스를 새 경로로만 추출하고 체크포인트를 확인합니다. 그 후 위 명령으로 실행합니다. 공용 다운로드에서 보낸 것은 리비전 및 파일 요청뿐입니다. 합성 시계열을 포함한 데이터 전송과 인증은 0회입니다. 최초 기본 샌드박스의 DNS 실패는 `evidence/network-first.log`에 있고, 승인된 공개 다운로드로 해결했습니다.

어댑터와 저장된 실추론 기록의 자체 검사 8건이 통과했습니다. 설치 로그, 플랫폼, 라이선스, 원 SHA와 추론 종료 코드 0을 evidence에 기록했습니다. 실제 앱 연결 및 독립 검증은 다음 범위입니다.
