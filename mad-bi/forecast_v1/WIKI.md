# Mad-BI 주간 예측 증분

Mistral Timestral-5M 고정 가중치의 실제 CPU 추론이 실행되었습니다. 인터페이스는 weekly-sales@1 history에서 weekly-forecast@1의 future 네 항목과 각 항목의 21개 분위수로 이어집니다. null은 모델 결측으로 유지되며 view는 읽지 않습니다.

합성 76→4 평가의 MAE는 P50 12.6434, 마지막 관측 기준선 19.885입니다. 별도 전체 80주 뒤 4주가 앱 결과 후보입니다. 단일 합성 실행이며 독립 검증·제품 차트 연결은 미완료입니다. 출처와 로컬 재현 명령은 REPORT.md에 있습니다.
