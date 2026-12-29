---
name: images
description: Resize, convert, crop, watermark images and read text from them (OCR)
---
# Images

```bash
convert -size 800x500 xc:'#20324a' -fill white -font DejaVu-Sans -pointsize 64 -gravity center -annotate 0 'HELLO 2026' card.png
convert card.png -resize 400x card-small.jpg
convert card.png -gravity center -crop 400x250+0+0 +repage card-crop.webp
identify card-small.jpg | grep -q 400x
tesseract card.png stdout -l eng | grep -qi hello
```

```python
from PIL import Image, ImageOps, ImageEnhance
Image.new("RGB", (600, 400), "orange").save("in.jpg")
image = ImageOps.exif_transpose(Image.open("in.jpg"))
image = ImageEnhance.Contrast(image).enhance(1.2)
ImageOps.fit(image, (300, 300)).save("square.jpg", quality=90, optimize=True)
```

Always write a new file; never overwrite the owner's original.
