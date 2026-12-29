---
name: arabic
description: Arabic text in PDFs, images and Word files (right-to-left shaping), and Arabic OCR
---
# Arabic

reportlab and Pillow draw letters left to right and unjoined. Shape the text first and use the Amiri font.

```python
import arabic_reshaper
from bidi.algorithm import get_display
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from PIL import Image, ImageDraw, ImageFont
import glob
font = glob.glob("/usr/share/fonts/**/[Aa]miri-[Rr]egular.ttf", recursive=True)[0]
text = get_display(arabic_reshaper.reshape("مرحبا بكم في التقرير"))
pdfmetrics.registerFont(TTFont("Amiri", font))
page = canvas.Canvas("arabic.pdf"); page.setFont("Amiri", 20); page.drawRightString(540, 780, text); page.save()
image = Image.new("RGB", (900, 160), "white")
ImageDraw.Draw(image).text((880, 40), text, font=ImageFont.truetype(font, 56, layout_engine=ImageFont.Layout.BASIC), fill="black", anchor="ra")
image.save("arabic.png")
```

Word handles Arabic shaping itself: do NOT reshape, only mark the paragraph right-to-left.

```python
from docx import Document
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
doc = Document()
paragraph = doc.add_paragraph()
paragraph._p.get_or_add_pPr().append(OxmlElement("w:bidi"))
run = paragraph.add_run("مرحبا بكم")
run._r.get_or_add_rPr().append(OxmlElement("w:rtl"))
doc.save("arabic.docx")
```

Read Arabic from a picture: `tesseract scan.png stdout -l ara+eng`.
