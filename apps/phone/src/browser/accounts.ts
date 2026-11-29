/**
 * The list of accounts the owner has added to Ultron's browser. Each one is a separate, isolated browser session on the phone: its
 * own cookies and storage, so signing in to five Google accounts never mixes them. This file holds only the list (an id, a name and
 * when it was last opened). Passwords, cookies and page contents are never stored here and never read by this app's code.
 */

export type AccountProvider = "google" | "other";
export type BrowserAccount = { id: string; label: string; provider: AccountProvider; createdAt: string; lastOpenedAt?: string; lastUrl?: string };

export const MAX_ACCOUNTS = 20;
export const MAX_LABEL = 40;
const MAX_URL = 500;
const ID_PATTERN = /^[a-z0-9]{8,16}$/;
const PROVIDERS: readonly AccountProvider[] = ["google", "other"];

export const SIGN_IN_URL = "https://accounts.google.com/";
export const FLOW_URL = "https://labs.google/fx/tools/flow";

export class AccountError extends Error { constructor(message: string) { super(message); this.name = "AccountError"; } }

/** Trims, collapses spaces and removes control characters. */
function cleanLabel(raw: string): string {
  const label = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!label) throw new AccountError("Give the account a name.");
  if ([...label].length > MAX_LABEL) throw new AccountError(`Keep the name to ${MAX_LABEL} characters or fewer.`);
  return label;
}

/** Only the address of a web page, never its query or fragment: sign-in links carry tokens and email addresses. */
function safeUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || raw.length > MAX_URL * 4) return undefined;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
    const clean = `${u.protocol}//${u.host}${u.pathname}`;
    return clean.length <= MAX_URL ? clean : undefined;
  } catch { return undefined; }
}

const isoOrUndefined = (raw: unknown): string | undefined => (typeof raw === "string" && !Number.isNaN(Date.parse(raw)) ? raw : undefined);

/** `random` supplies 6 random bytes (crypto.getRandomValues on the phone); a source that keeps repeating an id fails instead of overwriting. */
export function createAccount(list: readonly BrowserAccount[], label: string, provider: AccountProvider, now: Date, random: () => Uint8Array): { list: BrowserAccount[]; account: BrowserAccount } {
  if (!PROVIDERS.includes(provider)) throw new AccountError("Unknown account provider.");
  if (list.length >= MAX_ACCOUNTS) throw new AccountError(`You can add up to ${MAX_ACCOUNTS} accounts. Remove one first.`);
  const clean = cleanLabel(label);
  let id = "";
  for (let attempt = 0; attempt < 5 && !id; attempt++) {
    const candidate = [...random()].map((b) => (b % 36).toString(36)).join("").padEnd(8, "0");
    if (ID_PATTERN.test(candidate) && !list.some((a) => a.id === candidate)) id = candidate;
  }
  if (!id) throw new AccountError("Could not make a unique account id.");
  const account: BrowserAccount = { id, label: clean, provider, createdAt: now.toISOString() };
  return { list: [...list, account], account };
}

export function renameAccount(list: readonly BrowserAccount[], id: string, label: string): BrowserAccount[] {
  const clean = cleanLabel(label);
  return list.map((a) => (a.id === id ? { ...a, label: clean } : a));
}

export const removeAccount = (list: readonly BrowserAccount[], id: string): BrowserAccount[] => list.filter((a) => a.id !== id);

/** Marks an account as opened now. The address is remembered only if it is a plain web address. */
export function touchAccount(list: readonly BrowserAccount[], id: string, url: string, now: Date): BrowserAccount[] {
  return list.map((a) => {
    if (a.id !== id) return a;
    const lastUrl = safeUrl(url);
    return { ...a, lastOpenedAt: now.toISOString(), ...(lastUrl ? { lastUrl } : {}) };
  });
}

/** The browser context an account lives in. Built only from a validated id, so nothing else can name one. */
export function contextIdFor(id: string): string {
  if (!ID_PATTERN.test(id)) throw new AccountError("That account id is not valid.");
  return `ultron-acct-${id}`;
}

/** Checks stored data on the way in: junk entries are dropped, duplicate ids removed, and the cap enforced. */
export function parseAccounts(raw: unknown): BrowserAccount[] {
  if (!Array.isArray(raw)) return [];
  const out: BrowserAccount[] = []; const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (typeof r.id !== "string" || !ID_PATTERN.test(r.id) || seen.has(r.id)) continue;
    if (!PROVIDERS.includes(r.provider as AccountProvider)) continue;
    const createdAt = isoOrUndefined(r.createdAt); if (!createdAt) continue;
    let label: string; try { label = cleanLabel(typeof r.label === "string" ? r.label : ""); } catch { continue; }
    const lastOpenedAt = isoOrUndefined(r.lastOpenedAt); const lastUrl = safeUrl(r.lastUrl);
    seen.add(r.id);
    out.push({ id: r.id, label, provider: r.provider as AccountProvider, createdAt, ...(lastOpenedAt ? { lastOpenedAt } : {}), ...(lastUrl ? { lastUrl } : {}) });
    if (out.length >= MAX_ACCOUNTS) break;
  }
  return out;
}

/** Where to open an account's browser. */
export function startUrl(account: { provider: AccountProvider }, target: "signin" | "account" | "flow"): string {
  if (account.provider !== "google") return "https://www.google.com/";
  return target === "flow" ? FLOW_URL : target === "account" ? "https://myaccount.google.com/" : SIGN_IN_URL;
}
