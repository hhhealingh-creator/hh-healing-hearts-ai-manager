// server/src/lib/ai-image.ts
import { supabaseAdmin } from "./supabase.js";
import sharp from "sharp";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { BRAND, brandGuide } from "./brand.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";
const OPENAI_BASE = process.env.OPENAI_BASE_URL || "https://api.openai.com/v1";
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "gpt-image-2.5-flare";
const TEXT_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const BUCKET = process.env.MEDIA_BUCKET || "media";

const FOOTER_FRACTION = 0.15;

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

type SharpOverlay = { input: Buffer | string; top?: number; left?: number };

export interface ImageGenOptions {
    prompt: string;
    caption?: string;                // ✅ user's typed caption — primary source of truth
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
}

// ─────────────────────────────────────────────────────────────────────────────
// CONTENT MODEL OUTPUT
// ─────────────────────────────────────────────────────────────────────────────

interface StructuredContent {
    kicker?: string;
    headline: string;
    body?: string;
    cta?: string;
    date?: string;
    venue?: string;
}

// ─────────────────────────────────────────────────────────────────────────────
// PURPOSE PRESETS
// ─────────────────────────────────────────────────────────────────────────────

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
        ctaExamples: "Donate Now · Give Today · Support Our Mission",
    },
    event: {
        label: "Event Announcement",
        contentHint: "specific event with date, time, venue; invite warmly; celebratory or informative tone",
        ctaExamples: "RSVP Now · Join Us · Register Today · Save Your Seat",
    },
    "community-outreach": {
        label: "Community Outreach",
        contentHint:
            "reach and welcome new communities; inclusive, service-oriented language; name the neighbourhood if available",
        ctaExamples: "Get Involved · Connect With Us · Visit Us · Partner With Us",
    },
    awareness: {
        label: "Awareness Campaign",
        contentHint: "raise awareness; stat-driven; urgent but dignified; keep hope in the frame",
        ctaExamples: "Learn More · Spread the Word · Take Action · Share This",
    },
    volunteer: {
        label: "Volunteer Recruitment",
        contentHint: "recruit volunteers; welcoming, benefit-focused; mention time commitment if relevant",
        ctaExamples: "Volunteer Today · Join Our Team · Sign Up · Get Started",
    },
    program: {
        label: "Program Overview",
        contentHint: "explain a specific program or service; informative, feature-focused; what it is, who it helps, how to access",
        ctaExamples: "Explore Program · Learn More · Enroll Today",
    },
    general: {
        label: "General / Other",
        contentHint: "general message; friendly, warm tone; no specific ask required",
        ctaExamples: "Learn More · Get Involved · Contact Us",
    },
};

// ─────────────────────────────────────────────────────────────────────────────
// CREATIVE VARIANCE POOLS — rotated per call so copy never repeats
// ─────────────────────────────────────────────────────────────────────────────

const CREATIVE_ANGLES = [
    "lead with a specific emotional moment (hands, eyes, a small gesture)",
    "lead with one concrete number or impact stat",
    "lead with a warm question that invites the reader in",
    "lead with a place name or setting detail",
    "lead with a personal-sounding voice (\"When I first walked in…\")",
    "lead with a benefit to the reader or community",
    "lead with a brief story fragment (\"Last spring, one neighbour…\")",
    "lead with a direct invitation (\"You're invited…\")",
    "lead with a bold single-line statement",
    "lead with the event/venue name as the anchor",
];

const CREATIVE_TONES = [
    "warm and heartfelt",
    "urgent but dignified",
    "celebratory and joyful",
    "quiet and reflective",
    "hopeful and forward-looking",
    "friendly and conversational",
    "bold and confident",
    "tender and personal",
    "grateful and celebratory",
    "calm and authoritative",
];

// ─────────────────────────────────────────────────────────────────────────────
// MOOD PRESETS
// ─────────────────────────────────────────────────────────────────────────────

const MOOD_HINTS: Record<ImageMood, string> = {
    celebratory: "joyful, bright, upward momentum, raised hands or open gestures, genuine smiles, festive but tasteful — no confetti cliché",
    contemplative: "quiet, soft window light, gentle gestures, reflective postures, intimate framing",
    warm: "welcoming, human-centred, approachable, open body language, soft daylight",
    urgent: "direct gaze, crisp high contrast, action-oriented framing, strong headline energy",
    dignified: "poised, respectful, editorial gravitas, timeless composition, restrained colour",
    hopeful: "golden warm light, forward-looking gaze, sunrise palette overtones, calm upward composition",
};

