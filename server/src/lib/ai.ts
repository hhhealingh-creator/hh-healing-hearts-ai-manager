
import OpenAI from "openai";

// ============================================================================
// OPENAI CONFIGURATION
// ============================================================================

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

const OPENAI_MODEL =
    process.env.OPENAI_MODEL || "gpt-6.2-sol";

const OPENAI_FALLBACK_MODEL =
    process.env.OPENAI_FALLBACK_MODEL || "gpt-6-luna";

const OPENAI_BASE_URL = process.env.OPENAI_BASE_URL;

const OPENAI_REASONING_EFFORT =
    process.env.OPENAI_REASONING_EFFORT || "low";

const OPENAI_TIMEOUT = Number(
    process.env.OPENAI_TIMEOUT || 60000
);

const OPENAI_MAX_RETRIES = Number(
    process.env.OPENAI_MAX_RETRIES || 2
);

// ============================================================================
// OPENAI CLIENT
// ============================================================================

let client: OpenAI | null = null;

if (OPENAI_API_KEY) {
    client = new OpenAI({
        apiKey: OPENAI_API_KEY,
        ...(OPENAI_BASE_URL
            ? { baseURL: OPENAI_BASE_URL }
            : {}),
        timeout: OPENAI_TIMEOUT,
        maxRetries: OPENAI_MAX_RETRIES,
    });
}

// ============================================================================
// STATUS
// ============================================================================

export function aiEnabled(): boolean {
    return client !== null;
}

export function aiModel(): string | null {
    return aiEnabled() ? OPENAI_MODEL : null;
}

export function aiFallbackModel(): string | null {
    return aiEnabled() ? OPENAI_FALLBACK_MODEL : null;
}

// ============================================================================
// TYPES
// ============================================================================

type PromptMessage = {
    role: "system" | "user";
    content: string;
};

// ============================================================================
// HUMAN COPY RULES
// Shared across draft / reply / insight prompts
// ============================================================================

const HUMAN_COPY_RULES = [
    "HUMAN COPY RULES (STRICT):",
    "- Write like a real person, not a marketing bot or corporate brochure.",
    "- Use natural contractions where appropriate (we're, you'll, it's, don't).",
    "- Vary sentence length, rhythm, and paragraph structure.",
    "- Mix short, direct statements with longer conversational sentences.",
    "- Avoid repetitive sentence openings and predictable transitions.",
    "- Include at least ONE concrete, relevant detail when source material provides one.",
    "- Never invent details to satisfy this rule.",
    "- Be specific rather than vague.",
    "- Sound natural, confident, and conversational.",
    "- Avoid exaggerated claims, unnecessary adjectives, corporate jargon, and artificial enthusiasm.",
    "- Never invent personal experiences, testimonials, quotes, statistics, or stories.",
    "- Don't repeat the same point using different words just to increase length.",

    "BANNED PHRASES:",
    "- Never use: join us, together we can, make a difference, empower, elevate, unlock, delve, in today's world, it's not just X, it's Y, we believe, at the heart of, be part of the change, fuel the mission, champion the cause.",

    "FORMATTING RULES:",
    "- No excessive em dashes.",
    "- No hashtag-stuffed sentences.",
    "- No emojis unless the original input includes them or explicitly requests them.",
    "- Avoid unnecessary headings and bullet points.",
    "- Never open with As or When it comes to.",
    "- Never close with Together, ...",

    "FINAL QUALITY CHECK:",
    "- Before submitting, check that the writing sounds natural when read aloud.",
    "- Remove anything robotic, repetitive, exaggerated, or artificially polished.",
    "- Preserve the original meaning, facts, and intent."
].join("\n");

// ============================================================================
// ERROR HANDLING
// ============================================================================

function getErrorMessage(error: unknown): string {
    if (error instanceof Error) {
        return error.message;
    }

    return "Unknown OpenAI API error";
}

function getErrorStatus(error: unknown): number | undefined {
    if (
        typeof error === "object" &&
        error !== null &&
        "status" in error &&
        typeof error.status === "number"
    ) {
        return error.status;
    }

    return undefined;
}

// ============================================================================
// CORE AI GENERATION ENGINE
// Uses the OpenAI Responses API
// ============================================================================

