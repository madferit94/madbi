# MadPredict · 표 예측 (v1.8). 한 열(결과)을 다른 열들로 예측한다.
# ① 후보 모델(단일 5가지, 혼합 2가지, 기준)을 같은 나눔·같은 채점으로 재서 고르고 ② 고른 모델로 무엇이 결과를 좌우하는지 본다.
# 순서 열이 있으면 앞 시기로 학습해 뒤 시기를 맞히고, 숫자 예측에서는 전체 수준의 흐름(추세)을 뺀 변형도 함께 잰다.
# 분야별 벤치마크 결과를 “경험”으로 담아 비슷한 과제에서 무엇이 이겼는지 함께 보여 준다.
import os
# Inside the app's sandbox extra threads only slow the models down, and the CPU-count probe cannot run.
os.environ.setdefault('OMP_NUM_THREADS', '1'); os.environ.setdefault('LOKY_MAX_CPU_COUNT', '1')
import time, warnings
import numpy as np, pandas as pd
warnings.filterwarnings('ignore')

def _sig(v):
    return float(f'{float(v):.6g}')          # six significant digits whatever the unit
EXPERIENCE = [{'id': 'football_result_Bundesliga', 'field': '축구', 'title': 'Bundesliga 승·무·패', 'kind': 'class', 'rows': 3664, 'features': 46, 'categorical': 0, 'ranking': [['선형(로지스틱)', 0.8377], ['랜덤 포레스트', 0.8686], ['엑스트라 트리', 0.8857], ['k-최근접 이웃', 0.92], ['그래디언트 부스팅', 1.0529]], 'baseline': ['기준', 1.0856]}, {'id': 'football_goals_Bundesliga', 'field': '축구', 'title': 'Bundesliga 득점 수', 'kind': 'regress', 'rows': 3664, 'features': 46, 'categorical': 0, 'ranking': [['선형(릿지)', 0.7135], ['랜덤 포레스트', 0.7167], ['엑스트라 트리', 0.7225], ['그래디언트 부스팅', 0.7301], ['k-최근접 이웃', 0.821]], 'baseline': ['기준', 1.0525]}, {'id': 'football_result_EPL', 'field': '축구', 'title': 'EPL 승·무·패', 'kind': 'class', 'rows': 4560, 'features': 46, 'categorical': 0, 'ranking': [['선형(로지스틱)', 0.8679], ['랜덤 포레스트', 0.8874], ['엑스트라 트리', 0.8998], ['k-최근접 이웃', 0.9718], ['그래디언트 부스팅', 1.0265]], 'baseline': ['기준', 1.0733]}, {'id': 'football_goals_EPL', 'field': '축구', 'title': 'EPL 득점 수', 'kind': 'regress', 'rows': 4560, 'features': 46, 'categorical': 0, 'ranking': [['선형(릿지)', 0.697], ['랜덤 포레스트', 0.7074], ['엑스트라 트리', 0.7109], ['그래디언트 부스팅', 0.7236], ['k-최근접 이웃', 0.7761]], 'baseline': ['기준', 0.9941]}, {'id': 'football_result_LaLiga', 'field': '축구', 'title': 'LaLiga 승·무·패', 'kind': 'class', 'rows': 4556, 'features': 46, 'categorical': 0, 'ranking': [['선형(로지스틱)', 0.8937], ['랜덤 포레스트', 0.9049], ['엑스트라 트리', 0.9053], ['k-최근접 이웃', 1.0029], ['그래디언트 부스팅', 1.0641]], 'baseline': ['기준', 1.0889]}, {'id': 'football_goals_LaLiga', 'field': '축구', 'title': 'LaLiga 득점 수', 'kind': 'regress', 'rows': 4556, 'features': 46, 'categorical': 0, 'ranking': [['선형(릿지)', 0.6479], ['엑스트라 트리', 0.6498], ['랜덤 포레스트', 0.6514], ['그래디언트 부스팅', 0.6561], ['k-최근접 이웃', 0.7194]], 'baseline': ['기준', 0.8658]}, {'id': 'football_result_Ligue1', 'field': '축구', 'title': 'Ligue1 승·무·패', 'kind': 'class', 'rows': 4058, 'features': 46, 'categorical': 0, 'ranking': [['선형(로지스틱)', 0.8501], ['랜덤 포레스트', 0.8836], ['엑스트라 트리', 0.8862], ['k-최근접 이웃', 0.9461], ['그래디언트 부스팅', 1.0599]], 'baseline': ['기준', 1.0761]}, {'id': 'football_goals_Ligue1', 'field': '축구', 'title': 'Ligue1 득점 수', 'kind': 'regress', 'rows': 4058, 'features': 46, 'categorical': 0, 'ranking': [['선형(릿지)', 0.6771], ['랜덤 포레스트', 0.6934], ['엑스트라 트리', 0.6935], ['그래디언트 부스팅', 0.7074], ['k-최근접 이웃', 0.7608]], 'baseline': ['기준', 0.9322]}, {'id': 'football_result_SerieA', 'field': '축구', 'title': 'SerieA 승·무·패', 'kind': 'class', 'rows': 4556, 'features': 46, 'categorical': 0, 'ranking': [['선형(로지스틱)', 0.8856], ['랜덤 포레스트', 0.9088], ['엑스트라 트리', 0.9198], ['k-최근접 이웃', 0.9755], ['그래디언트 부스팅', 1.0714]], 'baseline': ['기준', 1.0976]}, {'id': 'football_goals_SerieA', 'field': '축구', 'title': 'SerieA 득점 수', 'kind': 'regress', 'rows': 4556, 'features': 46, 'categorical': 0, 'ranking': [['선형(릿지)', 0.6477], ['엑스트라 트리', 0.6551], ['랜덤 포레스트', 0.6553], ['그래디언트 부스팅', 0.6609], ['k-최근접 이웃', 0.7329]], 'baseline': ['기준', 0.8493]}, {'id': 'football_xg', 'field': '축구', 'title': '경기 기록으로 xG', 'kind': 'regress', 'rows': 21394, 'features': 45, 'categorical': 1, 'ranking': [['선형(릿지)', 0.4111], ['그래디언트 부스팅', 0.4201], ['엑스트라 트리', 0.4227], ['랜덤 포레스트', 0.4267], ['k-최근접 이웃', 0.5126]], 'baseline': ['기준', 0.7273]}, {'id': 'football_win_style', 'field': '축구', 'title': '경기 스타일만으로 승리 여부', 'kind': 'class', 'rows': 21394, 'features': 13, 'categorical': 1, 'ranking': [['선형(로지스틱)', 0.5751], ['랜덤 포레스트', 0.582], ['엑스트라 트리', 0.5838], ['그래디언트 부스팅', 0.6026], ['k-최근접 이웃', 0.6038]], 'baseline': ['기준', 0.6601]}, {'id': 'f1_position', 'field': 'F1', 'title': '예선 순위', 'kind': 'regress', 'rows': 1833, 'features': 6, 'categorical': 3, 'ranking': [['랜덤 포레스트', 2.3127], ['엑스트라 트리', 2.3175], ['그래디언트 부스팅', 2.3984], ['k-최근접 이웃', 2.7822], ['선형(릿지)', 2.9155]], 'baseline': ['기준', 5.2014]}, {'id': 'f1_gap', 'field': 'F1', 'title': '폴 기록과의 격차(%)', 'kind': 'regress', 'rows': 1790, 'features': 6, 'categorical': 3, 'ranking': [['그래디언트 부스팅', 0.6647], ['랜덤 포레스트', 0.6783], ['엑스트라 트리', 0.6999], ['k-최근접 이웃', 0.7182], ['선형(릿지)', 0.7555]], 'baseline': ['기준', 0.9916]}, {'id': 'f1_top10', 'field': 'F1', 'title': '예선 10위 안 진입', 'kind': 'class', 'rows': 1833, 'features': 6, 'categorical': 3, 'ranking': [['선형(로지스틱)', 0.2837], ['랜덤 포레스트', 0.2946], ['k-최근접 이웃', 0.3041], ['엑스트라 트리', 0.3422], ['그래디언트 부스팅', 0.4034]], 'baseline': ['기준', 0.6938]}, {'id': 'retail_repurchase', 'field': '소매', 'title': '90일 안 재구매', 'kind': 'class', 'rows': 7717, 'features': 8, 'categorical': 1, 'ranking': [['엑스트라 트리', 0.5927], ['랜덤 포레스트', 0.5963], ['선형(로지스틱)', 0.6006], ['k-최근접 이웃', 0.6291], ['그래디언트 부스팅', 0.6933]], 'baseline': ['기준', 0.6888]}, {'id': 'retail_spend', 'field': '소매', 'title': '다음 90일 구매액(로그)', 'kind': 'regress', 'rows': 7717, 'features': 8, 'categorical': 1, 'ranking': [['엑스트라 트리', 2.4273], ['랜덤 포레스트', 2.4424], ['그래디언트 부스팅', 2.4592], ['k-최근접 이웃', 2.4624], ['선형(릿지)', 2.4646]], 'baseline': ['기준', 3.0497]}, {'id': 'retail_bigspender', 'field': '소매', 'title': '다음 90일 상위 20% 고객', 'kind': 'class', 'rows': 7717, 'features': 8, 'categorical': 1, 'ranking': [['랜덤 포레스트', 0.2189], ['엑스트라 트리', 0.2294], ['선형(로지스틱)', 0.2419], ['그래디언트 부스팅', 0.2742], ['k-최근접 이웃', 0.508]], 'baseline': ['기준', 0.352]}, {'id': 'kbo_bat_war', 'field': '야구(KBO)', 'title': '타자 다음 시즌 WAR', 'kind': 'regress', 'rows': 325, 'features': 9, 'categorical': 0, 'ranking': [['랜덤 포레스트', 1.3456], ['선형(릿지)', 1.3512], ['엑스트라 트리', 1.3526], ['k-최근접 이웃', 1.406], ['그래디언트 부스팅', 1.5009]], 'baseline': ['기준', 1.6665]}, {'id': 'kbo_bat_wrc', 'field': '야구(KBO)', 'title': '타자 다음 시즌 wRC+', 'kind': 'regress', 'rows': 325, 'features': 9, 'categorical': 0, 'ranking': [['선형(릿지)', 17.9227], ['엑스트라 트리', 18.3803], ['랜덤 포레스트', 18.4653], ['k-최근접 이웃', 19.1455], ['그래디언트 부스팅', 20.2262]], 'baseline': ['기준', 22.7781]}, {'id': 'kbo_bat_iso', 'field': '야구(KBO)', 'title': '타자 다음 시즌 장타력(ISO)', 'kind': 'regress', 'rows': 325, 'features': 9, 'categorical': 0, 'ranking': [['엑스트라 트리', 0.035], ['k-최근접 이웃', 0.035], ['선형(릿지)', 0.035], ['랜덤 포레스트', 0.0366], ['그래디언트 부스팅', 0.0386]], 'baseline': ['기준', 0.0498]}, {'id': 'kbo_bat_plays', 'field': '야구(KBO)', 'title': '타자 다음 시즌 1군 출전 여부', 'kind': 'class', 'rows': 835, 'features': 9, 'categorical': 0, 'ranking': [['엑스트라 트리', 0.4586], ['랜덤 포레스트', 0.4647], ['k-최근접 이웃', 0.4836], ['선형(로지스틱)', 0.4895], ['그래디언트 부스팅', 0.7464]], 'baseline': ['기준', 0.5096]}, {'id': 'kbo_pit_war', 'field': '야구(KBO)', 'title': '투수 다음 시즌 WAR', 'kind': 'regress', 'rows': 261, 'features': 10, 'categorical': 0, 'ranking': [['선형(릿지)', 0.715], ['엑스트라 트리', 0.7312], ['랜덤 포레스트', 0.7322], ['k-최근접 이웃', 0.7424], ['그래디언트 부스팅', 0.7952]], 'baseline': ['기준', 0.9778]}, {'id': 'kbo_pit_fip', 'field': '야구(KBO)', 'title': '투수 다음 시즌 FIP', 'kind': 'regress', 'rows': 261, 'features': 10, 'categorical': 0, 'ranking': [['k-최근접 이웃', 0.9366], ['엑스트라 트리', 0.9984], ['랜덤 포레스트', 1.0642], ['선형(릿지)', 1.1176], ['그래디언트 부스팅', 1.2669]], 'baseline': ['기준', 0.7556]}, {'id': 'kbo_pit_k9', 'field': '야구(KBO)', 'title': '투수 다음 시즌 탈삼진율(K/9)', 'kind': 'regress', 'rows': 261, 'features': 10, 'categorical': 0, 'ranking': [['선형(릿지)', 1.1837], ['랜덤 포레스트', 1.2435], ['엑스트라 트리', 1.2618], ['k-최근접 이웃', 1.3112], ['그래디언트 부스팅', 1.4048]], 'baseline': ['기준', 1.4106]}, {'id': 'kbo_pit_plays', 'field': '야구(KBO)', 'title': '투수 다음 시즌 1군 출전 여부', 'kind': 'class', 'rows': 821, 'features': 10, 'categorical': 0, 'ranking': [['엑스트라 트리', 0.6106], ['k-최근접 이웃', 0.615], ['랜덤 포레스트', 0.6187], ['선형(로지스틱)', 0.625], ['그래디언트 부스팅', 0.789]], 'baseline': ['기준', 0.6256]}, {'id': 'kbo_bat_regular', 'field': '야구(KBO)', 'title': '타자 다음 시즌 주전(300타석 이상) 여부', 'kind': 'class', 'rows': 550, 'features': 9, 'categorical': 0, 'ranking': [['엑스트라 트리', 0.5066], ['랜덤 포레스트', 0.508], ['선형(로지스틱)', 0.5439], ['k-최근접 이웃', 0.7397], ['그래디언트 부스팅', 0.7775]], 'baseline': ['기준', 0.6762]}, {'id': 'mlb_bat_ops', 'field': '야구(MLB)', 'title': 'MLB 타자 다음 시즌 OPS', 'kind': 'regress', 'rows': 4270, 'features': 12, 'categorical': 0, 'ranking': [['선형(릿지)', 0.0652], ['엑스트라 트리', 0.0653], ['k-최근접 이웃', 0.066], ['랜덤 포레스트', 0.0661], ['그래디언트 부스팅', 0.0671]], 'baseline': ['기준', 0.0759]}, {'id': 'mlb_bat_iso', 'field': '야구(MLB)', 'title': 'MLB 타자 다음 시즌 장타력(ISO)', 'kind': 'regress', 'rows': 4270, 'features': 12, 'categorical': 0, 'ranking': [['선형(릿지)', 0.0329], ['엑스트라 트리', 0.0332], ['랜덤 포레스트', 0.0334], ['그래디언트 부스팅', 0.0336], ['k-최근접 이웃', 0.0341]], 'baseline': ['기준', 0.0434]}, {'id': 'mlb_bat_so', 'field': '야구(MLB)', 'title': 'MLB 타자 다음 시즌 삼진율', 'kind': 'regress', 'rows': 4270, 'features': 12, 'categorical': 0, 'ranking': [['선형(릿지)', 0.0238], ['엑스트라 트리', 0.0245], ['랜덤 포레스트', 0.0247], ['그래디언트 부스팅', 0.0252], ['k-최근접 이웃', 0.0279]], 'baseline': ['기준', 0.0511]}, {'id': 'mlb_bat_hr', 'field': '야구(MLB)', 'title': 'MLB 타자 다음 시즌 홈런 비율', 'kind': 'regress', 'rows': 4270, 'features': 12, 'categorical': 0, 'ranking': [['선형(릿지)', 0.009], ['엑스트라 트리', 0.009], ['랜덤 포레스트', 0.0091], ['그래디언트 부스팅', 0.0092], ['k-최근접 이웃', 0.0092]], 'baseline': ['기준', 0.0124]}, {'id': 'mlb_bat_plays', 'field': '야구(MLB)', 'title': 'MLB 타자 다음 시즌 출전 여부', 'kind': 'class', 'rows': 9712, 'features': 12, 'categorical': 0, 'ranking': [['엑스트라 트리', 0.3286], ['랜덤 포레스트', 0.3302], ['선형(로지스틱)', 0.3409], ['그래디언트 부스팅', 0.3485], ['k-최근접 이웃', 0.4064]], 'baseline': ['기준', 0.4226]}, {'id': 'mlb_bat_regular', 'field': '야구(MLB)', 'title': 'MLB 타자 다음 시즌 주전(400타석 이상) 여부', 'kind': 'class', 'rows': 7059, 'features': 12, 'categorical': 0, 'ranking': [['선형(로지스틱)', 0.4486], ['엑스트라 트리', 0.4735], ['랜덤 포레스트', 0.4762], ['그래디언트 부스팅', 0.4824], ['k-최근접 이웃', 0.5416]], 'baseline': ['기준', 0.6829]}, {'id': 'mlb_pit_era', 'field': '야구(MLB)', 'title': 'MLB 투수 다음 시즌 ERA', 'kind': 'regress', 'rows': 4175, 'features': 10, 'categorical': 0, 'ranking': [['선형(릿지)', 0.8185], ['랜덤 포레스트', 0.8335], ['k-최근접 이웃', 0.8337], ['엑스트라 트리', 0.8343], ['그래디언트 부스팅', 0.8468]], 'baseline': ['기준', 0.946]}, {'id': 'mlb_pit_fip', 'field': '야구(MLB)', 'title': 'MLB 투수 다음 시즌 FIP', 'kind': 'regress', 'rows': 4175, 'features': 10, 'categorical': 0, 'ranking': [['선형(릿지)', 0.5981], ['엑스트라 트리', 0.6024], ['랜덤 포레스트', 0.6069], ['그래디언트 부스팅', 0.6135], ['k-최근접 이웃', 0.6178]], 'baseline': ['기준', 0.7552]}, {'id': 'mlb_pit_k9', 'field': '야구(MLB)', 'title': 'MLB 투수 다음 시즌 탈삼진율(K/9)', 'kind': 'regress', 'rows': 4175, 'features': 10, 'categorical': 0, 'ranking': [['선형(릿지)', 1.0668], ['엑스트라 트리', 1.0714], ['랜덤 포레스트', 1.0741], ['그래디언트 부스팅', 1.1085], ['k-최근접 이웃', 1.1635]], 'baseline': ['기준', 1.7635]}, {'id': 'mlb_pit_plays', 'field': '야구(MLB)', 'title': 'MLB 투수 다음 시즌 출전 여부', 'kind': 'class', 'rows': 8672, 'features': 10, 'categorical': 0, 'ranking': [['선형(로지스틱)', 0.3741], ['랜덤 포레스트', 0.3805], ['엑스트라 트리', 0.3806], ['그래디언트 부스팅', 0.4169], ['k-최근접 이웃', 0.6352]], 'baseline': ['기준', 0.4752]}, {'id': 'mlb_pit_workhorse', 'field': '야구(MLB)', 'title': 'MLB 투수 다음 시즌 100이닝 이상 여부', 'kind': 'class', 'rows': 6656, 'features': 10, 'categorical': 0, 'ranking': [['엑스트라 트리', 0.3109], ['랜덤 포레스트', 0.3127], ['선형(로지스틱)', 0.3154], ['그래디언트 부스팅', 0.3318], ['k-최근접 이웃', 0.3984]], 'baseline': ['기준', 0.6026]}, {'id': 'retail_orders', 'field': '소매', 'title': '다음 90일 주문 횟수', 'kind': 'regress', 'rows': 7717, 'features': 8, 'categorical': 1, 'ranking': [['k-최근접 이웃', 1.039], ['엑스트라 트리', 1.0488], ['랜덤 포레스트', 1.0599], ['선형(릿지)', 1.0657], ['그래디언트 부스팅', 1.1382]], 'baseline': ['기준', 1.3108]}, {'id': 'retail_churn180', 'field': '소매', 'title': '180일 동안 재구매 없음(이탈)', 'kind': 'class', 'rows': 5662, 'features': 8, 'categorical': 1, 'ranking': [['랜덤 포레스트', 0.5284], ['엑스트라 트리', 0.5387], ['선형(로지스틱)', 0.5633], ['k-최근접 이웃', 0.5814], ['그래디언트 부스팅', 0.5859]], 'baseline': ['기준', 0.6183]}, {'id': 'retail_product_qty', 'field': '소매', 'title': '상품별 다음 30일 판매 수량(로그)', 'kind': 'regress', 'rows': 18584, 'features': 9, 'categorical': 0, 'ranking': [['랜덤 포레스트', 0.7801], ['엑스트라 트리', 0.7828], ['그래디언트 부스팅', 0.7913], ['k-최근접 이웃', 0.839], ['선형(릿지)', 1.0388]], 'baseline': ['기준', 1.6255]}, {'id': 'retail_product_sells', 'field': '소매', 'title': '상품이 다음 30일에 팔리는지', 'kind': 'class', 'rows': 18584, 'features': 9, 'categorical': 0, 'ranking': [['엑스트라 트리', 0.1367], ['선형(로지스틱)', 0.1444], ['그래디언트 부스팅', 0.1533], ['랜덤 포레스트', 0.1539], ['k-최근접 이웃', 0.314]], 'baseline': ['기준', 0.2208]}, {'id': 'bike_hour', 'field': '교통·수요', 'title': '시간별 자전거 대여 수(워싱턴)', 'kind': 'regress', 'rows': 17379, 'features': 10, 'categorical': 1, 'ranking': [['그래디언트 부스팅', 88.387], ['랜덤 포레스트', 89.0366], ['엑스트라 트리', 90.5322], ['k-최근접 이웃', 117.491], ['선형(릿지)', 136.1722]], 'baseline': ['기준', 190.2895]}, {'id': 'bike_busy', 'field': '교통·수요', 'title': '대여가 몰리는 시간인지', 'kind': 'class', 'rows': 17379, 'features': 10, 'categorical': 1, 'ranking': [['랜덤 포레스트', 0.4506], ['엑스트라 트리', 0.475], ['k-최근접 이웃', 0.5349], ['그래디언트 부스팅', 0.5543], ['선형(로지스틱)', 0.585]], 'baseline': ['기준', 0.7893]}, {'id': 'seoul_bike_hour', 'field': '교통·수요', 'title': '시간별 따릉이 대여 수(서울)', 'kind': 'regress', 'rows': 8465, 'features': 11, 'categorical': 1, 'ranking': [['그래디언트 부스팅', 212.8501], ['랜덤 포레스트', 225.6542], ['엑스트라 트리', 228.9526], ['k-최근접 이웃', 300.8056], ['선형(릿지)', 375.1201]], 'baseline': ['기준', 595.3844]}, {'id': 'metro_traffic', 'field': '교통·수요', 'title': '시간별 고속도로 교통량', 'kind': 'regress', 'rows': 40575, 'features': 9, 'categorical': 1, 'ranking': [['그래디언트 부스팅', 271.8278], ['랜덤 포레스트', 278.8916], ['엑스트라 트리', 330.1216], ['k-최근접 이웃', 783.9584], ['선형(릿지)', 1575.6285]], 'baseline': ['기준', 1723.8749]}, {'id': 'air_co', 'field': '환경', 'title': '센서 값으로 일산화탄소 농도', 'kind': 'regress', 'rows': 7674, 'features': 9, 'categorical': 0, 'ranking': [['엑스트라 트리', 0.4174], ['랜덤 포레스트', 0.4231], ['선형(릿지)', 0.4341], ['그래디언트 부스팅', 0.4467], ['k-최근접 이웃', 0.4805]], 'baseline': ['기준', 1.0843]}, {'id': 'air_no2', 'field': '환경', 'title': '센서 값으로 이산화질소 농도', 'kind': 'regress', 'rows': 7715, 'features': 9, 'categorical': 0, 'ranking': [['랜덤 포레스트', 22.7817], ['k-최근접 이웃', 23.0752], ['엑스트라 트리', 23.284], ['그래디언트 부스팅', 23.9275], ['선형(릿지)', 25.2188]], 'baseline': ['기준', 51.6871]}, {'id': 'beijing_pm25', 'field': '환경', 'title': '날씨로 초미세먼지 농도(베이징)', 'kind': 'regress', 'rows': 41757, 'features': 9, 'categorical': 1, 'ranking': [['그래디언트 부스팅', 47.3669], ['랜덤 포레스트', 48.4248], ['엑스트라 트리', 49.9765], ['k-최근접 이웃', 55.1604], ['선형(릿지)', 58.2735]], 'baseline': ['기준', 66.5129]}, {'id': 'beijing_bad_air', 'field': '환경', 'title': '매우 나쁨(150 초과) 여부', 'kind': 'class', 'rows': 41757, 'features': 9, 'categorical': 1, 'ranking': [['랜덤 포레스트', 0.3905], ['그래디언트 부스팅', 0.4046], ['엑스트라 트리', 0.4112], ['선형(로지스틱)', 0.425], ['k-최근접 이웃', 0.4403]], 'baseline': ['기준', 0.5138]}, {'id': 'appliances_energy', 'field': '에너지', 'title': '실내외 온습도로 가전 전력 사용량(로그)', 'kind': 'regress', 'rows': 19735, 'features': 26, 'categorical': 0, 'ranking': [['선형(릿지)', 0.3895], ['엑스트라 트리', 0.4251], ['k-최근접 이웃', 0.4356], ['랜덤 포레스트', 0.4587], ['그래디언트 부스팅', 0.4617]], 'baseline': ['기준', 0.396]}, {'id': 'power_next_hour', 'field': '에너지', 'title': '가구 전력: 다음 한 시간 사용량', 'kind': 'regress', 'rows': 33418, 'features': 6, 'categorical': 0, 'ranking': [['랜덤 포레스트', 0.3637], ['그래디언트 부스팅', 0.3645], ['엑스트라 트리', 0.3655], ['k-최근접 이웃', 0.3821], ['선형(릿지)', 0.3937]], 'baseline': ['기준', 0.6648]}, {'id': 'bank_term_deposit', 'field': '금융·마케팅', 'title': '전화 권유로 정기예금에 가입하는지', 'kind': 'class', 'rows': 41188, 'features': 19, 'categorical': 10, 'ranking': [['선형(로지스틱)', 0.5328], ['엑스트라 트리', 0.5652], ['랜덤 포레스트', 0.5701], ['그래디언트 부스팅', 0.8603], ['k-최근접 이웃', 0.9067]], 'baseline': ['기준', 0.7359]}, {'id': 'bank_term_deposit_person', 'field': '금융·마케팅', 'title': '고객 정보만으로 가입 여부(경기 지표 없이)', 'kind': 'class', 'rows': 41188, 'features': 11, 'categorical': 7, 'ranking': [['랜덤 포레스트', 0.6044], ['엑스트라 트리', 0.6232], ['선형(로지스틱)', 0.6409], ['그래디언트 부스팅', 0.6857], ['k-최근접 이웃', 1.8661]], 'baseline': ['기준', 0.7378]}, {'id': 'adult_income', 'field': '인구·소득', 'title': '연 소득 5만 달러 초과 여부', 'kind': 'class', 'rows': 32561, 'features': 11, 'categorical': 6, 'ranking': [['랜덤 포레스트', 0.3103], ['그래디언트 부스팅', 0.3138], ['선형(로지스틱)', 0.3208], ['엑스트라 트리', 0.3397], ['k-최근접 이웃', 0.4182]], 'baseline': ['기준', 0.5537]}, {'id': 'adult_hours', 'field': '인구·소득', 'title': '주당 근로 시간', 'kind': 'regress', 'rows': 32561, 'features': 9, 'categorical': 5, 'ranking': [['랜덤 포레스트', 7.3384], ['엑스트라 트리', 7.3886], ['그래디언트 부스팅', 7.4085], ['k-최근접 이웃', 7.5053], ['선형(릿지)', 7.7659]], 'baseline': ['기준', 7.3191]}, {'id': 'wine_quality', 'field': '식품', 'title': '성분으로 와인 품질 점수', 'kind': 'regress', 'rows': 6497, 'features': 12, 'categorical': 1, 'ranking': [['랜덤 포레스트', 0.451], ['엑스트라 트리', 0.4613], ['그래디언트 부스팅', 0.4746], ['k-최근접 이웃', 0.5554], ['선형(릿지)', 0.574]], 'baseline': ['기준', 0.639]}, {'id': 'wine_good', 'field': '식품', 'title': '좋은 와인(7점 이상) 여부', 'kind': 'class', 'rows': 6497, 'features': 12, 'categorical': 1, 'ranking': [['랜덤 포레스트', 0.298], ['그래디언트 부스팅', 0.3021], ['엑스트라 트리', 0.3293], ['선형(로지스틱)', 0.3784], ['k-최근접 이웃', 0.4177]], 'baseline': ['기준', 0.4895]}, {'id': 'shoppers_purchase', 'field': '전자상거래', 'title': '방문 기록 전체로 본 구매 여부(방문이 끝난 뒤의 설명)', 'kind': 'class', 'rows': 12330, 'features': 13, 'categorical': 2, 'ranking': [['랜덤 포레스트', 0.2235], ['그래디언트 부스팅', 0.2314], ['엑스트라 트리', 0.2709], ['선형(로지스틱)', 0.2818], ['k-최근접 이웃', 0.4507]], 'baseline': ['기준', 0.4305]}, {'id': 'shoppers_purchase_early', 'field': '전자상거래', 'title': '방문 기록 전체로 본 구매 여부(페이지 가치 없이)', 'kind': 'class', 'rows': 12330, 'features': 12, 'categorical': 2, 'ranking': [['랜덤 포레스트', 0.3552], ['엑스트라 트리', 0.3623], ['선형(로지스틱)', 0.3784], ['그래디언트 부스팅', 0.3814], ['k-최근접 이웃', 0.583]], 'baseline': ['기준', 0.4259]}, {'id': 'machine_failure', 'field': '제조', 'title': '설비 고장 여부', 'kind': 'class', 'rows': 10000, 'features': 6, 'categorical': 1, 'ranking': [['그래디언트 부스팅', 0.0685], ['랜덤 포레스트', 0.0696], ['엑스트라 트리', 0.0776], ['선형(로지스틱)', 0.09], ['k-최근접 이웃', 0.1237]], 'baseline': ['기준', 0.1456]}, {'id': 'machine_torque', 'field': '제조', 'title': '회전수·온도로 토크', 'kind': 'regress', 'rows': 10000, 'features': 5, 'categorical': 1, 'ranking': [['랜덤 포레스트', 3.0176], ['그래디언트 부스팅', 3.0499], ['엑스트라 트리', 3.1529], ['k-최근접 이웃', 3.2895], ['선형(릿지)', 3.6359]], 'baseline': ['기준', 8.0057]}, {'id': 'diabetes_readmit', 'field': '의료', 'title': '30일 안 재입원 여부', 'kind': 'class', 'rows': 101766, 'features': 18, 'categorical': 10, 'ranking': [['선형(로지스틱)', 0.3288], ['랜덤 포레스트', 0.3308], ['엑스트라 트리', 0.3337], ['그래디언트 부스팅', 0.354], ['k-최근접 이웃', 0.5285]], 'baseline': ['기준', 0.3408]}, {'id': 'student_final', 'field': '교육', 'title': '생활·가정 정보로 기말 성적(중간 성적 없이)', 'kind': 'regress', 'rows': 649, 'features': 30, 'categorical': 17, 'ranking': [['랜덤 포레스트', 2.1361], ['k-최근접 이웃', 2.1635], ['선형(릿지)', 2.2144], ['엑스트라 트리', 2.2173], ['그래디언트 부스팅', 2.2436]], 'baseline': ['기준', 2.4945]}, {'id': 'student_final_with_g1', 'field': '교육', 'title': '1학기 성적을 알고 기말 성적', 'kind': 'regress', 'rows': 649, 'features': 31, 'categorical': 17, 'ranking': [['랜덤 포레스트', 1.0466], ['그래디언트 부스팅', 1.1722], ['선형(릿지)', 1.1951], ['엑스트라 트리', 1.2039], ['k-최근접 이웃', 1.542]], 'baseline': ['기준', 2.375]}, {'id': 'abalone_rings', 'field': '생물', 'title': '크기·무게로 전복 나이(나이테 수)', 'kind': 'regress', 'rows': 4177, 'features': 8, 'categorical': 1, 'ranking': [['랜덤 포레스트', 1.5714], ['엑스트라 트리', 1.5885], ['그래디언트 부스팅', 1.6149], ['선형(릿지)', 1.6201], ['k-최근접 이웃', 1.6279]], 'baseline': ['기준', 2.4672]}, {'id': 'wb_next_unemployment', 'field': '경제', 'title': '나라별 다음 해 실업률', 'kind': 'regress', 'rows': 5823, 'features': 10, 'categorical': 0, 'ranking': [['선형(릿지)', 0.7149], ['랜덤 포레스트', 0.761], ['그래디언트 부스팅', 0.7649], ['엑스트라 트리', 0.775], ['k-최근접 이웃', 1.3005]], 'baseline': ['기준', 4.0723]}, {'id': 'wb_recession', 'field': '경제', 'title': '다음 해 역성장 여부', 'kind': 'class', 'rows': 6545, 'features': 10, 'categorical': 0, 'ranking': [['선형(로지스틱)', 0.5196], ['엑스트라 트리', 0.52], ['랜덤 포레스트', 0.5868], ['그래디언트 부스팅', 0.6375], ['k-최근접 이웃', 0.8892]], 'baseline': ['기준', 0.5151]}, {'id': 'diabetes_stay', 'field': '의료', 'title': '입원 일수', 'kind': 'regress', 'rows': 101766, 'features': 9, 'categorical': 5, 'ranking': [['선형(릿지)', 2.2947], ['그래디언트 부스팅', 2.3198], ['랜덤 포레스트', 2.3311], ['엑스트라 트리', 2.3445], ['k-최근접 이웃', 2.3736]], 'baseline': ['기준', 2.1537]}, {'id': 'wb_next_growth', 'field': '경제', 'title': '나라별 다음 해 경제 성장률', 'kind': 'regress', 'rows': 6470, 'features': 10, 'categorical': 0, 'ranking': [['엑스트라 트리', 3.6423], ['k-최근접 이웃', 3.6969], ['랜덤 포레스트', 3.752], ['선형(릿지)', 3.7619], ['그래디언트 부스팅', 3.8541]], 'baseline': ['기준', 3.8241]}, {'id': 'wb_next_inflation', 'field': '경제', 'title': '나라별 다음 해 물가 상승률', 'kind': 'regress', 'rows': 5324, 'features': 10, 'categorical': 0, 'ranking': [['랜덤 포레스트', 3.0477], ['엑스트라 트리', 3.0515], ['k-최근접 이웃', 3.1966], ['선형(릿지)', 3.4821], ['그래디언트 부스팅', 3.9062]], 'baseline': ['기준', 4.2203]}]

