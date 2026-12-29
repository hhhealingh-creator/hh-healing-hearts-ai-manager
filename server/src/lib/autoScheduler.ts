
import { supabaseAdmin } from "./supabase.js";

import {
    aiEnabled,
    draftPost,
    selectBestPhotoForContent,
} from "./ai.js";

import type { PhotoCandidate } from "./ai.js";

import {
    getUpcomingPostSlots,
    getPostSlotsForMonth,
} from "./contentCalendar.js";

import type { PlannedSlot } from "./contentCalendar.js";

// ============================================================================
// SCHEDULER STATE
// ============================================================================

let timer: NodeJS.Timeout | null = null;
let isTickRunning = false;

let lastRunAt: string | null = null;
let lastError: string | null = null;

let lastResult: {
    planned: number;
    published: number;
    errors: string[];
} | null = null;

// ============================================================================
// CONFIGURATION
// ============================================================================

const RAW_PHOTO_BUCKET =
    process.env.RAW_PHOTO_BUCKET || "raw-photos";

const PHOTO_SETTINGS_SELECT = [
    "photo_publishing_mode",
    "photo_auto_publish_enabled",
    "photo_auto_publish_platforms",
    "photo_max_per_day",
    "auto_publish",
    "emergency_stop",
].join(",");

const SCHEDULER_INTERVAL_MS = 60 * 60 * 1000;
const MAX_RECENT_PHOTOS = 100;

const DUPLICATE_INDEX_NAME =
    "posts_unique_raw_photo_calendar_slot";

const DEFAULT_PLATFORMS: Platform[] = [
    "facebook",
    "instagram",
];

// ============================================================================
// TYPES
// ============================================================================

type CoreValue = string;

type Platform = "facebook" | "instagram";

interface PhotoPublishingSettings {
    photo_publishing_mode: string | null;
    photo_auto_publish_enabled: boolean | null;
    photo_auto_publish_platforms: string[] | null;
    photo_max_per_day: number | null;
    auto_publish: boolean | null;
    emergency_stop: boolean | null;
}

interface RawPhotoRecord {
    id: string;
    storage_key: string;
    public_url?: string | null;
    core_value: string | null;

    ai_caption: string | null;
    ai_alt_text: string | null;
    ai_description: string | null;

    ai_sensitive_flags: string[] | null;
    ai_requires_human_review: boolean | null;

    consent_confirmed: boolean | null;
    privacy_reviewed: boolean | null;
    approved_for_auto: boolean | null;

    status?: string | null;
}

interface PublishingResult {
    id: string;
    ok: boolean;
    error?: string;
}

export interface MonthlyPlanResult {
    year: number;
    monthIndex: number;
    slotsFound: number;
    planned: number;
    skipped: number;
    failed: number;
    needsReview: number;
    errors: string[];
    reasons: string[];
}

// ============================================================================
// DUPLICATE SLOT ERROR
// ============================================================================

class DuplicateCalendarSlotError extends Error {
    constructor(scheduledFor: string) {
        super(
            `A scheduler post already exists for ${scheduledFor}.`
        );

        this.name = "DuplicateCalendarSlotError";
    }
}

/**
 * Only treats a database error as a duplicate calendar slot when it
 * specifically refers to our scheduler unique index.
 *
 * Other database errors must still be reported as failures.
 */
