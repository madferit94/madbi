# Changelog

[한국어](CHANGELOG.md) · Newest first. Dates are in Korea Standard Time.

## v0.4.0 — 2026-12-20

**Pipeline mode**
- With "파이프라인 모드" (pipeline mode) on in the chat panel, one request is split into two to five steps that run in order. Each step makes one cell, and each step reads only the result of the step before it.
- If a step fails or returns 0 rows, the later steps are skipped. Greetings, questions about the app, and edits to a single cell are handled as ordinary chat.
- Middle steps start folded and are left out of the default dashboard. A chain can start from an existing cell ("from the result of cell 2 …").
- Above the first step, a diagram links the source to the last step with arrows. Each box shows its row count; clicking a box goes to that cell.
- When the mode cannot be used (for example in specialist mode), the checkbox is greyed out with the reason.

**Data pipeline window**
- Clicking the source card on the left opens a window that links the source and attached tables to every cell, showing which cell reads what. Clicking a box goes to that cell.
- A line that skips columns runs through the gaps between boxes instead of behind an unrelated box, where it looked as if that box were linked.
- Each box is checked: rows in → rows out, empty values and duplicate rows, summed up in one line.
- A cell that failed to run gets a red border and "실행 실패" (run failed); a cell whose input was deleted says "읽던 셀이 없음" (input cell missing).
- When the diagram is larger than the window, "한눈에 보기" (fit to window) shrinks it. The window works in dark mode.

**Cleaned data**
- The window can create a "정리한 데이터" (cleaned data) cell. Options: duplicate rows, rows that are at least half empty, spaces around text, and columns that are entirely empty. Removing duplicates keeps the remaining rows in file order, and the order stays the same when the cell is recomputed.
- When the data check has found numbers used in place of a missing value (such as -200 or 999), there is one more option, on by default: "빈 값 대신 쓴 숫자를 빈 값으로 바꾸기" (turn those numbers into blanks). Rows are kept; only those values become blank. "At least half empty" still counts only cells that were blank to begin with. On the air quality file, all 14 monthly CO averages and their counts matched the source with only the -200 values left out.
- When a cleaning cell exists, the chat panel shows "읽을 자료" (data to read): the cleaned table (default), the raw source, or let the agent decide.
- If the generated code reads another table instead of the chosen one, the app asks once more; if it still does, no cell is made and the user is told. Comparisons that read both tables are allowed.
- Words in the question come before the choice on screen. "원본" (source) or "정리 전" (before cleaning) reads the raw source, and "정리본" or "정리한 데이터" (cleaned data) reads the cleaned table, for every step of a pipeline as well. A question that names both is treated as a comparison and may read both tables.
- Specialists started from the chat use the chosen data too.
- With "let the agent decide", a cell that read the raw source instead of the cleaned table says so.

**Refreshing with a new file**
- A cleaning cell rebuilds its cleaning code for the new file and updates the row counts in its note. Cleaning code edited by hand is kept as it is, and the note says so.
- Specialist cells (forecast, factors, odd values and others) run again with the same settings, and cells that read their results are recomputed in order.
- If a specialist fails on the new file, the reason is written on the cell and it is tried again with the next file.
- Columns whose number type changed (for example a decimal column that now holds only whole numbers) are accepted, with a notice that some calculations may change. A number column that turns into text is still refused.
- If a cleaning cell grows past 300,000 rows, its note says so and it is no longer the default input for new questions.
- Pipeline groups and the cleaned/raw markers carry over to the new round.

**Recompute**
- After a filter or parameter change, "모두 다시 계산" (recompute all) also reruns specialist cells in place. If one fails, its old result is cleared so later cells do not use stale numbers.
- When the numbers change, the AI explanation is kept and marked as written for the earlier result. "설명 다시 쓰기" (rewrite explanation) asks for a new one, and cells without an explanation get "AI 설명 받기" (get an AI explanation).
- A specialist cell whose input data, settings and version are unchanged keeps its saved result instead of running again (a few seconds down to under one when little has changed). The message after recomputing now counts specialist cells and their failures.
- Recomputing no longer adds to a specialist's experience log.

