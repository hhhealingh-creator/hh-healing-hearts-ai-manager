// server/src/lib/ai-image.ts
import { supabaseAdmin } from "./supabase.js";
import sharp from "sharp";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { BRAND, brandGuide } from "./brand.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_BASE = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "gpt-image-2.6-sunburst";
const TEXT_MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const BUCKET = process.env.MEDIA_BUCKET || "media";

function extractResponseText(data: any): string {
    if (typeof data?.output_text === "string" && data.output_text.trim()) {
        return data.output_text.trim();
    }
    const parts: string[] = [];
    for (const item of data?.output ?? []) {
        if (item?.type !== "message" || !Array.isArray(item.content)) continue;
        for (const content of item.content) {
            if (content?.type === "output_text" && typeof content.text === "string") {
                parts.push(content.text);
            }
        }
    }
    return parts.join("\n").trim();
}

const FOOTER_FRACTION = 0.16;

export function imageGenEnabled(): boolean {
    return Boolean(OPENAI_API_KEY);
}

export type ImageKind = "photo" | "flyer";
export type AspectRatio = "square" | "portrait" | "landscape";
export type ImageMood =
    | "celebratory"
    | "contemplative"
    | "warm"
    | "urgent"
    | "dignified"
    | "hopeful";

export type FlyerPurpose =
    | "donation"
    | "event"
    | "community-outreach"
    | "awareness"
    | "volunteer"
    | "program"
    | "general";

export type PlatformPreset =
    | "facebook_post"
    | "facebook_post_square"
    | "facebook_story"
    | "instagram_post"
    | "instagram_post_portrait"
    | "instagram_story";

export const PLATFORM_PRESETS: Record<
    PlatformPreset,
    { aspectRatio: AspectRatio; size: NonNullable<ImageGenOptions["size"]>; label: string }
> = {
    facebook_post: { aspectRatio: "landscape", size: "1536x1024", label: "Facebook Post (1.91:1)" },
    facebook_post_square: { aspectRatio: "square", size: "1024x1024", label: "Facebook Post (1:1)" },
    facebook_story: { aspectRatio: "portrait", size: "1024x1536", label: "Facebook Story (9:16)" },
    instagram_post: { aspectRatio: "square", size: "1024x1024", label: "Instagram Post (1:1)" },
    instagram_post_portrait: { aspectRatio: "portrait", size: "1024x1536", label: "Instagram Post (4:5)" },
    instagram_story: { aspectRatio: "portrait", size: "1024x1536", label: "Instagram Story (9:16)" },
};

export interface ImageGenOptions {
    prompt: string;
    caption?: string;
    kind?: ImageKind;
    style?: string;
    design?: string;
    purpose?: FlyerPurpose;
    mood?: ImageMood;
    aspectRatio?: AspectRatio;
    size?: "1024x1024" | "1024x1536" | "1536x1024";
    quality?: "low" | "medium" | "high";
    addLogo?: boolean;
    variantSeed?: string;
    preset?: PlatformPreset;
    /** Uploaded source image used as a visual reference for image editing. */
    referenceImage?: {
        buffer: Buffer;
        mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
    };
    /**
     * Actual photograph from the Raw Photo Library (core values) to use as the
     * flyer's photographic element. When present, the AI MUST use this exact
     * photograph and compose typography/branding around it. Never generated.
     */
    sourcePhoto?: {
        buffer: Buffer;
        mimeType: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
        altText?: string;
        caption?: string;
    };
}

export interface StructuredContent {
    kicker?: string;
    headline: string;
    body?: string;
    cta?: string;
    date?: string;
    venue?: string;
    website?: string;
    tagline?: string;
}

export type FlyerElement =
    | "headline"
    | "kicker"
    | "body"
    | "cta"
    | "date"
    | "venue"
    | "website"
    | "tagline";

interface PurposeSpec {
    label: string;
    contentHint: string;
    ctaExamples: string;
}

const PURPOSES: Record<FlyerPurpose, PurposeSpec> = {
    donation: {
        label: "Donation / Fundraising",
        contentHint:
            "fundraising appeal; emphasise impact and generosity; sensitive, hopeful tone; include a concrete impact figure if it fits",
        ctaExamples: "Give Hope Today · Support the Work · Stand With Families · Help Us Show Up",
    },
    event: {
        label: "Event Announcement",
        contentHint: "specific event with date, time, venue; invite warmly; celebratory or informative tone",
        ctaExamples: "Reserve Your Place · Come Through · Save Your Seat · Be There",
    },
    "community-outreach": {
        label: "Community Outreach",
        contentHint:
            "reach and welcome new communities; inclusive, service-oriented language; name the neighbourhood if available",
        ctaExamples: "Connect With Us · Partner With Us · Get Involved · Stop By",
    },
    awareness: {
        label: "Awareness Campaign",
        contentHint: "raise awareness; stat-driven; urgent but dignified; keep hope in the frame",
        ctaExamples: "Spread the Word · Take Action · Share This · Speak Up",
    },
    volunteer: {
        label: "Volunteer Recruitment",
        contentHint: "recruit volunteers; welcoming, benefit-focused; mention time commitment if relevant",
        ctaExamples: "Volunteer With Us · Lend a Hand · Join Our Team · Get Started",
    },
    program: {
        label: "Program Overview",
        contentHint:
            "explain a specific program or service; informative, feature-focused; what it is, who it helps, how to access",
        ctaExamples: "Explore the Program · Learn More · Enroll Today · See How It Works",
    },
    general: {
        label: "General / Other",
        contentHint: "general message; friendly, warm tone; no specific ask required",
        ctaExamples: "Learn More · Get Involved · Contact Us · Reach Out",
    },
};

const CREATIVE_ANGLES = [
    "POST OPENING VARIATION RULES:",
    "- Vary the opening of every post to avoid repetitive AI-generated introductions.",
    "- Choose ONE opening approach that best fits the content. Do not combine multiple approaches unnecessarily.",
    "- Lead with a specific emotional moment, such as a meaningful gesture, a person's expression, or a small act of kindness, only when supported by the source material.",
    "- Lead with one concrete number, achievement, or impact statistic when reliable data is available.",
    "- Lead with a warm, thoughtful question that invites readers to reflect or engage.",
    "- Lead with a place name, location, or setting detail when relevant and provided.",
    "- Use a personal-sounding narrative voice only when an authentic first-person account is provided. Never invent personal experiences.",
    "- Lead with a clear benefit to the reader or the community.",
    "- Open with a brief story fragment when a real story or experience is provided.",
    "- Lead with a direct invitation when the post involves an actual event, activity, or opportunity.",
    "- Use a bold, memorable single-line statement when it suits the message.",
    "- Lead with the event or venue name when that information is central to the post.",
    "- Avoid using the same opening style in consecutive posts whenever possible.",
    "- Do not force emotional hooks, questions, statistics, stories, or invitations into content where they don't fit.",
    "- Never fabricate names, locations, statistics, personal experiences, testimonials, or event details.",
    "- Keep the opening natural, relevant, engaging, and consistent with the compassionate voice of HH Healing Hearts Inc.",
];

const CREATIVE_TONES = [
    "POST TONE VARIATION RULES:",
    "- Choose ONE primary tone that best matches the subject, purpose, and emotional context of the post.",
    "- Warm and heartfelt: Express genuine care, compassion, and emotional connection.",
    "- Urgent but dignified: Communicate importance and encourage timely action without creating panic, guilt, or pressure.",
    "- Celebratory and joyful: Share achievements, milestones, and positive moments with genuine enthusiasm.",
    "- Quiet and reflective: Use thoughtful, gentle language for remembrance, healing, awareness, and meaningful reflection.",
    "- Hopeful and forward-looking: Focus on possibilities, progress, encouragement, and realistic optimism.",
    "- Friendly and conversational: Sound approachable, natural, and relatable, as though speaking directly to the community.",
    "- Bold and confident: Communicate important messages with clarity, conviction, and purpose without sounding aggressive.",
    "- Tender and personal: Use gentle, compassionate language that acknowledges individual experiences and emotions without inventing personal stories.",
    "- Grateful and celebratory: Express sincere appreciation for supporters, volunteers, donors, partners, and community contributions.",
    "- Calm and authoritative: Communicate important information with clarity, professionalism, reassurance, and credibility.",
    "- Vary the selected tone across consecutive posts to avoid repetitive communication.",
    "- Match the tone to the subject. Sensitive topics such as grief, trauma, and personal struggles require particular care.",
    "- Never force excitement into serious messages or urgency into ordinary announcements.",
    "- Avoid exaggerated emotions, artificial enthusiasm, manipulative language, and unsupported promises.",
    "- Maintain the compassionate, respectful, and trustworthy identity of HH Healing Hearts Inc.",
];