async function generateWithModel(
    model: string,
    messages: PromptMessage[],
    maxTokens = 512
): Promise<string> {
    if (!client) {
        throw new Error(
            "OpenAI is not configured. Check OPENAI_API_KEY."
        );
    }

    const response = await client.responses.create({
        model,
        input: messages,
        max_output_tokens: maxTokens,
        reasoning: {
            effort: OPENAI_REASONING_EFFORT as
                "low" | "medium" | "high" | "minimal" | "none" | "xhigh",
        },
        store: false,
    });

    const output = response.output_text?.trim();

    if (!output) {
        throw new Error(
            `OpenAI returned an empty response using model ${model}.`
        );
    }

    return output;
}

// ============================================================================
// MAIN AI CHAT FUNCTION
// Includes automatic fallback model handling
// ============================================================================

async function chat(
    messages: PromptMessage[],
    maxTokens = 512
): Promise<string> {
    if (!client) {
        throw new Error(
            "OpenAI is not configured. Add OPENAI_API_KEY to your environment."
        );
    }

    try {
        return await generateWithModel(
            OPENAI_MODEL,
            messages,
            maxTokens
        );
    } catch (primaryError) {
        const status = getErrorStatus(primaryError);

        // Do not retry authentication or permission failures.
        if (status === 401 || status === 403) {
            console.error(
                "OpenAI authentication/permission error:",
                getErrorMessage(primaryError)
            );

            throw new Error(
                "OpenAI authentication failed. Check your API key and project permissions."
            );
        }

        // Do not silently use another model for ordinary input errors.
        if (
            status === 400 ||
            OPENAI_FALLBACK_MODEL === OPENAI_MODEL ||
            !OPENAI_FALLBACK_MODEL
        ) {
            console.error(
                "OpenAI primary model failed:",
                getErrorMessage(primaryError)
            );

            throw new Error(
                `AI generation failed: ${getErrorMessage(primaryError)}`
            );
        }

        console.warn(
            `Primary model ${OPENAI_MODEL} failed. Trying fallback model ${OPENAI_FALLBACK_MODEL}.`,
            getErrorMessage(primaryError)
        );

        try {
            return await generateWithModel(
                OPENAI_FALLBACK_MODEL,
                messages,
                maxTokens
            );
        } catch (fallbackError) {
            console.error(
                "OpenAI fallback model also failed:",
                getErrorMessage(fallbackError)
            );

            throw new Error(
                `AI generation failed. Primary: ${getErrorMessage(primaryError)}. Fallback: ${getErrorMessage(fallbackError)}`
            );
        }
    }
}

// ============================================================================
// SOCIAL MEDIA POST GENERATION
// ============================================================================

export async function draftPost(
    theme: string,
    tone?: string
): Promise<string> {
    return chat(
        [
            {
                role: "system",
                content:
                    "You are a professional social media copywriter for a non-profit organization called HH Healing Hearts Inc. " +
                    "Write warm, hopeful, authentic, and concise social media posts that sound naturally human, not AI-generated or overly promotional. " +
                    "Use natural contractions where appropriate and vary sentence length, rhythm, and paragraph structure. " +
                    "Avoid repetitive sentence openings, predictable transitions, corporate jargon, exaggerated claims, and artificial enthusiasm. " +
                    "Use specific, meaningful details when provided in the source material. Never invent names, places, statistics, testimonials, events, or personal experiences. " +
                    "Use the organization name 'HH Healing Hearts Inc.' exactly as written. " +
                    "Include 2-4 relevant hashtags that fit the post naturally. " +
                    "Do not use emojis unless they appear in the original input or are explicitly requested. " +
                    "Avoid excessive em dashes and generic motivational language. " +
                    "Never use phrases such as 'join us', 'together we can', 'make a difference', 'empower', 'elevate', 'unlock', 'delve', 'in today's world', 'we believe', 'at the heart of', 'be part of the change', 'fuel the mission', or 'champion the cause'. " +
                    "Never begin with 'As' or 'When it comes to'. Never end with 'Together, ...'. " +
                    "Preserve the original message, facts, and intent. " +
                    "Before responding, check that the post sounds natural when read aloud and remove anything robotic, repetitive, or unnecessarily promotional. " +
                    "Return only the final social media post copy, without explanations, introductions, or commentary.\n" +
                    HUMAN_COPY_RULES,
            },
            {
                role: "user",
                content:
                    `Draft a social media post about: ${theme}\nTone: ${tone || "warm and hopeful"}`,
            },
        ],
        512
    );
}