function isDuplicateCalendarSlotError(
    error: unknown
): boolean {
    const dbError = error as {
        code?: string;
        message?: string;
        details?: string;
        hint?: string;
    };

    if (dbError?.code !== "23505") {
        return false;
    }

    const errorText = [
        dbError.message,
        dbError.details,
        dbError.hint,
    ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

    return (
        errorText.includes(
            DUPLICATE_INDEX_NAME.toLowerCase()
        ) ||
        (
            errorText.includes("scheduled_for") &&
            errorText.includes("raw_photo")
        )
    );
}

// ============================================================================
// SCHEDULER STATUS
// ============================================================================

export function getSchedulerStatus() {
    return {
        running: Boolean(timer),
        isTickRunning,
        lastRunAt,
        lastError,
        lastResult,
    };
}

// ============================================================================
// PROGRAM AREA → RAW PHOTO CORE VALUE
// ============================================================================

interface CoreValueDatabaseRecord {
    key: string;
    title: string;
}

interface CoreValueLookupCache {
    expiresAt: number;
    values: Map<string, CoreValue>;
}

const CORE_VALUE_CACHE_TTL_MS = 5 * 60 * 1000;

let coreValueLookupCache: CoreValueLookupCache | null = null;

function normalizeProgramArea(value: unknown): string {
    return String(value ?? "")
        .trim()
        .toLowerCase()
        .replace(/[_-]+/g, " ")
        .replace(/\s+/g, " ");
}

async function getCoreValueLookup(): Promise<Map<string, CoreValue>> {
    if (
        coreValueLookupCache &&
        coreValueLookupCache.expiresAt > Date.now()
    ) {
        return coreValueLookupCache.values;
    }

    const { data, error } = await supabaseAdmin
        .from("core_values")
        .select("key, title")
        .eq("is_active", true);

    if (error) {
        throw new Error(
            `Unable to retrieve active program areas from Supabase: ${error.message}`
        );
    }

    const values = new Map<string, CoreValue>();

    for (const row of (data ?? []) as CoreValueDatabaseRecord[]) {
        const key = String(row.key ?? "").trim();
        const title = String(row.title ?? "").trim();

        if (!key) {
            continue;
        }

        if (title) {
            values.set(normalizeProgramArea(title), key);
        }

        values.set(normalizeProgramArea(key), key);
    }

    coreValueLookupCache = {
        values,
        expiresAt: Date.now() + CORE_VALUE_CACHE_TTL_MS,
    };

    return values;
}

async function coreValueForArea(
    programArea: string
): Promise<CoreValue> {
    const normalizedArea = normalizeProgramArea(programArea);

    if (!normalizedArea) {
        throw new Error(
            "Cannot resolve the raw-photo core value because the calendar program area is missing."
        );
    }

    const lookup = await getCoreValueLookup();
    const coreValue = lookup.get(normalizedArea);

    if (!coreValue) {
        throw new Error(
            `No active core_values database record matches program area: ${String(programArea).trim()}. Check the title/key fields and is_active setting.`
        );
    }

    return coreValue;
}

// ============================================================================
// RECENTLY USED RAW PHOTO IDS
// ============================================================================

async function getRecentlyUsedPhotoIds(): Promise<string[]> {
    const { data, error } = await supabaseAdmin
        .from("posts")
        .select("external_ids")
        .contains("external_ids", {
            source: "raw_photo",
        })
        .order("created_at", {
            ascending: false,
        })
        .limit(MAX_RECENT_PHOTOS);

    if (error) {
        console.error(
            "[HH SCHEDULER] Could not load photo history:",
            error.message
        );

        return [];
    }

    return (data ?? [])
        .map((post: any) => post.external_ids?.photo_id)
        .filter(
            (id: unknown): id is string =>
                typeof id === "string" && id.length > 0
        );
}

// ============================================================================
// LOAD ORIGINAL PHOTOGRAPHS
// ============================================================================

async function getRawPhotoCandidates(
    coreValue: CoreValue
): Promise<PhotoCandidate[]> {
    const { data, error } = await supabaseAdmin
        .from("photo_library")
        .select(`
            id,
            core_value,
            storage_key,
            public_url,
            ai_caption,
            ai_alt_text,
            ai_description,
            ai_sensitive_flags,
            ai_requires_human_review,
            consent_confirmed,
            privacy_reviewed,
            approved_for_auto,
            status
        `)
        .eq("core_value", coreValue)
        .eq("consent_confirmed", true)
        .order("created_at", {
            ascending: false,
        })
        .limit(500);

    if (error) {
        throw new Error(
            `Unable to load ${coreValue} photos: ${error.message}`
        );
    }

    const validPhotos = (data ?? []).filter((photo: any) => {
        if (!photo.id || !photo.storage_key) {
            return false;
        }

        if (
            ["rejected", "archived", "deleted"].includes(
                String(photo.status || "").toLowerCase()
            )
        ) {
            return false;
        }

        const { data: urlData } = supabaseAdmin.storage
            .from(RAW_PHOTO_BUCKET)
            .getPublicUrl(photo.storage_key);

        return Boolean(urlData?.publicUrl);
    });

    return validPhotos.map(
        (photo: any): PhotoCandidate => ({
            id: photo.id,
            core_value: photo.core_value,
            ai_caption: photo.ai_caption,
            ai_alt_text: photo.ai_alt_text,
            ai_description: photo.ai_description,
            ai_sensitive_flags: photo.ai_sensitive_flags,
        })
    );
}

// ============================================================================
// AUTOMATIC PHOTO APPROVAL CHECK
// ============================================================================

function isApprovedForAutomaticPublishing(
    photo: RawPhotoRecord
): boolean {
    const flags = Array.isArray(photo.ai_sensitive_flags)
        ? photo.ai_sensitive_flags
        : [];

    return (
        photo.consent_confirmed === true &&
        photo.privacy_reviewed === true &&
        photo.approved_for_auto === true &&
        photo.ai_requires_human_review !== true &&
        flags.length === 0
    );
}

// ============================================================================
// NORMALIZE HASHTAGS
// ============================================================================

function normalizeHashtags(
    hashtags: string[] = []
): string[] {
    return [
        ...new Set(
            hashtags
                .map((tag) => String(tag || "").trim())
                .filter(Boolean)
                .map((tag) => {
                    const cleaned = tag.replace(/^#+/, "");
                    return cleaned ? `#${cleaned}` : "";
                })
                .filter(Boolean)
        ),
    ];
}

// ============================================================================
// WEEKLY CONTENT ANGLES
// ============================================================================

interface ContentAngle {
    name: string;
    instructions: string;
}

function getContentAngle(date: Date): ContentAngle {
    const weekday = date.getUTCDay();

    switch (weekday) {
        case 1:
            return {
                name: "Monday – Awareness and Education",
                instructions: [
                    "Focus on explaining an important issue related to the program area.",
                    "Help readers understand why the topic matters.",
                    "Use clear, accessible and educational language.",
                    "Encourage learning and awareness.",
                ].join(" "),
            };

        case 3:
            return {
                name: "Wednesday – Practical Guidance and Inclusion",
                instructions: [
                    "Focus on practical information, helpful guidance or inclusive community action.",
                    "Explain a positive step families, caregivers or supporters can consider.",
                    "Keep suggestions realistic and respectful.",
                    "Do not imply HH has delivered services or activities unless supplied information confirms this.",
                ].join(" "),
            };

        case 5:
            return {
                name: "Friday – Community Reflection and Engagement",
                instructions: [
                    "Focus on community responsibility, encouragement and reflection.",
                    "Invite readers to share awareness, support inclusion or take a positive action.",
                    "Use an engaging but non-pressuring call to action.",
                    "Avoid repeating the same opening or structure used in other weekly posts.",
                ].join(" "),
            };

        default:
            return {
                name: "Community Information",
                instructions:
                    "Create an informative, compassionate post relevant to the program area and monthly theme.",
            };
    }
}

// ============================================================================
// GENERATE SOCIAL MEDIA CONTENT
// ============================================================================

async function generatePostContent(
    programArea: string,
    theme: string,
    hashtags: string[],
    scheduledDate: Date,
    event?: string
): Promise<string> {
    const cleanProgramArea =
        String(programArea || "Community Outreach").trim();

    const cleanTheme =
        String(theme || "Supporting vulnerable families").trim();

    const cleanEvent =
        String(event || "").trim();

    const hashtagList = normalizeHashtags(hashtags);

    const angle = getContentAngle(scheduledDate);

    const dateLabel = new Intl.DateTimeFormat("en-GH", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        timeZone: "Africa/Accra",
    }).format(scheduledDate);

    const calendarContext = [
        "Organization: HH Healing Hearts Inc.",
        "Tagline: Touching Hearts. Transforming Lives. Restoring Hope.",
        `Scheduled publishing date: ${dateLabel}`,
        `Content angle: ${angle.name}`,
        `Program area: ${cleanProgramArea}`,
        `Monthly theme: ${cleanTheme}`,
        cleanEvent ? `Event or observance: ${cleanEvent}` : "",
        "",
        "Content direction:",
        angle.instructions,
        "",
        "Audience: families, caregivers, community members and supporters.",
        "Tone: warm, respectful, hopeful, compassionate and community-focused.",
        "Write an accurate nonprofit social media post.",
        "Create a distinct post, not a generic copy of another weekday's post.",
        "Vary the opening sentence, paragraph structure and call to action.",
        "Do not invent beneficiaries, activities, statistics, dates, partnerships or outcomes.",
        "Do not make unsupported medical claims.",
        "Protect the privacy and dignity of vulnerable people.",
        "Include a natural call to action when appropriate.",
        "Do not claim that HH Healing Hearts has conducted an activity unless the information is supplied.",
        "Do not invent an event or observance when none is provided.",
        "Do not include fabricated testimonials or personal stories.",
    ]
        .filter(Boolean)
        .join("\n");

    let generatedContent = "";

    if (aiEnabled()) {
        generatedContent = await draftPost(
            calendarContext,
            "Professional, compassionate nonprofit communications. Create clear, engaging and accurate Facebook and Instagram content. Follow the specific weekday content angle. Avoid repetitive openings and generic repeated wording."
        );
    }

    if (!generatedContent || !generatedContent.trim()) {
        const weekday = scheduledDate.getUTCDay();

        let fallbackContent: string[];

        if (weekday === 1) {
            fallbackContent = [
                "Every family deserves access to information, care and opportunities to thrive.",
                "",
                `This week, we are highlighting ${cleanProgramArea}.`,
                `${cleanTheme}.`,
                "",
                "Understanding important community issues is a step towards building a more caring and inclusive society.",
                "",
                "Let us continue learning, sharing awareness and supporting one another.",
            ];
        } else if (weekday === 3) {
            fallbackContent = [
                "Small, thoughtful actions can help create more inclusive and supportive communities.",
                "",
                `Our focus is ${cleanProgramArea}: ${cleanTheme}.`,
                "",
                "Families, caregivers and community members all have a role to play in promoting dignity, care and opportunity.",
                "",
                "Let us encourage practical support and make inclusion part of everyday life.",
            ];
        } else if (weekday === 5) {
            fallbackContent = [
                "A stronger community begins when we look out for one another.",
                "",
                `This Friday, we reflect on ${cleanProgramArea}.`,
                `${cleanTheme}.`,
                "",
                "What is one positive action we can take to support families and build hope?",
                "",
                "Together, we can touch hearts, transform lives and restore hope.",
            ];
        } else {
            fallbackContent = [
                "At HH Healing Hearts Inc., we believe every family deserves care, dignity and hope.",
                "",
                `Our focus is ${cleanProgramArea}: ${cleanTheme}.`,
                "",
                "Together, we can touch hearts, transform lives and restore hope.",
            ];
        }

        if (cleanEvent) {
            fallbackContent.push(
                "",
                `As we recognise ${cleanEvent}, we encourage our community to learn, support and take positive action.`
            );
        }

        generatedContent = fallbackContent.join("\n");
    }

    const contentParts = [
        generatedContent.trim(),
        hashtagList.length ? hashtagList.join(" ") : "",
    ].filter(Boolean);

    return contentParts.join("\n\n");
}

// ============================================================================
// SETTINGS
// ============================================================================

async function loadPublishingSettings(): Promise<PhotoPublishingSettings> {
    const { data, error } = await supabaseAdmin
        .from("settings")
        .select(PHOTO_SETTINGS_SELECT)
        .eq("id", 1)
        .single();

    if (error || !data) {
        throw new Error(
            error?.message ||
            "Unable to load photo publishing settings."
        );
    }

    return data as unknown as PhotoPublishingSettings;
}

// ============================================================================
// AUTOMATIC PHOTO PUBLISHING
// ============================================================================

function isAutomaticPhotoPublishingEnabled(
    settings: PhotoPublishingSettings
): boolean {
    return (
        settings.photo_publishing_mode === "automatic" &&
        settings.photo_auto_publish_enabled === true &&
        settings.auto_publish === true &&
        settings.emergency_stop !== true
    );
}

// ============================================================================
// ALLOWED PLATFORMS
// ============================================================================

function getAllowedPlatforms(
    settings: PhotoPublishingSettings
): Platform[] {
    const configured =
        settings.photo_auto_publish_platforms ?? DEFAULT_PLATFORMS;

    return configured.filter(
        (platform): platform is Platform =>
            platform === "facebook" ||
            platform === "instagram"
    );
}

// ============================================================================
// DAILY PUBLISHING LIMIT
// ============================================================================

function getMaxPhotosPerDay(
    settings: PhotoPublishingSettings
): number {
    const configured = Number(settings.photo_max_per_day ?? 2);

    if (!Number.isFinite(configured)) {
        return 2;
    }

    return Math.max(1, Math.min(20, configured));
}

// ============================================================================
// GHANA DAY BOUNDARIES
// Africa/Accra is UTC+0.
// ============================================================================

function getAccraDayBounds(date: Date): {
    start: Date;
    end: Date;
} {
    const start = new Date(date);
    start.setUTCHours(0, 0, 0, 0);

    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 1);

    return { start, end };
}

