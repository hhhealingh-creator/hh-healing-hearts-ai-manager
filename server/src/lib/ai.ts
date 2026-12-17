import OpenAI from "openai";
import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const OPENAI_BASE_URL = process.env.OPENAI_BASE_URL;

let client: OpenAI | null = null;
if (OPENAI_API_KEY) {
    client = new OpenAI({
        apiKey: OPENAI_API_KEY,
        ...(OPENAI_BASE_URL ? { baseURL: OPENAI_BASE_URL } : {}),
    });
}

export function aiEnabled(): boolean {
    return client !== null;
}

export function aiModel(): string | null {
    return aiEnabled() ? OPENAI_MODEL : null;
}

async function chat(messages: ChatCompletionMessageParam[], maxTokens = 512): Promise<string> {
    if (!client) throw new Error("OpenAI is not configured");
    const res = await client.chat.completions.create({
        model: OPENAI_MODEL,
        messages,
        max_tokens: maxTokens,
        temperature: 0.7,
    });
    return res.choices[0]?.message?.content?.trim() || "";
}

export async function draftPost(theme: string, tone?: string): Promise<string> {
    return chat([
        {
            role: "system",
            content:
                "You are a social media copywriter for a non-profit called HH Healing Hearts Inc. " +
                "Write warm, hopeful, concise posts with 2-4 relevant hashtags. " +
                "Use the organization name 'HH Healing Hearts Inc.' exactly. " +
                "Return only the post copy.",
        },
        {
            role: "user",
            content: `Draft a social media post about: ${theme}\nTone: ${tone || "warm and hopeful"}`,
        },
    ]);
}

export async function draftReply(message: string, category: string): Promise<string> {
    return chat(
        [
            {
                role: "system",
                content:
                    "You are a community manager for HH Healing Hearts Inc. " +
                    "Reply to comments warmly, briefly, and professionally. " +
                    "Return only the reply text (no quotes).",
            },
            {
                role: "user",
                content: `Comment category: ${category}\nComment: ${message}\n\nWrite a short reply.`,
            },
        ],
        256,
    );
}

export async function analyticsInsight(input: {
    posts: unknown[];
    accounts: unknown[];
}): Promise<string> {
    return chat(
        [
            {
                role: "system",
                content:
                    "You are a social media analyst for HH Healing Hearts Inc. " +
                    "Reply with 3-5 concise, actionable bullet points " +
                    "starting each line with '• '. No preamble, no closing summary.",
            },
            {
                role: "user",
                content: `Analyze this data and give actionable insights:\n${JSON.stringify(input)}`,
            },
        ],
        512,
    );
}