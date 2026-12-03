import { MAX_IMAGES_PER_MESSAGE, parseImageDataUrl } from "./provider-adapters";

/** What the app sends to a cloud model: the conversation, with pictures attached to the owner's messages as data URLs. */
export type CloudChatMessage = { role: "system" | "user" | "assistant"; content: string; images?: string[] };

const MAX_CLOUD_MESSAGE_CHARS = 22_000;
const MAX_CLOUD_TOTAL_CHARS = 90_000;

/** Only the owner's messages carry pictures, and only real raster images, at most four per message. */
function cleanImages(role: string, images: unknown): string[] {
  if (role !== "user" || !Array.isArray(images)) return [];
  return images.filter((url): url is string => parseImageDataUrl(url) !== null).slice(0, MAX_IMAGES_PER_MESSAGE);
}

/**
 * Normalises a conversation for a provider: drops empty or unknown messages, shortens very long ones, and trims old assistant turns
 * when the whole thing is too big. A picture on its own (no words) is still a message.
 */
export function prepareCloudChatMessages(messages: CloudChatMessage[]): CloudChatMessage[] {
  const normalized = messages
    .map((message): CloudChatMessage | null => {
      if (!["system", "user", "assistant"].includes(message.role) || typeof message.content !== "string") return null;
      const images = cleanImages(message.role, message.images);
      const content = message.content.trim();
      if (!content && !images.length) return null;
      const out: CloudChatMessage = { role: message.role, content };
      if (content.length > MAX_CLOUD_MESSAGE_CHARS) {
        const marker = "\n\n[Earlier context shortened to fit ULTRON's request limits.]\n\n";
        const head = Math.floor((MAX_CLOUD_MESSAGE_CHARS - marker.length) * 0.72);
        const tail = MAX_CLOUD_MESSAGE_CHARS - marker.length - head;
        out.content = content.slice(0, head) + marker + content.slice(-tail);
      }
      if (images.length) out.images = images;
      return out;
    })
    .filter((message): message is CloudChatMessage => message !== null);
  let total = normalized.reduce((sum, message) => sum + message.content.length, 0);
  while (total > MAX_CLOUD_TOTAL_CHARS && normalized.length > 2) {
    const lastIndex = normalized.length - 1;
    const removable = normalized.findIndex((message, index) => index > 0 && index < lastIndex && message.role === "assistant");
    const index = removable >= 0 ? removable : 1;
    const [removed] = normalized.splice(index, 1);
    total -= removed?.content.length ?? 0;
  }
  if (total > MAX_CLOUD_TOTAL_CHARS && normalized.length >= 2) {
    const system = normalized[0];
    const latest = normalized[normalized.length - 1];
    const systemBudget = Math.max(0, MAX_CLOUD_TOTAL_CHARS - (latest?.content.length ?? 0));
    if (system) system.content = system.content.slice(-systemBudget);
  }
  return normalized;
}
