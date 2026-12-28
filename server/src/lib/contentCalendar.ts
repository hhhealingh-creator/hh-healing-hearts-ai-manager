
import { supabaseAdmin } from "./supabase.js";
import {
    getAllCoreValues,
    getAllCalendarEvents,
    getEventsForCalendarMonth,
    getEventsForDate,
    getCalendarMonthNames,
    HH_CALENDAR_YEAR,
    type HhEvent,
    type ProgramArea,
} from "./events.js";

export { getAllCoreValues };
export type { ProgramArea };

/* =========================================================
   CONSTANTS
========================================================= */

export const CALENDAR_YEAR: number = HH_CALENDAR_YEAR;

export const MONTHS = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
] as const;

/* =========================================================
   INTERFACES
========================================================= */

export interface MonthlyTheme {
    month: string;
    programArea: ProgramArea;
    theme: string;
    event: string;
    hashtags: string[];
    postDays: number[];
    postHour: number;
    dayThemes: Record<string, string>;
}

export interface PlannedSlot {
    date: string;
    day: number;
    month: string;
    programArea: ProgramArea;
    theme: string;
    event: string;
    hashtags: string[];
    scheduledAt: string;
}

export interface CalendarEvent extends HhEvent {
    eventDate: string | null;
    eventEndDate: string | null;
    displayDate: string;
    isPast: boolean;
    canSchedule: boolean;
    schedulingStatus:
    | "past"
    | "upcoming"
    | "date-to-be-confirmed"
    | "tentative";
}

/* =========================================================
   DATE HELPERS
========================================================= */

function formatDate(
    year: number,
    monthIndex: number,
    day: number
): string {
    return [
        year,
        String(monthIndex + 1).padStart(2, "0"),
        String(day).padStart(2, "0"),
    ].join("-");
}

function getTodayDate(): string {
    const now = new Date();

    return formatDate(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate()
    );
}

function isValidMonthIndex(monthIndex: number): boolean {
    return (
        Number.isInteger(monthIndex) &&
        monthIndex >= 0 &&
        monthIndex <= 11
    );
}

function getEventEndDay(event: HhEvent): number | null {
    if (event.date === null) {
        return null;
    }

    return event.endDate ?? event.date;
}

/* =========================================================
   EVENT PROGRAM AREA HELPERS
========================================================= */

/**
 * Select the primary program area from the actual event mappings.
 *
 * The monthly calendar's saved programArea must NOT override
 * the program area assigned to a real calendar event.
 *
 * Sorting gives deterministic selection when an event has
 * multiple linked core values.
 *
 * Example:
 * Child Nutrition and Education
 * Community Outreach
 *
 * Primary: Child Nutrition and Education
 */
function getEventProgramAreas(events: HhEvent[]): ProgramArea[] {
    return [
        ...new Set(
            events.flatMap((event) =>
                (event.programAreas ?? []).filter(
                    (area): area is string =>
                        typeof area === "string" &&
                        area.trim().length > 0
                )
            )
        ),
    ].sort((a, b) => a.localeCompare(b));
}

/**
 * Use the actual event program area whenever an event exists.
 * Only use the monthly default for ordinary content dates.
 */
function getScheduledProgramArea(
    events: HhEvent[],
    monthlyProgramArea: ProgramArea
): ProgramArea {
    const eventAreas = getEventProgramAreas(events);

    if (eventAreas.length > 0) {
        return eventAreas[0];
    }

    return monthlyProgramArea;
}

/* =========================================================
   DATABASE-BACKED DEFAULT CALENDAR
========================================================= */

function getPrimaryProgramArea(
    events: HhEvent[],
    areas: ProgramArea[]
): ProgramArea {
    if (!areas.length) {
        return events[0]?.programAreas[0] ?? "";
    }

    const counts = new Map<ProgramArea, number>(
        areas.map((area) => [area, 0])
    );

    for (const event of events) {
        for (const area of event.programAreas) {
            counts.set(
                area,
                (counts.get(area) ?? 0) + 1
            );
        }
    }

    return areas.reduce(
        (best, area) =>
            (counts.get(area) ?? 0) >
                (counts.get(best) ?? 0)
                ? area
                : best,
        areas[0]
    );
}

function buildMonthlyTheme(
    month: string,
    monthIndex: number,
    events: HhEvent[],
    areas: ProgramArea[]
): MonthlyTheme {
    const monthEvents = events.filter(
        (event) => event.month === monthIndex
    );

    return {
        month,

        programArea: getPrimaryProgramArea(
            monthEvents,
            areas
        ),

        theme: monthEvents.length
            ? [
                ...new Set(
                    monthEvents
                        .map((event) => event.theme)
                        .filter(Boolean)
                ),
            ].join(" | ")
            : "Monthly activities and community awareness",

        event: monthEvents.length
            ? [
                ...new Set(
                    monthEvents.map((event) => event.event)
                ),
            ].join(" | ")
            : "No events scheduled yet",

        hashtags: monthEvents.length
            ? [
                ...new Set(
                    monthEvents.flatMap(
                        (event) => event.hashtags ?? []
                    )
                ),
            ]
            : ["#HealingHearts", "#CommunitySupport"],

        postDays: [1, 3, 5],

        postHour: 10,

        dayThemes: {},
    };
}

