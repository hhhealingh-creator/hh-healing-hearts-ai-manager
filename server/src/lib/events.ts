
import { supabaseAdmin } from "./supabase.js";

/**
 * HH Healing Hearts calendar data access.
 *
 * Events and program areas are read directly from Supabase.
 * The actual core_values database column is "title", not "name".
 */

export const HH_CALENDAR_YEAR: number = 2027;

export type ProgramArea = string;

export interface HhEvent {
    id: string;
    month: number; // Zero-based month: January = 0
    date: number | null;
    endDate?: number;
    startDate: string | null;
    endDateISO: string | null;
    dateLabel: string;
    event: string;
    programAreas: ProgramArea[];
    activityNotes: string;
    theme: string;
    hashtags: string[];
    dateStatus:
    | "confirmed-calendar-date"
    | "tentative"
    | "to-be-confirmed"
    | "date-range";
    sourceType:
    | "HH initiative"
    | "international observance"
    | "suggested HH activity";
}

/**
 * Core value records use the real Supabase column "title".
 *
 * "name" is retained as a compatibility alias for existing
 * application code that may still access CoreValueRecord.name.
 */
export interface CoreValueRecord {
    key: string;
    title: string;
    name: string;
    description?: string | null;
}

interface CoreValueDbRow {
    key: string;
    title: string;
    description?: string | null;
}

interface EventCoreValueRelation {
    core_values?:
    | {
        key?: string;
        title?: string;
    }
    | Array<{
        key?: string;
        title?: string;
    }>
    | null;
}

interface EventDbRow {
    id: string;
    event_key: string;
    calendar_year: number;
    month_number: number;
    start_date: string | null;
    end_date: string | null;
    date_label: string | null;
    title: string;
    activity_notes: string | null;
    theme: string | null;
    hashtags: string[] | null;
    date_status: HhEvent["dateStatus"];
    source_type: HhEvent["sourceType"];
    calendar_event_core_values?: EventCoreValueRelation[] | null;
}

/**
 * Get the day number from a database date.
 */
function dayOf(date: string | null): number | null {
    if (!date) return null;

    const parsed = new Date(`${date}T00:00:00.000Z`);

    return Number.isNaN(parsed.getTime())
        ? null
        : parsed.getUTCDate();
}

/**
 * Convert a Supabase calendar event into the application event format.
 */
function mapEvent(row: EventDbRow): HhEvent {
    const relations = row.calendar_event_core_values ?? [];

    const programAreas = relations.flatMap((relation) => {
        const value = relation.core_values;

        if (Array.isArray(value)) {
            return value
                .map((item) => item.title)
                .filter(
                    (title): title is string =>
                        typeof title === "string" && title.length > 0
                );
        }

        return value?.title ? [value.title] : [];
    });

    const startDay = dayOf(row.start_date);
    const endDay = dayOf(row.end_date);

    return {
        id: row.event_key,

        month: Math.max(
            0,
            Math.min(11, Number(row.month_number) - 1)
        ),

        date: startDay,

        ...(endDay !== null &&
            endDay !== startDay &&
            row.start_date?.slice(0, 7) === row.end_date?.slice(0, 7)
            ? { endDate: endDay }
            : {}),

        startDate: row.start_date,
        endDateISO: row.end_date,

        dateLabel:
            row.date_label ||
            row.start_date ||
            "Date to be confirmed",

        event: row.title,

        programAreas,

        activityNotes: row.activity_notes ?? "",

        theme: row.theme ?? "",

        hashtags: Array.isArray(row.hashtags)
            ? row.hashtags
            : [],

        dateStatus: row.date_status,

        sourceType: row.source_type,
    };
}

/**
 * Actual calendar event query.
 *
 * IMPORTANT:
 * The relationship uses core_values(title), not core_values(name).
 */
const EVENT_SELECT = `
    id,
    event_key,
    calendar_year,
    month_number,
    start_date,
    end_date,
    date_label,
    title,
    activity_notes,
    theme,
    hashtags,
    date_status,
    source_type,
    calendar_event_core_values (
        core_values (
            key,
            title
        )
    )
`;

/**
 * Load all active core values from Supabase.
 */
export async function getAllCoreValueRecords(): Promise<CoreValueRecord[]> {
    const { data, error } = await supabaseAdmin
        .from("core_values")
        .select("key,title,description")
        .eq("is_active", true)
        .order("title", { ascending: true });

    if (error) {
        throw new Error(
            `Unable to load core values: ${error.message}`
        );
    }

    const records = (data ?? []) as CoreValueDbRow[];

    return records.map((item) => ({
        key: item.key,
        title: item.title,

        // Compatibility alias for existing application code.
        name: item.title,

        description: item.description ?? null,
    }));
}

/**
 * Load core value titles.
 */
export async function getAllCoreValues(): Promise<ProgramArea[]> {
    const records = await getAllCoreValueRecords();

    return records.map((item) => item.title);
}