// ============================================================================
// COUNT RAW PHOTO POSTS FOR A DAY
// ============================================================================

async function countRawPhotoPostsForDay(
    date: Date
): Promise<number> {
    const { start, end } = getAccraDayBounds(date);

    const { count, error } = await supabaseAdmin
        .from("posts")
        .select("id", {
            count: "exact",
            head: true,
        })
        .contains("external_ids", {
            source: "raw_photo",
        })
        .in("status", [
            "scheduled",
            "publishing",
            "published",
        ])
        .gte("scheduled_for", start.toISOString())
        .lt("scheduled_for", end.toISOString());

    if (error) {
        throw new Error(
            `Unable to check daily raw-photo limit: ${error.message}`
        );
    }

    return count ?? 0;
}

// ============================================================================
// CHECK EXISTING CALENDAR SLOT
// ============================================================================

async function calendarSlotAlreadyExists(
    scheduledFor: string
): Promise<boolean> {
    const { data, error } = await supabaseAdmin
        .from("posts")
        .select("id")
        .eq("scheduled_for", scheduledFor)
        .limit(1)
        .maybeSingle();

    if (error) {
        throw new Error(
            `Unable to check existing calendar slot: ${error.message}`
        );
    }

    return Boolean(data);
}

// ============================================================================
// SELECT A SUITABLE ORIGINAL RAW PHOTO
// ============================================================================

