# MAD BI

[한국어](README.md) · English

MAD BI is a macOS data analysis notebook. Import a CSV or Excel file and ask a question in plain language. An AI coding agent writes SQL or Python, the Mac runs the code against the full dataset, and the notebook keeps the resulting table, chart, explanation, and code together. For forecasts and comparisons, specialist tools also report how their methods performed on historical data.

Submitted as the implementation component of an STA final project. This is a development-stage MVP.

## Working in the notebook

![A request typed in the chat panel is split into three steps, and the notebook shows the resulting chart and table](docs/screenshots/pipeline-mode.png)

*Pipeline mode: one request split into three steps (chat panel, right), with the resulting chart and table kept as notebook cells. The interface is in Korean.*

| Area | What you can do |
|---|---|
| Left sidebar | Browse source files, joined tables, and analysis cells. Rename, reorder, or remove cells. |
| Notebook | Inspect results and code, arrange dashboard cards, prepare reports, review versions and evaluations, and export your work. |
| Chat | Ask a question, queue a follow-up while an analysis runs, or switch to specialist mode. |

The app reads UTF-8 and Korean CP949 CSVs as well as Excel files. You can request joins and data preparation in chat, change chart types, colors, or axes, and rerun a cell with updated data. The UI offers 11 chart types and includes a dashboard, reports, version history, and a wiki. Export formats include Python scripts, Jupyter notebooks, HTML, and PDF. Pipeline mode splits one request into steps, and the data pipeline window shows which cell reads what, with row, empty-value and duplicate checks for each step and an optional cleaned-data cell.

![The data pipeline window links the source file to thirteen cells and shows row counts and checks on each box](docs/screenshots/data-pipeline.png)

*The data pipeline window: which cell reads what, with rows in → rows out, empty values, and duplicates for each step.*

The screenshots show KBO game results and a test file made from the UCI Wine Quality dataset (Cortez et al., 2009; CC BY 4.0). Neither is included in this repository.

## Specialist analysis

Confirm the table, columns, and time window before running a specialist.

| Tool | Task | How to read its check |
|---|---|---|
| MadPredict | Predict a value from tabular data and show contributing factors | Fits on earlier observations and evaluates on later ones. |
| MadCast | Select a method for a calendar-based forecast from 10–12 candidates | Checks whether it improves on carrying forward the last value by at least 10%. |
| MadCluster | Group similar rows | Checks whether groups recur when rows are resampled. |
| MadOdd | Flag unusual combinations of values | Reports agreement between two detection methods. |
| MadPair | Compare two participants under comparable conditions in shared events | Shows the gap and its trend, with three checks including a held-out comparison. |
| MadNext | Forecast the next N events for each participant | Compares nine candidates, including averages, smoothing, trend, Timestral, and a blend. Uses the overall mean if the selected method fails to improve on it by at least 10% in evaluation. |
| Timestral | Forecast the next four weekly totals with a range | Holds out the latest four weeks and compares predictions with observations. |

## Source layout

- [rea-app/app](rea-app/app) contains the Next.js and React interface and API routes.
- [rea-app/lib](rea-app/lib) contains the DuckDB and Python execution paths, agent integration, and specialist definitions.
- [rea-app/native](rea-app/native) contains the macOS WKWebView shell.
- [mad-bi](mad-bi) contains the local forecasting engine, including the pinned Timestral runner, dispatch logic, and compute components.

The app routes a question to a text response, a code-based analysis, or a specialist proposal. General analysis uses the selected Codex, Claude Code, or Antigravity CLI signed in on the Mac. Usage is charged to the corresponding account.

## Local execution and data sent to the agent

Source files and saved results are stored in the local app data directory. The agent receives analysis context, which can include the question, column names and types, cell titles and questions, and result tables. Specialist mode can also pass the previous run’s input settings, such as participant names, periods, and colors.

The native app uses a loopback server on port 4455 with Host and Origin checks and a per-launch UI token. Generated Python runs under macOS sandbox restrictions with a 30-second timeout, restricted file access, and no network access. The DuckDB execution path disables external file access and automatic extension installation/loading, and locks these settings. External programs are launched with argument arrays.

## Running the source