async function buildDefaultThemes(
    year = CALENDAR_YEAR
): Promise<MonthlyTheme[]> {
    const [events, areas, monthNames] = await Promise.all([
        getAllCalendarEvents(year),
        getAllCoreValues(),
        getCalendarMonthNames(year),
    ]);

    return MONTHS.map((fallbackMonth, index) =>
        buildMonthlyTheme(
            monthNames[index] || fallbackMonth,
            index,
            events,
            areas
        )
    );
}

/* =========================================================
   CALENDAR NORMALIZATION
========================================================= */

function normalizeProgramArea(
    value: unknown,
    areas: ProgramArea[],
    fallback: ProgramArea
): ProgramArea {
    return (
        typeof value === "string" &&
        areas.includes(value)
    )
        ? value
        : fallback;
}

function normalizeMonthlyTheme(
    saved: Partial<MonthlyTheme> | undefined,
    defaultTheme: MonthlyTheme,
    areas: ProgramArea[]
): MonthlyTheme {
    if (!saved) {
        return { ...defaultTheme };
    }

    const validPostDays =
        Array.isArray(saved.postDays)
            ? saved.postDays.filter(
                (day) =>
                    Number.isInteger(day) &&
                    day >= 0 &&
                    day <= 6
            )
            : defaultTheme.postDays;

    const validHashtags =
        Array.isArray(saved.hashtags)
            ? saved.hashtags.filter(
                (tag): tag is string =>
                    typeof tag === "string"
            )
            : defaultTheme.hashtags;

    const validDayThemes =
        saved.dayThemes &&
            typeof saved.dayThemes === "object" &&
            !Array.isArray(saved.dayThemes)
            ? Object.fromEntries(
                Object.entries(saved.dayThemes).filter(
                    ([day, theme]) =>
                        /^[0-6]$/.test(day) &&
                        typeof theme === "string"
                )
            )
            : defaultTheme.dayThemes;

    return {
        month: defaultTheme.month,

        programArea: normalizeProgramArea(
            saved.programArea,
            areas,
            defaultTheme.programArea
        ),

        theme:
            typeof saved.theme === "string"
                ? saved.theme
                : defaultTheme.theme,

        event:
            typeof saved.event === "string"
                ? saved.event
                : defaultTheme.event,

        hashtags: validHashtags,

        postDays:
            validPostDays.length > 0
                ? [...new Set(validPostDays)]
                : [...defaultTheme.postDays],

        postHour:
            Number.isInteger(saved.postHour) &&
                saved.postHour! >= 0 &&
                saved.postHour! <= 23
                ? saved.postHour!
                : defaultTheme.postHour,

        dayThemes: validDayThemes,
    };
}

function normalizeCalendar(
    savedCalendar: unknown,
    defaults: MonthlyTheme[],
    areas: ProgramArea[]
): MonthlyTheme[] {
    const savedThemes = Array.isArray(savedCalendar)
        ? savedCalendar
        : [];

    const savedByMonth =
        new Map<string, Partial<MonthlyTheme>>();

    for (const item of savedThemes) {
        if (
            item &&
            typeof item === "object" &&
            typeof item.month === "string"
        ) {
            savedByMonth.set(
                item.month,
                item as Partial<MonthlyTheme>
            );
        }
    }

    return defaults.map((defaultTheme) => {
        const saved = savedByMonth.get(
            defaultTheme.month
        );

        return normalizeMonthlyTheme(
            saved,
            defaultTheme,
            areas
        );
    });
}

/* =========================================================
   GET CALENDAR CONFIGURATION
========================================================= */

export async function getCalendarConfig(
    year = CALENDAR_YEAR
): Promise<MonthlyTheme[]> {
    const [defaults, areas] = await Promise.all([
        buildDefaultThemes(year),
        getAllCoreValues(),
    ]);

    const { data, error } = await supabaseAdmin
        .from("content_calendar_settings")
        .select("calendar")
        .eq("id", 1)
        .maybeSingle();

    if (error) {
        throw new Error(
            `Failed to retrieve calendar settings: ${error.message}`
        );
    }

    return normalizeCalendar(
        data?.calendar ?? defaults,
        defaults,
        areas
    );
}

