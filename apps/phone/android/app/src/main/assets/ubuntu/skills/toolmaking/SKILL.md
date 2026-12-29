---
name: toolmaking
description: Build your own reusable tools and save new skills
---
# Making tools and skills

A tool is a script you will want again. Give it clear arguments, fail loudly, and test it before trusting it.

```bash
ultron-tool new csv-total "sum one column of a CSV: csv-total FILE COLUMN" <<'T'
#!/usr/bin/env python3
import sys, pandas as pd
if len(sys.argv) != 3:
    sys.exit("usage: csv-total FILE COLUMN")
print(pd.read_csv(sys.argv[1])[sys.argv[2]].sum())
T
printf 'n\n2\n3\n' > n.csv
test "$(csv-total n.csv n)" = 5
ultron-tool list
ultron-tool remove csv-total
```

A skill is knowledge you worked out: the steps and pitfalls for a kind of task. Save it after solving something new.

```bash
ultron-skill new invoice-style "how the owner likes invoices laid out" <<'S'
# Invoice style
Logo left, totals bottom right, dates as 29 Dec 2026.
S
ultron-skill show invoice-style | grep -q "Logo left"
ultron-skill list | grep -q invoice-style
ultron-skill remove invoice-style
```
