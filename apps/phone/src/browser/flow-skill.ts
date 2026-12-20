import { detectMediaIntent } from "../media-intent";
import type { IntentAccount } from "./intent";

/**
 * Making pictures with Google Flow. This is the only way Ultron makes a picture: it works in the owner's own signed-in Google account,
 * in the account browser, while he watches. There is no other picture service and no fallback.
 */

export const FLOW_START_URL = "https://labs.google/fx/tools/flow";

export type FlowIntent =
  | { kind: "none" }
  | { kind: "no_google_account"; prompt: string }
  | { kind: "choose"; prompt: string; accounts: IntentAccount[] }
  | { kind: "run"; prompt: string; account: IntentAccount };

const MIN_LABEL = 3;
const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const clip = (s: string, n: number): string => s.replace(/\s+/g, " ").trim().slice(0, n);

/** A chat message that asks for a picture: which Google account to use in Flow, or what is missing. Videos are not handled here. */
export function detectFlowImage(text: string, accounts: readonly IntentAccount[]): FlowIntent {
  const intent = detectMediaIntent(typeof text === "string" ? text : "");
  if (!intent || intent.kind !== "image") return { kind: "none" };
  const prompt = clip(intent.prompt || text, 400);
  const google = accounts.filter((a) => a.provider === "google");
  if (google.length === 0) return { kind: "no_google_account", prompt };
  const named = [...google].filter((a) => [...a.label.trim()].length >= MIN_LABEL).sort((a, b) => b.label.length - a.label.length)
    .find((a) => new RegExp(`\\b${escape(a.label.trim())}\\b`, "i").test(text));
  if (named) return { kind: "run", prompt, account: named };
  if (google.length === 1) return { kind: "run", prompt, account: google[0]! };
  return { kind: "choose", prompt, accounts: [...google] };
}

/** The task handed to the browser agent. */
export function flowGoal(prompt: string, original: string): string {
  return clip(`Make a picture in Google Flow. Picture to make: ${prompt}. The owner's full request, for details such as shape or how many options: "${clip(original, 400)}". Save every picture you make.`, 1100);
}

const GUIDANCE = [
  "You are making a picture with Google Flow, Google's AI studio, in the owner's signed-in Google account. Flow only: do not use any other picture website.",
  "0. The page may be in the owner's language (for example Arabic). Read the labels by their meaning.",
  "1. Start with goto https://labs.google/fx/tools/flow . If you meet a sign-in page, a request to accept terms, or a screen that needs the owner (an age check, a code), use ask_owner: the owner does that himself in the browser panel. On a landing page press its button to open Flow (for example Try, Get started or Flow). Dismiss cookie banners.",
  "2. Open a project or start a new one (New project). Read the page after each step: the layout changes between versions, so go by what the page says, not by memory.",
  "3. Make sure the mode is Image, not Video (Flow can make both; the owner asked for a picture, so do not make a video). Near the prompt box there are settings for the mode, the shape (aspect ratio), the number of results and the model. Change a setting only if the owner asked for it.",
  "4. Click the prompt box and type the description of the picture as a clear, vivid description in English. Keep the owner's own words for any text that must appear in the picture. Never type into a password or code field.",
  "4b. Flow will not let you create until everything it needs is set: usually a model must be chosen (open the model list and pick one) and the prompt box must hold your text. If the Create button is disabled, do not keep clicking it: use read on the prompt box to check the text is there, choose a model if none is chosen, then try again.",
  "5. Press the Create or Generate button (it may be an arrow). The app asks the owner first, because this uses part of his Flow limit or credits. If he declines, stop and say so.",
  "6. Wait for the result with wait (ms 8000, repeat for up to about two minutes) and read the page between waits. If Flow shows an error (it could not generate, a content policy message, no credits or limit reached), finish with done and tell the owner exactly what Flow said. Do not try anything else.",
  "7. When the pictures are ready, for each one worth keeping: open it large (click it), then use the Download option (hover or the More menu, then Download), choosing the biggest size or the original. After a Download click the app waits for the file and tells you if it came. If there is no Download option, or no file arrived, open the picture large and use save_image.",
  "8. Keep at most 4 pictures, and only ones that fit the request. Then finish with done: one short sentence on what was made. Never say you saved a picture unless the history says a picture was saved.",
].join("\n");

export type FlowSkill = { name: string; guidance: string; extraRisky: RegExp; approvalNote: string };

/** Words on a Flow button that spend the owner's limit or credits. Download, Open and New project are free. */
const SPENDS = new RegExp([
  "(?<![\\p{L}\\p{N}_])(?:create|generate|extend|animate|upgrade|buy|credits?)(?![\\p{L}\\p{N}_])",
  "(?<![\\p{L}\\p{N}_])(?:ال|لل|ب|و|ل)?(?:إنشاء|انشاء|توليد|تمديد|تحريك|ترقية|شراء|رصيد|اعتمادات)(?![\\p{L}\\p{N}_])",
  "(?<![\\p{L}\\p{N}_])(?:créer|générer|prolonger|animer|crear|generar|erstellen|generieren|criar|gerar)(?![\\p{L}\\p{N}_])",
].join("|"), "iu");

export function flowSkill(prompt: string): FlowSkill {
  return { name: "Google Flow", guidance: GUIDANCE, extraRisky: SPENDS, approvalNote: `Making a picture in Google Flow: “${clip(prompt, 90)}”. This uses part of your Flow limit or credits.` };
}

/** What Ultron says at the end. Never claims a picture that was not saved. */
export function flowAnswer(r: { status: "done" | "stopped" | "failed" | "limit"; summary: string; saved: number }): string {
  const summary = r.summary.trim().replace(/^(?:Done|Finished)\.?$/i, "");
  if (r.status === "done") {
    if (r.saved > 0) return summary || (r.saved === 1 ? "Here is your picture, made with Google Flow." : `Here are your ${r.saved} pictures, made with Google Flow.`);
    return `${summary || "Flow did not give me anything to show."}\n\nI could not save a picture from Flow, so there is nothing to show yet. You can ask me to try again.`;
  }
  const tail = r.saved > 0 ? " Here is what was saved before it stopped." : "";
  if (r.status === "stopped") return `${summary || "Stopped."}${r.saved > 0 ? " Here is what was saved before I stopped." : ""}`;
  return `${r.status === "failed" ? `I could not finish that: ${summary}` : summary}${tail}`;
}