This repository publishes source code. The packaged macOS application, its build and installation scripts, the Python runtime, and model weights are not included.

- Install app dependencies with `npm install` inside [rea-app](rea-app).
- Analysis requires a Python 3.11 environment with pandas.
- The forecast engine requires its [Python dependencies](mad-bi/forecast_v1/requirements.txt) and the pinned `mistralai/Timestral-5M` checkpoint. See the [engine report](mad-bi/forecast_v1/REPORT.md) and [manifest](mad-bi/forecast_v1/manifest.json). The engine expects local assets under `mad-bi/forecast_v1/.local/`.
- `npm run dev` previews the interface on port 4318. Analysis APIs expect requests on 127.0.0.1:4455 through the native macOS shell.

## Current scope and limitations

- Evaluation used public datasets. The project has not been tested on company HR or B2B data or through a user study.
- Use general analysis mode for data preparation before running a specialist.
- Known issues (December 8, 2026 review): specialist follow-ups after reordering cells; tables hidden per cell are left out of exports; closing the app window does not ask to save; ⌘Z in the native window is not yet verified. Short MadNext histories and participants with unequal histories remain as noted in that review.
- An 80% forecast range is estimated from historical errors. Coverage on new observations can differ.
- When a refreshed file brings decimals into a whole-number column, results of calculations such as `//` can change. The pre-refresh check only warns about it.
- Cleaned data is limited to 300,000 rows.
- The application targets macOS.

## Versions

Full history: [CHANGELOG.en.md](CHANGELOG.en.md) · [한국어](CHANGELOG.md)

- **v0.4.0** (December 20, 2026): pipeline mode and a data pipeline window with checks for each step, a cleaned-data cell with a choice of which data to read, cleaning and specialist cells recomputed on refresh and recompute, semicolon and tab CSV files, and fixes to MadCast, MadPredict, MadCluster, MadOdd and MadTime.
- **v0.3.0** (December 18, 2026): columns known ahead of time in forecasts (used only after passing a test on the past), an easier forecast result with a range drawn from actual past errors, scoring for short series, MadTime as the only specialist named in the menus, bars that start at 0 and saving a chart as a picture, and tidier screens.
- **v0.2.2** (December 14, 2026): specialists through conversation — in the chat panel the agent picks the data and fills the settings from your words, asks one question at a time for what it cannot decide, and shows a confirmation with a Run button (the settings form opens only from "직접 설정"). The specialist menu on a cell starts the same conversation. Specialist mode no longer intercepts general requests. Stopping a run saves no cell, and a reopened conversation keeps its proposal. MadNext gains a slot for MadTime (MadDL), an experimental model trained by the author; its files are not published yet and MadNext runs with the other nine candidates without them.
- **v0.2.1** (December 10, 2026): remove an attached table with × from the left list (from any tab; the source file is kept), delete an analysis from the start screen with a right-click and bring it back from "Deleted analyses" (12-second undo bar, no count limit, files stay on disk), a notice when delete or restore fails, and an 80% range band on MadCast forecast charts.
- **v0.2.0** (December 8, 2026): fixes made during the presentation analysis — result tables read across with resizable and hideable columns, series colours picked from the legend, ⌘S saves a version with undo and a prompt on leaving, scatter charts skip empty values and can join points, longer axis labels, accidental deletes from the cell list, editing a picked cell from the workbench, specialist forms restore default columns when the input table changes, legends kept in exports, identifier numbers shown without separators, saving a passing MadNext result.
- **v0.1.0** (December 8, 2026): first public release (STA final project submission).

## Third-party components and licensing

The repository includes the [Timestral code license](mad-bi/forecast_v1/evidence/CODE-LICENSE.txt) and [model weights license](mad-bi/forecast_v1/evidence/WEIGHTS-LICENSE.txt). The code is licensed under Apache 2.0. The weights have a separate Modified MIT License with a company revenue restriction. Model weights are omitted from this repository.

Next.js, React, DuckDB, and csv-parse retain their respective licenses. The F1 presentation used F1DB (CC BY 4.0), OpenF1, and TracingInsights. Those datasets are omitted from this repository.

A license for the project's own code has not been selected. Contact the author for permission to copy, redistribute, or modify it.
