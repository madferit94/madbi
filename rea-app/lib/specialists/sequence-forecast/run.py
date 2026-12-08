# This specialist is computed by the local Timestral engine (lib/timestral-specialist.server.mjs, sequenceForecast),
# not in the analysis sandbox. The function below exists so the specialist folder has the usual shape.
def run(df, inputs):
    raise RuntimeError("Timestral 엔진으로 실행하는 전문 에이전트입니다.")