export async function saveCalendarConfig(
    calendar: MonthlyTheme[]
): Promise<MonthlyTheme[]> {
    if (!Array.isArray(calendar) || calendar.length !== 12) {
        throw new Error(
            "The annual calendar must contain exactly 12 months."
        );
    }

    const [defaults, areas] = await Promise.all([
        buildDefaultThemes(CALENDAR_YEAR),
        getAllCoreValues(),
    ]);

    const normalizedCalendar = normalizeCalendar(
        calendar,
        defaults,
        areas
    );

    const { data, error } = await supabaseAdmin
        .from("content_calendar_settings")
        .upsert(
            {
                id: 1,
                calendar: normalizedCalendar,
                updated_at: new Date().toISOString(),
            },
            { onConflict: "id" }
        )
        .select("calendar")
        .single();

    if (error) {
        throw new Error(
            `Failed to save calendar settings: ${error.message}`
        );
    }

    return normalizeCalendar(
        data.calendar,
        defaults,
        areas
    );
}

/* =========================================================
   GET MONTHLY THEME
========================================================= */

export async function getMonthlyTheme(
    month: string,
    year = CALENDAR_YEAR
): Promise<MonthlyTheme | null> {
    const calendar = await getCalendarConfig(year);

    return (
        calendar.find(
            (item) =>
                item.month.toLowerCase() ===
                month.toLowerCase()
        ) ?? null
    );
}

/* =========================================================
   DATABASE-BACKED EVENT HELPERS
========================================================= */

export async function getCalendarEventsForMonth(
    year: number,
    monthIndex: number
): Promise<CalendarEvent[]> {
    if (
        !Number.isInteger(year) ||
        year < 1 ||
        !isValidMonthIndex(monthIndex)
    ) {
        throw new Error("Invalid year or month.");
    }

    const today = getTodayDate();

    const events = await getEventsForCalendarMonth(
        year,
        monthIndex
    );

    return events.map((event): CalendarEvent => {
        const eventDate = event.startDate;
        const eventEndDate =
            event.endDateISO || event.startDate;

        const isPast = Boolean(
            eventEndDate && eventEndDate < today
        );

        let schedulingStatus:
            CalendarEvent["schedulingStatus"];

        if (
            event.dateStatus === "to-be-confirmed"
        ) {
            schedulingStatus = "date-to-be-confirmed";
        } else if (
            event.dateStatus === "tentative"
        ) {
            schedulingStatus = "tentative";
        } else if (isPast) {
            schedulingStatus = "past";
        } else {
            schedulingStatus = "upcoming";
        }

        const canSchedule =
            !isPast &&
            Boolean(eventDate) &&
            (
                event.dateStatus === "confirmed-calendar-date" ||
                event.dateStatus === "date-range"
            );

        return {
            ...event,
            eventDate,
            eventEndDate,
            displayDate: event.dateLabel,
            isPast,
            canSchedule,
            schedulingStatus,
        };
    });
}

export async function getAllCalendarEventsForYear(
    year = CALENDAR_YEAR
): Promise<HhEvent[]> {
    return getAllCalendarEvents(year);
}

export async function getEventsForCalendarMonthOnly(
    monthIndex: number,
    year = CALENDAR_YEAR
): Promise<HhEvent[]> {
    if (!isValidMonthIndex(monthIndex)) {
        throw new Error(
            "Month index must be between 0 and 11."
        );
    }

    return getEventsForCalendarMonth(
        year,
        monthIndex
    );
}

export async function getCalendarEventsByProgramArea(
    programArea: ProgramArea,
    year = CALENDAR_YEAR
): Promise<HhEvent[]> {
    const events = await getAllCalendarEvents(year);

    return events.filter(
        (event) => event.programAreas.includes(programArea)
    );
}

export async function getEventsRequiringDateConfirmation(
    year = CALENDAR_YEAR
): Promise<HhEvent[]> {
    const events = await getAllCalendarEvents(year);

    return events.filter(
        (event) =>
            event.dateStatus === "to-be-confirmed" ||
            event.dateStatus === "tentative"
    );
}

export async function getUpcomingCalendarEvents(
    year = CALENDAR_YEAR
): Promise<CalendarEvent[]> {
    const result: CalendarEvent[] = [];

    for (let monthIndex = 0; monthIndex < 12; monthIndex++) {
        result.push(
            ...await getCalendarEventsForMonth(
                year,
                monthIndex
            )
        );
    }

    const today = getTodayDate();

    return result
        .filter(
            (event) =>
                event.canSchedule &&
                Boolean(event.eventEndDate) &&
                event.eventEndDate! >= today
        )
        .sort(
            (a, b) =>
                (a.eventDate ?? "").localeCompare(
                    b.eventDate ?? ""
                )
        );
}

/* =========================================================
   GET POST SLOTS FOR A MONTH

   Event dates use the actual database event mapping.
   Regular dates use the saved monthly calendar settings.
========================================================= */

