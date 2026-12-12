export interface HarnessMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  embeddedBase64Bytes?: number;
  imageDataUrl?: string;
  estimatedImageTokens?: number;
  visualMeta?: {
    fileId: string;
    page?: number;
    bbox: [number, number, number, number];
    clarityScore: number;
    extractedQuote: string;
    verified: boolean;
  };
}

function xmlAttribute(value: string): string {
  return value.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char]!);
}

export function compactMultimodalHistory<T extends HarnessMessage>(messages: T[]): {
  compactedMessages: T[];
  estimatedTokensSaved: number;
} {
  let estimatedTokensSaved = 0;
  const compactedMessages = messages.map((message, index) => {
    const meta = message.visualMeta;
    const consumed = messages.slice(index + 1).some(next => next.role === "assistant");
    if (!consumed || !meta?.verified || !message.embeddedBase64Bytes) return message;
    const digest = `<VerifiedVisualDigest file_id="${xmlAttribute(meta.fileId)}" page="${meta.page ?? 1}" bbox="[${meta.bbox.join(",")}]" clarity="${meta.clarityScore}" quote="${xmlAttribute(meta.extractedQuote)}" />`;
    // Image patch estimate for the demo. Provider billing may differ.
    const imageTokens = message.estimatedImageTokens ?? Math.ceil(message.embeddedBase64Bytes / 180);
    estimatedTokensSaved += Math.max(0, imageTokens - Math.ceil(digest.length / 4));
    return { ...message, content: digest, imageDataUrl: undefined, embeddedBase64Bytes: 0 };
  });
  return { compactedMessages, estimatedTokensSaved };
}