// ─────────────────────────────────────────────────────────────────────────────
// PHOTO STYLES
// ─────────────────────────────────────────────────────────────────────────────

const PHOTO_STYLES: Record<string, { label: string; hint: string }> = {
    warm: { label: "Warm documentary", hint: "warm documentary photography; natural window light; 50mm-equivalent; shallow depth of field; Portra-400 grade" },
    studio: { label: "Studio portrait", hint: "clean studio portrait; seamless cream backdrop; softbox key + subtle rim; 85mm-equivalent; natural skin" },
    lifestyle: { label: "Lifestyle candid", hint: "candid lifestyle photography; 35mm-equivalent; bokeh background; real laughter; Portra-400" },
    editorial: { label: "Editorial magazine", hint: "editorial magazine photography; wide cinematic crop; muted grade toward cream and green; rule-of-thirds" },
    outdoor: { label: "Outdoor golden hour", hint: "golden-hour photography; warm rim light; 85mm-equivalent; backlit hair glow; gentle flare" },
    "flat-lay": { label: "Flat lay / still life", hint: "overhead flat-lay; cream linen backdrop; soft directional light; meaningful objects; editorial styling" },
};

const PHOTO_FRAMINGS: string[] = [
    "wide environmental portrait with generous negative space",
    "medium two-shot of people connecting, shallow depth of field",
    "close-up candid moment of human connection",
    "overhead flat-lay of meaningful objects with soft shadows",
    "low-angle portrait against a soft natural backdrop",
    "detail shot of hands, texture, and craftsmanship",
    "three-quarter environmental portrait with context",
];

// ─────────────────────────────────────────────────────────────────────────────
// SCENE DIVERSITY DIMENSIONS — forced variety per generation
// ─────────────────────────────────────────────────────────────────────────────

const SCENE_DIMENSIONS = {
    age: [
        "young children (ages 6–10)",
        "teenagers (13–17)",
        "young adults (early 20s)",
        "middle-aged adults (30s–40s)",
        "seniors (60s+)",
        "an intergenerational mix of grandparents and grandchildren",
        "families with young kids",
        "a mixed-age cast from 20s to 70s",
    ],
    activity: [
        "planting seedlings in soil with their hands",
        "serving warm food from a large pot",
        "handing a paper bag to someone",
        "packing cardboard boxes into a truck",
        "painting a wall with rollers",
        "reading a picture book together on a bench",
        "walking together along a path",
        "cooking together in a small kitchen",
        "sorting donated clothing into piles",
        "holding a child's hand while crossing",
        "distributing water bottles from a cooler",
        "building a wooden frame with hand tools",
        "playing acoustic instruments",
        "drawing with children at a low table",
        "carrying groceries up porch steps",
        "sweeping a community space",
    ],
    setting: [
        "a sunlit community kitchen with stainless-steel counters",
        "a leafy suburban park under tall oak trees",
        "a small wooden porch with a screen door",
        "a rural farm field at the edge of a red barn",
        "a warmly-lit school gymnasium with painted floor lines",
        "a neighbourhood community hall with folding chairs",
        "a courtyard with terracotta tiles and potted plants",
        "a shaded urban playground with painted concrete",
        "a small church basement with long wooden tables",
        "an open-air market stall with wooden crates",
        "a hospital waiting area with pale green walls",
        "a residential living room with deep natural light",
        "a public library reading nook with tall shelves",
        "a laundromat with rows of machines",
        "a bus stop bench on a quiet street",
        "a rooftop garden with planters and city skyline",
    ],
    season: [
        "mid-spring with fresh green leaves and soft warm light",
        "high summer with long shadows and intense sun",
        "late autumn with golden leaves and crisp air",
        "early winter with soft grey sky and warm layers",
        "early-morning mist with low soft sun",
        "late-afternoon golden hour",
        "overcast diffused daylight",
    ],
    clothing: [
        "casual denim and cotton in muted, individual, non-matching tones",
        "sweaters and light jackets in warm autumn colours",
        "seasonal clothing in natural earth tones",
        "modest everyday clothes with visible personal character",
        "work clothes: aprons, rolled sleeves, practical shoes",
        "handmade or vintage pieces with visible wear",
    ],
    camera: [
        "eye-level natural mid-shot",
        "slightly low angle emphasising dignity",
        "over-the-shoulder at a conversational distance",
        "medium-wide establishing shot with subjects in real context",
        "close two-shot capturing an interaction",
        "documentary wide with the subject off-centre",
    ],
};

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