export async function getPostSlotsForMonth(
    year: number,
    monthIndex: number
): Promise<PlannedSlot[]> {
    if (!isValidMonthIndex(monthIndex)) {
        throw new Error(
            "Month index must be between 0 and 11."
        );
    }

    if (!Number.isInteger(year) || year < 1) {
        throw new Error("A valid year is required.");
    }

    const calendar = await getCalendarConfig(year);

    const monthlyTheme = calendar[monthIndex];

    if (!monthlyTheme) {
        return [];
    }

    const daysInMonth = new Date(
        year,
        monthIndex + 1,
        0
    ).getDate();

    const slots: PlannedSlot[] = [];

    for (
        let day = 1;
        day <= daysInMonth;
        day++
    ) {
        const date = new Date(
            year,
            monthIndex,
            day
        );

        const dayOfWeek = date.getDay();

        if (
            !monthlyTheme.postDays.includes(dayOfWeek)
        ) {
            continue;
        }

        /*
         * IMPORTANT:
         * Get the actual event mapped to this date.
         * Do not use the monthly default when an event exists.
         */
        const dailyEvents = await getEventsForDate(
            year,
            monthIndex,
            day
        );

        /*
         * Build event details from the database event.
         */
        const eventNames = dailyEvents.length > 0
            ? dailyEvents
                .map((event) => event.event)
                .join(" | ")
            : "Regular content post";

        const eventTheme = dailyEvents.length > 0
            ? [
                ...new Set(
                    dailyEvents
                        .map((event) => event.theme)
                        .filter(Boolean)
                ),
            ].join(" | ")
            : null;

        const eventHashtags = dailyEvents.length > 0
            ? [
                ...new Set(
                    dailyEvents.flatMap(
                        (event) => event.hashtags ?? []
                    )
                ),
            ]
            : null;

        /*
         * FIX:
         * Select program area from the actual event mappings.
         *
         * January 1, 2027:
         * - Child Nutrition and Education
         * - Community Outreach
         *
         * Primary selection:
         * Child Nutrition and Education
         *
         * The saved monthly Women Empowerment setting
         * will no longer override this event mapping.
         */
        const eventProgramArea = getScheduledProgramArea(
            dailyEvents,
            monthlyTheme.programArea
        );

        if (dailyEvents.length > 0) {
            console.log(
                "[CALENDAR EVENT PROGRAM MAPPING]",
                {
                    date: formatDate(
                        year,
                        monthIndex,
                        day
                    ),

                    events: dailyEvents.map((event) => ({
                        event: event.event,
                        programAreas: event.programAreas,
                    })),

                    selectedProgramArea: eventProgramArea,
                }
            );
        }

        /*
         * Use UTC when creating the scheduled timestamp.
         */
        const scheduledAt = new Date(
            Date.UTC(
                year,
                monthIndex,
                day,
                monthlyTheme.postHour,
                0,
                0
            )
        );

        slots.push({
            date: formatDate(
                year,
                monthIndex,
                day
            ),

            day,

            month: monthlyTheme.month,

            programArea: eventProgramArea,

            theme:
                eventTheme ??
                monthlyTheme.dayThemes[
                String(dayOfWeek)
                ] ??
                monthlyTheme.theme,

            event: eventNames,

            hashtags:
                eventHashtags ??
                [...monthlyTheme.hashtags],

            scheduledAt: scheduledAt.toISOString(),
        });
    }

    return slots;
}

/* =========================================================
   GET UPCOMING POST SLOTS
========================================================= */

export async function getUpcomingPostSlots(
    daysAhead = 30
): Promise<PlannedSlot[]> {
    if (
        !Number.isInteger(daysAhead) ||
        daysAhead < 1 ||
        daysAhead > 366
    ) {
        throw new Error(
            "daysAhead must be between 1 and 366."
        );
    }

    const now = new Date();

    const endDate = new Date(now);

    endDate.setUTCDate(
        endDate.getUTCDate() + daysAhead
    );

    const slots: PlannedSlot[] = [];

    const startMonth = new Date(
        Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth(),
            1
        )
    );

    const endMonth = new Date(
        Date.UTC(
            endDate.getUTCFullYear(),
            endDate.getUTCMonth(),
            1
        )
    );

    for (
        let current = new Date(startMonth);
        current <= endMonth;
        current.setUTCMonth(
            current.getUTCMonth() + 1
        )
    ) {
        const monthSlots = await getPostSlotsForMonth(
            current.getUTCFullYear(),
            current.getUTCMonth()
        );

        slots.push(...monthSlots);
    }

    return slots
        .filter((slot) => {
            const scheduledDate = new Date(
                slot.scheduledAt
            );

            return (
                scheduledDate >= now &&
                scheduledDate <= endDate
            );
        })
        .sort(
            (a, b) =>
                new Date(a.scheduledAt).getTime() -
                new Date(b.scheduledAt).getTime()
        );
}
