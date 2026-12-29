---
name: spreadsheets
description: Excel and CSV (.xlsx, .csv): tables, formulas, styling, charts
---
# Spreadsheets

Use real formulas so the owner can change numbers later.

```python
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Font, PatternFill
from openpyxl.chart import BarChart, Reference
wb = Workbook(); ws = wb.active; ws.title = "Budget"
ws.append(["Item", "Cost"])
for row in [("Rent", 500), ("Food", 220), ("Net", 30)]:
    ws.append(row)
ws.append(["Total", "=SUM(B2:B4)"])
for cell in ws[1]:
    cell.font = Font(bold=True, color="FFFFFF"); cell.fill = PatternFill("solid", fgColor="1F4E78")
ws.column_dimensions["A"].width = 18; ws.freeze_panes = "A2"
chart = BarChart(); chart.add_data(Reference(ws, min_col=2, min_row=1, max_row=4), titles_from_data=True)
chart.set_categories(Reference(ws, min_col=1, min_row=2, max_row=4)); ws.add_chart(chart, "D2")
wb.save("budget.xlsx")
assert load_workbook("budget.xlsx")["Budget"]["B5"].value == "=SUM(B2:B4)"
```

openpyxl does not calculate formulas. To check results, compute them in Python as well.

```python
import pandas as pd
pd.DataFrame({"city": ["Cairo", "Giza", "Cairo"], "sales": [3, 4, 5]}).to_csv("s.csv", index=False)
data = pd.read_csv("s.csv")
summary = data.groupby("city", as_index=False).sales.sum()
summary.to_excel("summary.xlsx", index=False)
assert summary.sales.sum() == 12
```
