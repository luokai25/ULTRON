---
name: documents
description: Word documents (.docx): reports, letters, resumes; convert Markdown or HTML
---
# Word documents

Write the content first, then build the file in /root/outbox and send it with ubuntu.send.

Fastest route, from Markdown:

```bash
cat > report.md <<'MD'
---
title: Monthly report
---
# Summary
Sales grew **12%**.

| Item | Total |
|------|-------|
| Tea  | 40    |
MD
pandoc report.md -o report.docx
pandoc report.docx -t plain | grep -q "Sales grew"
```

Full control with python-docx:

```python
from docx import Document
from docx.shared import Pt, Inches
doc = Document()
doc.styles["Normal"].font.size = Pt(11)
doc.add_heading("Monthly report", 0)
doc.add_paragraph("Sales grew 12%.")
table = doc.add_table(rows=1, cols=2, style="Light Grid Accent 1")
table.rows[0].cells[0].text, table.rows[0].cells[1].text = "Item", "Total"
row = table.add_row().cells
row[0].text, row[1].text = "Tea", "40"
doc.save("styled.docx")
assert Document("styled.docx").paragraphs
```

To edit an existing file, open it with `Document(path)`, change `paragraph.runs` (keeps formatting), and save under a new name.