function resolveSeed(opts: ImageGenOptions): string {
    const raw = opts.variantSeed?.trim();
    if (raw && !raw.endsWith("#0")) return raw;
    return `${opts.prompt}|${Date.now()}|${Math.random().toString(36).slice(2, 8)}`;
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

// ─────────────────────────────────────────────────────────────────────────────
// SCENE DIVERSITY BLOCK — forced variety, anti-default language
// ─────────────────────────────────────────────────────────────────────────────

function buildSceneDiversityBlock(seed: string): string {
    const age = pickFrom(SCENE_DIMENSIONS.age, seed, "age");
    const activity = pickFrom(SCENE_DIMENSIONS.activity, seed, "activity");
    const setting = pickFrom(SCENE_DIMENSIONS.setting, seed, "setting");
    const season = pickFrom(SCENE_DIMENSIONS.season, seed, "season");
    const clothing = pickFrom(SCENE_DIMENSIONS.clothing, seed, "clothing");
    const camera = pickFrom(SCENE_DIMENSIONS.camera, seed, "camera");

    return `SCENE DIRECTION for THIS generation (specific — override your usual defaults):
- Subjects: ${age}; a genuinely mixed cast of ethnicities, body types, hair styles, and life stages; real individuals with distinct faces
- Primary action: ${activity}
- Setting: ${setting}
- Season & light: ${season}
- Clothing: ${clothing} — every person dressed differently, individual pieces
- Camera: ${camera}

CASTING RULES (hard):
- NO matching uniforms, NO identical branded volunteer t-shirts, NO matching caps or lanyards
- NO stock-photo cast of the same demographic repeated — the group must reflect real, visible diversity across age, ethnicity, body, and dress
- NO posed "volunteers smiling at camera" group shot — capture people mid-action, absorbed in what they are doing
- NO perfect white background, NO seamless studio backdrop (unless the direction above says studio)
- Each face must look like a specific person, not a template

VARIETY MANDATE: These scene details are unique to this generation. Do NOT fall back to your training prior of "diverse volunteers in matching t-shirts smiling in a park." Honor the direction above literally.`;
}

// ─────────────────────────────────────────────────────────────────────────────
// CONTENT STRUCTURING
// - Extracts/creates fresh flyer copy each call.
// - Uses the user's caption when provided; otherwise works from the prompt.
// - Rotates creative angle + tone per seed so no two calls repeat.
// ─────────────────────────────────────────────────────────────────────────────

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

    // Graceful fallback: prefer the caption, else the prompt — never static.
    if (!OPENAI_API_KEY) {
        const source = caption?.trim() || prompt.trim();
        return { headline: source.slice(0, 80) };
    }

    // Strip markdown noise from the caption so the model doesn't waste tokens.
    const captionClean = caption
        ?.trim()
        .replace(/#\w+/g, "")           // drop hashtags
        .replace(/https?:\/\/\S+/g, "") // drop URLs
        .replace(/@\w+/g, "")           // drop @mentions
        .replace(/[*_`~]/g, "")         // drop markdown emphasis
        .replace(/\s+/g, " ")
        .trim();

    const userContent = captionClean
        ? `USER'S CAPTION (primary source — reshape into flyer format; do NOT copy verbatim or preserve hashtags/emojis/URLs):\n"${captionClean}"\n\nADDITIONAL BRIEF (secondary direction):\n${prompt.trim()}`
        : `CREATIVE BRIEF (no caption provided — generate fresh copy from this):\n${prompt.trim()}`;

    try {
        const res = await fetch(`${OPENAI_BASE}/chat/completions`, {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${OPENAI_API_KEY}` },
            body: JSON.stringify({
                model: TEXT_MODEL,
                temperature: 0.85,
                presence_penalty: 0.6,
                frequency_penalty: 0.4,
                response_format: { type: "json_object" },
                messages: [
                    {
                        role: "system",
                        content:
                            `You write flyer copy for a non-profit called Healing Hearts Inc. ` +
                            `Every call must produce FRESH, UNIQUE copy — never repeat wording, sentence structure, or CTA phrasing from previous calls. ` +
                            `Treat each request as a new creative brief.\n\n` +
                            `Return ONLY a JSON object with these keys:\n` +
                            `- headline: string, <=8 words, punchy, required\n` +
                            `- kicker: string, <=4 words, e.g. "Join Us" / "You're Invited" / "Save the Date"\n` +
                            `- body: string, 1-2 short sentences, <=30 words\n` +
                            `- cta: string, 2-4 words, imperative (e.g. "RSVP Now", "Donate Today")\n` +
                            `- date: string (e.g. "Saturday, April 12") or "" if absent\n` +
                            `- venue: string (e.g. "Riverside Park") or "" if absent\n\n` +
                            `Rules:\n` +
                            `- Preserve proper nouns EXACTLY as written (names, places, dates).\n` +
                            `- Real English only. No lorem ipsum, no gibberish, no misspellings.\n` +
                            `- No hashtags, emojis, URLs, @mentions, or markdown.\n` +
                            `- If a USER'S CAPTION is provided: extract the core message, headline idea, date, venue, and ask from it. Do not simply copy it.\n` +
                            `- If no caption: write fresh copy from the brief.\n` +
                            `- No extra keys in the response.` +
                            (purposeSpec
                                ? `\n\nFLYER PURPOSE: ${purposeSpec.label}. ` +
                                `Content style: ${purposeSpec.contentHint}. ` +
                                `Strong CTA examples: ${purposeSpec.ctaExamples}.`
                                : "") +
                            `\n\nCREATIVE DIRECTION FOR THIS CALL (must be honored):\n` +
                            `- Tone: ${tone}\n` +
                            `- Angle: ${angle}\n` +
                            `- Do NOT use the same opening word or CTA as the previous generation.`,
                    },
                    { role: "user", content: userContent },
                ],
            }),
        });
        const data: any = await res.json();
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (!text) {
            const source = captionClean || prompt.trim();
            return { headline: source.slice(0, 80) };
        }
        const parsed = JSON.parse(text);
        return {
            headline: String(parsed.headline || prompt).trim().slice(0, 120),
            kicker: parsed.kicker ? String(parsed.kicker).trim().slice(0, 40) : undefined,
            body: parsed.body ? String(parsed.body).trim().slice(0, 200) : undefined,
            cta: parsed.cta ? String(parsed.cta).trim().slice(0, 32) : undefined,
            date: parsed.date ? String(parsed.date).trim().slice(0, 60) : undefined,
            venue: parsed.venue ? String(parsed.venue).trim().slice(0, 60) : undefined,
        };
    } catch (e) {
        console.warn("[AI-IMAGE] structuring failed, using fallback", e);
        const source = captionClean || prompt.trim();
        return { headline: source.slice(0, 80) };
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// AI FLYER PROMPT
// ─────────────────────────────────────────────────────────────────────────────

const FLYER_LAYOUT_HINTS: string[] = [
    "photo fills the RIGHT half; all text sits on the LEFT half on a solid cream panel",
    "full-bleed photograph background; a cream text card is overlaid on the lower half with a soft shadow",
    "photo in a large rounded rectangle at the top; text and CTA sit below on cream",
    "circular photo window at the top-center; text centered beneath on cream",
    "diagonal split — photo in the upper-left wedge; cream text area fills the lower-right",
    "full-bleed photo with a warm cream-to-transparent gradient scrim on the bottom third; cream text over the scrim",
    "bento grid — rounded photo card top-left, large headline card top-right, wide CTA card along the bottom",
    "magazine cover — high-contrast serif headline in the top-left over the photo; small details strip at the bottom",
    "elegant centred portrait — photo centred inside a decorative gold double border; text below the frame",
    "editorial split — narrow text column left, tall photo column right, separated by a single gold hairline",
    "asymmetric composition — photo offset to one side, generous cream negative space opposite for headline",
    "photo band across the middle third; headline above, details and CTA below",
];

const FLYER_STYLE_HINTS: string[] = [
    "minimal Scandinavian — generous whitespace, quiet elegance, thin hairline rules",
    "bold editorial magazine — high-contrast serif headline, strong typographic hierarchy",
    "warm romantic — soft cream paper, gold accents, decorative serif headline",
    "modern geometric — rounded card shapes, playful sans-serif headline, offset circles",
    "dark dramatic — deep forest-green or crimson background, gold hairlines, cream serif",
    "vintage emblem — circular motif, ornamental serif, subtle paper texture",
    "photo-journalism poster — urgent headline, high-contrast scrim, documentary photo",
    "bento grid — soft rounded cards on cream, breathing room between cards",
    "swiss minimalism — underlying 12-column grid, thin rules, left-aligned sans body",
    "luxury stationery — cream paper, thin gold frame, small centred type, restrained",
    "organic modern — arch-shaped photo, rounded sans-serif headline, warm and approachable",
    "art-deco — geometric gold accents, vertically stacked serif, dramatic symmetry",
];

const FLYER_DECOR_HINTS: string[] = [
    "single gold hairline divider between header and body",
    "small heart motif as a visual anchor",
    "thin gold frame with rounded corners",
    "decorative circle behind the CTA button",
    "double gold rule above the CTA",
    "small gold star accents at the corners",
    "crimson block accent on one edge",
    "subtle paper texture in the background",
    "no decorations — pure typography",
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
    const photoStyleKey = (opts.style || "warm").toLowerCase();
    const photoStyle = PHOTO_STYLES[photoStyleKey] ?? PHOTO_STYLES.warm;

    const textLines: string[] = [];
    if (content.kicker) textLines.push(`- Kicker (small all-caps, gold): "${content.kicker}"`);
    textLines.push(`- Headline (large editorial serif, ink-black): "${content.headline}"`);
    if (content.body) textLines.push(`- Body (humanist sans-serif, ink-black): "${content.body}"`);
    if (content.date) textLines.push(`- Date (bold sans-serif, crimson-red): "${content.date}"`);
    if (content.venue) textLines.push(`- Venue (humanist sans-serif, ink-black): "${content.venue}"`);
    if (content.cta) textLines.push(`- CTA button (rounded pill, crimson fill, white bold text): "${content.cta}"`);

    return [
        brandGuide(),

        `DELIVERABLE: one complete, print-quality social-media FLYER. ` +
        `You must render BOTH the photograph AND all typography into a single cohesive image.`,

        `ASPECT RATIO: ${aspectCrop(aspect)}.`,

        `FLYER PURPOSE: ${purposeSpec.label} — ${purposeSpec.contentHint}.`,

        `DESIGN DIRECTION — pick this specific aesthetic and stay consistent:
- Overall aesthetic: ${styleHint}
- Layout concept: ${layoutHint}
- Decorative accent: ${decorHint}`,

        `MOOD: ${moodHint}.`,

        `PHOTO SUBJECT (verbatim — preserve proper nouns):\n${opts.prompt.trim()}`,

        `PHOTOGRAPHY STYLE: ${photoStyle.hint}.`,

        buildSceneDiversityBlock(seed),

        `TEXT TO RENDER — spell each line EXACTLY as written, one occurrence only, no duplication:
${textLines.join("\n")}`,

        `TYPOGRAPHY:
- Headline: high-contrast editorial serif (Playfair Display or Canela class), tight tracking, 2–3 lines max.
- Kicker: all-caps sans-serif (Inter class), letter-spacing +100.
- Body: humanist sans-serif, 1.4 line-height, comfortable measure.
- CTA: rounded pill button shape with bold sans-serif inside, one line of text.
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
- CRITICAL: reserve the BOTTOM 15% of the canvas as pure empty space — flat cream ${BRAND.colors.cream} or the design's background colour only. NO text, NO CTA, NO photo content, NO decoration, NO borders inside this reserved zone. The official logo and brand bar will be composited there later.`,

        `AVOID (any of these is a failure):
no misspelled words, no duplicated text, no upside-down text, no lorem ipsum, no placeholder text, no watermark, no signature, no attempt to draw a logo, no clip art, no stock-photo clichés, no matching uniforms or branded t-shirts, no posed "smiling at camera" volunteers, no cheap gradients, no neon, no black backgrounds, no fisheye, no tilt-shift, no heavy HDR, no oversaturation, no orange-and-teal grade.`,
    ].join("\n\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// AI PHOTO PROMPT
// ─────────────────────────────────────────────────────────────────────────────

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
        `CRITICAL: This is a PHOTOGRAPH. Do NOT render any text, letters, numbers, logos, watermarks, or captions.`,
        `DELIVERABLE: one editorial-quality photograph. Aspect: ${aspect} (${aspectCrop(aspect)}).`,
        `PHOTOGRAPHY DIRECTION (${style.label}):\n${style.hint}.`,
        `FRAMING: ${framing}.`,
        `MOOD: ${MOOD_HINTS[mood]}.`,
        `SCENE / SUBJECT (verbatim — preserve proper nouns):\n${opts.prompt.trim()}`,
        buildSceneDiversityBlock(seed),
        `PALETTE to sit beside: deep crimson ${BRAND.colors.red}, forest green ${BRAND.colors.green}, warm gold ${BRAND.colors.gold}, soft cream ${BRAND.colors.cream}.`,
        `AVOID: no text; no logos; no watermarks; no collage; no illustration; no plastic skin; no AI artifacts on hands or eyes; no exaggerated smiles; no fisheye; no tilt-shift; no heavy HDR; no oversaturation; no orange-and-teal grade; no matching uniforms; no branded volunteer t-shirts; no posed "volunteers smiling at camera" shots.`,
    ].join("\n\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// OPENAI IMAGE CALL
// ─────────────────────────────────────────────────────────────────────────────

async function callOpenAI(body: Record<string, unknown>): Promise<Buffer> {
    const res = await fetch(`${OPENAI_BASE}/images/generations`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${OPENAI_API_KEY}` },
        body: JSON.stringify(body),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok || data?.error) throw new Error(data?.error?.message || `Image generation failed (${res.status})`);
    const item = data?.data?.[0];
    if (!item) throw new Error("Image generation returned no data");
    if (item.b64_json) return Buffer.from(item.b64_json, "base64");
    if (item.url) {
        const r = await fetch(item.url);
        if (!r.ok) throw new Error(`Failed to fetch generated image (${r.status})`);
        return Buffer.from(await r.arrayBuffer());
    }
    throw new Error("Image generation returned neither b64_json nor url");
}

// ─────────────────────────────────────────────────────────────────────────────
// LOGO LOOKUP
// ─────────────────────────────────────────────────────────────────────────────

async function loadLogo(): Promise<string | null> {
    const candidates = [
        process.env.BRAND_LOGO_PATH,
        path.resolve(__dirname, "../assets/logo.png"),
        path.resolve(__dirname, "../../src/assets/logo.png"),
        path.resolve(__dirname, "../../../src/assets/logo.png"),
        path.resolve(process.cwd(), "src/assets/logo.png"),
        path.resolve(process.cwd(), "server/src/assets/logo.png"),
        path.resolve(process.cwd(), "assets/logo.png"),
    ].filter((p): p is string => Boolean(p));

    for (const p of candidates) {
        try { await fs.access(p); return p; } catch { /* next */ }
    }
    console.warn("[AI-IMAGE] logo.png not found. Set BRAND_LOGO_PATH or place it at src/assets/logo.png.");
    return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// FOOTER + LOGO COMPOSITE
// ─────────────────────────────────────────────────────────────────────────────

async function footerLayers(W: number, H: number): Promise<SharpOverlay[]> {
    const layers: SharpOverlay[] = [];
    const barH = Math.max(14, Math.round(H * 0.014));
    const footerH = Math.max(120, Math.round(H * FOOTER_FRACTION));
    const footerTop = H - footerH;

    const footerSvg = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${footerH}">
           <rect x="0" y="0" width="${W}" height="${footerH}" fill="${BRAND.colors.cream}"/>
           <line x1="0" y1="0.5" x2="${W}" y2="0.5" stroke="${BRAND.colors.gold}" stroke-width="1" stroke-opacity="0.7"/>
         </svg>`,
    );
    layers.push({ input: footerSvg, top: footerTop, left: 0 });

    const logoPath = await loadLogo();
    if (logoPath) {
        const logoSize = Math.round((footerH - barH) * 0.78);
        const logoBuf = await sharp(logoPath)
            .resize(logoSize, logoSize, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
            .toBuffer();
        layers.push({
            input: logoBuf,
            top: footerTop + Math.round((footerH - barH - logoSize) / 2),
            left: Math.round((W - logoSize) / 2),
        });
    }

    const third = Math.round(W / 3);
    const barSvg = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${barH}">
           <rect x="0"             y="0" width="${third}" height="${barH}" fill="${BRAND.colors.red}"/>
           <rect x="${third}"      y="0" width="${third}" height="${barH}" fill="${BRAND.colors.green}"/>
           <rect x="${third * 2}"  y="0" width="${W - third * 2}" height="${barH}" fill="${BRAND.colors.gold}"/>
         </svg>`,
    );
    layers.push({ input: barSvg, top: H - barH, left: 0 });

    return layers;
}

async function photoWatermarkLayers(W: number, H: number): Promise<SharpOverlay[]> {
    const logoPath = await loadLogo();
    if (!logoPath) return [];
    const short = Math.min(W, H);
    const logoSize = Math.round(short * 0.12);
    const pad = Math.round(short * 0.04);
    const platePad = Math.round(logoSize * 0.18);
    const plateSize = logoSize + platePad * 2;
    const plateSvg = Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${plateSize}" height="${plateSize}">
           <rect x="0" y="0" width="${plateSize}" height="${plateSize}" rx="${Math.round(plateSize * 0.22)}" ry="${Math.round(plateSize * 0.22)}" fill="${BRAND.colors.cream}" fill-opacity="0.65"/>
         </svg>`,
    );
    const logoBuf = await sharp(logoPath)
        .resize(logoSize, logoSize, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .toBuffer();
    return [
        { input: plateSvg, top: H - logoSize - pad - platePad, left: W - logoSize - pad - platePad },
        { input: logoBuf, top: H - logoSize - pad, left: W - logoSize - pad },
    ];
}

// ─────────────────────────────────────────────────────────────────────────────
// PUBLIC ENTRY POINT
// ─────────────────────────────────────────────────────────────────────────────

export async function generateImageAndStore(opts: ImageGenOptions): Promise<string> {
    if (!OPENAI_API_KEY) throw new Error("Image generation not configured (OPENAI_API_KEY missing)");

    const kind: ImageKind = opts.kind ?? "flyer";
    const aspect: AspectRatio = opts.aspectRatio ?? (kind === "flyer" ? "portrait" : "square");
    const size = opts.size ?? sizeFor(aspect);
    const quality = opts.quality ?? (kind === "flyer" ? "high" : "medium");
    const addLogo = opts.addLogo !== false;
    const seed = resolveSeed(opts);

    let prompt: string;
    if (kind === "flyer") {
        const purpose: FlyerPurpose = opts.purpose ?? "general";
        // ✅ Pass caption + seed so copy is fresh and caption-aware every call
        const structured = await structureContent(opts.prompt, purpose, opts.caption, seed);
        prompt = buildAIFlyerPrompt(opts, structured, purpose, aspect, seed);
    } else {
        const framing = pickFraming(seed, opts.style);
        prompt = buildPhotoPrompt(opts, aspect, framing, seed);
    }

    let bytes: Buffer = await callOpenAI({ model: IMAGE_MODEL, prompt, n: 1, size, quality });

    const meta = await sharp(bytes).metadata();
    const W = meta.width || 1024;
    const H = meta.height || 1024;

    const layers: SharpOverlay[] = [];
    if (addLogo) {
        if (kind === "flyer") {
            layers.push(...(await footerLayers(W, H)));
        } else {
            layers.push(...(await photoWatermarkLayers(W, H)));
        }
    }

    if (layers.length > 0) {
        bytes = await sharp(bytes).composite(layers).png().toBuffer();
    }

    const key = `ai-gen/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.png`;
    const { error: upErr } = await supabaseAdmin.storage.from(BUCKET).upload(key, bytes, {
        contentType: "image/png",
        upsert: false,
        cacheControl: "31536000",
    });
    if (upErr) throw upErr;

    const { data: pub } = await supabaseAdmin.storage.from(BUCKET).getPublicUrl(key);
    return pub.publicUrl;
}