async function selectRawPhotoForSlot(
    coreValue: CoreValue,
    programArea: string,
    theme: string,
    event: string,
    content: string,
    recentlyUsedPhotoIds: string[]
): Promise<{
    candidate: PhotoCandidate;
    reason: string;
    confidence: string;
    alternativeIds: string[];
}> {
    const candidates = await getRawPhotoCandidates(coreValue);

    if (!candidates.length) {
        throw new Error(
            `No consent-confirmed original photographs are available for ${programArea} (${coreValue}).`
        );
    }

    const recentIds = new Set(recentlyUsedPhotoIds);

    const unusedCandidates = candidates.filter(
        (photo) => !recentIds.has(photo.id)
    );

    const selectionPool =
        unusedCandidates.length > 0
            ? unusedCandidates
            : candidates;

    const selectionPrompt = [
        `Program area: ${programArea}`,
        `Theme: ${theme}`,
        event ? `Event: ${event}` : "",
        `Post content: ${content}`,
        "",
        "Select an original photograph that genuinely matches this topic.",
        "Prioritise relevant photo descriptions, captions and alt text.",
        "Do not select a photograph based only on visual appearance if its metadata indicates a different subject.",
    ]
        .filter(Boolean)
        .join("\n");

    const selection = await selectBestPhotoForContent(
        selectionPrompt,
        selectionPool,
        {
            recentlyUsedPhotoIds:
                unusedCandidates.length > 0
                    ? recentlyUsedPhotoIds
                    : [],
        }
    );

    const candidate = selectionPool.find(
        (photo) => photo.id === selection.photoId
    );

    if (!candidate) {
        throw new Error(
            `AI photo selection returned an unavailable photo ID: ${selection.photoId}`
        );
    }

    return {
        candidate,
        reason: selection.reason,
        confidence: selection.confidence,
        alternativeIds: selection.alternativeIds,
    };
}

