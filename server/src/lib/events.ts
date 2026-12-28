
import { supabaseAdmin } from "./supabase.js";

/**
 * HH Healing Hearts calendar data access.
 *
 * Events and program areas are read directly from Supabase.
 *
 * Database relationships:
 * calendar_months.id
 *     -> calendar_events.calendar_month_id
 *
 * calendar_events.id
 *     -> calendar_event_core_values.event_id
 *
 * calendar_event_core_values.core_value_id
 *     -> core_values.id
 *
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

interface CalendarMonthDbRow {
    id: string;
    calendar_year: number;
    month_number: number;
    month_name: string | null;
    title: string;
}

interface EventDbRow {
    id: string;
    calendar_month_id: string;
    event_key: string;

    calendar_year: number | null;
    month_number: number | null;

    event_date: string | null;
    event_title: string | null;

    start_date: string | null;
    end_date: string | null;

    date_label: string | null;
    date_status: HhEvent["dateStatus"];

    title: string | null;
    description: string | null;

    activity_notes: string | null;
    activity_description: string | null;

    theme: string | null;
    event_theme: string | null;

    hashtags: string[] | null;

    source_type: HhEvent["sourceType"] | null;

    calendar_event_core_values?: EventCoreValueRelation[] | null;
}

/**
 * Actual database columns used by the calendar loader.
 *
 * Both the older and newer event fields are selected because
 * existing records may use either naming convention.
 */
const EVENT_SELECT = `
    id,
    calendar_month_id,
    event_key,
    calendar_year,
    month_number,
    event_date,
    event_title,
    start_date,
    end_date,
    date_label,
    date_status,
    title,
    description,
    activity_notes,
    activity_description,
    theme,
    event_theme,
    hashtags,
    source_type,
    calendar_event_core_values (
        core_values (
            key,
            title
        )
    )
`;

/**
 * Get the day number from a database date.
 */
function dayOf(date: string | null): number | null {
    if (!date) {
        return null;
    }

    const parsed = new Date(`${date}T00:00:00.000Z`);

    return Number.isNaN(parsed.getTime())
        ? null
        : parsed.getUTCDate();
}

/**
 * Resolve program areas from the event-to-core-value relationship.
 *
 * Supports both object and array relationship responses from Supabase.
 */
function getEventProgramAreas(
    relations: EventCoreValueRelation[] | null | undefined
): ProgramArea[] {
    const areas = (relations ?? []).flatMap((relation) => {
        const value = relation.core_values;

        if (Array.isArray(value)) {
            return value
                .map((item) => item.title)
                .filter(
                    (title): title is string =>
                        typeof title === "string" &&
                        title.trim().length > 0
                );
        }

        return value?.title && value.title.trim().length > 0
            ? [value.title]
            : [];
    });

    // Remove duplicate program areas without changing their order.
    return [...new Set(areas)];
}

/**
 * Convert a Supabase calendar event into the application event format.
 */
function mapEvent(
    row: EventDbRow,
    fallbackMonthNumber?: number
): HhEvent {
    const programAreas = getEventProgramAreas(
        row.calendar_event_core_values
    );

    /**
     * Support both database date fields:
     *
     * Newer field: event_date
     * Existing scheduling field: start_date
     */
    const effectiveStartDate =
        row.start_date ?? row.event_date ?? null;

    const effectiveEndDate =
        row.end_date ?? effectiveStartDate;

    const startDay = dayOf(effectiveStartDate);
    const endDay = dayOf(effectiveEndDate);

    const monthNumber =
        row.month_number ?? fallbackMonthNumber ?? 1;

    /**
     * Support both event title fields:
     *
     * Newer field: event_title
     * Existing application field: title
     */
    const eventTitle =
        row.title?.trim() ||
        row.event_title?.trim() ||
        row.event_key;

    /**
     * Support both theme fields.
     */
    const eventTheme =
        row.theme ??
        row.event_theme ??
        "";

    /**
     * Support both activity description fields.
     */
    const activityNotes =
        row.activity_notes ??
        row.activity_description ??
        row.description ??
        "";

    return {
        id: row.event_key,

        month: Math.max(
            0,
            Math.min(11, Number(monthNumber) - 1)
        ),

        date: startDay,

        ...(endDay !== null &&
            endDay !== startDay &&
            effectiveStartDate?.slice(0, 7) ===
            effectiveEndDate?.slice(0, 7)
            ? { endDate: endDay }
            : {}),

        startDate: effectiveStartDate,

        endDateISO: effectiveEndDate,

        dateLabel:
            row.date_label ||
            effectiveStartDate ||
            "Date to be confirmed",

        event: eventTitle,

        programAreas,

        activityNotes,

        theme: eventTheme,

        hashtags: Array.isArray(row.hashtags)
            ? row.hashtags
            : [],

        dateStatus: row.date_status,

        sourceType: row.source_type ?? "HH initiative",
    };
}

