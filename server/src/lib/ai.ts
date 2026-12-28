
import OpenAI from "openai";

// ============================================================================
// OPENAI CONFIGURATION
// ============================================================================

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const OPENAI_FALLBACK_MODEL =
    process.env.OPENAI_FALLBACK_MODEL || "gpt-4.1-mini";
const OPENAI_BASE_URL = process.env.OPENAI_BASE_URL;
const OPENAI_TIMEOUT = Number(process.env.OPENAI_TIMEOUT || 60000);
const OPENAI_MAX_RETRIES = Number(process.env.OPENAI_MAX_RETRIES || 2);

// ============================================================================
// OPENAI CLIENT
// ============================================================================

let client: OpenAI | null = null;

if (OPENAI_API_KEY) {
    client = new OpenAI({
        apiKey: OPENAI_API_KEY,
        ...(OPENAI_BASE_URL ? { baseURL: OPENAI_BASE_URL } : {}),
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

type AIMessage = {
    role: "system" | "user";
    content: string;
};

// ============================================================================
// HUMAN COPY RULES
// ============================================================================

const HUMAN_COPY_RULES = [
    "HUMAN COPY RULES (STRICT):",
    "Write like a real person, not a marketing bot or corporate brochure.",
    'Use natural contractions where appropriate ("we\'re", "you\'ll", "it\'s", "don\'t").',
    "Vary sentence length, rhythm, and paragraph structure.",
    "Avoid repetitive sentence openings, predictable transitions, and formulaic three-part lists.",
    "Include at least ONE concrete, relevant detail when the source material provides one. Never invent details.",
    "Be specific rather than vague.",
    "Sound natural, confident, and conversational.",
    "Avoid exaggerated claims, unnecessary adjectives, corporate jargon, and artificial enthusiasm.",
    "Never invent personal experiences, testimonials, quotes, statistics, or stories.",
    "Don't repeat the same point using different words just to increase length.",

    "BANNED PHRASES:",
    'Never use: "join us", "together we can", "make a difference", "empower", "elevate", "unlock", "delve", "in today\'s world", "it\'s not just X, it\'s Y", "we believe", "at the heart of", "be part of the change", "fuel the mission", "champion the cause".',

    "FORMATTING RULES:",
    "No excessive em dashes.",
    "No hashtag-stuffed sentences.",
    "No emojis unless the original input includes them or explicitly requests them.",
    "Avoid unnecessary headings and bullet points.",
    'Never open with "As" or "When it comes to".',
    'Never close with "Together, …".',
    "Avoid generic introductions and predictable concluding paragraphs.",

    "FINAL QUALITY CHECK:",
    "Check that the writing sounds natural when read aloud.",
    "Remove anything robotic, repetitive, exaggerated, unnecessarily promotional, or artificially polished.",
    "Preserve the original meaning, facts, and intent.",
].join("\n");

// ============================================================================
// ERROR HELPERS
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
        typeof (error as any).status === "number"
    ) {
        return (error as any).status;
    }

    return undefined;
}

// ============================================================================
// CORE GENERATION ENGINE
// ============================================================================

async function generateWithModel(
    model: string,
    messages: AIMessage[],
    maxTokens: number,
): Promise<string> {
    if (!client) {
        throw new Error(
            "OpenAI is not configured. Check OPENAI_API_KEY.",
        );
    }

    const response = await client.responses.create({
        model,
        input: messages,
        max_output_tokens: maxTokens,
        store: false,
    });

    const output = response.output_text?.trim();

    if (!output) {
        throw new Error(
            `OpenAI returned an empty response using ${model}.`,
        );
    }

    return output;
}

async function chat(
    messages: AIMessage[],
    maxTokens = 512,
): Promise<string> {
    if (!client) {
        throw new Error(
            "OpenAI is not configured. Add OPENAI_API_KEY to your environment.",
        );
    }

    try {
        return await generateWithModel(
            OPENAI_MODEL,
            messages,
            maxTokens,
        );
    } catch (primaryError) {
        const status = getErrorStatus(primaryError);

        console.error(
            "[HH-AI] Primary model failed:",
            getErrorMessage(primaryError),
        );

        if (status === 401 || status === 403) {
            throw new Error(
                "OpenAI authentication failed. Check your API key and project permissions.",
            );
        }

        if (status === 400) {
            throw new Error(
                `OpenAI request error: ${getErrorMessage(primaryError)}`,
            );
        }

        if (
            !OPENAI_FALLBACK_MODEL ||
            OPENAI_FALLBACK_MODEL === OPENAI_MODEL
        ) {
            throw new Error(
                `AI generation failed: ${getErrorMessage(primaryError)}`,
            );
        }

        console.warn(
            `[HH-AI] Switching to fallback model: ${OPENAI_FALLBACK_MODEL}`,
        );

        try {
            return await generateWithModel(
                OPENAI_FALLBACK_MODEL,
                messages,
                maxTokens,
            );
        } catch (fallbackError) {
            console.error(
                "[HH-AI] Fallback model also failed:",
                getErrorMessage(fallbackError),
            );

            throw new Error(
                `AI generation failed. Primary: ${getErrorMessage(primaryError)}. Fallback: ${getErrorMessage(fallbackError)}`,
            );
        }
    }
}

// ============================================================================
// SOCIAL MEDIA POST GENERATION
// ============================================================================

export async function draftPost(
    theme: string,
    tone?: string,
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
                    'Never use phrases such as \'join us\', \'together we can\', \'make a difference\', \'empower\', \'elevate\', \'unlock\', \'delve\', \'in today\'s world\', \'we believe\', \'at the heart of\', \'be part of the change\', \'fuel the mission\', or \'champion the cause\'. ' +
                    "Never begin with 'As' or 'When it comes to'. Never end with 'Together, ...'. " +
                    "Preserve the original message, facts, and intent. " +
                    "Before responding, check that the post sounds natural when read aloud and remove anything robotic, repetitive, or unnecessarily promotional. " +
                    "Return only the final social media post copy, without explanations, introductions, or commentary.\n" +
                    HUMAN_COPY_RULES,
            },
            {
                role: "user",
                content: `Draft a social media post about: ${theme}\nTone: ${tone || "warm and hopeful"}`,
            },
        ],
        512,
    );
}

