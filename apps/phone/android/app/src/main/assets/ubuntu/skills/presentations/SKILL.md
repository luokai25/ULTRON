---
name: presentations
description: PowerPoint decks (.pptx) with titles, bullets, tables, pictures and charts
---
# Presentations

One idea per slide, at most five short bullets.

```python
from pptx import Presentation
from pptx.util import Inches, Pt
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
deck = Presentation()
slide = deck.slides.add_slide(deck.slide_layouts[0])
slide.shapes.title.text = "Ultron"; slide.placeholders[1].text = "What he can do"
slide = deck.slides.add_slide(deck.slide_layouts[1])
slide.shapes.title.text = "Three skills"
slide.placeholders[1].text = "Documents\nData\nMedia"
slide = deck.slides.add_slide(deck.slide_layouts[5])
slide.shapes.title.text = "Growth"
data = CategoryChartData(); data.categories = ["Jan", "Feb", "Mar"]; data.add_series("Users", (10, 18, 31))
slide.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(1), Inches(1.8), Inches(8), Inches(4.5), data)
deck.save("deck.pptx")
assert len(Presentation("deck.pptx").slides) == 3
```