// ============================================================================
// LOAD AND VERIFY SELECTED RAW PHOTO
// ============================================================================

async function loadSelectedRawPhoto(
    photoId: string
): Promise<{
    photo: RawPhotoRecord;
    mediaUrl: string;
}> {
    const { data, error } = await supabaseAdmin
        .from("photo_library")
        .select(`
            id,
            storage_key,
            public_url,
            core_value,
            ai_caption,
            ai_alt_text,
            ai_description,
            ai_sensitive_flags,
            ai_requires_human_review,
            consent_confirmed,
            privacy_reviewed,
            approved_for_auto,
            status
        `)
        .eq("id", photoId)
        .single();

    if (error || !data) {
        throw new Error(
            `Unable to retrieve selected raw photo ${photoId}: ${error?.message || "Photo not found."}`
        );
    }

    const photo = data as unknown as RawPhotoRecord;

    if (!photo.storage_key) {
        throw new Error(
            `Raw photo ${photoId} has no Storage key.`
        );
    }

    if (photo.consent_confirmed !== true) {
        throw new Error(
            `Raw photo ${photoId} does not have confirmed consent.`
        );
    }

    if (
        ["rejected", "archived", "deleted"].includes(
            String(photo.status || "").toLowerCase()
        )
    ) {
        throw new Error(
            `Raw photo ${photoId} is not available for publishing.`
        );
    }

    const { data: urlData } = supabaseAdmin.storage
        .from(RAW_PHOTO_BUCKET)
        .getPublicUrl(photo.storage_key);

    const mediaUrl = urlData?.publicUrl;

    if (!mediaUrl) {
        throw new Error(
            `Unable to generate a Storage URL for raw photo ${photoId}.`
        );
    }

    return {
        photo,
        mediaUrl,
    };
}

// ============================================================================
// CREATE A POST FOR A CALENDAR SLOT
// ============================================================================

async function createCalendarPost(
    slot: PlannedSlot,
    settings: PhotoPublishingSettings,
    recentlyUsedPhotoIds: string[]
): Promise<{
    postId: string;
    status: "scheduled" | "needs_review";
    photoId: string;
    warning?: string;
}> {
    const scheduledFor = slot.scheduledAt;

    const scheduledDate = new Date(scheduledFor);

    if (Number.isNaN(scheduledDate.getTime())) {
        throw new Error(
            `Invalid calendar slot date: ${scheduledFor}`
        );
    }

    const programArea = String(
        slot.programArea || "Community Outreach"
    ).trim();

    const theme = String(
        slot.theme || "Supporting vulnerable families"
    ).trim();

    const event = String(slot.event || "").trim();

    const hashtags = Array.isArray(slot.hashtags)
        ? slot.hashtags
        : [];

    const coreValue = await coreValueForArea(programArea);

    const content = await generatePostContent(
        programArea,
        theme,
        hashtags,
        scheduledDate,
        event
    );

    if (!content.trim()) {
        throw new Error("Generated content was empty.");
    }

    const selection = await selectRawPhotoForSlot(
        coreValue,
        programArea,
        theme,
        event,
        content,
        recentlyUsedPhotoIds
    );

    const { photo, mediaUrl } = await loadSelectedRawPhoto(
        selection.candidate.id
    );

    const safeForAutomatic =
        isApprovedForAutomaticPublishing(photo);

    const automaticMode =
        isAutomaticPhotoPublishingEnabled(settings);

    const allowedPlatforms =
        getAllowedPlatforms(settings);

    const maxPerDay =
        getMaxPhotosPerDay(settings);

    let platforms: Platform[] = [...DEFAULT_PLATFORMS];

    let status: "scheduled" | "needs_review" = "needs_review";

    if (
        automaticMode &&
        safeForAutomatic &&
        allowedPlatforms.length > 0
    ) {
        platforms = allowedPlatforms;
        status = "scheduled";
    }

    if (status === "scheduled") {
        const dailyCount = await countRawPhotoPostsForDay(
            scheduledDate
        );

        if (dailyCount >= maxPerDay) {
            status = "needs_review";
        }
    }

    const { data: post, error: postError } =
        await supabaseAdmin
            .from("posts")
            .insert({
                content,
                platforms,
                media_url: mediaUrl,
                status,
                scheduled_for: scheduledFor,
                published_at: null,

                external_ids: {
                    source: "raw_photo",
                    photo_id: photo.id,
                    original_storage_key: photo.storage_key,
                    core_value: coreValue,
                    program_area: programArea,
                    theme,
                    event: event || null,
                    hashtags,
                    selection_reason: selection.reason,
                    selection_confidence: selection.confidence,
                    alternative_photo_ids: selection.alternativeIds,
                    auto_queued: status === "scheduled",
                },

                publish_error: null,
            })
            .select("*")
            .single();

    if (postError || !post) {
        if (postError && isDuplicateCalendarSlotError(postError)) {
            throw new DuplicateCalendarSlotError(scheduledFor);
        }

        throw new Error(
            `Post creation failed: ${postError?.message || "Unknown database error."}`
        );
    }

    const { error: photoUpdateError } = await supabaseAdmin
        .from("photo_library")
        .update({
            status:
                status === "scheduled"
                    ? "scheduled"
                    : "needs_review",
            updated_at: new Date().toISOString(),
        })
        .eq("id", photo.id);

    recentlyUsedPhotoIds.unshift(photo.id);

    console.log(
        "[HH SCHEDULER] Calendar post planned",
        {
            postId: post.id,
            photoId: photo.id,
            coreValue,
            programArea,
            theme,
            event,
            scheduledFor,
            status,
            confidence: selection.confidence,
            reason: selection.reason,
        }
    );

    return {
        postId: post.id,
        status,
        photoId: photo.id,
        warning: photoUpdateError?.message
            ? `Post ${post.id} was created, but the photo status could not be updated: ${photoUpdateError.message}`
            : undefined,
    };
}

