/**
 * Recognises a chat message that asks for a picture or a video. Pictures are made with Google Flow in the account browser
 * (see src/browser/flow-skill.ts); nothing here generates anything or calls a service.
 */

export type MediaIntent = { kind: "image" | "video"; prompt: string };

const IMAGE_NOUN = String.raw`(?:images?|pictures?|photos?|photographs?|illustrations?|logos?|posters?|wallpapers?|artworks?|drawings?|paintings?|portraits?|icons?|banners?|thumbnails?|avatars?|sketch(?:es)?|renders?|mockups?|cartoons?|memes?|stickers?)`;
const IMAGE_VERB = String.raw`(?:generate|create|make|draw|paint|design|render|illustrate|produce|sketch|imagine|show me)`;
const VIDEO_NOUN = String.raw`(?:videos?|clips?|animations?|reels?|shorts?|movies?|trailers?|slideshows?)`;
const VIDEO_VERB = String.raw`(?:generate|create|make|produce|render|animate|build)`;
const IMG_RE = new RegExp(String.raw`\b${IMAGE_VERB}\b(?<gap>[^.?!\n]{0,40}?)\b${IMAGE_NOUN}\b(?:\s+(?:of|showing|about|with|that|depicting|featuring|for)\s+(?<p>[^.?!\n]{3,300}))?`, "i");
// "draw me a dragon" / "paint a sunset": the bare verbs only count with a concrete subject (not "draw conclusions" or "draw a line").
const DRAW_RE = /\b(?:(?:draw|sketch)\s+me|(?:paint|sketch|illustrate)(?:\s+me)?|draw\s+(?=an?\s))\s+(?:an?\s+|the\s+)?(?<p>[^.?!\n]{4,300})/i;
const DRAW_NOT = /\b(?:conclusions?|attention|comparisons?|parallels?|inferences?|lines?|blanks?|breath|blood|water|salary|funds?|money|data|a crowd)\b/i;
const VID_RE = new RegExp(String.raw`\b${VIDEO_VERB}\b[^.?!\n]{0,40}?\b${VIDEO_NOUN}\b(?:\s+(?:of|showing|about|with|that|depicting|featuring|for|on)\s+(?<p>[^.?!\n]{3,300}))?`, "i");
const QUESTION = /^\s*(?:how|what|why|can you explain|should i|is it|does|do you)\b/i;
const NOT_MEDIA = /\b(ebook|e-book|book|pdf|epub|document|essay|code|script|function|app|website|spreadsheet|presentation|slides?)\b/i;

export function detectMediaIntent(message: string): MediaIntent | null {
  const text = message.trim();
  if (text.length < 8 || text.length > 700 || QUESTION.test(text)) return null;
  const video = VID_RE.exec(text);
  if (video && !/\bhow to\b/i.test(text)) return { kind: "video", prompt: clean(video.groups?.p ?? "", text) };
  const img = IMG_RE.exec(text);
  if (img && !NOT_MEDIA.test(img.groups?.gap ?? "")) return { kind: "image", prompt: clean(img.groups?.p ?? "", text) };
  const draw = DRAW_RE.exec(text);
  if (draw && !NOT_MEDIA.test(text) && !DRAW_NOT.test((draw.groups?.p ?? "").slice(0, 30))) return { kind: "image", prompt: clean(draw.groups?.p ?? "", text) };
  return null;
}

function clean(captured: string, full: string): string {
  const p = (captured || full).replace(/^(?:of|a|an|the|me)\s+/i, "").replace(/\b(?:please|thanks|thank you)\b\.?/gi, "").replace(/\s+/g, " ").trim();
  return p.slice(0, 320) || full.slice(0, 320);
}

export const b64ToBytes = (b64: string): Uint8Array => { const bin = atob(b64); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
