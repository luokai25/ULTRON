---
name: files
description: Organise, search, compress, de-duplicate and unpack files
---
# Files

Work on copies. Show what will change before renaming or deleting many files.

```bash
mkdir -p in out && echo same > in/a.txt && echo same > in/b.txt && echo other > "in/c d.txt"
zip -qr out/all.zip in && unzip -l out/all.zip
tar -cJf out/all.tar.xz in && mkdir -p unpacked && tar -xJf out/all.tar.xz -C unpacked
find in -type f -print0 | xargs -0 sha256sum | sort | uniq -w64 -d --all-repeated=separate
file "in/c d.txt"; du -sh in
```

Files the owner gives you arrive in /root/inbox (ubuntu.import). Put results in /root/outbox.