// ============================================================================
// SOCIAL MEDIA COMMENT REPLIES
// ============================================================================

export async function draftReply(
    message: string,
    category: string,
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
                    'Never use phrases such as \'join us\', \'together we can\', \'make a difference\', \'empower\', \'elevate\', \'unlock\', \'delve\', \'in today\'s world\', \'we believe\', \'at the heart of\', \'be part of the change\', \'fuel the mission\', or \'champion the cause\'. ' +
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
                content: `Comment category: ${category}\nComment: ${message}\n\nWrite a short reply.`,
            },
        ],
        256,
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
                    'Never use phrases such as \'join us\', \'together we can\', \'make a difference\', \'empower\', \'elevate\', \'unlock\', \'delve\', \'in today\'s world\', \'we believe\', \'at the heart of\', \'be part of the change\', \'fuel the mission\', or \'champion the cause\'. ' +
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
                content: `Analyze this data and give actionable insights:\n${JSON.stringify(input)}`,
            },
        ],
        512,
    );
}

// ============================================================================
// RAW PHOTO PUBLISHER — ORIGINAL PHOTO ANALYSIS
// ============================================================================

export interface RawPhotoAnalysis {
    description: string;
    caption: string;
    alt_text: string;
    sensitive_flags: string[];
    requires_human_review: boolean;
}

export async function analyzeRawPhoto(
    imageUrl: string,
): Promise<RawPhotoAnalysis> {
    if (!client) {
        throw new Error(
            "OpenAI is not configured. Add OPENAI_API_KEY to your environment.",
        );
    }

    const response = await client.responses.create({
        model: OPENAI_MODEL,
        input: [
            {
                role: "user",
                content: [
                    {
                        type: "input_text",
                        text: [
                            "You are assisting HH Healing Hearts Inc., a nonprofit supporting families in crisis, including people with disabilities.",
                            "Analyze this photograph for a possible social media post.",
                            "Only describe directly visible, non-sensitive details. Do not identify people, infer names, ages, relationships, diagnoses, locations, dates, events, or personal circumstances.",
                            "Do not invent a beneficiary story, quote, outcome, statistic, or claim.",
                            "Flag any visible child or young person, identifiable beneficiary, person in a vulnerable or distressing situation, medical/health information, private document, address, phone number, vehicle plate, or other personal information.",
                            "If any such risk is present or uncertain, include a short item in sensitive_flags and set requires_human_review to true.",
                            "Return ONLY valid JSON with keys: description, caption, alt_text, sensitive_flags (array of strings), requires_human_review (boolean).",
                            "The caption should be compassionate, factual, concise, and suitable for Facebook and Instagram. Do not add a fabricated call to action or claim.",
                        ].join("\n"),
                    },
                    {
                        type: "input_image",
                        image_url: imageUrl,
                        detail: "high",
                    },
                ],
            },
        ],
        max_output_tokens: 900,
        store: false,
    });

    const raw = response.output_text?.trim();

    if (!raw) {
        throw new Error("AI returned an empty photo analysis.");
    }

    const cleaned = raw
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "");

    let parsed: any;

    try {
        parsed = JSON.parse(cleaned);
    } catch {
        throw new Error(
            "AI returned an invalid photo analysis response.",
        );
    }

    const flags: string[] = Array.isArray(parsed.sensitive_flags)
        ? parsed.sensitive_flags
            .filter((v: unknown): v is string => typeof v === "string")
            .slice(0, 12)
        : [];

    return {
        description:
            typeof parsed.description === "string"
                ? parsed.description.slice(0, 1500)
                : "",

        caption:
            typeof parsed.caption === "string"
                ? parsed.caption.slice(0, 5000)
                : "",

        alt_text:
            typeof parsed.alt_text === "string"
                ? parsed.alt_text.slice(0, 1000)
                : "",

        sensitive_flags: flags,

        requires_human_review:
            Boolean(parsed.requires_human_review) ||
            flags.length > 0,
    };
}

