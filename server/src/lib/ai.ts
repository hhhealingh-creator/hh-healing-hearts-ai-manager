type ChatMsg = { role: "system" | "user" | "assistant"; content: string };

const AI_BASE = (process.env.AI_API_BASE_URL || "").replace(/\/$/, "");
const AI_KEY = process.env.AI_API_KEY;
const AI_MODEL = process.env.AI_MODEL || "gemma4:31b";

export function aiEnabled() {
    return Boolean(AI_BASE && AI_KEY);
}

async function chat(messages: ChatMsg[], temperature = 0.7): Promise<string> {
    if (!aiEnabled()) throw new Error("AI provider not configured");
    const res = await fetch(`${AI_BASE}/chat/completions`, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            authorization: `Bearer ${AI_KEY}`,
        },
        body: JSON.stringify({ model: AI_MODEL, messages, temperature }),
    });
    const json = await res.json();
    if (!res.ok) throw new Error(json?.error?.message || "AI provider error");
    return json.choices?.[0]?.message?.content?.trim() || "";
}

export async function draftPost(theme: string, tone = "warm, hopeful"): Promise<string> {
    return chat(
        [
            {
                role: "system",
                content:
                    "You write social posts for HH Healing Hearts Inc., a nonprofit. Brand voice: warm, hopeful, grounded. Tagline: 'Touching Hearts. Transforming Lives. Restoring Hope.' Keep captions under 280 chars and include 1-3 relevant hashtags. Never promise financial or medical outcomes. Return only the caption, no preamble.",
            },
            { role: "user", content: `Draft a ${tone} post about: ${theme}` },
        ],
        0.8
    );
}

export async function draftReply(comment: string, category: string): Promise<string> {
    return chat(
        [
            {
                role: "system",
                content:
                    "You draft short, kind, professional replies to social comments for a nonprofit. Only reply to routine/safe comments. Keep under 220 chars, no links, no promises. Return only the reply.",
            },
            { role: "user", content: `Category: ${category}\nComment: ${comment}\nDraft the reply.` },
        ],
        0.6
    );
}

export async function analyticsInsight(payload: object): Promise<string> {
    return chat(
        [
            {
                role: "system",
                content:
                    "You are a marketing analyst for a nonprofit. Given JSON metrics, provide 3 concise, actionable bullet insights. Keep under 90 words total.",
            },
            { role: "user", content: JSON.stringify(payload) },
        ],
        0.4
    );
}