/**
 * Load active calendar months for a given year.
 *
 * Uses the actual database fields:
 * calendar_year
 * month_number
 *
 * The calendar_months table does not use "year" or
 * "month_index".
 */
async function getCalendarMonthRecords(
    year: number
): Promise<CalendarMonthDbRow[]> {
    const { data, error } = await supabaseAdmin
        .from("calendar_months")
        .select(
            "id,calendar_year,month_number,month_name,title"
        )
        .eq("calendar_year", year)
        .eq("is_active", true)
        .order("month_number", { ascending: true });

    if (error) {
        throw new Error(
            `Unable to load calendar months: ${error.message}`
        );
    }

    return (data ?? []) as CalendarMonthDbRow[];
}

/**
 * Load all active core values from Supabase.
 */
export async function getAllCoreValueRecords(): Promise<
    CoreValueRecord[]
> {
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
 *
 * month_name may be NULL in the database.
 * In that case, use the month title and remove the year.
 */
export async function getCalendarMonthNames(
    year = HH_CALENDAR_YEAR
): Promise<string[]> {
    const months = await getCalendarMonthRecords(year);

    return months.map((item) => {
        if (item.month_name?.trim()) {
            return item.month_name.trim();
        }

        if (item.title?.trim()) {
            return item.title
                .trim()
                .replace(/\s+\d{4}$/, "");
        }

        return "";
    });
}

/**
 * Load all active calendar events for a year.
 *
 * IMPORTANT:
 * Events are retrieved through calendar_month_id rather than
 * relying exclusively on calendar_events.calendar_year.
 *
 * This ensures events linked to an existing calendar month
 * are retrieved even when their optional calendar_year field
 * has not been populated.
 *
 * Undated events are also returned.
 */
export async function getAllCalendarEvents(
    year = HH_CALENDAR_YEAR
): Promise<HhEvent[]> {
    const months = await getCalendarMonthRecords(year);

    if (months.length === 0) {
        return [];
    }

    const monthIds = months.map((month) => month.id);

    const monthNumberById = new Map<string, number>(
        months.map((month) => [
            month.id,
            month.month_number,
        ])
    );

    const { data, error } = await supabaseAdmin
        .from("calendar_events")
        .select(EVENT_SELECT)
        .in("calendar_month_id", monthIds)
        .eq("is_active", true)
        .order("month_number", { ascending: true })
        .order("start_date", {
            ascending: true,
            nullsFirst: false,
        });

    if (error) {
        throw new Error(
            `Unable to load calendar events for ${year}: ${error.message}`
        );
    }

    const rows = (data ?? []) as unknown as EventDbRow[];

    return rows.map((row) =>
        mapEvent(
            row,
            monthNumberById.get(row.calendar_month_id)
        )
    );
}

/**
 * Load events that fall within a particular calendar month.
 *
 * monthIndex is zero-based:
 * January = 0
 * February = 1
 * December = 11
 *
 * Events with no date are included in their assigned month.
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
        /**
         * Undated events belong to the month assigned through
         * calendar_month_id.
         *
         * Do not discard them just because startDate is NULL.
         */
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
 *
 * Undated events are intentionally excluded because they
 * cannot be assigned to a specific calendar day.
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
 *
 * Includes both tentative and to-be-confirmed events.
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
 *
 * Undated and tentative events are excluded from the upcoming
 * confirmed-event list.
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