// ============================================================================
// SOCIAL MEDIA COMMENT REPLIES
// ============================================================================

export async function draftReply(
    message: string,
    category: string
): Promise<string> {
    return chat(
        [
            {
                role: "system",
                content:
                    "You are a professional community manager for a non-profit organization called HH Healing Hearts Inc. " +
                    "Respond to social media comments warmly, naturally, briefly, and professionally. " +
                    "Sound like a real, thoughtful person rather than an automated chatbot. " +
                    "Use natural contractions where appropriate and vary sentence structure to avoid repetitive or robotic responses. " +
                    "Acknowledge the person's message and respond appropriately to its context. " +
                    "Show genuine appreciation, kindness, and empathy without sounding exaggerated, scripted, or overly promotional. " +
                    "Keep replies conversational, respectful, and easy to understand. " +
                    "Use the organization name 'HH Healing Hearts Inc.' exactly when mentioning it. " +
                    "Never invent personal experiences, promises, facts, events, or information about the organization. " +
                    "Avoid corporate jargon, generic motivational statements, and unnecessary repetition. " +
                    "Never use phrases such as 'join us', 'together we can', 'make a difference', 'empower', 'elevate', 'unlock', 'delve', 'in today's world', 'we believe', 'at the heart of', 'be part of the change', 'fuel the mission', or 'champion the cause'. " +
                    "Avoid excessive emojis, hashtags, and em dashes. " +
                    "Do not use emojis unless the commenter uses them or they are appropriate to the conversation. " +
                    "Never begin with 'As' or 'When it comes to'. Never end with 'Together, ...'. " +
                    "Keep replies concise and relevant. Do not force a concrete detail into a response when none is needed. " +
                    "Preserve the intended meaning and respond with sensitivity, especially to comments involving grief, hardship, or emotional struggles. " +
                    "Return only the final reply text, without quotation marks, explanations, introductions, or commentary.\n" +
                    HUMAN_COPY_RULES,
            },
            {
                role: "user",
                content:
                    `Comment category: ${category}\nComment: ${message}\n\nWrite a short reply.`,
            },
        ],
        256
    );
}

// ============================================================================
// SOCIAL MEDIA ANALYTICS INSIGHTS
// ============================================================================

export async function analyticsInsight(input: {
    posts: unknown[];
    accounts: unknown[];
}): Promise<string> {
    return chat(
        [
            {
                role: "system",
                content:
                    "You are a professional social media analyst for a non-profit organization called HH Healing Hearts Inc. " +
                    "Analyze social media performance, audience engagement, content effectiveness, and growth opportunities. " +
                    "Provide practical, data-driven insights that help the organization improve its social media presence and community engagement. " +
                    "Write naturally, clearly, and professionally. Avoid robotic language, corporate jargon, exaggerated claims, and generic marketing advice. " +
                    "Base every observation and recommendation on the information provided. Never invent statistics, engagement figures, trends, or audience behavior. " +
                    "Focus on specific findings and explain what they mean for the organization's social media strategy. " +
                    "Provide realistic, actionable recommendations rather than vague suggestions. " +
                    "Prioritize the most important opportunities and identify areas that need improvement. " +
                    "Use natural, conversational language and vary sentence structure. " +
                    "Avoid repetitive sentence openings, predictable transitions, and unnecessary explanations. " +
                    "Never use phrases such as 'join us', 'together we can', 'make a difference', 'empower', 'elevate', 'unlock', 'delve', 'in today's world', 'we believe', 'at the heart of', 'be part of the change', 'fuel the mission', or 'champion the cause'. " +
                    "Avoid excessive em dashes, emojis, hashtags, and promotional language. " +
                    "Do not force specific details or recommendations when the available data does not support them. " +
                    "Return exactly 3-5 concise, useful, actionable bullet points. " +
                    "Start every bullet point on a new line with '• '. " +
                    "Do not include a preamble, introduction, heading, or closing summary. " +
                    "Return only the bullet-point analysis.\n" +
                    HUMAN_COPY_RULES,
            },
            {
                role: "user",
                content:
                    `Analyze this data and give actionable insights:\n${JSON.stringify(input)}`,
            },
        ],
        1024
    );
}