from sklearn.compose import ColumnTransformer
from sklearn.dummy import DummyClassifier, DummyRegressor
from sklearn.ensemble import ExtraTreesClassifier, ExtraTreesRegressor, HistGradientBoostingClassifier, HistGradientBoostingRegressor, RandomForestClassifier, RandomForestRegressor
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import accuracy_score, balanced_accuracy_score, log_loss, mean_absolute_error, r2_score
from sklearn.model_selection import KFold, StratifiedKFold
try: from sklearn.model_selection import StratifiedGroupKFold
except ImportError: StratifiedGroupKFold = None          # scikit-learn before 1.0: identical rows are split as before
from sklearn.neighbors import KNeighborsClassifier, KNeighborsRegressor
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

def _prep(num, cat, scale):
    parts = [('num', make_pipeline(SimpleImputer(strategy='median'), *([StandardScaler()] if scale else [])), num)] if num else []
    if cat: parts.append(('cat', make_pipeline(SimpleImputer(strategy='most_frequent'), OneHotEncoder(handle_unknown='ignore', min_frequency=5, sparse_output=False)), cat))
    return ColumnTransformer(parts)

def _models(cls, num, cat, rows):
    k = int(min(75, max(5, rows // 10)))        # settings with the smallest average distance to each task's best setting over the benchmark: strong regularisation, wide neighbourhoods, leaf 3 forests, fast boosting
    P = lambda s: _prep(num, cat, s)
    if cls: return {'기준(가장 흔한 값)': DummyClassifier(strategy='prior'), '선형(로지스틱)': make_pipeline(P(True), LogisticRegression(max_iter=1000, C=0.1)),
        'k-최근접 이웃': make_pipeline(P(True), KNeighborsClassifier(k)), '랜덤 포레스트': make_pipeline(P(False), RandomForestClassifier(100, min_samples_leaf=3, max_features='sqrt', random_state=0)),
        '엑스트라 트리': make_pipeline(P(False), ExtraTreesClassifier(100, min_samples_leaf=3, max_features='sqrt', random_state=0)),
        '그래디언트 부스팅': make_pipeline(P(False), HistGradientBoostingClassifier(max_iter=100, learning_rate=0.1, random_state=0))}
    return {'기준(가운데 값)': DummyRegressor(strategy='median'), '선형(릿지)': make_pipeline(P(True), Ridge(10.0)),
        'k-최근접 이웃': make_pipeline(P(True), KNeighborsRegressor(k)), '랜덤 포레스트': make_pipeline(P(False), RandomForestRegressor(100, min_samples_leaf=3, max_features=0.5, random_state=0)),
        '엑스트라 트리': make_pipeline(P(False), ExtraTreesRegressor(100, min_samples_leaf=3, max_features=0.5, random_state=0)),
        '그래디언트 부스팅': make_pipeline(P(False), HistGradientBoostingRegressor(max_iter=100, learning_rate=0.1, random_state=0))}

def _similar(cls, rows, feats, cat_share, known):
    """Past tasks of the same kind (benchmark + runs on this Mac), nearest first by size, width and share of categorical columns.
    The same task run several times on this Mac is listed once (its nearest run)."""
    same = [e for e in known if (e['kind'] == 'class') == cls and e.get('rows') and e.get('features')]
    dist = lambda e: abs(np.log10(max(e['rows'], 1)) - np.log10(max(rows, 1))) + abs(np.log10(e['features']) - np.log10(max(feats, 1))) + abs(e['categorical'] / e['features'] - cat_share)
    seen, out = set(), []
    for e in sorted(same, key=dist):
        if (e.get('field'), e['title']) not in seen: seen.add((e.get('field'), e['title'])); out.append(e)
    return out

def _n(x):
    return f'{x:,.0f}' if abs(x) >= 100 else f'{x:,.3g}'          # 741 rather than 740.6 or 7.4e+02

def _line(t, v):
    """Straight line of v against t; flat when every t is the same (one period only)."""
    return np.polyfit(t, v, 1) if np.ptp(t) > 0 else np.array([0.0, float(np.mean(v))])

def _date_like(df, skip, named=True):
    """A column that both is named like an order (date, season, round…) and whose values really read as one."""
    for c in df.columns:          # real dates first, whatever the column is called
        if c in skip: continue
        if pd.api.types.is_datetime64_any_dtype(df[c]): return c
        if df[c].dtype == object and df[c].nunique() > 10:
            with warnings.catch_warnings():
                warnings.simplefilter('ignore'); when = pd.to_datetime(df[c].head(200), errors='coerce')
            if when.notna().mean() >= 0.95: return c
    if not named: return None          # only columns whose values are dates
    for c in df.columns:
        if c in skip: continue
        words = [w for w in __import__('re').split(r'[^a-z가-힣]+', str(c).lower()) if w]
        named = any(w in ('date', 'time', 'day', 'week', 'month', 'year', 'season', 'round', 'datetime', 'timestamp') for w in words) or any(k in str(c) for k in ('날짜', '일자', '시즌', '연도', '회차', '주차'))
        if named and df[c].nunique() > 1:
            key = _order_key(df[c])
            if key is not None and _in_file_order(key): return c          # time_in_hospital, hours-per-week: the word only, rows not arranged by it
    return None

def _in_file_order(key):
    """The rows are arranged by this key: nearly every step to the next row keeps one direction (one series, or one per group)."""
    k = key.dropna().to_numpy(dtype=float)
    if len(k) < 3: return False
    d = np.diff(k)
    return max((d >= 0).mean(), (d <= 0).mean()) >= 0.9

def _numbering(col):
    """A row-number column: whole numbers, all different, only going up in file order, with few gaps (1, 2, 3 … or 1001, 1002 …)."""
    s = pd.to_numeric(col, errors='coerce')
    if len(s) < 20 or s.isna().any() or not ((s % 1) == 0).all() or not s.is_unique or not s.is_monotonic_increasing: return False
    return s.iloc[-1] - s.iloc[0] + 1 <= 1.5 * len(s)

def _order_key(col):
    num = pd.to_numeric(col, errors='coerce')
    if num.notna().sum() >= col.notna().sum() * 0.98: return num
    with warnings.catch_warnings():
        warnings.simplefilter('ignore')
        try: when = pd.to_datetime(col, errors='coerce', utc=True, format='mixed')       # utc: mixed offsets parse too; mixed: date-only and date-time together
        except (TypeError, ValueError): when = pd.to_datetime(col, errors='coerce', utc=True)
    if when.notna().sum() >= col.notna().sum() * 0.9: return when.dt.tz_localize(None).astype('int64').where(when.notna()) / 1e9
    if col.astype(str).str.match(r'^\d{4}-\d{1,2}-\d{1,2}').mean() > 0.5: return None          # dates that would not parse: never read just the year
    lead = pd.to_numeric(col.astype(str).str.extract(r'^\D{0,3}(\d+)')[0], errors='coerce')        # "2023/24", "R12", "제3회"
    if lead.notna().sum() >= col.notna().sum() * 0.98: return lead
    return None

def run(df, inputs):
    # A table with a real date column is checked the way the future is met: learn from the earlier part, predict the later one.
    # A random split would let rows from the same days sit on both sides and flatter the score. If the dates cannot carry
    # such a split (too few rows on one side), the random split is used as before.
    if not (inputs.get('order') in df.columns) and inputs.get('split') != 'random' and inputs.get('target') in df.columns:
        when = _date_like(df, {inputs['target']}, named=False)
        if when and df[when].nunique() >= 6 and _order_key(df[when]) is not None:
            try: return _run(df, {**inputs, 'order': when, '_auto_order': True})
            except SystemExit: pass
    return _run(df, inputs)

def _run(df, inputs):
    target = inputs['target']
    if target not in df.columns: raise SystemExit(f'{target} 열이 없습니다.')
    order_col = inputs.get('order') if inputs.get('order') in df.columns and inputs.get('order') != target else ''
    chosen = [c for c in (inputs.get('features') or []) if c in df.columns and c not in (target, order_col)] or [c for c in df.columns if c not in (target, order_col)]
    d = df[df[target].notna()].copy()
    if order_col:
        okey = _order_key(d[order_col])
        if okey is None: raise SystemExit(f'{order_col} 열을 순서(숫자나 날짜)로 읽을 수 없습니다.')
        d = d[okey.notna().values].assign(_order_key=okey[okey.notna()].values)
    cap = 3000
    if len(d) > cap: d = d.iloc[np.sort(np.random.default_rng(0).choice(len(d), cap, replace=False))]
    if order_col: d = d.sort_values('_order_key', kind='stable')
    if len(d) < 80: raise SystemExit(f'결과 값이 있는 행이 {len(d)}개뿐입니다(80행 이상 필요).')
    y_num = pd.to_numeric(d[target], errors='coerce')
    cls = not (y_num.notna().mean() > 0.98 and y_num.nunique() > 12)
    num, cat, skipped, numbering = [], [], [], []
    for c in chosen:
        v = pd.to_numeric(d[c], errors='coerce')
        if not inputs.get('features') and _numbering(df[c]): numbering.append(c)          # a row number (1, 2, 3 … in file order) says nothing about the result
        elif v.notna().sum() >= d[c].notna().sum() * 0.98 and v.notna().any(): d[c] = v; num.append(c)
        elif d[c].astype(str).nunique() <= 60: d[c] = d[c].astype(str); cat.append(c)
        else: skipped.append(c)
    if not num and not cat: raise SystemExit('쓸 수 있는 설명 열이 없습니다.')
    unread = 0
    if not cls and y_num.isna().any(): unread = int(y_num.isna().sum()); d = d[y_num.notna().values]; y_num = y_num[y_num.notna()]          # “미집계” in a numeric result column: left out and reported
    y = d[target].astype(str) if cls else y_num
    if cls:
        keep = (y == y) if order_col else y.map(y.value_counts()) >= 5; d, y = d[keep], y[keep]          # rare values are dropped only when rows are shuffled
        if y.nunique() < 2: raise SystemExit('결과 값이 한 가지뿐입니다.')
    X = d[num + cat].reset_index(drop=True); y = y.reset_index(drop=True)
    dropped_folds = []
    if order_col:
        # Learn from the earlier part, predict the part right after it. Rows sharing one order value stay on the same side.
        keys = d['_order_key'].values; n = len(keys); splits = []
        edge = lambda f: n if f >= 1 else int(np.searchsorted(keys, keys[min(n - 1, int(n * f))], side='left'))
        for a, b in ((0.5, 0.667), (0.667, 0.833), (0.833, 1.0)):
            s0, e0 = edge(a), edge(b)
            if s0 < 40 or e0 - s0 < 10: dropped_folds.append('행이 부족함'); continue
            if cls and y.iloc[:s0].nunique() < 2: dropped_folds.append('앞 시기에 결과 값이 한 가지뿐'); continue
            if cls and not set(y.iloc[s0:e0]) <= set(y.iloc[:s0]): dropped_folds.append('뒤 시기에 앞에 없던 결과 값이 나옴'); continue
            splits.append((np.arange(s0), np.arange(s0, e0)))
        if not splits: raise SystemExit(f'{order_col} 순서로 앞·뒤를 나눌 수 없습니다(' + ', '.join(sorted(set(dropped_folds))) + ').')
        how = f'{order_col} 순서: 앞 시기로 학습해 바로 뒤 시기 맞히기 {len(splits)}번(같은 순서 값은 한쪽에만)'
    else:
        # Identical rows (same values in every used column and the result) stay on one side: a copy of a test row among the
        # training rows is remembered, not predicted, and the score comes out better than it is (wine quality: duplicates are 15%).
        same = pd.util.hash_pandas_object(X.assign(_y=y.values), index=False).values
        uniq, group = np.unique(same, return_inverse=True)
        twins = len(same) - len(uniq) if StratifiedGroupKFold is not None else 0
        if not twins: splits = list((StratifiedKFold(3, shuffle=True, random_state=0).split(X, y)) if cls else KFold(3, shuffle=True, random_state=0).split(X))
        elif cls: splits = list(StratifiedGroupKFold(3, shuffle=True, random_state=0).split(X, y, group))
        else: splits = [(np.flatnonzero(np.isin(group, a)), np.flatnonzero(np.isin(group, b))) for a, b in KFold(3, shuffle=True, random_state=0).split(uniq)]
        how = '무작위로 3번 나눠 가린 행 맞히기' + (f'(완전히 같은 행 {twins:,}개는 원래 행과 같은 쪽에만)' if twins else '')
    table, per, outs, started = [], {}, {}, time.time()
    for name, m in _models(cls, num, cat, len(X)).items():
        t, folds = time.time(), []
        for tr, te in splits:
            m.fit(X.iloc[tr], y.iloc[tr]); p = m.predict(X.iloc[te])
            if cls:
                pr = m.predict_proba(X.iloc[te]); outs.setdefault(name, []).append((pr, list(m.classes_))); folds.append([accuracy_score(y.iloc[te], p), balanced_accuracy_score(y.iloc[te], p), log_loss(y.iloc[te], pr, labels=list(m.classes_))])
            else: outs.setdefault(name, []).append((p, None)); folds.append([mean_absolute_error(y.iloc[te], p), r2_score(y.iloc[te], p)])
        f = np.array(folds); per[name] = f[:, -1 if cls else 0]; table.append([name] + [_sig(v) for v in f.mean(axis=0)] + [_sig(f[:, -1 if cls else 0].std()), round(time.time() - t, 1)])
    # Blends: the plain average of what different kinds of model predicted on the same rows (no extra fitting).
    # On the benchmark a blend was the safest single choice across fields, so it competes here as a candidate.
    lin = next(n for n in outs if n.startswith('선형'))
    for label, members in (('혼합(선형+엑스트라 트리)', [lin, '엑스트라 트리']), ('혼합(선형+엑스트라 트리+부스팅)', [lin, '엑스트라 트리', '그래디언트 부스팅'])):
        folds = []
        for i, (tr, te) in enumerate(splits):
            avg = np.mean([outs[n][i][0] for n in members], axis=0); yt = y.iloc[te]
            if cls:
                classes = outs[members[0]][i][1]; p = np.array(classes)[avg.argmax(axis=1)]
                folds.append([accuracy_score(yt, p), balanced_accuracy_score(yt, p), log_loss(yt, avg, labels=classes)])
            else: folds.append([mean_absolute_error(yt, avg), r2_score(yt, avg)])
        f = np.array(folds); per[label] = f[:, -1 if cls else 0]; table.append([label] + [_sig(v) for v in f.mean(axis=0)] + [_sig(f[:, -1 if cls else 0].std()), 0.0])
    # With an order column and a number to predict, each model is also tried with the overall drift taken out first: a straight line of the
    # result against the order, fitted on the earlier part only; the model explains what is left. (Trees cannot predict a level they never saw.)
    when = None; members_of = {'혼합(선형+엑스트라 트리)': [lin, '엑스트라 트리'], '혼합(선형+엑스트라 트리+부스팅)': [lin, '엑스트라 트리', '그래디언트 부스팅']}
    if order_col and not cls:
        when = (keys - keys.min()) / ((keys.max() - keys.min()) or 1.0); yv = y.values; fresh = _models(cls, num, cat, len(X)); d_outs = {}
        # Only where it is quick enough to stay well inside the time limit: the linear model always, the tree models when the first pass was fast.
        quick = time.time() - started < 5
        for name in [lin] + (['엑스트라 트리', '그래디언트 부스팅', '혼합(선형+엑스트라 트리)'] if quick else []):
            folds = []
            for i, (tr, te) in enumerate(splits):
                if name in members_of: p = np.mean([d_outs[n][i] for n in members_of[name]], axis=0)
                else: co = _line(when[tr], yv[tr]); p = fresh[name].fit(X.iloc[tr], yv[tr] - np.polyval(co, when[tr])).predict(X.iloc[te]) + np.polyval(co, when[te]); d_outs.setdefault(name, []).append(p)
                folds.append([mean_absolute_error(yv[te], p), r2_score(yv[te], p)])
            f = np.array(folds); per['추세를 빼고 ' + name] = f[:, 0]; table.append(['추세를 빼고 ' + name] + [_sig(v) for v in f.mean(axis=0)] + [_sig(f[:, 0].std()), 0.0])
    key = 3 if cls else 1        # log loss / MAE: lower is better
    everyone = sorted([r for r in table if not r[0].startswith('기준')], key=lambda r: r[key])
    ranked = [r for r in everyone if not r[0].startswith('추세를 빼고 ')]
    base = next(r for r in table if r[0].startswith('기준')); best, second = ranked[0], ranked[1]
    # "Behind" is judged on the same splits, pair by pair: worse on every split, and by more than the difference itself varies.
    gap = lambda a, b: per[b[0]] - per[a[0]]
    behind = lambda a, b: bool((gap(a, b) > 0).all()) and (len(splits) < 2 or float(gap(a, b).mean()) > float(gap(a, b).std()))
    close = not behind(best, second)
    simple = next((r for r in ranked if r[0].startswith('선형') and not behind(best, r)), None)
    pick = simple[0] if simple and simple[0] != best[0] else best[0]
    picked = next(r for r in ranked if r[0] == pick)
    # Taking the drift out has to earn its place: used only when it lowers the error by more than 2%.
    drifted = next((r for r in everyone if r[0].startswith('추세를 빼고 ')), None); drift_note = None
    if drifted and picked[key] > 0 and drifted[key] <= 0.98 * picked[key]:
        drift_note = f'{order_col}에 따른 전체 흐름(추세)을 먼저 빼면 오차가 {(1 - drifted[key] / picked[key]) * 100:.0f}% 줄어 이 방식을 씀'; pick, picked, best = drifted[0], drifted, drifted
    own = [e for e in (inputs.get('_experience') or []) if isinstance(e, dict) and e.get('kind') in ('class', 'regress') and e.get('ranking')]
    known = EXPERIENCE + own
    sim = _similar(cls, len(X), len(num) + len(cat), len(cat) / max(1, len(num) + len(cat)), known)
    winners = pd.Series([e['ranking'][0][0] for e in known if (e['kind'] == 'class') == cls]).value_counts()
    if cls:
        cols = ['모델', '정확도', '고른 정확도', '로그손실', '흔들림', '초']; score_txt = lambda r: f'정확도 {r[1] * 100:.1f}% · 로그손실 {r[3]:.3f}'
        passed = picked[3] <= base[3] * 0.97 and picked[1] >= base[1]        # the chosen model: log loss at least 3% lower, accuracy not lower
    else:
        cols = ['모델', '평균 오차', 'R²', '흔들림', '초']; score_txt = lambda r: f'평균 오차 {r[1]:,.4g} · R² {r[2]:.2f}'
        passed = base[1] > 0 and picked[1] <= base[1] * 0.9          # a baseline that is already exact leaves nothing to beat
    note = drift_note or ('1·2위가 나눔마다 앞뒤가 바뀌거나 차이가 들쭉날쭉함: 사실상 동률' if close else '1위가 모든 나눔에서 2위를 앞섬')
    # Too good to be true: look for columns that carry the answer (alone or in pairs).
    # How far does each column get on its own (a small tree, last split)? One column carrying nearly everything is worth a look
    # whatever the score: it may be a value that is only known once the result is.
    from sklearn.tree import DecisionTreeClassifier, DecisionTreeRegressor
    tr, te = splits[-1]; one = {}
    for c in (num + cat)[:60]:
        pp = _prep([c] if c in num else [], [c] if c in cat else [], False)
        tree = (DecisionTreeClassifier if cls else DecisionTreeRegressor)(max_depth=6, random_state=0)
        mm = make_pipeline(pp, tree).fit(X.iloc[tr][[c]], y.iloc[tr]); pr = mm.predict(X.iloc[te][[c]])
        one[c] = accuracy_score(y.iloc[te], pr) if cls else r2_score(y.iloc[te], pr)
    top = sorted(one, key=one.get, reverse=True)[:4]
    lift = (picked[1] - base[1]) if cls else picked[2]            # what the chosen model adds: accuracy over the baseline, or R²
    alone = (one[top[0]] - base[1]) if cls else one[top[0]]
    dominant = top[0] if len(num + cat) > 1 and lift >= (0.1 if cls else 0.5) and alone >= 0.85 * lift else None
    leaks = []
    if (cls and best[1] >= 0.97) or (not cls and best[2] >= 0.98):
        pair = make_pipeline(_prep([c for c in top if c in num], [c for c in top if c in cat], False), (DecisionTreeClassifier if cls else DecisionTreeRegressor)(max_depth=8, random_state=0))
        pair.fit(X.iloc[tr][top], y.iloc[tr]); pr = pair.predict(X.iloc[te][top])
        if (accuracy_score(y.iloc[te], pr) if cls else r2_score(y.iloc[te], pr)) >= (0.95 if cls else 0.95): leaks = top
    if leaks: passed = False
    # What drives the result, read from the chosen model: shuffle one column among the held-out rows and see how much worse the predictions get.
    def predictor(name, rows_tr):
        core = name.replace('추세를 빼고 ', ''); co = _line(when[rows_tr], y.values[rows_tr]) if name != core else None
        goal = y.iloc[rows_tr] if co is None else y.values[rows_tr] - np.polyval(co, when[rows_tr])
        fitted = [_models(cls, num, cat, len(X))[m].fit(X.iloc[rows_tr], goal) for m in members_of.get(core, [core])]
        def predict(frame, rows):
            if cls: return np.mean([m.predict_proba(frame) for m in fitted], axis=0), list(fitted[0].classes_)
            p = np.mean([m.predict(frame) for m in fitted], axis=0); return p if co is None else p + np.polyval(co, when[rows])
        return predict
    te = te[:1200]; predict = predictor(pick, tr); rng = np.random.default_rng(0); held = X.iloc[te]; truth = y.iloc[te]
    miss = lambda p: float(log_loss(truth, p[0], labels=p[1])) if cls else float(mean_absolute_error(truth, p))
    plain = miss(predict(held, te)); drops = {}
    for c in sorted(num + cat, key=lambda c: -one.get(c, 0))[:40]:
        worse = []
        for _ in range(2): mixed = held.copy(); mixed[c] = mixed[c].values[rng.permutation(len(mixed))]; worse.append(miss(predict(mixed, te)) - plain)
        drops[c] = float(np.mean(worse))
    total_drop = sum(max(0.0, v) for v in drops.values()) or 1.0
    factors = [[c, round(max(0.0, v) / total_drop * 100, 1), _sig(v)] for c, v in sorted(drops.items(), key=lambda kv: -kv[1])]
    helps = factors[0][2] > 0.01 * abs(plain)          # does shuffling any column make the predictions worse by more than a hair (1% of the error)?
    lead = factors[0][0]; everything = predict(X, np.arange(len(X)))
    if cls: everything = np.array(everything[1])[everything[0].argmax(axis=1)]
    view = pd.DataFrame({'x': X[lead].values, 'p': (everything == y.value_counts().index[0]).astype(float) * 100 if cls else everything})
    if lead in cat or view.x.nunique() <= 12: grouped = view.groupby(view.x.astype(str)).p.mean().sort_values(ascending=False).head(12)
    else:
        grouped = view.groupby(pd.qcut(view.x, 8, duplicates='drop'), observed=True).p.mean(); grouped.index = [f'{iv.left:.4g}~{iv.right:.4g}' for iv in grouped.index]
    profile = '예측 평균' if not cls else '가장 흔한 값으로 예측된 비율(%)'
    # A rare outcome (a failure, a churn): the share of correct answers says little because guessing the common value is already right
    # most of the time. So the result also says how many of the rare cases were found, on the hidden rows of every split.
    rare = None
    if cls and y.nunique() == 2:
        vc = y.value_counts(); minority = vc.index[-1]; mem = members_of.get(pick, [pick])
        if vc.iloc[-1] / len(y) <= 0.3 and all(n in outs for n in mem):
            said, real, prob = [], [], []
            for i, (tr, te) in enumerate(splits):
                classes = list(outs[mem[0]][i][1])
                if minority not in classes: continue
                pr = np.mean([outs[n][i][0] for n in mem], axis=0)
                said += list(np.array(classes)[pr.argmax(axis=1)] == minority); real += list((y.iloc[te] == minority).values); prob += list(pr[:, classes.index(minority)])
            said, real, prob = np.array(said, bool), np.array(real, bool), np.array(prob, float)
            if real.sum() >= 5:
                top = np.argsort(-prob, kind='stable')[:max(1, int(round(len(prob) * 0.1)))]
                rare = {'name': str(minority), 'share': float(vc.iloc[-1] / len(y)), 'real': int(real.sum()), 'found': int((said & real).sum()), 'said': int(said.sum()), 'top10': float(real[top].sum() / real.sum())}
    hint = None if order_col else _date_like(df, {target})
    return {
        'stats': ([{'label': '경고 · 정답이 새는 열 의심', 'value': ', '.join(leaks[:3]), 'note': '이 열들만으로도 결과를 거의 맞힘. 결과가 정해진 뒤에야 아는 값이면 빼고 다시 실행하세요'}] if leaks else []) +
                 ([{'label': f'드문 값 ‘{rare["name"]}’ 찾아낸 비율', 'value': f'{rare["found"] / rare["real"] * 100:.0f}%',
                    'note': f'가려 둔 자료에서 실제 {rare["real"]:,}건 중 {rare["found"]:,}건을 맞힘' + (f' · 그렇다고 예측한 {rare["said"]:,}건 중 {rare["found"] / rare["said"] * 100:.0f}%가 맞음' if rare['said'] else ' · 그렇다고 예측한 적이 없음') + f' · 가능성이 높은 순으로 위 10%만 봐도 실제의 {rare["top10"] * 100:.0f}%가 들어 있음'}] if rare else []) +
                 [({'label': f'{target} 맞힌 비율', 'value': f'{picked[1] * 100:.1f}%', 'note': f'기준(가장 흔한 값으로 찍기) {base[1] * 100:.1f}% · 가려 둔 자료에서' + (f' · 드문 값(‘{rare["name"]}’)은 전체의 {rare["share"] * 100:.1f}%뿐이라 찍기만 해도 높게 나옴: 위의 찾아낸 비율을 함께 볼 것' if rare and rare['share'] <= 0.2 else '')} if cls else
                   {'label': f'{target} 예측 오차(평균)', 'value': _n(picked[1]), 'note': f'기준(가운데 값으로 찍기) {_n(base[1])} · 결정계수(R²) {picked[2]:.2f} · 가려 둔 자료에서'}),
                  {'label': '예측에 가장 유용한 열', 'value': lead if helps else '뚜렷한 열 없음', 'note': ' · '.join(f'{r[0]} {r[1]:.0f}%' for r in factors[:3]) if helps else '어느 열을 섞어도 예측이 거의 나빠지지 않음(오차의 1% 미만): 이 열들로는 결과를 가르지 못함'},
                  {'label': '고른 모델', 'value': pick, 'note': ('점수 1위는 ' + best[0] + '이지만 나눔마다 확실히 앞서지 못해 더 단순한 선형을 고름') if pick != best[0] else note},
                  {'label': '과제', 'value': '분류' if cls else '숫자 예측', 'note': f'{len(X):,}행 · 숫자 열 {len(num)} · 범주 열 {len(cat)} · {how}'},
                  {'label': '비슷한 과제에서 이긴 모델(경험)', 'value': sim[0]['ranking'][0][0], 'note': f'{sim[0].get("field", "이 Mac의 이전 실행")} · {sim[0]["title"]} · 경험 {len(known)}건 중 가장 비슷한 과제'}],
        'tables': [{'title': '요인별 영향', 'columns': ['열', '영향 비중(%)', '섞었을 때 로그손실 증가' if cls else '섞었을 때 오차 증가'], 'rows': factors},
                   {'title': '후보 모델 순위(같은 나눔, 같은 채점)', 'columns': cols, 'rows': [base] + everyone},
                   {'title': '경험: 비슷한 벤치마크 과제', 'columns': ['분야', '과제', '1위', '2위', '3위'], 'rows': [[e.get('field', '이 Mac'), e['title']] + ([r[0] for r in e['ranking'][:3]] + ['', ''])[:3] for e in sim[:12]]}],
        'charts': [{'title': '요인별 영향 비중(%)', 'columns': ['열', '영향 비중(%)'], 'rows': [r[:2] for r in factors[:12]], 'chart': {'type': 'hbar', 'x': '열', 'y': ['영향 비중(%)']}},
                   {'title': f'{lead}에 따른 {profile}', 'columns': [lead, profile], 'rows': [[str(k), round(float(v), 4)] for k, v in grouped.items()], 'chart': {'type': 'bar', 'x': lead, 'y': [profile]}},
                   {'title': ('모델별 로그손실(낮을수록 좋음)' if cls else '모델별 평균 오차(낮을수록 좋음)'), 'columns': ['모델', '점수'], 'rows': [[r[0], r[key]] for r in [base] + everyone], 'chart': {'type': 'hbar', 'x': '모델', 'y': ['점수']}}],
        'learned': None if leaks else {'kind': 'class' if cls else 'regress', 'rows': int(len(X)), 'features': len(num) + len(cat), 'categorical': len(cat),
                    'ranking': [[r[0], r[key]] for r in ranked if not r[0].startswith('혼합(')][:8], 'baseline': [base[0], base[key]], 'title': f'{target} 맞히기'},
        'validation': {'label': '고른 모델이 기준보다 나은가 · 너무 좋은 점수는 정답 유출 점검', 'value': score_txt(picked) + (' · 정답 유출 의심' if leaks else ''), 'baseline': f'기준 {score_txt(base)}', 'passed': bool(passed)},
        'assumptions': [f'모델 5가지와 기준, 그리고 모델들의 예측을 평균한 혼합 2가지를 같은 나눔({how})으로 학습·채점', f'행이 {cap:,}개를 넘으면 무작위로 {cap:,}행만 사용(앱의 30초 실행 한도). 요인 영향은 고른 모델에서, 마지막 나눔의 가린 행에 대해 열을 하나씩 섞었을 때 나빠지는 정도',
                        '경험: 연습 데이터 71개 과제(축구, F1, 소매, 야구, 교통·수요, 환경, 에너지, 금융·마케팅, 인구·소득, 식품, 전자상거래, 제조, 의료, 교육, 생물, 경제)의 벤치마크와 이 Mac에서의 실행 기록. 과제를 하나씩 빼고 보면, 가장 비슷한 과제의 1위를 그대로 골랐을 때의 손해가 38.0%, 항상 가장 많이 이긴 모델을 쓰면 47.7%(0%는 그 과제의 최선, 100%는 기준 수준)', '한계: 분야를 통째로 빼고 보면(16개 분야) 40.8% 대 49.4%로, 처음 보는 분야에서도 경험으로 고르는 쪽이 나았음. 분야에 따라 이기는 모델이 다름: 스포츠 35개 과제 중 25개는 선형, 그 밖 36개 과제 중 29개는 트리 계열이 1위', '모델 설정은 “그 과제에서 가장 좋았던 설정보다 오차가 평균 몇 % 큰가”가 가장 작은 값을 씀: 선형 강한 규제(+0.3%) · k-최근접 이웃 가까운 75개(+3.3%) · 랜덤 포레스트 잎 3(+1.1%) · 엑스트라 트리 잎 3(+1.5%) · 그래디언트 부스팅 빠르게(0.1×100)(+0.1%)', '혼합 모델(선형+엑스트라 트리, 여기에 부스팅을 더한 것)은 71개 과제 중 33개에서 어떤 단일 모델보다 나았고, 하나만 늘 써야 한다면 가장 안전했음(최선 대비 손해 5%, 단일 모델은 18% 이상). 그래서 후보에 넣음', '경험은 참고이고, 고른 모델은 항상 이 표에서 직접 검증한 순위로 정함'],
        'notes': ([f'‘{order_col}’ 열이 날짜라서 앞 시기로 배우고 뒤 시기를 맞히는 방식으로 검증했습니다(실제로 앞날을 맞히는 상황과 같음). 섞어서 검증하려면 ‘검증 방식’을 ‘무작위로 섞어서’로 바꾸세요.'] if inputs.get('_auto_order') else []) + ([f'‘{hint}’ 열처럼 순서가 있는 자료로 보입니다. ‘순서 열’에 넣어 다시 실행하면 미래를 맞히는 상황과 같은 방식으로 검증합니다.'] if hint else []) + ([f'{order_col}에 따라 전체 수준이 달라지는 흐름(추세)을 먼저 빼고 맞혔습니다. 요인 순위는 그 흐름을 뺀 나머지를 설명하는 정도입니다.'] if pick.startswith('추세를 빼고 ') else []) + ([f'결과 열에서 숫자로 읽을 수 없는 {unread}행은 뺐습니다.'] if unread else []) + ([f'‘{dominant}’ 열 하나만으로 고른 모델 성능의 대부분이 나옵니다. 결과가 정해진 뒤에야 알 수 있는 값이면 빼고 다시 실행하세요'] if dominant and not leaks else []) + (['쓰지 않은 열(값 종류가 너무 많음): ' + ', '.join(skipped[:8])] if skipped else []) + (['쓰지 않은 열(차례로 늘어나는 행 번호로 보임): ' + ', '.join(numbering[:8])] if numbering else []) + (['검증에서 뺀 나눔: ' + ', '.join(sorted(set(dropped_folds)))] if dropped_folds else []) + ['영향 순위는 “이 열을 섞으면 예측이 얼마나 나빠지나”로 잰 것으로 원인이라는 뜻이 아님. 서로 비슷한 열이 여럿이면 영향이 나뉘어 작게 보일 수 있음', '유출 경고가 없어도, 설명 열이 결과가 정해지기 전에 알 수 있는 값인지는 직접 확인해야 함', '흔들림은 나눔마다 점수가 달라진 폭(표준편차)']}