// ============================================================================
// RAW PHOTO LIBRARY — AI PHOTO SELECTION FOR FLYERS
// ============================================================================

export interface PhotoCandidate {
    id: string;
    core_value: string | null;
    ai_caption?: string | null;
    ai_alt_text?: string | null;
    ai_description?: string | null;
    ai_sensitive_flags?: string[] | null;
}

export interface PhotoSelectionOptions {
    recentlyUsedPhotoIds?: string[];
}

export interface PhotoSelectionResult {
    photoId: string;
    reason: string;
    confidence: "high" | "medium" | "low";
    alternativeIds: string[];
}

const MAX_PHOTO_CATALOG_SIZE = 250;

// ============================================================================
// RANDOM UNUSED PHOTO SELECTION
// ============================================================================

function selectRandomUnusedPhoto(
    candidates: PhotoCandidate[],
    recentlyUsedPhotoIds: string[] = [],
): PhotoCandidate {
    const recentIds = new Set<string>(recentlyUsedPhotoIds);

    const unusedCandidates: PhotoCandidate[] = candidates.filter(
        (photo: PhotoCandidate) => !recentIds.has(photo.id),
    );

    const pool: PhotoCandidate[] =
        unusedCandidates.length > 0
            ? unusedCandidates
            : candidates;

    return pool[Math.floor(Math.random() * pool.length)];
}

// ============================================================================
// ALTERNATIVE PHOTO IDS
// ============================================================================

function getAlternativePhotoIds(
    candidates: PhotoCandidate[],
    selectedId: string,
    recentlyUsedPhotoIds: string[] = [],
): string[] {
    const recentIds = new Set<string>(recentlyUsedPhotoIds);

    const available: PhotoCandidate[] = candidates.filter(
        (photo: PhotoCandidate) => photo.id !== selectedId,
    );

    const unused: PhotoCandidate[] = available.filter(
        (photo: PhotoCandidate) => !recentIds.has(photo.id),
    );

    const recent: PhotoCandidate[] = available.filter(
        (photo: PhotoCandidate) => recentIds.has(photo.id),
    );

    return [...unused, ...recent]
        .slice(0, 2)
        .map((photo: PhotoCandidate) => photo.id);
}

// ============================================================================
// PREPARE PHOTO CATALOG
// ============================================================================

function preparePhotoCatalog(
    candidates: PhotoCandidate[],
    recentlyUsedPhotoIds: string[],
) {
    const recentIds = new Set<string>(recentlyUsedPhotoIds);

    return candidates.map((photo: PhotoCandidate) => ({
        id: photo.id,

        core_value:
            photo.core_value || "unspecified",

        caption:
            (photo.ai_caption || "").slice(0, 300),

        alt_text:
            (photo.ai_alt_text || "").slice(0, 200),

        description:
            (photo.ai_description || "").slice(0, 300),

        sensitive_flags:
            (photo.ai_sensitive_flags || [])
                .filter((flag: unknown): flag is string =>
                    typeof flag === "string",
                )
                .slice(0, 10),

        recently_used:
            recentIds.has(photo.id),
    }));
}

// ============================================================================
// AI PHOTO SELECTION FOR FLYERS
// ============================================================================

