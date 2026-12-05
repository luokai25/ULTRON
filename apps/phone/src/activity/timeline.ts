/**
 * What Ultron is doing, step by step: thoughts, tool calls and short notes. The chat shows it as a box of one-line rows that open on a
 * tap, updating live while the work happens and staying available afterwards (it is saved with the message).
 *
 * This file is only the record. It never decides anything and holds no secrets: whatever puts text into it is responsible for what it
 * writes, and the browser agent writes page contents only after protected fields have been removed.
 */

export type ActivityKind = "thought" | "tool" | "text";
export type ActivityStatus = "running" | "waiting" | "done" | "error";
export type ActivityEntry = {
  id: string;
  kind: ActivityKind;
  title: string;
  detail?: string;
  status: ActivityStatus;
  startedAt: number;
  endedAt?: number;
  /** The account a browser step acts as, shown on the row so it is never unclear whose session is in use. */
  account?: string;
};

export const MAX_ENTRIES = 80;
export const MAX_TITLE = 140;
export const MAX_DETAIL = 8000;

const KINDS: readonly ActivityKind[] = ["thought", "tool", "text"];
const STATUSES: readonly ActivityStatus[] = ["running", "waiting", "done", "error"];
const ELLIPSIS = "…";

/** One line: control characters removed, white space collapsed, shortened with an ellipsis. */
function cleanTitle(raw: string): string {
  const t = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  return t.length > MAX_TITLE ? t.slice(0, MAX_TITLE - 1).trimEnd() + ELLIPSIS : t;
}

/** Several lines allowed (new lines and tabs kept), other control characters removed, capped with a single ellipsis. */
function cleanDetail(raw: string): string {
  const t = raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  return t.length > MAX_DETAIL ? t.slice(0, MAX_DETAIL) + ELLIPSIS : t;
}

const isFinished = (e: ActivityEntry): boolean => e.status === "done" || e.status === "error";

export class ActivityLog {
  private items: ActivityEntry[] = [];
  private listeners = new Set<(log: ActivityLog) => void>();
  private counter = 0;
  private readonly now: () => number;

  constructor(opts: { now?: () => number } = {}) { this.now = opts.now ?? (() => Date.now()); }

  private emit(): void { for (const fn of [...this.listeners]) fn(this); }
  private find(id: string): ActivityEntry | undefined { return this.items.find((e) => e.id === id); }

  entries(): readonly ActivityEntry[] { return this.items; }
  active(): boolean { return this.items.some((e) => e.status === "running" || e.status === "waiting"); }

  subscribe(fn: (log: ActivityLog) => void): () => void { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; }

  start(kind: ActivityKind, title: string, opts: { detail?: string; account?: string; status?: ActivityStatus } = {}): string {
    const entry: ActivityEntry = { id: `a${++this.counter}`, kind, title: cleanTitle(title), status: opts.status ?? "running", startedAt: this.now() };
    if (opts.detail) entry.detail = cleanDetail(opts.detail);
    if (opts.account) entry.account = cleanTitle(opts.account);
    this.items.push(entry);
    // A long run keeps only the newest entries. Oldest finished ones go first; a step still working is never dropped.
    while (this.items.length > MAX_ENTRIES) {
      const drop = this.items.findIndex(isFinished);
      this.items.splice(drop >= 0 ? drop : 0, 1);
    }
    this.emit();
    return entry.id;
  }

  /** Adds streamed text to an entry's detail. Once the cap is reached the rest is ignored. */
  append(id: string, chunk: string): void {
    const e = this.find(id); if (!e || isFinished(e) || !chunk) return;
    const current = e.detail ?? "";
    if (current.endsWith(ELLIPSIS) && current.length > MAX_DETAIL) return;
    e.detail = cleanDetail(current + chunk);
    this.emit();
  }

  setTitle(id: string, title: string): void { const e = this.find(id); if (!e) return; e.title = cleanTitle(title); this.emit(); }

  setStatus(id: string, status: ActivityStatus): void { const e = this.find(id); if (!e || isFinished(e)) return; e.status = status; this.emit(); }

  finish(id: string, result: { status?: "done" | "error"; title?: string; detail?: string }): void {
    const e = this.find(id); if (!e || isFinished(e)) return;
    e.status = result.status ?? "done"; e.endedAt = this.now();
    if (result.title) e.title = cleanTitle(result.title);
    if (result.detail !== undefined) e.detail = cleanDetail(result.detail);
    this.emit();
  }

  /** Stop: ends every running or waiting entry as an error with the given reason. */
  finishAll(reason: string): void {
    let changed = false;
    for (const e of this.items) {
      if (isFinished(e)) continue;
      e.status = "error"; e.endedAt = this.now(); e.detail = cleanDetail(reason); changed = true;
    }
    if (changed) this.emit();
  }

  summary(): { steps: number; tools: number; thoughts: number; failed: number; durationMs: number } {
    const times = this.items.flatMap((e) => (e.endedAt ? [e.startedAt, e.endedAt] : [e.startedAt]));
    return {
      steps: this.items.length, tools: this.items.filter((e) => e.kind === "tool").length, thoughts: this.items.filter((e) => e.kind === "thought").length,
      failed: this.items.filter((e) => e.status === "error").length, durationMs: times.length ? Math.max(...times) - Math.min(...times) : 0,
    };
  }

  toJSON(): ActivityEntry[] { return this.items.map((e) => ({ ...e })); }

  /** A log holding entries that were saved earlier (checked on the way in), ready to show or to continue. */
  static from(raw: unknown, opts: { now?: () => number } = {}): ActivityLog {
    const log = new ActivityLog(opts);
    log.items = ActivityLog.parse(raw);
    log.counter = log.items.reduce((max, e) => Math.max(max, Number.parseInt(e.id.replace(/\D/g, ""), 10) || 0), 0);
    return log;
  }

  /** Reads saved entries back, checking every field. Anything that was still running when it was saved is shown as stopped. */
  static parse(raw: unknown): ActivityEntry[] {
    if (!Array.isArray(raw)) return [];
    const out: ActivityEntry[] = []; const seen = new Set<string>();
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      if (typeof r.id !== "string" || !r.id || r.id.length > 24 || seen.has(r.id)) continue;
      if (!KINDS.includes(r.kind as ActivityKind) || !STATUSES.includes(r.status as ActivityStatus)) continue;
      if (typeof r.title !== "string" || typeof r.startedAt !== "number" || !Number.isFinite(r.startedAt)) continue;
      seen.add(r.id);
      const cutOff = r.status === "running" || r.status === "waiting";
      const entry: ActivityEntry = { id: r.id, kind: r.kind as ActivityKind, title: cleanTitle(r.title), status: cutOff ? "error" : (r.status as ActivityStatus), startedAt: r.startedAt };
      if (typeof r.endedAt === "number" && Number.isFinite(r.endedAt)) entry.endedAt = r.endedAt;
      const detail = cutOff ? "Stopped before it finished." : typeof r.detail === "string" ? cleanDetail(r.detail) : "";
      if (detail) entry.detail = detail;
      if (typeof r.account === "string" && r.account) entry.account = cleanTitle(r.account);
      out.push(entry);
      if (out.length >= MAX_ENTRIES) break;
    }
    return out;
  }
}