/**
 * Load core value keys.
 */
export async function getAllCoreValueKeys(): Promise<string[]> {
    const records = await getAllCoreValueRecords();

    return records.map((item) => item.key);
}

/**
 * Load calendar month names for a given year.
 */
export async function getCalendarMonthNames(
    year = HH_CALENDAR_YEAR
): Promise<string[]> {
    const { data, error } = await supabaseAdmin
        .from("calendar_months")
        .select("month_number,month_name")
        .eq("calendar_year", year)
        .order("month_number", { ascending: true });

    if (error) {
        throw new Error(
            `Unable to load calendar months: ${error.message}`
        );
    }

    return (data ?? []).map(
        (item: { month_name: string | null }) =>
            item.month_name ?? ""
    );
}

/**
 * Load all active calendar events for a year.
 */
export async function getAllCalendarEvents(
    year = HH_CALENDAR_YEAR
): Promise<HhEvent[]> {
    const { data, error } = await supabaseAdmin
        .from("calendar_events")
        .select(EVENT_SELECT)
        .eq("calendar_year", year)
        .eq("is_active", true)
        .order("month_number", { ascending: true })
        .order("start_date", {
            ascending: true,
            nullsFirst: false,
        });

    if (error) {
        throw new Error(
            `Unable to load calendar events: ${error.message}`
        );
    }

    return ((data ?? []) as unknown as EventDbRow[]).map(mapEvent);
}

/**
 * Load events that fall within a particular calendar month.
 *
 * monthIndex is zero-based:
 * January = 0, February = 1, December = 11.
 */
export async function getEventsForCalendarMonth(
    year: number,
    monthIndex: number
): Promise<HhEvent[]> {
    if (
        !Number.isInteger(year) ||
        year < 1 ||
        !Number.isInteger(monthIndex) ||
        monthIndex < 0 ||
        monthIndex > 11
    ) {
        throw new Error("Invalid year or month index.");
    }

    const all = await getAllCalendarEvents(year);

    const monthStart = new Date(
        Date.UTC(year, monthIndex, 1)
    )
        .toISOString()
        .slice(0, 10);

    const monthEnd = new Date(
        Date.UTC(year, monthIndex + 1, 0)
    )
        .toISOString()
        .slice(0, 10);

    return all.filter((event) => {
        if (!event.startDate) {
            return event.month === monthIndex;
        }

        const end = event.endDateISO || event.startDate;

        return (
            event.startDate <= monthEnd &&
            end >= monthStart
        );
    });
}

/**
 * Load events occurring on a particular date.
 */
export async function getEventsForDate(
    year: number,
    monthIndex: number,
    day: number
): Promise<HhEvent[]> {
    if (
        !Number.isInteger(year) ||
        !Number.isInteger(monthIndex) ||
        monthIndex < 0 ||
        monthIndex > 11
    ) {
        return [];
    }

    const daysInMonth = new Date(
        Date.UTC(year, monthIndex + 1, 0)
    ).getUTCDate();

    if (
        !Number.isInteger(day) ||
        day < 1 ||
        day > daysInMonth
    ) {
        return [];
    }

    const requested = new Date(
        Date.UTC(year, monthIndex, day)
    )
        .toISOString()
        .slice(0, 10);

    const all = await getAllCalendarEvents(year);

    return all.filter((event) => {
        if (!event.startDate) {
            return false;
        }

        const end = event.endDateISO || event.startDate;

        return (
            event.startDate <= requested &&
            end >= requested
        );
    });
}

/**
 * Load calendar events belonging to a particular program area.
 */
export async function getCalendarEventsByProgramArea(
    programArea: ProgramArea,
    year = HH_CALENDAR_YEAR
): Promise<HhEvent[]> {
    const all = await getAllCalendarEvents(year);

    return all.filter((event) =>
        event.programAreas.includes(programArea)
    );
}

/**
 * Load events whose dates still need confirmation.
 */
export async function getEventsRequiringDateConfirmation(
    year = HH_CALENDAR_YEAR
): Promise<HhEvent[]> {
    const all = await getAllCalendarEvents(year);

    return all.filter(
        (event) =>
            event.dateStatus === "to-be-confirmed" ||
            event.dateStatus === "tentative"
    );
}

/**
 * Load upcoming confirmed calendar events.
 */
export async function getUpcomingCalendarEvents(
    year = HH_CALENDAR_YEAR
): Promise<HhEvent[]> {
    const today = new Date()
        .toISOString()
        .slice(0, 10);

    return (await getAllCalendarEvents(year))
        .filter(
            (event) =>
                event.startDate &&
                (event.endDateISO || event.startDate) >= today &&
                event.dateStatus !== "to-be-confirmed" &&
                event.dateStatus !== "tentative"
        )
        .sort((a, b) =>
            (a.startDate ?? "").localeCompare(
                b.startDate ?? ""
            )
        );
}