const MOOD_HINTS: Record<ImageMood, string> = {
    celebratory:
        "Joyful, bright, upward momentum, raised hands or open gestures, genuine smiles, festive but tasteful atmosphere. Avoid cliché confetti effects.",
    contemplative:
        "Quiet atmosphere, soft window light, gentle gestures, reflective postures, intimate framing, subtle emotional depth.",
    warm: "Welcoming, human-centred, approachable atmosphere, open body language, natural human interaction, soft daylight, inviting composition.",
    urgent:
        "Direct gaze, crisp high contrast, action-oriented framing, strong headline energy, clear visual hierarchy, purposeful composition. Communicate urgency without creating fear or panic.",
    dignified:
        "Poised, respectful, editorial gravitas, timeless composition, restrained colour palette, thoughtful visual balance, understated elegance.",
    hopeful:
        "Golden warm light, forward-looking gaze, sunrise palette overtones, calm upward composition, gentle optimism, and a sense of possibility.",
};

const PHOTO_STYLES: Record<string, { label: string; hint: string }> = {
    warm: {
        label: "Warm documentary",
        hint: "authentic documentary photography; warm natural window light; candid human interactions; 50mm-equivalent lens; shallow depth of field; subtle Kodak Portra 400-inspired colour grading; natural skin tones; emotionally genuine moments",
    },
    studio: {
        label: "Studio portrait",
        hint: "professional studio portrait photography; seamless warm cream backdrop; softbox key lighting with subtle rim light; 85mm-equivalent portrait lens; natural skin texture; relaxed expressions; elegant and timeless composition",
    },
    lifestyle: {
        label: "Lifestyle candid",
        hint: "natural lifestyle documentary photography; spontaneous candid moments; genuine laughter and human connection; 35mm-equivalent lens; softly blurred background; warm natural colour grading; authentic everyday environments",
    },
    editorial: {
        label: "Editorial magazine",
        hint: "high-end editorial magazine photography; wide cinematic composition; sophisticated muted colour grading with warm cream and natural green tones; rule-of-thirds composition; balanced negative space; professional visual storytelling",
    },
    outdoor: {
        label: "Outdoor golden hour",
        hint: "natural outdoor portrait photography during golden hour; warm directional sunlight; subtle rim lighting; 85mm-equivalent portrait lens; gentle atmospheric lens flare; natural skin tones; peaceful outdoor setting",
    },
    "flat-lay": {
        label: "Flat lay / still life",
        hint: "professional overhead flat-lay photography; warm cream linen backdrop; soft directional natural lighting; carefully arranged meaningful everyday objects; subtle shadows; elegant editorial styling; clean balanced composition",
    },
};

const PHOTO_FRAMINGS: string[] = [
    "wide environmental portrait with generous negative space for text placement, subject positioned using the rule of thirds",
    "medium two-shot of people connecting naturally, authentic interaction, shallow depth of field, balanced composition",
    "intimate close-up candid moment of human connection, natural facial expressions, subtle emotional detail, softly blurred background",
    "overhead flat-lay of meaningful everyday objects, carefully arranged composition, soft directional lighting, delicate natural shadows",
    "slightly low-angle portrait against a soft natural backdrop, confident yet approachable posture, balanced perspective",
    "intimate detail shot of hands, meaningful gestures, natural textures, and craftsmanship, with soft directional light",
    "three-quarter environmental portrait showing the subject within a meaningful setting, contextual background, natural perspective",
    "wide documentary-style community scene capturing genuine interaction, environmental context, and natural human movement",
    "over-the-shoulder composition showing a meaningful interaction, authentic perspective, and subtle background depth",
    "side-profile portrait near a window, soft natural light, reflective expression, and understated emotional atmosphere",
    "eye-level portrait with direct but approachable eye contact, natural posture, and uncluttered background",
    "silhouette composition against warm natural light, thoughtful framing, and subtle visual storytelling",
    "asymmetrical editorial composition with intentional negative space, refined visual hierarchy, and balanced subject placement",
    "medium-wide group portrait capturing authentic community connection, relaxed body language, and natural expressions",
];

const SCENE_DIMENSIONS = {
    age: [
        "young children (ages 6–10)",
        "pre-teens (ages 11–12)",
        "teenagers (ages 13–17)",
        "young adults (ages 18–25)",
        "adults (ages 26–39)",
        "middle-aged adults (ages 40–59)",
        "seniors (ages 60–80+)",
        "an intergenerational mix of grandparents, parents, and grandchildren",
        "families with young children",
        "a diverse mixed-age group spanning 20s to 70s",
    ],
    activity: [
        "planting seedlings together in prepared soil",
        "serving warm food to community members",
        "handing a grocery bag to someone with care",
        "packing donated supplies into cardboard boxes",
        "painting a community wall together",
        "reading a picture book with children",
        "walking together along a peaceful path",
        "preparing a meal in a shared community kitchen",
        "sorting donated clothing into organized piles",
        "helping an older person cross a pathway",
        "distributing drinking water to community members",
        "building a simple wooden structure with hand tools",
        "playing acoustic instruments together",
        "drawing and painting with children at a low table",
        "carrying groceries into someone's home",
        "cleaning and organizing a shared community space",
        "listening attentively to someone sharing their experience",
        "helping a child with homework at a table",
        "arranging donated books on library shelves",
        "welcoming visitors at a community gathering",
        "sharing a quiet conversation on a park bench",
        "preparing care packages for families",
        "teaching practical skills in a small workshop",
        "supporting someone through a difficult moment",
        "celebrating a community achievement with a group",
    ],
    setting: [
        "a sunlit community kitchen with stainless-steel counters",
        "a leafy neighbourhood park beneath mature trees",
        "a modest wooden porch with a welcoming entrance",
        "a rural farm field beside a traditional barn",
        "a warmly lit school gymnasium",
        "a neighbourhood community hall with folding chairs",
        "a courtyard with terracotta tiles and potted plants",
        "a shaded urban playground",
        "a community centre with long wooden tables",
        "an open-air market with wooden produce crates",
        "a welcoming hospital waiting area",
        "a residential living room filled with natural light",
        "a public library reading corner with tall shelves",
        "a neighbourhood laundry facility",
        "a quiet bus stop along a residential street",
        "a rooftop garden overlooking a city",
        "a community garden with raised planting beds",
        "a modest home with an open and welcoming living space",
        "a rural village gathering area",
        "a modern community health and wellness centre",
        "a school courtyard with colourful murals",
        "a small workshop with practical tools and wooden tables",
        "an outdoor community event space",
        "a peaceful walking trail surrounded by greenery",
    ],
    season: [
        "mid-spring with fresh green leaves and gentle sunlight",
        "high summer with bright natural light and long shadows",
        "late autumn with golden leaves and cooler air",
        "early winter with soft grey skies and warm clothing",
        "early-morning mist with gentle sunlight",
        "late-afternoon golden hour",
        "overcast daylight with soft diffused lighting",
        "a tropical dry season with warm sunshine",
        "a tropical rainy season with lush green surroundings",
        "a mild temperate season with fresh vegetation",
    ],
    clothing: [
        "casual denim and cotton in individual muted tones",
        "sweaters and light jackets in warm seasonal colours",
        "comfortable everyday clothing in natural earth tones",
        "modest everyday clothing with individual personality",
        "practical work clothing including aprons and comfortable shoes",
        "handmade or vintage clothing with natural texture",
        "smart casual community-event clothing",
        "comfortable traditional and contemporary clothing appropriate to the setting",
        "simple professional attire for volunteers and community workers",
        "weather-appropriate clothing with natural, coordinated colours",
    ],
    camera: [
        "eye-level natural mid-shot",
        "slightly low-angle portrait emphasizing dignity",
        "over-the-shoulder framing at a conversational distance",
        "medium-wide establishing shot showing people in their environment",
        "close two-shot capturing a genuine interaction",
        "documentary wide-angle composition with the subject off-centre",
        "intimate close-up capturing natural expressions",
        "three-quarter portrait with environmental context",
        "candid side-angle documentary framing",
        "balanced group composition with natural depth",
        "wide environmental portrait with generous negative space",
    ],
    peopleCount: [
        "a single person",
        "two people having a meaningful conversation",
        "a small group of 3–4 people",
        "a medium-sized group of 5–8 people",
        "a large community gathering of 10 or more people",
        "a small family group",
        "a diverse intergenerational group",
    ],
    timeOfDay: [
        "early morning",
        "mid-morning",
        "late morning",
        "early afternoon",
        "mid-afternoon",
        "late-afternoon golden hour",
        "sunset",
        "early evening",
        "dusk with soft ambient light",
    ],
    emotion: [
        "quiet focus",
        "genuine shared laughter",
        "gentle determination",
        "open curiosity",
        "contented calm",
        "earnest care",
        "quiet gratitude",
        "thoughtful reflection",
        "reassurance and comfort",
        "subtle excitement",
        "confidence and dignity",
        "belonging and connection",
        "peaceful optimism",
        "compassionate attentiveness",
    ],
    bodyLanguage: [
        "leaning toward each other during conversation",
        "working shoulder to shoulder",
        "crouching to communicate at a child's eye level",
        "gesturing naturally while telling a story",
        "listening with visible attention",
        "offering a reassuring hand gesture",
        "sharing a genuine smile",
        "standing comfortably side by side",
        "making natural eye contact",
        "working together with relaxed posture",
        "sitting comfortably in thoughtful conversation",
        "offering practical help with open body language",
    ],
    weather: [
        "clear blue sky",
        "soft overcast daylight",
        "light seasonal drizzle",
        "gentle breeze moving surrounding foliage",
        "warm atmospheric haze",
        "fresh air after rainfall",
        "soft morning mist",
        "bright sunshine with natural shadows",
    ],
};