export async function selectBestPhotoForContent(
    content: string,
    candidates: PhotoCandidate[],
    options: PhotoSelectionOptions = {},
): Promise<PhotoSelectionResult> {
    if (!Array.isArray(candidates) || candidates.length === 0) {
        throw new Error(
            "No candidate photos available for selection.",
        );
    }

    const recentlyUsedPhotoIds: string[] =
        Array.isArray(options.recentlyUsedPhotoIds)
            ? options.recentlyUsedPhotoIds.filter(
                (id: unknown): id is string =>
                    typeof id === "string",
            )
            : [];

    // Remove duplicate candidate IDs.
    const uniqueCandidates: PhotoCandidate[] = [
        ...new Map<string, PhotoCandidate>(
            candidates.map(
                (photo: PhotoCandidate): [string, PhotoCandidate] => [
                    photo.id,
                    photo,
                ],
            ),
        ).values(),
    ];

    if (uniqueCandidates.length === 0) {
        throw new Error(
            "No valid photo candidates are available.",
        );
    }

    const recentIds = new Set<string>(recentlyUsedPhotoIds);

    // ------------------------------------------------------------------------
    // SINGLE PHOTO
    // ------------------------------------------------------------------------

    if (uniqueCandidates.length === 1) {
        return {
            photoId: uniqueCandidates[0].id,
            reason:
                "Only one eligible Core Values photo was available.",
            confidence: "low",
            alternativeIds: [],
        };
    }

    // ------------------------------------------------------------------------
    // AI UNAVAILABLE
    // ------------------------------------------------------------------------

    if (!client) {
        const selected = selectRandomUnusedPhoto(
            uniqueCandidates,
            recentlyUsedPhotoIds,
        );

        return {
            photoId: selected.id,
            reason:
                "Selected randomly from eligible photos to maintain visual variety because AI selection is unavailable.",
            confidence: "low",
            alternativeIds: getAlternativePhotoIds(
                uniqueCandidates,
                selected.id,
                recentlyUsedPhotoIds,
            ),
        };
    }

    // ------------------------------------------------------------------------
    // PREPARE CATALOG
    // ------------------------------------------------------------------------

    const unusedCandidates: PhotoCandidate[] =
        uniqueCandidates.filter(
            (photo: PhotoCandidate) => !recentIds.has(photo.id),
        );

    const recentlyUsedCandidates: PhotoCandidate[] =
        uniqueCandidates.filter(
            (photo: PhotoCandidate) => recentIds.has(photo.id),
        );

    const catalogCandidates: PhotoCandidate[] =
        uniqueCandidates.length > MAX_PHOTO_CATALOG_SIZE
            ? [
                ...unusedCandidates.slice(
                    0,
                    MAX_PHOTO_CATALOG_SIZE,
                ),
                ...recentlyUsedCandidates.slice(
                    0,
                    Math.max(
                        0,
                        MAX_PHOTO_CATALOG_SIZE -
                        Math.min(
                            MAX_PHOTO_CATALOG_SIZE,
                            unusedCandidates.length,
                        ),
                    ),
                ),
            ]
            : uniqueCandidates;

    const catalog = preparePhotoCatalog(
        catalogCandidates,
        recentlyUsedPhotoIds,
    );

    // ------------------------------------------------------------------------
    // AI PHOTO SELECTION
    // ------------------------------------------------------------------------

    try {
        const response = await client.responses.create({
            model: OPENAI_MODEL,

            input: [
                {
                    role: "system",

                    content: [
                        "You are the professional photo editor for HH Healing Hearts Inc.",
                        "Your task is to select the most suitable photograph for the supplied flyer content.",
                        "Evaluate the available photo catalog before selecting an image.",
                        "Do not automatically select the first photo, newest photo, or a random photo.",
                        "",
                        "SELECTION PRIORITIES:",
                        "1. Subject relevance to the flyer.",
                        "2. Correct Core Value alignment.",
                        "3. Visual suitability and composition.",
                        "4. Emotional tone and dignity.",
                        "5. Accuracy of photo metadata.",
                        "6. Avoiding unnecessary repetition.",
                        "",
                        "CORE VALUES:",
                        "- maternal_health_services",
                        "- child_nutrition_education",
                        "- community_outreach",
                        "- women_empowerment",
                        "",
                        "PHOTO VARIETY:",
                        "- recently_used=true means the photo appeared in a recent flyer.",
                        "- Prefer an equally relevant unused photo.",
                        "- Do not sacrifice relevance or safety simply to avoid repetition.",
                        "- A recently used photo is acceptable when it is clearly the best suitable option.",
                        "",
                        "SAFETY AND DIGNITY:",
                        "- Never invent identities, relationships, diagnoses, events, or personal circumstances.",
                        "- Avoid photographs with sensitive flags that make them unsuitable for the flyer.",
                        "- Prefer photos that have sufficient descriptive metadata.",
                        "- Do not use a photograph to imply a medical outcome or beneficiary story that is not documented.",
                        "",
                        "Return ONLY valid JSON:",
                        '{ "photoId": "selected-id", "reason": "short explanation", "confidence": "high|medium|low", "alternativeIds": ["alternative-id-1", "alternative-id-2"] }',
                        "",
                        "Every returned ID must exist in the supplied catalog.",
                        "Never return the selected photo as an alternative.",
                        "Return no more than two alternatives.",
                    ].join("\n"),
                },

                {
                    role: "user",

                    content:
                        `FLYER CONTENT:\n${content.trim().slice(0, 3000)}\n\n` +
                        `PHOTO CATALOG (${catalog.length} photos):\n` +
                        JSON.stringify(catalog) +
                        "\n\nCompare the available photographs and select the best suitable image.",
                },
            ],

            max_output_tokens: 500,
            store: false,
        });

        const raw = response.output_text?.trim();

        if (!raw) {
            throw new Error(
                "AI returned an empty photo selection.",
            );
        }

        const cleaned = raw
            .replace(/^```(?:json)?\s*/i, "")
            .replace(/\s*```$/, "");

        let parsed: any;

        try {
            parsed = JSON.parse(cleaned);
        } catch {
            throw new Error(
                "AI returned an invalid photo selection response.",
            );
        }

        // --------------------------------------------------------------------
        // VALIDATE SELECTION
        // --------------------------------------------------------------------

        const validIds = new Set<string>(
            catalogCandidates.map(
                (photo: PhotoCandidate) => photo.id,
            ),
        );

        const selectedId: string | null =
            typeof parsed.photoId === "string" &&
                validIds.has(parsed.photoId)
                ? parsed.photoId
                : null;

        if (!selectedId) {
            throw new Error(
                "AI selected a photo ID that does not exist in the supplied catalog.",
            );
        }

        // --------------------------------------------------------------------
        // VALIDATE ALTERNATIVES
        // --------------------------------------------------------------------

        const returnedAlternatives: string[] =
            Array.isArray(parsed.alternativeIds)
                ? parsed.alternativeIds.filter(
                    (id: unknown): id is string =>
                        typeof id === "string" &&
                        validIds.has(id) &&
                        id !== selectedId,
                )
                : [];

        const uniqueAlternatives: string[] = [
            ...new Set<string>(returnedAlternatives),
        ];

        const unusedAlternatives: string[] =
            uniqueAlternatives.filter(
                (id: string) => !recentIds.has(id),
            );

        const usedAlternatives: string[] =
            uniqueAlternatives.filter(
                (id: string) => recentIds.has(id),
            );

        let alternativeIds: string[] = [
            ...unusedAlternatives,
            ...usedAlternatives,
        ].slice(0, 2);

        if (alternativeIds.length < 2) {
            const additional = getAlternativePhotoIds(
                catalogCandidates.filter(
                    (photo: PhotoCandidate) =>
                        !alternativeIds.includes(photo.id),
                ),
                selectedId,
                recentlyUsedPhotoIds,
            );

            alternativeIds = [
                ...alternativeIds,
                ...additional,
            ].slice(0, 2);
        }

        // --------------------------------------------------------------------
        // CONFIDENCE
        // --------------------------------------------------------------------

        const confidence: "high" | "medium" | "low" =
            parsed.confidence === "high" ||
                parsed.confidence === "medium" ||
                parsed.confidence === "low"
                ? parsed.confidence
                : "medium";

        const reason =
            typeof parsed.reason === "string"
                ? parsed.reason.slice(0, 500)
                : "Selected as the best available match for the flyer topic.";

        console.log(
            "[HH-AI PHOTO SELECTION] Photo selected",
            {
                selectedPhotoId: selectedId,
                alternativePhotoIds: alternativeIds,
                confidence,
                candidateCount: uniqueCandidates.length,
                aiComparedCount: catalogCandidates.length,
                wasRecentlyUsed: recentIds.has(selectedId),
                reason,
            },
        );

        return {
            photoId: selectedId,
            reason,
            confidence,
            alternativeIds,
        };
    } catch (error) {
        // --------------------------------------------------------------------
        // FALLBACK
        // --------------------------------------------------------------------

        console.error(
            "[HH-AI PHOTO SELECTION] Selection failed:",
            getErrorMessage(error),
        );

        const selected = selectRandomUnusedPhoto(
            uniqueCandidates,
            recentlyUsedPhotoIds,
        );

        return {
            photoId: selected.id,

            reason:
                "AI selection failed. A different eligible photo was selected to maintain visual variety.",

            confidence: "low",

            alternativeIds: getAlternativePhotoIds(
                uniqueCandidates,
                selected.id,
                recentlyUsedPhotoIds,
            ),
        };
    }
}
