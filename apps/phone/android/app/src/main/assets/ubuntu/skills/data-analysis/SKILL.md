---
name: data-analysis
description: Analyse data files and draw charts (pandas, matplotlib)
---
# Data analysis

Look before you compute: shape, types, missing values. State what you dropped or assumed.

```python
import pandas as pd, matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
pd.DataFrame({"day": pd.date_range("2026-01-01", periods=30), "value": range(30)}).to_csv("d.csv", index=False)
data = pd.read_csv("d.csv", parse_dates=["day"])
print(data.head(), data.dtypes, data.isna().sum(), data.describe(), sep="\n")
weekly = data.set_index("day").value.resample("W").sum()
ax = weekly.plot(kind="bar", figsize=(8, 4), title="Weekly total")
ax.set_xticklabels([d.strftime("%d %b") for d in weekly.index], rotation=45)
ax.set_ylabel("value"); plt.tight_layout(); plt.savefig("weekly.png", dpi=150)
assert weekly.sum() == sum(range(30))
```

Large files: `pd.read_csv(path, chunksize=100_000)`. Databases: `sqlite3 data.db` or `pandas.read_sql`.
