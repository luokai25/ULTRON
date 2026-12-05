import type { ActivityEntry, ActivityLog } from "./timeline";

/**
 * The activity box in the chat: one line per step (a thought or a tool), with an icon, a short title, its state and a chevron.
 * Tapping a row opens its details (the thought text, the tool's arguments and result). It updates live while work is happening and
 * keeps working after it finishes. Everything shown is put on screen as plain text, never as HTML, because it can contain page text.
 */

const STATE_TEXT: Record<ActivityEntry["status"], string> = { running: "Working", waiting: "Needs your OK", error: "Failed", done: "" };
const ICON: Record<ActivityEntry["kind"], string> = { thought: "◔", tool: "›_", text: "" };

export function mountActivity(host: HTMLElement, log: ActivityLog): () => void {
  const doc = host.ownerDocument;
  const open = new Set<string>();
  let scheduled = false;
  let mounted = true;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  function row(entry: ActivityEntry): HTMLElement {
    const item = el("div", `act-item act-${entry.kind} act-${entry.status}`);
    item.setAttribute("data-id", entry.id);
    if (entry.kind === "text") { item.append(el("p", "act-text", entry.title)); return item; }

    const expandable = Boolean(entry.detail);
    const head = expandable ? el("button", "act-head") : el("div", "act-head");
    if (expandable) head.setAttribute("type", "button");
    head.append(el("span", "act-icon", ICON[entry.kind]));
    head.lastElementChild?.setAttribute("aria-hidden", "true");
    head.append(el("span", "act-title", entry.title));
    if (entry.account) head.append(el("span", "act-acct", entry.account));
    if (entry.status === "running") { const spin = el("span", "act-spin"); spin.setAttribute("aria-hidden", "true"); head.append(spin); }
    head.append(el("span", "act-state", STATE_TEXT[entry.status]));
    item.append(head);

    if (expandable) {
      const isOpen = open.has(entry.id);
      const detailId = `act-${entry.id}`;
      head.setAttribute("aria-expanded", String(isOpen));
      head.setAttribute("aria-controls", detailId);
      head.append(el("span", "act-chev"));
      head.lastElementChild?.setAttribute("aria-hidden", "true");
      const detail = el("div", "act-detail", entry.detail);
      detail.id = detailId;
      if (!isOpen) detail.setAttribute("hidden", "");
      head.addEventListener("click", () => { if (open.has(entry.id)) open.delete(entry.id); else open.add(entry.id); render(); });
      item.append(detail);
    }
    return item;
  }

  function render(): void {
    scheduled = false;
    if (!mounted) return;
    host.replaceChildren();
    const entries = log.entries();
    if (!entries.length) return;
    const box = el("div", "activity");
    box.setAttribute("data-active", String(log.active()));
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", "What Ultron is doing");
    for (const entry of entries) box.append(row(entry));
    host.append(box);
  }

  // A stream of small changes (one per word) is drawn once per turn of the event loop, not once per word.
  const stop = log.subscribe(() => { if (scheduled || !mounted) return; scheduled = true; void Promise.resolve().then(render); });
  render();
  return () => { mounted = false; stop(); host.replaceChildren(); };
}
