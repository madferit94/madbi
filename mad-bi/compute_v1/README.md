# 주간 매출 로컬 집계

프로젝트 루트에서 아래 명령으로 합성 CSV와 1A의 예제 계획을 읽습니다. 첫 명령은 전체 결과 JSON을 표준출력으로 보냅니다.

```sh
cd mad-bi/compute_v1
python3 -B compute.py fixtures/sales_80w.csv ../evidence/weekly_plan.json
python3 -B -m unittest -v
python3 -B verify_fixture.py
shasum -a 256 -c SHA256SUMS
```

입력은 UTF-8(선두 BOM 허용) CSV 한 개와 UTF-8 계획 JSON 한 개입니다. 1A의 열 판별·인용 규칙과 계획 검증기를 사용합니다. 집계와 열 판별은 같은 CSV 바이트를 사용합니다. 12주 계획만 허용하며 잘못된 형식, 모호한 열 유형, 지원하지 않는 집계나 기간은 종료 코드 2로 거절합니다. 날짜 열은 계획이 지정하며 실행기가 임의로 고르지 않습니다. 입력 상한은 CSV 100,000바이트·1000행·64열, 계획 16,384바이트입니다. 전체 이력이 5,200주를 초과하거나 12주 뷰의 시작이 ISO 연도 1보다 이르면 전체 요청을 거절합니다.

출력 포맷은 INTERCHANGE.md에 고정했습니다. 연속 달력 주마다 실측 금액만 Decimal로 합산해 지수 없는 문자열로 냅니다. 일부 행의 금액이 비면 관측된 금액만 합산합니다. 날짜 결측 행은 주 배정과 기준일에서 제외합니다. 유효한 날짜가 있으면 매출이 비어도 기준일 후보입니다. 표시 구간은 마지막 유효 날짜가 속한 월요일 포함 12주입니다. 자료가 짧으면 view 앞부분만 null로 채우고 history는 관측 범위에서 시작합니다.

verify_fixture.py는 저장된 실행 결과와 합성 설계 기대값을 대조합니다. 결과 전체는 evidence/weekly.json, 기대값 및 입력·출력 해시는 evidence/receipt.json입니다.