// ============================================================================
// PLAN UPCOMING POSTS
// ============================================================================

export async function planUpcomingPosts(
    daysAhead = 7
): Promise<{
    planned: number;
    errors: string[];
}> {
    const errors: string[] = [];
    let planned = 0;

    const [
        slots,
        settings,
        recentlyUsedPhotoIds,
    ] = await Promise.all([
        getUpcomingPostSlots(daysAhead),
        loadPublishingSettings(),
        getRecentlyUsedPhotoIds(),
    ]);

    if (!Array.isArray(slots)) {
        throw new Error(
            "The content calendar did not return a valid list of publishing slots."
        );
    }

    for (const slot of slots) {
        const scheduledFor = slot.scheduledAt;

        try {
            const exists = await calendarSlotAlreadyExists(
                scheduledFor
            );

            if (exists) {
                continue;
            }

            const result = await createCalendarPost(
                slot,
                settings,
                recentlyUsedPhotoIds
            );

            planned++;

            if (result.warning) {
                errors.push(result.warning);
            }
        } catch (error: any) {
            if (error instanceof DuplicateCalendarSlotError) {
                console.log(
                    "[HH SCHEDULER] Another scheduler instance already created this slot:",
                    scheduledFor
                );

                continue;
            }

            const message =
                error?.message || "Unknown scheduling error.";

            console.error(
                "[HH SCHEDULER] Calendar slot planning failed",
                {
                    scheduledFor,
                    message,
                }
            );

            errors.push(
                `Planning failed for ${scheduledFor}: ${message}`
            );
        }
    }

    return {
        planned,
        errors,
    };
}

// ============================================================================
// PLAN A SELECTED CALENDAR MONTH
// ============================================================================

export async function planCalendarMonth(
    year: number,
    monthIndex: number
): Promise<MonthlyPlanResult> {
    if (
        !Number.isInteger(year) ||
        year < 2000 ||
        year > 2200
    ) {
        throw new Error("Invalid calendar year.");
    }

    if (
        !Number.isInteger(monthIndex) ||
        monthIndex < 0 ||
        monthIndex > 11
    ) {
        throw new Error(
            "Invalid month. Month index must be between 0 and 11."
        );
    }

    const slots = await getPostSlotsForMonth(
        year,
        monthIndex
    );

    if (!Array.isArray(slots)) {
        throw new Error(
            "The content calendar did not return a valid list of monthly slots."
        );
    }

    const result: MonthlyPlanResult = {
        year,
        monthIndex,
        slotsFound: slots.length,
        planned: 0,
        skipped: 0,
        failed: 0,
        needsReview: 0,
        errors: [],
        reasons: [],
    };

    if (slots.length === 0) {
        result.reasons.push(
            "No posting slots were found. Check the selected month's posting days and posting time in Calendar Settings."
        );

        return result;
    }

    const [
        settings,
        recentlyUsedPhotoIds,
    ] = await Promise.all([
        loadPublishingSettings(),
        getRecentlyUsedPhotoIds(),
    ]);

    const now = Date.now();

    for (const slot of slots) {
        const scheduledFor = slot.scheduledAt;
        const scheduledDate = new Date(scheduledFor);

        if (Number.isNaN(scheduledDate.getTime())) {
            result.failed++;

            const failure =
                `Failed ${scheduledFor}: invalid scheduled date.`;

            result.errors.push(failure);
            result.reasons.push(failure);

            continue;
        }

        if (scheduledDate.getTime() <= now) {
            result.skipped++;

            result.reasons.push(
                `Skipped ${scheduledFor}: this posting date and time has already passed.`
            );

            continue;
        }

        try {
            const exists = await calendarSlotAlreadyExists(
                scheduledFor
            );

            if (exists) {
                result.skipped++;

                result.reasons.push(
                    `Skipped ${scheduledFor}: a post already exists for this calendar slot.`
                );

                continue;
            }

            const created = await createCalendarPost(
                slot,
                settings,
                recentlyUsedPhotoIds
            );

            result.planned++;

            if (created.status === "needs_review") {
                result.needsReview++;

                result.reasons.push(
                    `Planned ${scheduledFor}: post ${created.postId} was added to the human-review queue.`
                );
            } else {
                result.reasons.push(
                    `Planned ${scheduledFor}: post ${created.postId} was added to the scheduled queue.`
                );
            }

            if (created.warning) {
                result.reasons.push(
                    `Warning for ${scheduledFor}: ${created.warning}`
                );
            }
        } catch (error: any) {
            if (error instanceof DuplicateCalendarSlotError) {
                result.skipped++;

                result.reasons.push(
                    `Skipped ${scheduledFor}: another scheduler instance created this calendar slot first.`
                );

                continue;
            }

            const message =
                error?.message || "Unknown planning error.";

            result.failed++;

            const failure =
                `Failed ${scheduledFor}: ${message}`;

            result.errors.push(failure);
            result.reasons.push(failure);

            console.error(
                "[HH SCHEDULER] Monthly calendar slot failed",
                {
                    year,
                    monthIndex,
                    scheduledFor,
                    message,
                }
            );
        }
    }

    console.log(
        "[HH SCHEDULER] Monthly plan completed",
        {
            year,
            monthIndex,
            slotsFound: result.slotsFound,
            planned: result.planned,
            skipped: result.skipped,
            failed: result.failed,
            needsReview: result.needsReview,
        }
    );

    return result;
}

