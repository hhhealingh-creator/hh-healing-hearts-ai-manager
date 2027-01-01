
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
 */

export const HH_CALENDAR_YEAR: number = 2027;

export type ProgramArea = string;

export interface HhEvent {
    id: string;
    month: number;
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

function dayOf(date: string | null): number | null {
    if (!date) {
        return null;
    }

    const parsed = new Date(`${date}T00:00:00.000Z`);

    return Number.isNaN(parsed.getTime())
        ? null
        : parsed.getUTCDate();
}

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

    return [...new Set(areas)];
}

function mapEvent(
    row: EventDbRow,
    fallbackMonthNumber?: number
): HhEvent {
    const programAreas = getEventProgramAreas(
        row.calendar_event_core_values
    );

    const effectiveStartDate =
        row.start_date ?? row.event_date ?? null;

    const effectiveEndDate =
        row.end_date ?? effectiveStartDate;

    const startDay = dayOf(effectiveStartDate);
    const endDay = dayOf(effectiveEndDate);

    const monthNumber =
        row.month_number ?? fallbackMonthNumber ?? 1;

    const eventTitle =
        row.title?.trim() ||
        row.event_title?.trim() ||
        row.event_key;

    const eventTheme =
        row.theme ??
        row.event_theme ??
        "";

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

async function getCalendarMonthRecords(
    year: number
): Promise<CalendarMonthDbRow[]> {
    const { data, error } = await supabaseAdmin
        .from("calendar_months")
        .select("id,calendar_year,month_number,month_name,title")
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
 * Load all active core values directly from Supabase.
 *
 * The real database column is "title".
 * The "name" property is retained as a compatibility alias.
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
        console.error("[HH CORE VALUES] Supabase query failed:", {
            message: error.message,
            code: error.code,
            details: error.details,
        });

        throw new Error(
            `Unable to load core values: ${error.message}`
        );
    }

    const records = (data ?? []) as CoreValueDbRow[];

    const validRecords = records.filter(
        (item) =>
            typeof item.key === "string" &&
            item.key.trim().length > 0 &&
            typeof item.title === "string" &&
            item.title.trim().length > 0
    );

    console.info("[HH CORE VALUES] Active database records:", {
        returnedCount: records.length,
        validCount: validRecords.length,
        values: validRecords.map(({ key, title }) => ({
            key,
            title,
        })),
    });

    return validRecords.map((item) => ({
        key: item.key.trim(),
        title: item.title.trim(),
        name: item.title.trim(),
        description: item.description ?? null,
    }));
}

export async function getAllCoreValues(): Promise<ProgramArea[]> {
    const records = await getAllCoreValueRecords();

    return records.map((item) => item.title);
}

export async function getAllCoreValueKeys(): Promise<string[]> {
    const records = await getAllCoreValueRecords();

    return records.map((item) => item.key);
}

export async function getCalendarMonthNames(
    year = HH_CALENDAR_YEAR
): Promise<string[]> {
    const months = await getCalendarMonthRecords(year);

    return months.map((item) => {
        if (item.month_name?.trim()) {
            return item.month_name.trim();
        }

        if (item.title?.trim()) {
            return item.title.trim().replace(/\s+\d{4}$/, "");
        }

        return "";
    });
}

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

export async function getCalendarEventsByProgramArea(
    programArea: ProgramArea,
    year = HH_CALENDAR_YEAR
): Promise<HhEvent[]> {
    const all = await getAllCalendarEvents(year);

    return all.filter((event) =>
        event.programAreas.includes(programArea)
    );
}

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

export async function getUpcomingCalendarEvents(
    year = HH_CALENDAR_YEAR
): Promise<HhEvent[]> {
    const today = new Date().toISOString().slice(0, 10);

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