**Reading CSV files**
- CSV files separated by semicolons, tabs or vertical bars (|) can be opened. The app converts them to commas before upload (start screen, adding data, and refreshing with a new file).
- When a file can be read in two ways, buttons let you pick the separator; an unclosed quote is reported with its line number in the file.
- Columns written with a decimal comma, as European Excel does (2,6 · 0,7578 · 1.234,5), are read as numbers with a point, and the start screen says how many columns were changed. A column holding only values like 1,250 (exactly three digits after the comma) is left alone, since that comma may group thousands.
- A CSV with title, source or date lines above its table (a World Bank download, a report saved from Excel with its title row, a file from a statistics site) now opens. Before, it ended with "the file cannot be read". The file is read from the line where the table starts, and the app says how many lines it left out (start screen, add data, refresh with a new file). Ninety public and earlier files still read as before.
- A small file with an unnamed column (the index column pandas writes first, a comma at the end of each line) or two columns of the same name can be analysed. Columns are named as for large files, for example column0 and x_1. Before, the data check and every calculation failed.

**Data check and AI replies**
- The data check now finds numbers used in place of a missing value, such as -200 or 999: a column's lowest negative value (-9, -99, -200 …) or highest value (99, 999 …) that appears more than twice and sits far from the other values. Columns using the same number are listed in one line (for example -200 16,701 times across 13 columns of an air quality file, and 999 in pdays of a bank marketing file). When other columns use a number this way, a column holding nothing but that number is found too and called effectively empty (for example NMHC(GT) in the 2005 part of the air quality file). Tried on 11 public data sets, only these two were flagged.
- The AI is then told not to drop rows but to treat that value as blank in averages, sums and the like. The 13 air quality averages and their counts of valid readings all matched the source.
- When the AI writes its plan twice in one reply (correcting the first), the last one is run. Before, a placeholder plan written first once ran and gave an empty result.
- The data check finds one time written on several rows when the measured value is the same on each of them (for example a highway traffic file that writes an hour's count once for every weather description of that hour). The AI then counts each time once when it adds up by hour, day or month. Before, it gave 103,265 cars a day for April 2013; counted once it is 79,715. Specialists set up in the chat read this warning too: MadCast says that adding up the source as it is would inflate the days and asks for a cleaned cell first (run on that cell, its test error fell from 20,372 to 4,031). Tried on 13 public data sets, only this file was flagged.
- The AI that writes a cell's explanation now gets, with the result table, the smallest and largest value of each number column (and which row each is on) and its mean. It once read 35 years of growth rates and named 1991 (10.87%) the highest; 1999 had 11.62%. The mean is used only when the user asks for one.
- A cell holding only a question mark (the UCI census income and diabetes files write ? for unknown), "nan", and Excel error values saved into a CSV (#N/A, #DIV/0! and others) count as missing-value markers. The AI now calls the 1,843 rows with occupation "?" in the census file a group with no occupation. Of 13 public datasets, only the two that hold such values get a new warning.
- A value meaning failure ("failure", "failed", "error") in a column that also holds a success value (for example the previous campaign's outcome, poutcome, in the bank marketing file) is read as an outcome, not as a broken row.
- The data check says when the first line of a file looks like values rather than column names (a file saved without names, such as '0.455', 'M', '15' in the UCI abalone file). The first row is then missing from the table. Number names that grow from left to right, such as 2019, 2020 … or months 1 … 12, are taken as real names.

**Specialists**
- MadCast 1.3: when no candidate beats the baseline, it forecasts with whichever of "last value" and "recent average" was less wrong in validation. The 80% range no longer narrows further out, and data that was never negative is not forecast below 0. On the chart, the forecast line and its range start from the last actual value.
- MadCast 1.4: when the data in the last day (or week or month) stops earlier than in the periods before it (for example 10-minute readings that end at 18:00 on the last day), that period is treated as an incomplete total, left out, and forecast. A shop whose records end at the same hour every day is left as it is. When the last value is far from the recent values of the same weekday, the result says so and gives the forecast made without it (online retail daily sales: the last day was 5.0 times a usual Friday; the next 14 days were forecast at 878,192, and 571,053 without that day).
- MadCast 1.5: forecasts series that are too short for two full cycles before the first check, such as one year of weekly sales or two years of monthly figures. Before, it refused them ("not enough validation points"): weekly data needed more than 108 weeks, and the chat built a 53-week table from 541,909 order lines, proposed MadCast on it, and the run failed. Such a series is now checked and forecast without the cycle, and the result says that the yearly (or weekday) pattern could not be included because the data is short. Weekly results of any length now say that the yearly pattern (52 weeks) is not used; it never was, but the result did not say so. Forecasts and validation figures of series that ran before are unchanged.
- MadCast 1.6: a date column of whole numbers is read as years (2015), year-months (201503) or days (20150331). Before, such numbers all landed on one day in January 1970, so a five-year forecast on a yearly table of 25 years failed with "not enough validation points (1 day of data)". The result is the same as for the same series with its dates written out.
- MadPredict 1.6: for a two-value outcome whose rarer value is 30% or less, the rate of rare cases found is shown first. If there is a date column, validation splits the rows in time order (input "검증 방식", validation method). In the similar-tasks table, a task run several times on this Mac is listed once. A row-number column (1, 2, 3 … in file order) is left out of the inputs, with a note.
- MadOdd: the "most unusual column" now matches the column named in the reason, and column names with spaces are counted correctly.
- MadOdd 0.8: the result table now carries up to three columns that say which row each odd row is: dates and names, or a number of its own such as an order number when no name is unique. The "most unusual row" card names it too. Before, the result said only "row 343", so the answer to "find the unusual matches" could not say which match (now "Leicester City v Liverpool, 2024-12-26"). These columns are not used in the calculation, and scores and ranks are unchanged. The note on row numbers now says they count within the table that was analysed (the cell's result when run on a cell), not the source file. Its description now states that it needs 50 complete rows. Before, the chat proposed MadOdd on a 20-row table (season averages of 20 teams) and the run then failed with "50 rows needed"; such a table is now answered by a plain analysis.
- MadCluster 0.6: with more than 8,000 rows the groups are still found on 8,000 random rows, but every row is then placed in its nearest group, so group sizes and averages describe the whole table (12,330 rows of a shopping file). Before, they described the 8,000 sampled rows, and the note wrongly said rows with blanks had been left out.
- MadCluster 0.7: groups tables from 12 rows (30 before). For a small table such as the 20 teams of a league it tries 2 or 3 groups and notes that the groups are for reference. Before, the chat answered "group the EPL teams by playing style" with a table of team averages (20 rows) and proposed MadCluster on it, which then failed with "30 rows or more needed". Tables of 30 rows or more give the same result, and the number of groups is described with the range really tried (for example 2–4).
- When the chat shows a specialist's settings, a choice appears by its name (for example "합치기(매출·건수)", add up) instead of its stored value ("sum", "auto").
- When a request is a specialist's work but the table is not in its shape (for example "forecast US growth 5 years ahead with MadTime" on a World Bank table with one column per year), the chat first makes a cell with the table the specialist reads (year and value) and proposes running it on that cell. Before, the request went to an ordinary analysis, which wrongly said MadTime was not available.
- A yes/no prediction question (for example "will the patient be readmitted within 30 days" on diabetes data whose result column holds '<30', '>30' and 'NO') now also gets a cell first, with that column turned into 1 for '<30' and 0 otherwise, and MadPredict is proposed on that cell. Before, it ran straight away on the three values.
- When a specialist's settings are chosen, all of a cell's columns are now shown to the AI, not only the first 30, so a new column added at the end is seen. Its row count is the whole result (for example 101,766 rows), not the 1,000 rows shown on screen. Column lists of up to 200 are kept (before, they were cut at 40).
- For a cell's text columns with few values, the values are shown too (for example 'Liverpool' and 'Manchester City' in a team column). Before, only the column names were shown, so the names of the two to compare were left blank and asked for.
- MadPair now says it compares two who ran in the same games (two players of one team, two drivers in the same race). Before, "who is ahead in the EPL, Liverpool or Manchester City?" also went to MadPair, which asked for a points column. Now an ordinary analysis gives the points of each season and the form over the last 10 matches.
- MadPredict 1.8: the note "the rows look ordered" now appears only when the rows really are arranged by that column, even if its name contains a word like time or week. Before, it suggested length of stay (time_in_hospital) or hours per week (hours-per-week) as the order column.
- MadPredict 1.8: in a random split, identical rows (the same values in every column used and in the result) are kept on the same side as the row they copy. With a copy on both the training and the scoring side, the model recalled rather than predicted, and the score looked better than it was (red wine, quality 7 or more: 240 identical rows, accuracy 91.1% → 89.2%). Tables without identical rows give the same result as before.
- MadTime: up to 12 targets at once (6 before). Long histories use evenly thinned test points, which is faster (10 targets: 106 s → 33 s).
- MadTime: data where nearly every gap is one hour (household power use, for example) is described in hours: '3시간 뒤' (3 hours ahead) and '8시간 앞까지 시험' (tested up to 8 hours ahead) instead of '3회 뒤' (3 steps ahead). Daily data now uses days in the notes too ('8일 앞', '하루 평균'); before, only the tables used dates and the notes said '8회 앞' (8 steps ahead).
- Explanations from the built-in specialists (tests, correlation, regression and others) use plainer words, and an empty explanation is requested once more. Odd-value checks pick a daily or weekly unit from the words "일별"/"주별" (daily/weekly).

**Screen**
- Korean text now wraps between words instead of in the middle of a word, in the cell list, help text, specialist explanations and the input box hint.
- Up to 12 x-axis labels all show when they fit side by side (before, more than 8 meant every other label, so a 10-month chart lost March, June and others).
- On the x axis of hourly data, a label on the same day as the label before it shows the time instead of the date (before, dates repeated as '11/25, 11/25'; now '11/24, 11/25, 18:00, 11/26').
- The legend of a donut chart inside a specialist result no longer shows small stray dots.
- Box plots and histograms are drawn from every row of the result, not the first 1,000. Before, the first 1,000 rows of a year of data could all be February and March. The same holds when you switch a chart to a box plot or histogram on screen.
- Above 20,000 rows they use 20,000 rows picked evenly in value order within each group (fewer for a wide result, e.g. 2,000 rows for 50 columns). Each group's count, minimum and maximum stay exact and its quartiles nearly so (no difference in a 100,000-row test). A histogram drawn this way shows shares (%) instead of counts, and its caption gives the exact number of values and says the rows were picked. The table below says the rows are in value order.
- Scatter plots and line charts are drawn from the whole result (up to 1,000 points), not from its first 200 rows. A result longer than 1,000 rows keeps 1,000 rows picked evenly from start to end when it is computed. Before, only the first 200 rows were drawn, so a chart of hourly data in date order showed its first 8 days (for example, an hourly CO trend for January to April showed January 1 to 9 only). Scatter plots now show numbers on the x axis. Line charts with a series (one colour per group) and bar charts still use the first rows.
- The AI explanation of a box plot or histogram gets the count, quartiles, mean and number of outliers per group, computed from the same rows as the chart. From picked rows, outlier and bin counts are estimates and are written with "about". A column with one value per group (such as patients per age band joined onto every row) is given per group too. The report and the chat get the same figures.
- Korean wording after names and values no longer falls back to "은(는)"-style particle pairs (MadPredict, MadCast, table tools, specialist inputs, sheet and snapshot notes).
- A cell's explanation also gets the whole result when it has up to 100 rows and 800 values (before, the first and last 20 rows of anything over 40). Comparing two drivers over 68 qualifying sessions, the answer said it "cannot tell how many times he was ahead"; it now says 4 of 68 and names those sessions.
- Reports and multi-cell summaries send short results (40 rows or fewer) to the AI whole. Before, only the first 12 and last 3 rows went, and a report once said a 23-row table "shows only 15 rows, so November cannot be checked".

**Good to know**
- If a whole-number column gets decimals in a new file, calculations such as `//` (integer division) can give different results. The pre-refresh check only warns about it.
- With "let the agent decide", the AI chooses between the cleaned table and the raw source (the cell only shows which one it read).
- Cleaned data is limited to 300,000 rows. Separator conversion and refresh have not been tested on files larger than 200 MB.
- An AI agent that has not finished within 10 minutes is stopped, and the message now says so instead of "exit code 143". If the Mac goes to sleep while you wait, the answer can stall.

## v0.3.0 — 2026-12-18

**Forecasting**
- A forecast can now use columns that are known ahead of time (the next opponent's strength, a planned promotion, and so on; up to three). Rows that come after the last value, with the value left empty and these columns filled in, are the coming steps.
- This information is tested on the past first. It is used only when the error drops by 3% or more and it does better in at least half of the test runs; otherwise the screen says it was not used. With no such column chosen, results are the same as before.
- The forecast result is easier to read: one large number with its range, then a chart whose range opens from the last value, then one sentence on whether to trust it. Everything else is under "자세히 보기" (details).
- The range is how far the same method was actually off on the past, one step ahead, two steps ahead, and so on (eight times out of ten).
- Short series (20 steps or more) are scored too. The steps used to pick a method and the steps used to judge it never share an answer; when they cannot be separated, no verdict is given and the plain mean is used.
- The method that was actually used is shown first.

**Specialists**
- Only one specialist is shown by name in the menus: MadTime. The others (comparison, factors, odd values, groups) are called from the chat when a request fits.
- MadTime (MadDL) is a time-series model we designed and trained ourselves; it competes as one of the forecast candidates. **Its model files are not published yet.** Without them the app runs with the other candidates.

**Charts**
- Bar and area charts always start at 0. The vertical axis of line and scatter charts follows the range of the values.
- A chart can be saved as a picture (PNG).
- Waterfall charts: small values share the same number of decimals; unused colours are left out of the legend.
- The guidance given to the AI now avoids putting values with different units on one chart.

**Screens**
- Cell buttons reduced to "add to dashboard / more / fold".
- Notebook tools moved into one row; rarely used settings are folded into "자료 설정" (data settings).
- The view moves to a new cell by itself, column names are shown in a readable form (_ → space, kmh → km/h), suggested questions were tidied, and dashboard cards take half the width when there are four or fewer.

## v0.2.2 — 2026-12-14
- Specialists from the chat: say what you want in the chat on the right; it fills in the data and settings, asks one question at a time about what it cannot decide, and runs after you confirm. The settings form opens only through "직접 설정".
- Specialist mode no longer swallows ordinary requests. A run that is stopped is not saved. A saved conversation keeps its proposal when reopened.
- A slot for MadTime, our own experimental model, among the forecast candidates.

## v0.2.1 — 2026-12-10
- Remove an added table from the left list with × (the source file stays).
- Delete an analysis from the start screen with a right click, and restore it from "지운 분석" (12-second undo bar).
- Messages when deleting or restoring fails; an 80% range on forecast charts.

## v0.2.0 — 2026-12-08
- Result tables: horizontal view, column widths, hiding; pick legend colours.
- ⌘S to save, undo, and a prompt to save when leaving.
- Fixes for empty values in scatter charts, connecting points, axis label length, and a delete button in the list.
- Edit a chosen cell in the workbench; legends kept when exporting.

## v0.1.0 — 2026-12-08
- First public version (STA final project).