function resolveSeed(opts: ImageGenOptions): string {
    const base = opts.variantSeed?.trim() || opts.prompt;
    const entropy = `${Date.now()}|${Math.random().toString(36).slice(2, 10)}`;
    return `${base}|${entropy}`;
}

function hashSeed(input: string): number {
    let h = 0;
    for (let i = 0; i < input.length; i++) h = (h * 31 + input.charCodeAt(i)) >>> 0;
    return h;
}

function pickFrom<T>(arr: T[], seed: string, salt = ""): T {
    return arr[hashSeed(`${seed}|${salt}`) % arr.length];
}

function pickFraming(seed: string, style?: string): string {
    return PHOTO_FRAMINGS[hashSeed(`${seed}|${style ?? ""}`) % PHOTO_FRAMINGS.length];
}

function sizeFor(a: AspectRatio): NonNullable<ImageGenOptions["size"]> {
    return a === "portrait" ? "1024x1536" : a === "landscape" ? "1536x1024" : "1024x1024";
}

function aspectCrop(a: AspectRatio): string {
    return a === "portrait" ? "2:3 vertical" : a === "landscape" ? "3:2 horizontal" : "1:1 square";
}

function aspectGuidance(a: AspectRatio): string {
    switch (a) {
        case "portrait":
            return "vertical reading top-to-bottom; stack elements vertically; extra margin at top and bottom";
        case "landscape":
            return "horizontal reading left-to-right; hero occupies left third, text aligned right; balanced asymmetry";
        default:
            return "square composition; single central focal point; symmetric margins on all sides";
    }
}

function buildSceneDiversityBlock(seed: string): string {
    const age = pickFrom(SCENE_DIMENSIONS.age, seed, "age");
    const activity = pickFrom(SCENE_DIMENSIONS.activity, seed, "activity");
    const setting = pickFrom(SCENE_DIMENSIONS.setting, seed, "setting");
    const season = pickFrom(SCENE_DIMENSIONS.season, seed, "season");
    const clothing = pickFrom(SCENE_DIMENSIONS.clothing, seed, "clothing");
    const camera = pickFrom(SCENE_DIMENSIONS.camera, seed, "camera");
    const peopleCount = pickFrom(SCENE_DIMENSIONS.peopleCount, seed, "peopleCount");
    const timeOfDay = pickFrom(SCENE_DIMENSIONS.timeOfDay, seed, "timeOfDay");
    const emotion = pickFrom(SCENE_DIMENSIONS.emotion, seed, "emotion");
    const bodyLanguage = pickFrom(SCENE_DIMENSIONS.bodyLanguage, seed, "bodyLanguage");
    const weather = pickFrom(SCENE_DIMENSIONS.weather, seed, "weather");

    return `SCENE DIRECTION FOR THIS GENERATION
Follow these instructions literally. They override generic visual defaults.

SCENE DETAILS:
- Subjects: ${age}. Cast a genuinely varied group across ethnicities, skin tones, body types, hairstyles, facial features, and life stages. Each person must look like a distinct individual.
- Cast size: ${peopleCount}
- Primary action: ${activity}
- Setting: ${setting}
- Time of day: ${timeOfDay}
- Weather and lighting: ${weather}; ${season}
- Emotional atmosphere: ${emotion}
- Body language: ${bodyLanguage}
- Clothing: ${clothing}. Give every person an individual outfit with different colours, cuts, fabrics, and styling.
- Camera direction: ${camera}

CASTING RULES — STRICT:
- NO matching uniforms.
- NO identical branded volunteer T-shirts.
- NO matching caps, lanyards, or coordinated outfits.
- Every person must visibly differ in age, ethnicity, body type, hairstyle, facial features, and clothing.
- Avoid the familiar stock-photo arrangement of diverse volunteers smiling directly at the camera.
- Capture people naturally engaged in the activity, focused on one another or on their tasks.
- Expressions must feel spontaneous and believable, not staged or exaggerated.
- Give each visible face its own distinct identity. Avoid duplicated faces, repeated facial features, or template-like appearances.
- Do not make everyone look like a model or pose for the camera.
- Keep interactions natural, respectful, and appropriate to the setting.

VARIETY MANDATE:
These scene details are specific to this image generation. Do not replace them with generic nonprofit imagery or familiar stock-photo compositions.

Do not default to diverse volunteers in matching T-shirts smiling in a park. Follow the supplied scene direction, preserve the individuality of every subject, and create a believable documentary-style moment.

FINAL REQUIREMENT:
The generated image must communicate a real moment unfolding naturally, not a staged promotional photograph.`;
}

const HUMAN_COPY_RULES = [
    `HUMAN COPY RULES (STRICT — FOLLOW EVERY RULE):`,
    `- Write like a real, thoughtful person, not a marketing bot, corporate brochure, or AI assistant.`,
    `- Use natural contractions where appropriate ("we're", "you'll", "it's", "that's").`,
    `- Vary sentence length, rhythm, openings, and paragraph structure. Let some sentences be short and direct.`,
    `- Prefer specific, meaningful language over vague inspirational statements.`,
    `- Include ONE concrete detail from the supplied information, such as a place, date, activity, number, event, or person's first name, when one is available.`,
    `- NEVER invent a name, location, date, statistic, personal experience, quotation, testimonial, event, or organizational achievement to make the copy sound more authentic.`,
    `- If no concrete detail is supplied, write naturally without fabricating one.`,
    `- Preserve the original meaning, facts, context, and communication goal. Do not exaggerate or change the message.`,
    `- Avoid predictable sentence patterns, repetitive openings, artificial transitions, unnecessary repetition, and forced emotional language.`,
    `- Use plain, conversational language. Avoid unnecessary jargon, buzzwords, and overly polished corporate expressions.`,
    `- Make the writing sound natural when read aloud.`,

    `BANNED PHRASES (NEVER USE):`,
    `"join us", "together we can", "make a difference", "empower", "elevate", "unlock", "delve", "in today's world", "it's not just X, it's Y", "we believe", "at the heart of", "be part of the change", "fuel the mission", "champion the cause".`,

    `STYLE RESTRICTIONS:`,
    `- No excessive em dashes or strings of dash-separated thoughts.`,
    `- No emojis unless explicitly requested.`,
    `- No unnecessary hashtags or hashtag-stuffed sentences.`,
    `- No generic inspirational endings or forced calls to action.`,
    `- Never begin with "As" or "When it comes to".`,
    `- Never end with "Together, ..." or a variation of that phrase.`,
    `- Avoid exaggerated claims, artificial enthusiasm, and emotional manipulation.`,

    `FINAL QUALITY CHECK:`,
    `Before returning the copy, check that it sounds human, respects the supplied facts, contains no invented details, avoids every banned phrase, and communicates the intended message clearly.`,
].join("\n");