// ============================================================================
// PUBLISH DUE POSTS
// ============================================================================

export async function publishDuePosts(): Promise<{
    processed: number;
    results: PublishingResult[];
}> {
    const settings = await loadPublishingSettings();

    if (settings.emergency_stop === true) {
        throw new Error(
            "Emergency stop is ON. Publishing disabled."
        );
    }

    if (settings.auto_publish !== true) {
        throw new Error(
            "Auto-publish is OFF in Settings."
        );
    }

    const { data: agent, error: agentError } =
        await supabaseAdmin
            .from("agents")
            .select("*")
            .eq("id", "publishing")
            .single();

    if (agentError || !agent?.enabled) {
        throw new Error(
            agentError?.message ||
            "Publishing agent disabled."
        );
    }

    const { data: due, error: dueError } =
        await supabaseAdmin
            .from("posts")
            .select("*")
            .eq("status", "scheduled")
            .lte(
                "scheduled_for",
                new Date().toISOString()
            )
            .order("scheduled_for", {
                ascending: true,
            });

    if (dueError) {
        throw new Error(dueError.message);
    }

    const results: PublishingResult[] = [];

    const {
        publishToFacebook,
        publishToInstagram,
    } = await import("./meta.js");

    for (const post of due ?? []) {
        const currentSettings =
            await loadPublishingSettings();

        if (currentSettings.emergency_stop === true) {
            console.warn(
                "[HH SCHEDULER] Emergency stop activated during publishing."
            );

            break;
        }

        const source = post.external_ids?.source;

        if (
            source === "raw_photo" &&
            post.external_ids?.auto_queued === true
        ) {
            const photoId = post.external_ids?.photo_id;

            if (!photoId) {
                const message = "Raw photo ID is missing.";

                await supabaseAdmin
                    .from("posts")
                    .update({
                        status: "failed",
                        publish_error: message,
                    })
                    .eq("id", post.id)
                    .eq("status", "scheduled");

                results.push({
                    id: post.id,
                    ok: false,
                    error: message,
                });

                continue;
            }

            const { data: photo, error: photoError } =
                await supabaseAdmin
                    .from("photo_library")
                    .select("*")
                    .eq("id", photoId)
                    .single();

            if (
                photoError ||
                !photo ||
                !isApprovedForAutomaticPublishing(
                    photo as RawPhotoRecord
                )
            ) {
                const message =
                    "Raw photo is missing or no longer approved for automatic publishing.";

                await supabaseAdmin
                    .from("posts")
                    .update({
                        status: "failed",
                        publish_error: message,
                    })
                    .eq("id", post.id)
                    .eq("status", "scheduled");

                results.push({
                    id: post.id,
                    ok: false,
                    error: message,
                });

                continue;
            }
        }

        if (!post.content || !String(post.content).trim()) {
            const message = "Post content is empty.";

            await supabaseAdmin
                .from("posts")
                .update({
                    status: "failed",
                    publish_error: message,
                })
                .eq("id", post.id)
                .eq("status", "scheduled");

            results.push({
                id: post.id,
                ok: false,
                error: message,
            });

            continue;
        }

        const platforms = Array.isArray(post.platforms)
            ? post.platforms as string[]
            : [];

        if (!platforms.length) {
            const message =
                "No publishing platforms were selected.";

            await supabaseAdmin
                .from("posts")
                .update({
                    status: "failed",
                    publish_error: message,
                })
                .eq("id", post.id)
                .eq("status", "scheduled");

            results.push({
                id: post.id,
                ok: false,
                error: message,
            });

            continue;
        }

        if (
            platforms.includes("instagram") &&
            !post.media_url
        ) {
            const message =
                "Instagram publishing requires an image.";

            await supabaseAdmin
                .from("posts")
                .update({
                    status: "failed",
                    publish_error: message,
                })
                .eq("id", post.id)
                .eq("status", "scheduled");

            results.push({
                id: post.id,
                ok: false,
                error: message,
            });

            continue;
        }

        const { data: lockedPost, error: lockError } =
            await supabaseAdmin
                .from("posts")
                .update({
                    status: "publishing",
                })
                .eq("id", post.id)
                .eq("status", "scheduled")
                .select("id")
                .maybeSingle();

        if (lockError) {
            results.push({
                id: post.id,
                ok: false,
                error: lockError.message,
            });

            continue;
        }

        if (!lockedPost) {
            continue;
        }

        try {
            for (const platform of platforms) {
                if (platform === "facebook") {
                    await publishToFacebook(
                        post.content,
                        post.media_url
                    );
                } else if (platform === "instagram") {
                    if (!post.media_url) {
                        throw new Error(
                            "Instagram publishing requires an image."
                        );
                    }

                    await publishToInstagram(
                        post.content,
                        post.media_url
                    );
                } else {
                    throw new Error(
                        `Unsupported publishing platform: ${platform}`
                    );
                }
            }

            const { error: updateError } =
                await supabaseAdmin
                    .from("posts")
                    .update({
                        status: "published",
                        published_at: new Date().toISOString(),
                        publish_error: null,
                    })
                    .eq("id", post.id);

            if (updateError) {
                throw updateError;
            }

            if (
                source === "raw_photo" &&
                post.external_ids?.photo_id
            ) {
                await supabaseAdmin
                    .from("photo_library")
                    .update({
                        status: "published",
                        updated_at: new Date().toISOString(),
                    })
                    .eq(
                        "id",
                        post.external_ids.photo_id
                    );
            }

            results.push({
                id: post.id,
                ok: true,
            });

            console.log(
                "[HH SCHEDULER] Post published successfully",
                {
                    postId: post.id,
                    platforms,
                }
            );
        } catch (error: any) {
            const message =
                error?.message || "Publishing failed.";

            await supabaseAdmin
                .from("posts")
                .update({
                    status: "failed",
                    publish_error: message,
                })
                .eq("id", post.id);

            results.push({
                id: post.id,
                ok: false,
                error: message,
            });

            console.error(
                "[HH SCHEDULER] Publishing failed",
                {
                    postId: post.id,
                    message,
                }
            );
        }
    }

    const successCount = results.filter(
        (result) => result.ok
    ).length;

    if (successCount > 0) {
        await supabaseAdmin
            .from("agents")
            .update({
                tasks_today:
                    ((agent as any).tasks_today ?? 0) +
                    successCount,

                last_run_at: new Date().toISOString(),
            })
            .eq("id", "publishing");
    }

    return {
        processed: results.length,
        results,
    };
}

