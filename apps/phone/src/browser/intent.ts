/**
 * Decides, without any model, whether a chat message asks Ultron to work in the browser with one of the owner's signed-in accounts.
 * It reacts only to a plain request about the browser or a named account, so ordinary chat, questions about browsers and requests
 * for the connected apps are never taken over.
 */

export type IntentAccount = { id: string; label: string; provider?: string };
/** Browsing with nothing signed in. It is a fresh browser that is wiped before and after, and it is not in the accounts list. */
export const GUEST_ACCOUNT: IntentAccount = { id: "guest000", label: "Guest (no sign-in)", provider: "guest" };

export type BrowserIntent<A extends IntentAccount = IntentAccount> =
  | { kind: "none" }
  | { kind: "run"; goal: string; account: A | IntentAccount }
  | { kind: "choose"; goal: string; accounts: A[] };

const MAX_GOAL = 1200;
const MIN_LABEL = 3;
const PREFIX = /^\s*(?:ultron[,:]?\s*)?browser\s*[:—-]\s*([\s\S]+)$/i;
const USES_BROWSER = /\b(?:use|using|open|launch|in|on|with|through|via)\s+(?:(?:the|my|your|ultron'?s|own)\s+)*browser\b/i;
const GUEST = /\bas a guest\b|\bguest (?:mode|browser)\b|\bwithout\s+(?:signing|logging)\s+in\b|\blogged[- ]?out\b|\bsigned[- ]?out\b|\bwithout an account\b|\bno account\b|\bincognito\b/i;
const GO = /\b(?:go to|open|visit|browse(?: to)?|navigate to|head to|log ?in to|sign ?in to|search (?:on|in)|check out)\b/i;
const SITE_ADDRESS = /\bhttps?:\/\/[^\s]+|\b(?:[a-z0-9][a-z0-9-]*\.)+(?:com|org|net|io|co|ai|dev|app|gov|edu|uk|de|fr|in|me|tv|info|xyz|ly|to)\b/i;
const SITE_NAME = /\b(?:youtube|amazon|ebay|wikipedia|reddit|twitter|facebook|instagram|linkedin|github|netflix|spotify|booking|airbnb|tripadvisor|aliexpress|walmart|stackoverflow|pinterest|tiktok|twitch|imdb|craigslist|etsy)\b/i;
const QUESTION = /^\s*(?:what|why|how|which|who|when|where|explain|tell me about|can you explain)\b/i;
const NEGATED = /\b(?:do not|don't|dont|without|never|no need to)\s+(?:use|open|launch|go to|touch)\s+(?:the\s+|my\s+|your\s+)*browser\b/i;
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function clean(goal: string): string { return goal.replace(/\s+/g, " ").trim().slice(0, MAX_GOAL).trim(); }

export function detectBrowserTask<A extends IntentAccount>(text: string, accounts: readonly A[]): BrowserIntent<A> {
  const raw = typeof text === "string" ? text : "";
  const prefixed = PREFIX.exec(raw);
  const body = prefixed ? prefixed[1]! : raw;
  const goal = clean(body);
  if (!goal) return { kind: "none" };
  if (!prefixed) {
    if (NEGATED.test(raw) || QUESTION.test(raw)) return { kind: "none" };
  }
  // Longest name first, so "Work Google" wins over "Work".
  const byLength = [...accounts].filter((a) => [...a.label.trim()].length >= MIN_LABEL).sort((a, b) => b.label.length - a.label.length);
  const named = byLength.find((a) => new RegExp(`\\b(?:in|on|with|using|through|from|via|as|my)\\s+(?:(?:the|my)\\s+)?${escape(a.label.trim())}(?:\\s+account)?\\b`, "i").test(raw));
  const goToSite = GO.test(raw) && (SITE_ADDRESS.test(raw) || SITE_NAME.test(raw));
  if (!prefixed && !USES_BROWSER.test(raw) && !named && !goToSite) return { kind: "none" };
  if (GUEST.test(raw) || accounts.length === 0) return { kind: "run", goal, account: GUEST_ACCOUNT };
  if (named) return { kind: "run", goal, account: named };
  if (accounts.length === 1) return { kind: "run", goal, account: accounts[0]! };
  return { kind: "choose", goal, accounts: [...accounts] };
}

const CONTINUE = /^(?:(?:ultron|please|ok|okay|yes|now|so)[,!\s]+)*(?:continue|keep going|carry on|resume|go on|proceed|try again|كمّل|كمل|استمر|تابع|أكمل|اكمل|واصل)(?:\s+(?:the|this|that|it|my)?\s*(?:task|work|job)?)?[\s.!؟?]*$/iu;

/** A short message that only asks to carry on (not a longer sentence that happens to contain the word). */
export function isContinueRequest(text: string): boolean {
  return typeof text === "string" && text.length <= 60 && CONTINUE.test(text.trim());
}
