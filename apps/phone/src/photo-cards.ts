import { openImageViewer, type ViewerOptions } from "./image-viewer";

/**
 * Pictures in a chat reply, shown the way a messaging app shows photos someone sent: the picture itself, big, with a small caption.
 * One picture is shown large; several make a grid. Tap one to open it full screen (pinch to zoom, swipe to the next one), and each
 * has a small Download button. Storage and saving are passed in, so this file has no phone code in it.
 */

export type PhotoItem = { id: string; kind: "image"; title: string; prompt?: string; mime: string; source?: string };

export type PhotoDeps = {
  /** The picture's address on screen (a blob address for a stored picture). */
  source(item: PhotoItem): Promise<string>;
  /** Saves the picture to the phone's Downloads. */
  download(item: PhotoItem): Promise<void>;
  /** Shown when something goes wrong (a short message). */
  notify?(message: string): void;
  doc?: Document;
  openViewer?: (options: ViewerOptions) => { close(): void };
};

const SOURCE_LABEL: Record<string, string> = { flow: "Google Flow" };

export function photoCards(items: PhotoItem[], deps: PhotoDeps): HTMLElement {
  const doc = deps.doc ?? document;
  const open = deps.openViewer ?? openImageViewer;
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] => { const n = doc.createElement(tag); n.className = cls; if (text !== undefined) n.textContent = text; return n; };

  const set = el("figure", `photo-set ${items.length === 1 ? "one" : "many"}`);
  const grid = el("div", "photo-grid");
  set.append(grid);

  const srcs: Array<string | null> = items.map(() => null);
  const loaded: Array<Promise<string | null>> = [];

  items.forEach((item, i) => {
    const tile = el("div", "photo-tile");
    const photo = el("button", "photo media-shimmer"); photo.type = "button"; photo.setAttribute("aria-label", `Open picture: ${item.title || "Picture"}`);
    const dl = el("button", "photo-dl", "⬇"); dl.type = "button"; dl.setAttribute("aria-label", "Download this picture");
    tile.append(photo, dl); grid.append(tile);

    const ready = deps.source(item).then((src) => {
      srcs[i] = src;
      photo.classList.remove("media-shimmer"); photo.replaceChildren();
      const img = el("img", "photo-img"); img.setAttribute("src", src); img.setAttribute("alt", item.title || item.prompt || "Picture"); img.setAttribute("loading", "lazy");
      photo.append(img);
      return src;
    }).catch(() => {
      photo.classList.remove("media-shimmer"); photo.disabled = true; photo.replaceChildren();
      photo.append(el("span", "photo-missing", "This picture is no longer on the phone. Ask me to make it again."));
      dl.hidden = true;
      return null;
    });
    loaded.push(ready);

    photo.addEventListener("click", () => {
      void Promise.all(loaded).then(() => {
        const usable = items.map((it, k) => ({ it, k, src: srcs[k] })).filter((x): x is { it: PhotoItem; k: number; src: string } => !!x.src);
        const at = usable.findIndex((x) => x.k === i);
        if (at < 0) return;
        open({
          doc, index: at,
          items: usable.map((x) => ({ src: x.src, title: x.it.title || x.it.prompt || "Picture", download: () => deps.download(x.it) })),
          onError: (e) => deps.notify?.(e.message),
        });
      });
    });
    dl.addEventListener("click", (e) => {
      e.stopPropagation();
      dl.disabled = true;
      deps.download(item).catch((err: unknown) => deps.notify?.(err instanceof Error && err.message ? err.message : "Could not download that picture.")).finally(() => { dl.disabled = false; });
    });
  });

  const first = items[0]!;
  const made = first.source ? SOURCE_LABEL[first.source] : undefined;
  const caption = el("figcaption", "photo-caption", [first.title || first.prompt || "", made ? `Made with ${made}` : ""].filter(Boolean).join(" · ") + (items.length > 1 ? ` · ${items.length} pictures` : ""));
  set.append(caption);
  return set;
}
