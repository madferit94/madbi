# Changelog

[한국어](CHANGELOG.md) · Newest first. Dates are in Korea Standard Time.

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