// ============================================================================
// SCHEDULER TICK
// ============================================================================

export async function runSchedulerTick(
    daysAhead = 7
) {
    if (isTickRunning) {
        console.log(
            "[HH SCHEDULER] Previous scheduler tick is still running. Skipping."
        );

        return lastResult ?? {
            planned: 0,
            published: 0,
            errors: ["Scheduler tick already running."],
        };
    }

    isTickRunning = true;

    const errors: string[] = [];

    let planned = 0;
    let published = 0;

    try {
        try {
            const planningResult =
                await planUpcomingPosts(daysAhead);

            planned = planningResult.planned;
            errors.push(...planningResult.errors);
        } catch (error: any) {
            errors.push(
                `Planning error: ${error?.message || String(error)}`
            );
        }

        try {
            const publishingResult =
                await publishDuePosts();

            published =
                publishingResult.results.filter(
                    (item) => item.ok
                ).length;

            for (const item of publishingResult.results) {
                if (!item.ok) {
                    errors.push(
                        `Publishing failed for ${item.id}: ${item.error || "Unknown error"}`
                    );
                }
            }
        } catch (error: any) {
            const message =
                error?.message || String(error);

            if (!/off|disabled|stop/i.test(message)) {
                errors.push(
                    `Publishing error: ${message}`
                );
            }
        }

        lastRunAt = new Date().toISOString();

        lastResult = {
            planned,
            published,
            errors,
        };

        lastError = errors.length
            ? errors.join("; ")
            : null;

        console.log(
            "[HH SCHEDULER] Tick completed",
            lastResult
        );

        return lastResult;
    } finally {
        isTickRunning = false;
    }
}

// ============================================================================
// START AUTOMATIC SCHEDULER
// ============================================================================

export function startAutoScheduler() {
    if (timer) {
        return {
            running: true,
            message: "Scheduler is already running.",
        };
    }

    console.log(
        "[HH SCHEDULER] Starting automatic scheduler."
    );

    runSchedulerTick().catch((error: any) => {
        lastError =
            error?.message || String(error);

        console.error(
            "[HH SCHEDULER] Initial run failed:",
            lastError
        );
    });

    timer = setInterval(() => {
        runSchedulerTick().catch((error: any) => {
            lastError =
                error?.message || String(error);

            console.error(
                "[HH SCHEDULER] Scheduled run failed:",
                lastError
            );
        });
    }, SCHEDULER_INTERVAL_MS);

    return {
        running: true,
        message: "Automatic scheduler started.",
    };
}

// ============================================================================
// STOP AUTOMATIC SCHEDULER
// ============================================================================

export function stopAutoScheduler() {
    if (timer) {
        clearInterval(timer);
    }

    timer = null;

    console.log(
        "[HH SCHEDULER] Automatic scheduler stopped."
    );

    return {
        running: false,
        message: "Automatic scheduler stopped.",
    };
}
