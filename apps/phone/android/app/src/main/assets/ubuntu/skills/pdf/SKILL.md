---
name: pdf
description: Create, read, merge, split and convert PDF files
---
# PDF

```python
from reportlab.lib.pagesizes import A4
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib import colors
styles = getSampleStyleSheet()
table = Table([["Item", "Total"], ["Tea", "40"]], style=TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.grey)]))
SimpleDocTemplate("report.pdf", pagesize=A4).build(
    [Paragraph("Monthly report", styles["Title"]), Paragraph("Sales grew 12%.", styles["BodyText"]), Spacer(1, 12), table])
```

Read text, merge, take pages, turn a page into a picture:

```bash
python3 -c 'from reportlab.pdfgen import canvas
c=canvas.Canvas("a.pdf"); c.drawString(72,800,"first"); c.showPage(); c.drawString(72,800,"second"); c.save()'
pdftotext a.pdf - | grep -q second
qpdf --empty --pages a.pdf a.pdf -- merged.pdf
qpdf --empty --pages merged.pdf 1-2 -- part.pdf
pdftoppm -r 60 -png -f 1 -l 1 a.pdf page
ls page-*.png merged.pdf part.pdf
```

For scanned PDFs, turn pages into images with `pdftoppm -r 200` and read them with tesseract (see the images skill).
Arabic text needs shaping: read the arabic skill first.
