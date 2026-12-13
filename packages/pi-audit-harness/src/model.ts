import type { HarnessMessage } from "./hooks/multimodalCompaction.js";

export const tools = [
  { type: "function", function: {
    name: "grep_rules", description: "Search the mounted rule Markdown by rule ID, category or keyword.",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false },
  } },
  { type: "function", function: {
    name: "read_rule_file", description: "Read a Markdown rule file from the rules mount.",
    parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false },
  } },
  { type: "function", function: {
    name: "inspect_visual_region", description: "Crop and enlarge a region of a mounted material. Page numbers start at one.",
    parameters: { type: "object", properties: {
      file_id: { type: "string" }, page: { type: "integer", minimum: 1 },
      bbox: { type: "array", items: { type: "number" }, minItems: 4, maxItems: 4 }, deglare: { type: "boolean" },
    }, required: ["file_id", "bbox", "deglare"], additionalProperties: false },
  } },
  { type: "function", function: {
    name: "read_page", description: "Read OCR blocks on one material page before citing them.",
    parameters: { type: "object", properties: {
      file_id: { type: "string", minLength: 1 }, page: { type: "integer", minimum: 1 },
    }, required: ["file_id", "page"], additionalProperties: false },
  } },
];

interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ModelMessage extends HarnessMessage {
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  reasoning_content?: string;
}

export async function requestModel(history: ModelMessage[], apiKey: string): Promise<ModelMessage> {
  const base = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "");
  const messages = history.map(({ role, content, tool_calls, tool_call_id, imageDataUrl, reasoning_content }) => ({
    role,
    content: imageDataUrl ? [
      { type: "text", text: content },
      { type: "image_url", image_url: { url: imageDataUrl } },
    ] : content,
    tool_calls, tool_call_id, reasoning_content,
  }));
  const response = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      messages, tools, tool_choice: "auto",
    }),
    signal: AbortSignal.timeout(40_000),
    redirect: "error",
  });
  if (!response.ok) throw new Error(`Model returned HTTP ${response.status}`);
  const completion = await response.json() as { choices?: Array<{ message?: Partial<ModelMessage> }> };
  const message = completion.choices?.[0]?.message;
  if (!message || (message.tool_calls && (!Array.isArray(message.tool_calls) ||
    message.tool_calls.some(call => typeof call?.id !== "string" || call.type !== "function" ||
      typeof call.function?.name !== "string" || typeof call.function.arguments !== "string")))) {
    throw new Error("Invalid assistant message from model");
  }
  return {
    role: "assistant", content: message.content ?? "",
    tool_calls: message.tool_calls, reasoning_content: message.reasoning_content,
  };
}

function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => [key, ordered(item)]));
  }
  return value;
}

export function toolFingerprint(name: string, args: unknown): string {
  return JSON.stringify([name, ordered(args)]);
}