async function structureContent(
    prompt: string,
    purpose?: FlyerPurpose,
    caption?: string,
    seed?: string,
): Promise<StructuredContent> {
    const seedStr = seed ?? `${Date.now()}|${Math.random().toString(36).slice(2)}`;
    const angle = pickFrom(CREATIVE_ANGLES, seedStr, "angle");
    const tone = pickFrom(CREATIVE_TONES, seedStr, "tone");
    const purposeSpec = purpose ? PURPOSES[purpose] : undefined;

    if (!OPENAI_API_KEY) {
        const source = caption?.trim() || prompt.trim();
        return {
            headline: source.slice(0, 80),
            website: BRAND.website,
            tagline: BRAND.tagline,
        };
    }

    const captionClean = caption
        ?.trim()
        .replace(/#\w+/g, "")
        .replace(/https?:\/\/\S+/g, "")
        .replace(/@\w+/g, "")
        .replace(/[*_`~]/g, "")
        .replace(/\s+/g, " ")
        .trim();

    const userContent = captionClean
        ? `CONTENT SOURCE AND CREATIVE DIRECTION

USER'S CAPTION (PRIMARY SOURCE):
The following caption contains the original message and factual information. Use it as the foundation for the flyer copy.

"${captionClean}"

CAPTION RULES:
- Preserve the original meaning, purpose, important details, and factual information.
- Reshape the wording into concise, engaging flyer copy. Do not simply copy it word for word.
- Do not remove important names, dates, locations, contact details, or event information.
- Remove existing hashtags, emojis, and URLs from the rewritten copy unless they are essential to the message or explicitly requested.
- Do not introduce facts, promises, statistics, or claims that aren't supported by the caption or additional brief.

ADDITIONAL BRIEF (SECONDARY CREATIVE DIRECTION):
${prompt.trim()}

PRIORITY RULE:
The caption determines WHAT the flyer communicates. The additional brief determines HOW the message should be presented. If the brief conflicts with the caption's factual information, preserve the caption's facts.`
        : `CREATIVE BRIEF (NO CAPTION PROVIDED):

${prompt.trim()}

INSTRUCTIONS:
- Generate original flyer copy based on the supplied creative brief.
- Follow the requested purpose, audience, tone, and intended message.
- Do not invent names, dates, locations, statistics, contact details, or organizational claims.
- If essential information is missing, avoid making assumptions or presenting invented details as facts.
- Keep the copy concise, natural, engaging, and suitable for a visual flyer.`;

    try {
        const res = await fetch(`${OPENAI_BASE}/responses`, {
            method: "POST",
            headers: {
                "content-type": "application/json",
                authorization: `Bearer ${OPENAI_API_KEY}`,
            },
            body: JSON.stringify({
                model: TEXT_MODEL,
                text: { format: { type: "json_object" } },
                store: false,
                input: [
                    {
                        role: "system",
                        content:
                            `You are an expert human copywriter and creative director for HH Healing Hearts Inc., a non-profit organization.

YOUR TASK:
Create compelling, authentic, professionally written flyer copy that communicates the supplied message clearly and naturally.

Every generation should feel like a fresh creative concept. Avoid recycling previous headlines, sentence structures, expressions, opening patterns, and calls to action. Do not rely on predictable nonprofit marketing language.

${HUMAN_COPY_RULES}

FLYER COPY STRUCTURE:

Return ONLY a valid JSON object with exactly these keys:

{
    "headline": "A compelling headline of no more than 8 words",
    "kicker": "A short introductory phrase of no more than 4 words",
    "body": "One or two short sentences, no more than 30 words",
    "cta": "An actionable phrase of 2-4 words",
    "date": "Event date or empty string",
    "venue": "Event venue or empty string",
    "website": "${BRAND.website}",
    "tagline": "${BRAND.tagline}"
}

CONTENT REQUIREMENTS:

HEADLINE:
- Maximum 8 words.
- Immediately communicate the main idea or emotional focus.
- Use natural, memorable language.
- Avoid generic headlines and overused inspirational expressions.
- Do not simply repeat the user's original caption.

KICKER:
- Maximum 4 words.
- Provides useful context or introduces the headline.
- Examples: "Save the Date", "You're Invited", "Community Update".
- Avoid using a kicker that repeats the headline.

BODY:
- One or two concise sentences.
- Maximum 30 words.
- Communicate the essential message clearly.
- Prioritize meaningful information over decorative language.
- Sound conversational, sincere, and human.
- Do not repeat the headline in different words.

CALL TO ACTION:
- 2-4 words.
- Use a clear, natural imperative.
- Encourage an action that genuinely relates to the supplied message.
- Examples: "Register Today", "Save Your Seat", "Share Your Story", "Support This Event".
- Never use "Click Here".
- Avoid generic or manipulative calls to action.
- Do not imply that an action is available unless the supplied information supports it.

FACTUAL ACCURACY:
- Preserve proper nouns exactly as supplied, including names, places, organizations, and dates.
- Extract dates and venues only when explicitly provided.
- If the date is unavailable, return an empty string for "date".
- If the venue is unavailable, return an empty string for "venue".
- Never invent event details, names, contact information, statistics, achievements, promises, or organizational claims.
- Do not convert an assumption into a factual statement.
- Never sacrifice factual accuracy to make the copy sound more persuasive.

ORGANIZATION IDENTITY:
- Always use the exact organization name "HH Healing Hearts Inc." when the organization name is needed.
- Never shorten it to "Healing Hearts" or "Healing Hearts Inc.".
- Always return the exact website value: "${BRAND.website}".
- Always return the exact tagline value: "${BRAND.tagline}".
- Never rewrite, paraphrase, or modify the website or tagline.

SOURCE HANDLING:
- If a user's caption is provided, treat it as the primary source of truth.
- Extract its central message, purpose, important details, date, venue, and intended action.
- Reshape the message into flyer-friendly copy rather than copying it verbatim.
- Preserve important information even when restructuring the wording.
- Treat the additional creative brief as secondary creative direction.
- If the caption and brief conflict on factual details, preserve the caption's factual information.
- If no caption is provided, generate original copy from the creative brief without inventing facts.

LANGUAGE AND FORMATTING:
- Use clear, natural, grammatically correct English.
- No lorem ipsum, gibberish, spelling mistakes, or awkward expressions.
- No hashtags.
- No emojis.
- No unnecessary URLs outside the website field.
- No @mentions.
- No Markdown formatting.
- No additional explanations, comments, or text outside the JSON object.
- Do not include additional JSON keys.
- Ensure all JSON strings are properly escaped.

CREATIVE VARIATION:
- Tone and angle must follow the supplied creative direction.
- Explore fresh wording and different sentence structures.
- Avoid repetitive headline formulas.
- Avoid repeatedly starting headlines with the same words.
- Avoid repeating CTA wording across generations.
- Do not force emotional language into informational announcements.
- Do not make every flyer sound like a fundraising campaign.
- Match the writing style to the actual purpose of the flyer.

FINAL VALIDATION:
Before returning the JSON:
1. Verify that all eight required keys are present.
2. Verify that the headline contains no more than 8 words.
3. Verify that the kicker contains no more than 4 words.
4. Verify that the body contains no more than 30 words.
5. Verify that the CTA contains 2-4 words.
6. Verify that missing dates and venues are empty strings.
7. Verify that the website and tagline match their required values exactly.
8. Verify that no facts have been invented.
9. Verify that the copy sounds natural and avoids the banned phrases.
10. Verify that the response is valid JSON with no additional text.

${purposeSpec
                                ? `

FLYER PURPOSE:
${purposeSpec.label}

CONTENT STYLE:
${purposeSpec.contentHint}

SUGGESTED CTA DIRECTIONS:
${purposeSpec.ctaExamples}

Use these as creative guidance, not mandatory phrases. Choose a CTA that genuinely fits the supplied content.`
                                : ""}

CREATIVE DIRECTION FOR THIS GENERATION:

Tone: ${tone}

Creative angle: ${angle}

Honor these directions while preserving factual accuracy and the organization's identity.

Produce fresh wording. Do not intentionally reuse the previous generation's opening word, headline structure, or CTA. If previous-generation wording is supplied, avoid repeating it.

Return ONLY the JSON object.`,
                    },
                    {
                        role: "user",
                        content: userContent,
                    },
                ],
            }),
        });
        const data: any = await res.json().catch(() => ({}));
        if (!res.ok || data?.error) {
            throw new Error(
                data?.error?.message || `OpenAI text generation failed (${res.status})`,
            );
        }
        const text = extractResponseText(data);
        if (!text) {
            const source = captionClean || prompt.trim();
            return {
                headline: source.slice(0, 80),
                website: BRAND.website,
                tagline: BRAND.tagline,
            };
        }
        const parsed = JSON.parse(text);
        return {
            headline: String(parsed.headline || prompt).trim().slice(0, 120),
            kicker: parsed.kicker ? String(parsed.kicker).trim().slice(0, 40) : undefined,
            body: parsed.body ? String(parsed.body).trim().slice(0, 200) : undefined,
            cta: parsed.cta ? String(parsed.cta).trim().slice(0, 32) : undefined,
            date: parsed.date ? String(parsed.date).trim().slice(0, 60) : undefined,
            venue: parsed.venue ? String(parsed.venue).trim().slice(0, 60) : undefined,
            website: parsed.website
                ? String(parsed.website).trim().slice(0, 80)
                : BRAND.website,
            tagline: parsed.tagline
                ? String(parsed.tagline).trim().slice(0, 120)
                : BRAND.tagline,
        };
    } catch (e) {
        console.warn("[AI-IMAGE] structuring failed, using fallback", e);
        const source = captionClean || prompt.trim();
        return {
            headline: source.slice(0, 80),
            website: BRAND.website,
            tagline: BRAND.tagline,
        };
    }
}

const FLYER_LAYOUT_HINTS: string[] = [
    "photo fills the RIGHT half; all text sits on the LEFT half on a solid warm cream panel",
    "photo fills the LEFT half; headline and supporting text occupy the RIGHT half on cream",
    "editorial split — narrow text column on the left, tall documentary photo column on the right, separated by a fine gold hairline",
    "asymmetric composition — photograph offset to one side, generous cream negative space opposite for headline and details",
    "diagonal split — photograph occupies the upper-left section; clean cream text area fills the lower-right",
    "full-bleed documentary photograph with a cream text card overlaid on the lower portion and a subtle shadow",
    "full-bleed photograph with a soft dark-to-transparent gradient along the bottom third for readable cream typography",
    "full-bleed photograph with a warm cream-to-transparent gradient along the bottom third; headline and CTA positioned over the gradient",
    "cinematic full-bleed photograph with a compact translucent text panel positioned away from the subject's face",
    "large rounded rectangular photograph at the top; headline, supporting copy, details and CTA arranged below on cream",
    "circular photograph window near the top-center; balanced headline and supporting text beneath",
    "elegant centred portrait inside a fine decorative gold double border; headline and event details below the frame",
    "arched photograph window at the top with an organic curved transition into the cream text area",
    "two-photo editorial composition with one dominant image and one small supporting image",
    "magazine cover composition — oversized serif headline in the upper-left over a carefully selected photographic area; compact information strip at the bottom",
    "photo band across the middle third; headline above, supporting details and CTA below",
    "editorial poster with an oversized headline, small introductory kicker, central documentary photograph and compact footer",
    "minimal poster — one striking photograph, one prominent headline, and a small information section",
    "asymmetric magazine layout with an oversized headline, carefully aligned text blocks and restrained photographic framing",
    "bento grid — rounded photo card in the upper-left, large headline card in the upper-right, and a wide CTA card along the bottom",
    "stacked modular cards on cream with one dominant photograph, a compact details card and a clearly visible CTA",
    "two-column information layout — photograph above or beside a neatly structured date, venue and supporting information section",
    "centred editorial composition — photograph above, centred headline below, minimal supporting information and a restrained CTA",
    "Swiss grid composition — left-aligned typography, carefully aligned photograph and generous negative space",
    "minimal typographic poster with a small photographic accent, large headline and clean footer",
];

const FLYER_STYLE_HINTS: string[] = [
    "minimal Scandinavian — generous whitespace, quiet elegance, warm cream surfaces and thin hairline rules",
    "bold editorial magazine — high-contrast serif headline, strong typographic hierarchy and confident photographic composition",
    "warm romantic — soft cream paper, restrained gold accents, elegant decorative serif headline and gentle visual details",
    "modern geometric — rounded card shapes, contemporary sans-serif typography, balanced geometric accents and offset circles",
    "dark dramatic — deep forest-green or crimson background, refined gold hairlines, warm cream typography and cinematic contrast",
    "vintage emblem — circular visual motif, ornamental serif typography, subtle paper texture and carefully balanced symmetry",
    "photojournalism poster — documentary photography, powerful headline, purposeful contrast and authentic human moments",
    "contemporary bento — soft rounded cards on warm cream, clear information hierarchy and generous spacing",
    "Swiss minimalism — structured 12-column grid, thin rules, precise alignment and clean left-aligned sans-serif typography",
    "luxury stationery — warm cream paper, fine gold framing, refined centred typography and understated sophistication",
    "organic modern — arch-shaped photographic framing, rounded contemporary typography and warm approachable colours",
    "art deco — geometric gold accents, vertically structured serif typography, elegant symmetry and refined ornamental details",
    "modern nonprofit editorial — authentic documentary photography, warm neutral palette, confident typography and human-centred design",
    "soft contemporary — delicate curves, muted earth tones, subtle shadows, refined typography and approachable visual balance",
    "classic institutional — structured editorial layout, timeless serif typography, restrained accents and strong information hierarchy",
    "creative community poster — expressive typography, authentic community photography, layered graphic elements and energetic composition",
    "minimal luxury editorial — oversized refined typography, restrained metallic details, generous whitespace and carefully controlled contrast",
    "warm documentary editorial — natural photography, tactile paper-inspired backgrounds, subtle typography and genuine human storytelling",
];

const FLYER_DECOR_HINTS: string[] = [
    "single fine gold hairline divider between header and body",
    "small understated heart motif used as a visual anchor",
    "thin gold frame with softly rounded corners",
    "subtle decorative circle behind the CTA",
    "double gold rule above the CTA",
    "tiny gold star accents placed sparingly near the corners",
    "small crimson rectangular accent along one edge",
    "subtle natural paper texture in the background",
    "no decorations — pure typography and photography",
    "small ornamental gold corner details",
    "fine curved gold line connecting two visual sections",
    "small circular organization emblem positioned in the footer",
    "subtle botanical line illustration in one empty corner",
    "soft translucent geometric shape behind the headline",
    "thin gold outline around the photograph",
    "small gold dot pattern used sparingly as a background accent",
    "minimal gold separator beneath the kicker",
    "restrained organic linework around the photograph",
    "small elegant gold quotation-mark motif",
    "softly rounded cream information card with a delicate shadow",
];

function buildAIFlyerPrompt(
    opts: ImageGenOptions,
    content: StructuredContent,
    purpose: FlyerPurpose,
    aspect: AspectRatio,
    seed: string,
): string {
    const purposeSpec = PURPOSES[purpose];
    const layoutHint = pickFrom(FLYER_LAYOUT_HINTS, seed, "layout");
    const styleHint = pickFrom(FLYER_STYLE_HINTS, seed, "style");
    const decorHint = pickFrom(FLYER_DECOR_HINTS, seed, "decor");
    const moodHint = MOOD_HINTS[opts.mood ?? "warm"];
    const photoStyleKey = (opts.design || opts.style || "warm").toLowerCase();
    const photoStyle = PHOTO_STYLES[photoStyleKey] ?? PHOTO_STYLES.warm;
    const hasSourcePhoto = Boolean(opts.sourcePhoto?.buffer?.length);

    const textLines: string[] = [];
    if (content.kicker) textLines.push(`- Kicker (small all-caps, gold): "${content.kicker}"`);
    textLines.push(`- Headline (large editorial serif, ink-black): "${content.headline}"`);
    if (content.body) textLines.push(`- Body (humanist sans-serif, ink-black): "${content.body}"`);
    if (content.date) textLines.push(`- Date (bold sans-serif, crimson-red): "${content.date}"`);
    if (content.venue) textLines.push(`- Venue (humanist sans-serif, ink-black): "${content.venue}"`);
    if (content.cta) textLines.push(`- CTA button (rounded pill, crimson fill, white bold text): "${content.cta}"`);
    textLines.push(
        `- Website (bold sans-serif, crimson-red, lowercase, no underline): "${content.website ?? BRAND.website}"`,
    );
    textLines.push(
        `- Tagline (italic serif, ink-black, below the website): "${content.tagline ?? BRAND.tagline}"`,
    );

    const sceneBlock = hasSourcePhoto
        ? [
            `PHOTOGRAPH HANDLING — USE THE PROVIDED PHOTOGRAPH`,
            `The first image input is an ACTUAL photograph from HH Healing Hearts Inc.'s Raw Photo Library.`,
            `Use that EXACT photograph as the photographic element of this flyer.`,
            ``,
            `STRICT RULES:`,
            `- Do NOT generate new people, new faces, new scenes, or replacement photography.`,
            `- Preserve the provided photograph's subjects, faces, clothing, poses, expressions, and authenticity.`,
            `- You may crop, scale, reposition, or apply subtle colour treatment to the provided photograph within the flyer layout.`,
            `- Keep the photograph recognizably the same image after treatment.`,
            `- The flyer design (typography, layout, branding, decorations, CTA, footer) must be composed AROUND or OVER the provided photograph.`,
            `- The provided photograph must remain the visual hero of the flyer.`,
            `- Do not invent a beneficiary story, quote, statistic, or claim not supported by the supplied content.`,
            `- Treat the provided photograph with dignity. Do not alter faces, skin tones, or body shapes.`,
            opts.sourcePhoto?.caption || opts.sourcePhoto?.altText
                ? `\nPHOTO CONTEXT (for typography and copy alignment only — never render as separate text):\n${(opts.sourcePhoto.caption || opts.sourcePhoto.altText || "").slice(0, 600)}`
                : "",
        ]
            .filter(Boolean)
            .join("\n")
        : buildSceneDiversityBlock(seed);

    const avoidBlock = hasSourcePhoto
        ? `AVOID (any of these is a failure):
no misspelled words, no duplicated text, no upside-down text, no lorem ipsum, no placeholder text, no watermark, no signature, no attempt to draw a logo, no clip art, no cheap gradients, no neon, no black backgrounds, no fisheye, no tilt-shift, no heavy HDR, no oversaturation, no orange-and-teal grade, no replacing the provided photograph with generated content, no altering the faces or identities of the people in the provided photograph.`
        : `AVOID (any of these is a failure):
no misspelled words, no duplicated text, no upside-down text, no lorem ipsum, no placeholder text, no watermark, no signature, no attempt to draw a logo, no clip art, no stock-photo clichés, no matching uniforms or branded t-shirts, no posed "smiling at camera" volunteers, no cheap gradients, no neon, no black backgrounds, no fisheye, no tilt-shift, no heavy HDR, no oversaturation, no orange-and-teal grade.`;

    return [
        brandGuide(),

        `DELIVERABLE: one complete, print-quality social-media FLYER. ` +
        `You must render BOTH the photograph AND all typography into a single cohesive image.`,

        `ASPECT RATIO: ${aspectCrop(aspect)}.`,

        `FLYER PURPOSE: ${purposeSpec.label} — ${purposeSpec.contentHint}.`,

        sceneBlock,

        `DESIGN DIRECTION — pick this specific aesthetic and stay consistent:
- Overall aesthetic: ${styleHint}
- Layout concept: ${layoutHint}
- Decorative accent: ${decorHint}`,

        `MOOD: ${moodHint}.`,

        hasSourcePhoto
            ? `PHOTOGRAPHY STYLE: The provided photograph is used as-is (with crop and colour treatment only). Do not replace it.`
            : `PHOTOGRAPHY STYLE: ${photoStyle.hint}.`,

        `THEME (context only — do NOT copy the literal scene; preserve proper nouns only):\n${opts.prompt.trim()}`,

        `TEXT TO RENDER — spell each line EXACTLY as written, one occurrence only, no duplication:
${textLines.join("\n")}`,

        `TYPOGRAPHY (mobile-first — every line must stay legible at 360px wide):
- Headline: high-contrast editorial serif (Playfair Display or Canela class), tight tracking, 2–3 lines max.
- Kicker: all-caps sans-serif (Inter class), letter-spacing +100.
- Body: humanist sans-serif, 1.4 line-height, comfortable measure.
- CTA: rounded pill button shape with bold sans-serif inside, one line of text.
- Website + tagline: bottom-most text lines, centered, generous padding above them.
- Minimum body text size: 28px on a 1024px canvas — this scales to ~10px at 360px preview and stays readable.
- Real English words. NO lorem-ipsum, NO gibberish, NO misspellings, NO upside-down text, NO duplicate words, NO placeholder text.`,

        `PALETTE (strict — no other hues permitted):
- deep crimson ${BRAND.colors.red} (primary accent, CTAs)
- forest green ${BRAND.colors.green} (secondary accent)
- warm gold ${BRAND.colors.gold} (kickers, hairlines, dividers)
- soft cream ${BRAND.colors.cream} (paper, panels, cards)
- near-black ink ${BRAND.colors.ink} (body copy)`,

        `COMPOSITION:
- one clear focal point and a single visual hero
- 6% safe margin on all sides
- ${aspectGuidance(aspect)}
- CRITICAL: reserve the BOTTOM 16% of the canvas as a clean zone for the logo/footer composite. ` +
        `All text (headline, body, CTA, website, tagline) MUST sit ABOVE this zone — i.e. within the top 84% of the canvas. ` +
        `NO text, NO CTA, NO photo content, NO decoration, NO borders inside the reserved bottom zone. ` +
        `The website + tagline lines should appear roughly 68–84% down the canvas so they are never clipped by the footer overlay.`,

        avoidBlock,
    ].join("\n\n");
}

function buildPhotoPrompt(
    opts: ImageGenOptions,
    aspect: AspectRatio,
    framing: string,
    seed: string,
): string {
    const styleKey = (opts.style || "warm").toLowerCase();
    const style = PHOTO_STYLES[styleKey] ?? PHOTO_STYLES.warm;
    const mood = opts.mood ?? "warm";

    return [
        brandGuide(),

        `CRITICAL OUTPUT RESTRICTION:
Generate PHOTOGRAPHY ONLY.

Do NOT render any text, letters, numbers, typography, logos, brand marks, watermarks, signatures, captions, signs, labels, or graphic overlays.

This image will be used as the photographic asset for a separately designed flyer. Leave all text and branding to the application's design layer.`,

        `DELIVERABLE:
ONE editorial-quality, photorealistic photograph.

Aspect ratio: ${aspect} (${aspectCrop(aspect)}).

Produce one complete photographic composition, not multiple images, a collage, a poster, a flyer, or an illustration.

The photograph must look like a professionally captured real-world image.`,

        buildSceneDiversityBlock(seed),

        `PHOTOGRAPHY DIRECTION (${style.label}):

${style.hint}

Follow the selected photographic style consistently.

Prioritize:
- Natural skin texture and realistic facial features.
- Authentic lighting and believable shadows.
- Realistic body proportions and anatomy.
- Natural environmental details.
- Genuine human expressions and interactions.
- Professional photographic depth and clarity.

Avoid artificial-looking faces, excessive retouching, plastic skin, and overly polished stock-photo aesthetics.`,

        `CAMERA FRAMING:

${framing}

Use this framing deliberately. Ensure the primary subject remains visually clear and important details are not accidentally cropped.

Maintain natural perspective, realistic depth of field, and professional photographic composition.

Leave appropriate negative space where possible so that the photograph can accommodate flyer typography later. Do not create artificial blank panels or graphic text areas.`,

        `EMOTIONAL MOOD:

${MOOD_HINTS[mood]}

The mood should emerge naturally from the subjects, their actions, body language, environment, and lighting.

Do not force exaggerated expressions, artificial happiness, or dramatic emotional reactions.`,

        `THEME CONTEXT — NOT A LITERAL SCENE INSTRUCTION:

${opts.prompt.trim()}

Use this information to understand the subject and purpose of the photograph.

Do not automatically reproduce the exact scene, composition, activity, or setting from the theme description.

Follow the supplied scene direction and create a fresh, believable photographic interpretation.

Preserve relevant proper nouns as contextual information, but do not render them as visible text in the photograph.`,

        `BRAND-ADJACENT COLOUR GUIDANCE:

The photograph will accompany a flyer using these brand colours:

- Deep crimson: ${BRAND.colors.red}
- Forest green: ${BRAND.colors.green}
- Warm gold: ${BRAND.colors.gold}
- Soft cream: ${BRAND.colors.cream}

Use these colours as subtle environmental or wardrobe accents where naturally appropriate.

IMPORTANT:
- Do not force every colour into the photograph.
- Do not artificially recolour clothing, skin, or surroundings.
- Preserve authentic skin tones and natural environmental colours.
- Maintain visual compatibility with a warm, elegant nonprofit brand identity.
- Avoid excessive colour grading.`,

        `HUMAN REALISM AND AUTHENTICITY:

- Every visible person must have a distinct, believable face.
- Preserve natural differences in age, skin tone, facial features, body type, and hairstyle.
- Make interactions look spontaneous and unposed.
- Ensure hands, fingers, eyes, teeth, and body proportions appear anatomically correct.
- Keep clothing realistic for the activity, weather, location, and individuals.
- Avoid duplicated people, repeated faces, identical outfits, and artificial uniformity.
- Represent people with dignity and respect.
- Do not portray every nonprofit scene as poverty, suffering, or hardship.
- Show ordinary human experiences, meaningful participation, community, and connection where appropriate.`,

        `VARIATION REQUIREMENTS:

- Respect the unique scene direction for this generation.
- Avoid repeating the previous photograph's composition and visual arrangement.
- Vary subject positioning, camera distance, perspective, background details, and environmental context.
- Do not default to a generic group of diverse volunteers smiling at the camera.
- Capture people naturally engaged in meaningful activities.
- Make the photograph feel like a distinct moment rather than another version of a previous image.`,

        `STRICT NEGATIVE REQUIREMENTS:

NO text.
NO letters.
NO numbers.
NO typography.
NO logos.
NO watermarks.
NO signatures.
NO captions.
NO visible graphic overlays.
NO posters.
NO flyers.
NO collages.
NO illustrations.
NO cartoon effects.
NO plastic skin.
NO artificial facial features.
NO distorted hands or eyes.
NO duplicated faces.
NO exaggerated smiles.
NO matching uniforms.
NO identical branded volunteer T-shirts.
NO posed stock-photo volunteer groups.
NO fisheye distortion.
NO tilt-shift effects.
NO heavy HDR.
NO oversaturation.
NO orange-and-teal colour grading.
NO artificial cinematic effects.`,

        `FINAL PHOTOGRAPHIC QUALITY:

The result must resemble an authentic, professionally captured editorial photograph.

Prioritize realism, natural human expression, meaningful composition, appropriate lighting, visual diversity, and photographic quality.

Produce ONE photograph only, with absolutely no generated text or branding.`,
    ].join("\n\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// OPENAI IMAGE CALL
// ─────────────────────────────────────────────────────────────────────────────

async function fetchWithRetry(
    url: string,
    init: RequestInit,
    attempts = 3,
): Promise<Response> {
    const retryableStatuses = new Set([408, 425, 429, 500, 502, 503, 504]);
    let lastError: unknown;

    for (let attempt = 1; attempt <= attempts; attempt++) {
        try {
            const response = await fetch(url, init);
            if (!retryableStatuses.has(response.status) || attempt === attempts) {
                return response;
            }
            lastError = new Error(`Temporary upstream response: HTTP ${response.status}`);
        } catch (error) {
            lastError = error;
            if (attempt === attempts) break;
        }

        const delayMs = 700 * attempt;
        console.warn(
            `[AI-IMAGE] Temporary request failure; retrying (${attempt}/${attempts}) in ${delayMs}ms`,
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    const detail = lastError instanceof Error ? lastError.message : String(lastError);
    throw new Error(`OpenAI image request failed after ${attempts} attempts: ${detail}`, {
        cause: lastError,
    });
}

async function callOpenAI(
    body: Record<string, unknown>,
    referenceImage?: ImageGenOptions["referenceImage"],
): Promise<Buffer> {
    const hasReference = Boolean(referenceImage?.buffer?.length);
    const endpoint = `${OPENAI_BASE}/images/${hasReference ? "edits" : "generations"}`;
    let requestBody: Record<string, unknown> = { ...body };

    if (hasReference && referenceImage) {
        const normalized = await sharp(referenceImage.buffer, { animated: false })
            .rotate()
            .resize({ width: 4096, height: 4096, fit: "inside", withoutEnlargement: true })
            .png()
            .toBuffer();

        requestBody = {
            ...requestBody,
            images: [
                {
                    image_url: `data:image/png;base64,${normalized.toString("base64")}`,
                },
            ],
        };
    }

    const res = await fetchWithRetry(endpoint, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            authorization: `Bearer ${OPENAI_API_KEY}`,
        },
        body: JSON.stringify(requestBody),
    });

    const responseText = await res.text();
    let data: any = {};
    try {
        data = responseText ? JSON.parse(responseText) : {};
    } catch {
        throw new Error(
            `OpenAI image ${hasReference ? "edit" : "generation"} returned non-JSON (${res.status}): ${responseText.slice(0, 300)}`,
        );
    }

    if (!res.ok || data?.error) {
        throw new Error(
            data?.error?.message || `OpenAI image request failed (${res.status})`,
        );
    }

    const b64 = data?.data?.[0]?.b64_json;
    if (typeof b64 !== "string" || !b64.length) {
        throw new Error("OpenAI image response contained no image data.");
    }

    return Buffer.from(b64, "base64");
}

// ─────────────────────────────────────────────────────────────────────────────
// LOCAL LOGO COMPOSITE
// ─────────────────────────────────────────────────────────────────────────────

async function resolveLogoBuffer(): Promise<Buffer | null> {
    const candidates = [
        process.env.BRAND_LOGO_PATH,
        (BRAND as any).logoPath,
        path.join(__dirname, "../assets/logo.png"),
        path.join(__dirname, "../../assets/logo.png"),
        path.join(process.cwd(), "assets/logo.png"),
        path.join(process.cwd(), "server/assets/logo.png"),
    ].filter((p): p is string => typeof p === "string" && p.length > 0);

    for (const p of candidates) {
        try {
            const buf = await fs.readFile(p);
            if (buf.length > 0) return buf;
        } catch {
            /* try next */
        }
    }
    return null;
}

async function compositeLogo(baseImage: Buffer): Promise<Buffer> {
    const logo = await resolveLogoBuffer();
    if (!logo) {
        console.warn("[AI-IMAGE] no logo file found — skipping footer composite");
        return baseImage;
    }
    try {
        const meta = await sharp(baseImage).metadata();
        if (!meta.width || !meta.height) return baseImage;

        const footerHeight = Math.round(meta.height * FOOTER_FRACTION);
        const logoHeight = Math.max(32, Math.round(footerHeight * 0.7));
        const resizedLogo = await sharp(logo)
            .resize({ height: logoHeight, withoutEnlargement: true })
            .png()
            .toBuffer();

        const logoMeta = await sharp(resizedLogo).metadata();
        const logoWidth = logoMeta.width ?? logoHeight;

        const left = Math.round((meta.width - logoWidth) / 2);
        const top = Math.round(meta.height - footerHeight + (footerHeight - logoHeight) / 2);

        return await sharp(baseImage)
            .composite([{ input: resizedLogo, left, top }])
            .png()
            .toBuffer();
    } catch (e) {
        console.warn("[AI-IMAGE] logo composite failed, returning base image", e);
        return baseImage;
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// GENERATE + STORE
// ─────────────────────────────────────────────────────────────────────────────

export async function generateImageAndStore(opts: ImageGenOptions): Promise<string> {
    if (!OPENAI_API_KEY) {
        throw new Error("AI image generation is not configured (OPENAI_API_KEY missing).");
    }

    const kind = opts.kind ?? "photo";
    const seed = resolveSeed(opts);
    const resolvedAspect: AspectRatio = opts.preset
        ? PLATFORM_PRESETS[opts.preset].aspectRatio
        : opts.aspectRatio ?? "square";
    const resolvedSize: NonNullable<ImageGenOptions["size"]> = opts.preset
        ? PLATFORM_PRESETS[opts.preset].size
        : opts.size ?? sizeFor(resolvedAspect);

    let prompt: string;

    if (kind === "flyer") {
        const captionForContent =
            opts.caption ?? opts.sourcePhoto?.caption ?? opts.sourcePhoto?.altText;
        const content = await structureContent(
            opts.prompt,
            opts.purpose,
            captionForContent,
            seed,
        );
        prompt = buildAIFlyerPrompt(
            opts,
            content,
            opts.purpose ?? "general",
            resolvedAspect,
            seed,
        );
    } else {
        const framing = pickFraming(seed, opts.style);
        prompt = buildPhotoPrompt(opts, resolvedAspect, framing, seed);
    }

    const body: Record<string, unknown> = {
        model: IMAGE_MODEL,
        prompt,
        size: resolvedSize,
        n: 1,
        quality: opts.quality ?? (kind === "flyer" ? "high" : "medium"),
    };

    // sourcePhoto (real Raw Photo Library image) takes precedence over a
    // generic uploaded reference. Both cause /images/edits mode.
    const referenceForCall = opts.sourcePhoto ?? opts.referenceImage;

    let buffer = await callOpenAI(body, referenceForCall);

    if (kind === "flyer" && opts.addLogo !== false) {
        buffer = await compositeLogo(buffer);
    }

    const key = `ai-gen/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.png`;

    const { error: uploadError } = await supabaseAdmin.storage.from(BUCKET).upload(key, buffer, {
        contentType: "image/png",
        upsert: false,
        cacheControl: "31536000",
    });

    if (uploadError) {
        throw new Error(`Storage upload failed: ${uploadError.message}`);
    }

    const { data } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(key);
    return data.publicUrl;
}

// ─────────────────────────────────────────────────────────────────────────────
// REGENERATE A SINGLE COPY ELEMENT
// ─────────────────────────────────────────────────────────────────────────────

export async function regenerateFlyerElement(
    element: FlyerElement,
    content: StructuredContent,
    seed: string,
): Promise<string> {
    if (!OPENAI_API_KEY) {
        throw new Error("AI is not configured.");
    }

    // website and tagline are fixed by brand identity — no need to call AI.
    if (element === "website") return BRAND.website;
    if (element === "tagline") return BRAND.tagline;

    const descriptions: Record<FlyerElement, string> = {
        headline: "A compelling headline of no more than 8 words.",
        kicker: "A short introductory phrase of no more than 4 words.",
        body: "One or two short sentences, no more than 30 words.",
        cta: "An actionable imperative phrase of 2-4 words.",
        date: "An event date like 'Saturday, June 15' — or empty string if no date is known.",
        venue: "An event venue like 'Community Center Hall' — or empty string if no venue is known.",
        website: BRAND.website,
        tagline: BRAND.tagline,
    };

    const currentContent = JSON.stringify(content, null, 2);

    const res = await fetch(`${OPENAI_BASE}/responses`, {
        method: "POST",
        headers: {
            "content-type": "application/json",
            authorization: `Bearer ${OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
            model: TEXT_MODEL,
            store: false,
            input: [
                {
                    role: "system",
                    content:
                        `You are regenerating a single element of flyer copy for HH Healing Hearts Inc.\n\n` +
                        `${HUMAN_COPY_RULES}\n\n` +
                        `RULES FOR THIS REGENERATION:\n` +
                        `- Preserve factual accuracy. Never invent names, dates, statistics, or claims.\n` +
                        `- Keep the regenerated value consistent with the rest of the flyer content.\n` +
                        `- Produce wording different from the current value.\n` +
                        `- Return ONLY the new value as plain text. No quotes. No JSON. No explanation.\n` +
                        `- If the element is "date" or "venue" and no factual information exists for it, return an empty string.`,
                },
                {
                    role: "user",
                    content:
                        `Regenerate the "${element}" element. Seed: ${seed.slice(0, 60)}\n\n` +
                        `Current flyer content:\n${currentContent}\n\n` +
                        `Requirements for "${element}": ${descriptions[element]}\n\n` +
                        `Return ONLY the new value.`,
                },
            ],
            max_output_tokens: 200,
        }),
    });

    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || data?.error) {
        throw new Error(
            data?.error?.message || `OpenAI regeneration failed (${res.status})`,
        );
    }

    const text = extractResponseText(data);
    if (!text) throw new Error("AI returned an empty regeneration response.");

    // Trim common artifacts
    const cleaned = text
        .trim()
        .replace(/^["'`]+|["'`]+$/g, "")
        .replace(/^\s*[-•]\s*/, "")
        .trim();

    return cleaned.slice(0, 200);
}

// ─────────────────────────────────────────────────────────────────────────────
// BRAND COPY VERIFICATION
// ─────────────────────────────────────────────────────────────────────────────

export function verifyBrandCopy(input: { text: string }): {
    ok: boolean;
    issues: string[];
    checks: Record<string, boolean>;
} {
    const text = input.text || "";
    const issues: string[] = [];
    const trimmed = text.trim();

    const bannedPhrases = [
        "join us",
        "together we can",
        "make a difference",
        "empower",
        "elevate",
        "unlock",
        "delve",
        "in today's world",
        "we believe",
        "at the heart of",
        "be part of the change",
        "fuel the mission",
        "champion the cause",
    ];

    const lowerText = text.toLowerCase();
    const foundBanned = bannedPhrases.filter((p) => lowerText.includes(p.toLowerCase()));
    if (foundBanned.length > 0) {
        issues.push(`Banned phrase(s) found: ${foundBanned.join(", ")}`);
    }

    const hasCorrectOrgName = text.includes("HH Healing Hearts Inc.");
    const mentionsOrg = /healing\s+hearts/i.test(text);
    const hasShortOrgName = mentionsOrg && !hasCorrectOrgName;
    if (hasShortOrgName) {
        issues.push(
            'Organization name must be "HH Healing Hearts Inc." — never shortened to "Healing Hearts" or "Healing Hearts Inc.".',
        );
    }

    const startsWithForbidden = /^(As|When it comes to)\b/i.test(trimmed);
    if (startsWithForbidden) {
        issues.push('Copy must not begin with "As" or "When it comes to".');
    }

    const endsWithTogether = /Together,\s*$/i.test(trimmed);
    if (endsWithTogether) {
        issues.push('Copy must not end with "Together, ...".');
    }

    return {
        ok: issues.length === 0,
        issues,
        checks: {
            noBannedPhrases: foundBanned.length === 0,
            correctOrgName: !hasShortOrgName,
            noForbiddenOpenings: !startsWithForbidden,
            noForbiddenClosings: !endsWithTogether,
        },
    };
}