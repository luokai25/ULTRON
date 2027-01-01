# Third-party notices

## freellmapi

ULTRON's free-tier limits table (`apps/phone/src/free-tier-limits.ts`) and its routing approach (spread load across
keys, rest a key before its free-tier cap, fall over to the next provider) follow the public catalog and design of
tashfeenahmed/freellmapi, https://github.com/tashfeenahmed/freellmapi. No code or paid catalog feed is copied; the
figures are estimates and the provider's own responses stay authoritative.

MIT License

Copyright (c) 2026 Tashfeen Ahmed

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## AI digital products generator (eBook export)

The products tab (`apps/phone/src/products`) builds PDF and EPUB files on the device with these open-source packages. Each is
bundled unmodified and keeps its own licence.

- jsPDF (MIT), https://github.com/parallax/jsPDF
- fflate (MIT), https://github.com/101arrowz/fflate
- Merriweather (SIL Open Font License 1.1) and Open Sans (SIL Open Font License 1.1 / Apache 2.0), embedded in exported PDFs and
  shown in the in-app reader. Distributed through `@expo-google-fonts/merriweather` and `@expo-google-fonts/open-sans` (MIT).

## proot and talloc

The APK includes [proot](https://github.com/termux/proot) (GPL-2.0-or-later), built from a pinned commit, with the small change in `apps/phone/android/tools/proot-epoll-create.patch`, as a separate program, and statically links [talloc](https://talloc.samba.org/) (LGPL-3.0-or-later). Sources and the exact build steps are in `apps/phone/android/tools/build_proot.sh`. 

## Built-in Ubuntu image

The release APK redistributes unmodified Ubuntu 24.04 packages (the list is in `apps/phone/android/app/src/main/assets/ubuntu/packages.txt`), each under its own licence, including GPL and LGPL software. Their copyright files are in `/usr/share/doc/*/copyright` inside Ubuntu, and their sources are available from the Ubuntu archive (`apt-get source <package>`). Some graphics driver files that cannot be used inside the app are removed. The image also carries python-pptx (MIT) and the skills library, whose upstream sources and licences are listed in `/opt/ultron/library/SOURCES.md`. [XZ for Java](https://tukaani.org/xz/java.html) (0BSD / public domain) unpacks it.
