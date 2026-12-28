
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";
import { useAuth } from "../lib/auth";

interface Agent {
    id: string;
    name: string;
    description: string;
    enabled: boolean;
    mode: "auto" | "human_review";
    tasks_today: number;
    success_rate: number;
    last_run_at: string | null;
}

interface ScheduledPost {
    id: string;
    content: string;
    scheduled_for: string;
    status: string;
    platforms: string[];
    media_url: string | null;
    external_ids?: {
        program_area?: string;
        source?: string;
    };
}

interface CalendarMonth {
    monthIndex: number;
    monthName: string;
    programArea: string;
    event: string;
    themes: string[];
    hashtags: string[];
    postDays: number[];
    postHour: number;
    dayThemes: Record<string, string>;
}

interface CalendarEvent {
    id?: string;
    event: string;
    date: number | null;
    month: number;
    dateLabel: string;
    eventDate: string | null;
    eventEndDate: string | null;
    theme?: string;
    hashtags: string[];
    dateStatus: string;
    isPast: boolean;
    canSchedule: boolean;
    schedulingStatus: string;
    programAreas: string[];
    activityNotes?: string;
}

interface CalendarCurrent {
    theme: CalendarMonth;
    months: CalendarMonth[];
    events: CalendarEvent[];
    upcomingSlots: Array<{
        scheduledFor: string;
        programArea: string;
        theme: string;
        hashtags: string[];
    }>;
    scheduledPosts: ScheduledPost[];
    programAreas: string[];
    allMonths: Array<{
        monthName: string;
        programArea: string;
    }>;
}

interface SchedulerStatus {
    running: boolean;
    lastRunAt: string | null;
    lastError: string | null;
    lastResult: {
        planned: number;
        published: number;
        errors: string[];
    } | null;
}

interface PlanResult {
    slotsFound: number;
    planned: number;
    skipped: number;
    failed: number;
    needsReview?: number;
    errors: string[];
    reasons?: string[];
}

const MONTH_NAMES = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
];

const DAY_LABELS = [
    "Sunday",
    "Monday",
    "Tuesday",
    "Wednesday",
    "Thursday",
    "Friday",
    "Saturday",
];

const DEFAULT_THEME: CalendarMonth = {
    monthIndex: new Date().getMonth(),
    monthName: MONTH_NAMES[new Date().getMonth()],
    programArea: "",
    event: "",
    themes: [],
    hashtags: [],
    postDays: [1, 3, 5],
    postHour: 10,
    dayThemes: {},
};

const DEFAULT_MONTHS: CalendarMonth[] = MONTH_NAMES.map(
    (monthName, monthIndex) => ({
        ...DEFAULT_THEME,
        monthIndex,
        monthName,
        themes: [],
        hashtags: [],
        postDays: [1, 3, 5],
        dayThemes: {},
    })
);

const EMPTY_CALENDAR: CalendarCurrent = {
    theme: DEFAULT_THEME,
    months: DEFAULT_MONTHS,
    events: [],
    upcomingSlots: [],
    scheduledPosts: [],
    programAreas: [],
    allMonths: [],
};

const AGENT_VISUALS: Record<
    string,
    { icon: string; color: string; soft: string }
> = {
    publishing: {
        icon: "bi-send-fill",
        color: "#2563eb",
        soft: "rgba(37,99,235,.12)",
    },
    engagement: {
        icon: "bi-chat-heart-fill",
        color: "#db2777",
        soft: "rgba(219,39,119,.12)",
    },
};

const DEFAULT_VISUAL = {
    icon: "bi-robot",
    color: "#7c3aed",
    soft: "rgba(124,58,237,.12)",
};

const MODE_STYLES: Record<
    string,
    { color: string; soft: string; icon: string; label: string }
> = {
    auto: {
        color: "#059669",
        soft: "rgba(5,150,105,.12)",
        icon: "bi-lightning-charge-fill",
        label: "Auto",
    },
    human_review: {
        color: "#d97706",
        soft: "rgba(217,119,6,.14)",
        icon: "bi-person-check-fill",
        label: "Human review",
    },
};

const PROGRAM_AREA_ICONS: Record<string, string> = {
    "Maternal Health Services": "bi-heart-pulse-fill",
    "Child Nutrition and Education": "bi-book-fill",
    "Community Advocacy and Campaigns": "bi-megaphone-fill",
    "Women Empowerment": "bi-gender-female",
    "Community Outreach": "bi-people-fill",
};

function agentVisual(id: string) {
    return AGENT_VISUALS[id] ?? DEFAULT_VISUAL;
}

function modeStyle(mode: string) {
    return MODE_STYLES[mode] ?? {
        color: "#6b7280",
        soft: "rgba(107,114,128,.14)",
        icon: "bi-gear-fill",
        label: mode,
    };
}

function successColor(rate: number) {
    if (rate >= 80) return "#059669";
    if (rate >= 50) return "#d97706";
    return "#dc2626";
}

function programAreaIcon(area: string) {
    return PROGRAM_AREA_ICONS[area] ?? "bi-stars";
}

function relativeTime(iso: string) {
    const diff = Date.now() - new Date(iso).getTime();

    if (!Number.isFinite(diff)) return "Unknown";

    const min = Math.floor(diff / 60000);

    if (min < 1) return "just now";
    if (min < 60) return `${min}m ago`;

    const hr = Math.floor(min / 60);

    if (hr < 24) return `${hr}h ago`;

    const day = Math.floor(hr / 24);

    if (day < 7) return `${day}d ago`;

    return new Date(iso).toLocaleDateString();
}

function formatScheduled(iso: string) {
    const date = new Date(iso);

    if (!Number.isFinite(date.getTime())) {
        return "Date unavailable";
    }

    return date.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
    });
}

function normalizeMonth(
    raw: any,
    index: number
): CalendarMonth {
    const fallback = DEFAULT_MONTHS[index] ?? DEFAULT_THEME;

    let themes: string[] = [];

    // Accept the frontend format: themes: string[]
    if (Array.isArray(raw?.themes)) {
        themes = raw.themes.filter(
            (value: unknown): value is string =>
                typeof value === "string" &&
                value.trim().length > 0
        );
    }
    // Also accept the backend format: theme: string
    else if (
        typeof raw?.theme === "string" &&
        raw.theme.trim().length > 0
    ) {
        themes = raw.theme
            .split(/\s*\|\s*|\n/)
            .map((value: string) => value.trim())
            .filter(Boolean);
    }

    return {
        monthIndex: Number.isInteger(Number(raw?.monthIndex))
            ? Number(raw.monthIndex)
            : index,

        monthName:
            typeof raw?.monthName === "string"
                ? raw.monthName
                : typeof raw?.month === "string"
                    ? raw.month
                    : fallback.monthName,

        programArea:
            typeof raw?.programArea === "string" &&
                raw.programArea.trim()
                ? raw.programArea
                : fallback.programArea,

        event:
            typeof raw?.event === "string"
                ? raw.event
                : "",

        themes,

        hashtags: Array.isArray(raw?.hashtags)
            ? raw.hashtags.filter(
                (value: unknown): value is string =>
                    typeof value === "string"
            )
            : [],

        postDays: Array.isArray(raw?.postDays)
            ? raw.postDays
                .map(Number)
                .filter(
                    (value: number) =>
                        Number.isInteger(value) &&
                        value >= 0 &&
                        value <= 6
                )
            : fallback.postDays,

        postHour:
            Number.isInteger(Number(raw?.postHour)) &&
                Number(raw.postHour) >= 0 &&
                Number(raw.postHour) <= 23
                ? Number(raw.postHour)
                : fallback.postHour,

        dayThemes:
            raw?.dayThemes &&
                typeof raw.dayThemes === "object"
                ? raw.dayThemes
                : {},
    };
}

function normalizeCalendar(data: any): CalendarCurrent {
    const rawMonths =
        Array.isArray(data?.months)
            ? data.months
            : Array.isArray(data?.calendar?.months)
                ? data.calendar.months
                : Array.isArray(data?.calendar)
                    ? data.calendar
                    : null;

    const months = rawMonths
        ? MONTH_NAMES.map((_, index) => {
            const raw = rawMonths.find(
                (item: any) =>
                    Number(item?.monthIndex) === index
            ) ?? rawMonths[index];

            return normalizeMonth(raw, index);
        })
        : DEFAULT_MONTHS;

    const requestedMonth = Number(
        data?.monthIndex ?? data?.selectedMonthIndex
    );

    const fallbackMonth = new Date().getMonth();

    const monthIndex =
        Number.isInteger(requestedMonth) &&
            requestedMonth >= 0 &&
            requestedMonth <= 11
            ? requestedMonth
            : fallbackMonth;

    const rawTheme = data?.theme
        ? normalizeMonth(data.theme, monthIndex)
        : months[monthIndex];

    return {
        theme: rawTheme,
        months,

        events: Array.isArray(data?.events)
            ? data.events
            : Array.isArray(data?.calendarEvents)
                ? data.calendarEvents
                : [],

        upcomingSlots: Array.isArray(data?.upcomingSlots)
            ? data.upcomingSlots
            : [],

        scheduledPosts: Array.isArray(data?.scheduledPosts)
            ? data.scheduledPosts
            : [],

        programAreas: Array.isArray(data?.programAreas)
            ? data.programAreas
            : [],

        allMonths: Array.isArray(data?.allMonths)
            ? data.allMonths
            : [],
    };
}

function normalizeScheduler(data: any): SchedulerStatus {
    return {
        running: Boolean(data?.running),
        lastRunAt: data?.lastRunAt ?? null,
        lastError: data?.lastError ?? null,
        lastResult: data?.lastResult ?? null,
    };
}

function splitLines(value: string): string[] {
    return value
        .split("\n")
        .map((item) => item.trim())
        .filter(Boolean);
}

function eventStatusLabel(event: CalendarEvent): string {
    if (event.isPast) {
        return "Past event";
    }

    if (event.dateStatus === "tentative") {
        return "Tentative date";
    }

    if (event.dateStatus === "to-be-confirmed") {
        return "Date to be confirmed";
    }

    if (event.canSchedule) {
        return "Confirmed date";
    }

    return "Not yet schedulable";
}

function eventStatusClass(event: CalendarEvent): string {
    if (event.isPast) {
        return "past";
    }

    if (
        event.dateStatus === "tentative" ||
        event.dateStatus === "to-be-confirmed"
    ) {
        return "pending";
    }

    return event.canSchedule ? "upcoming" : "pending";
}

export function Agents() {
    const now = new Date();

    const [agents, setAgents] = useState<Agent[] | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    const [calendar, setCalendar] =
        useState<CalendarCurrent | null>(null);

    const [scheduler, setScheduler] =
        useState<SchedulerStatus | null>(null);

    const [selectedMonth, setSelectedMonth] =
        useState(0);

    const [selectedYear, setSelectedYear] =
        useState(2027);

    const [planning, setPlanning] = useState(false);
    const [savingCalendar, setSavingCalendar] = useState(false);
    const [schedulerBusy, setSchedulerBusy] = useState(false);

    const [planResult, setPlanResult] =
        useState<PlanResult | null>(null);

    const [calendarError, setCalendarError] =
        useState<string | null>(null);

    const { user } = useAuth();
    const toast = useToast();

    const isAdmin = user?.role === "admin";

    async function load() {
        try {
            const result = await api.get<Agent[]>("/agents");

            setAgents(Array.isArray(result) ? result : []);
        } catch (e: any) {
            setAgents([]);

            toast.push(
                e?.error || "Unable to load agents",
                "error"
            );
        }
    }

    async function loadCalendar() {
        try {
            const query = new URLSearchParams({
                monthIndex: String(selectedMonth),
                year: String(selectedYear),
            });

            const calendarResponse = await api.get<any>(
                `/agents/calendar/current?${query.toString()}`
            );

            setCalendar(normalizeCalendar(calendarResponse));
            setCalendarError(null);

            if (isAdmin) {
                try {
                    const schedulerResponse = await api.get<any>(
                        "/agents/scheduler/status"
                    );

                    setScheduler(
                        normalizeScheduler(schedulerResponse)
                    );
                } catch (schedulerError) {
                    console.error(
                        "Unable to load scheduler status:",
                        schedulerError
                    );
                }
            } else {
                setScheduler(null);
            }
        } catch (e: any) {
            console.error(
                "Unable to load calendar:",
                e
            );

            setCalendarError(
                e?.error || "Unable to load calendar settings."
            );

            setCalendar((previous) =>
                previous ?? EMPTY_CALENDAR
            );
        }
    }

    useEffect(() => {
        load();
    }, []);

    useEffect(() => {
        loadCalendar();

        const timer = setInterval(loadCalendar, 30000);

        return () => clearInterval(timer);
    }, [selectedMonth, selectedYear, isAdmin]);

    if (!agents) return <Spinner />;

    async function toggle(a: Agent) {
        if (!isAdmin) {
            toast.push("Admin only", "error");
            return;
        }

        try {
            await api.patch(`/agents/${a.id}`, {
                enabled: !a.enabled,
            });

            toast.push(
                `${a.name} ${!a.enabled ? "enabled" : "disabled"}`
            );

            await load();
        } catch (e: any) {
            toast.push(
                e?.error || "Unable to update agent",
                "error"
            );
        }
    }

    async function run(
        id: "publishing" | "engagement"
    ) {
        setBusy(id);

        try {
            const res = await api.post<any>(
                `/agents/${id}/run`,
                {}
            );

            toast.push(
                `Ran ${id} agent · ${res?.processed ?? 0} processed`
            );

            await Promise.all([
                load(),
                loadCalendar(),
            ]);
        } catch (e: any) {
            toast.push(
                e?.error || `Unable to run ${id} agent`,
                "error"
            );
        } finally {
            setBusy(null);
        }
    }

    function updateSelectedMonth(
        updater: (month: CalendarMonth) => CalendarMonth
    ) {
        setCalendar((previous) => {
            if (!previous) return previous;

            const months = [...previous.months];

            const updated = updater({
                ...months[selectedMonth],
            });

            months[selectedMonth] = updated;

            return {
                ...previous,
                months,
                theme: updated,
            };
        });
    }

    async function saveCalendar() {
        if (!isAdmin) {
            toast.push("Admin only", "error");
            return;
        }

        if (
            !calendar ||
            calendar.months.length !== 12
        ) {
            toast.push(
                "Calendar settings are incomplete. Reload and try again.",
                "error"
            );
            return;
        }

        setSavingCalendar(true);

        try {
            await api.put(
                "/agents/calendar/config",
                {
                    months: calendar.months,
                }
            );

            toast.push(
                "Calendar settings saved successfully."
            );

            await loadCalendar();
        } catch (e: any) {
            console.error(
                "Save calendar failed:",
                e
            );

            toast.push(
                e?.error ||
                e?.message ||
                "Unable to save calendar settings",
                "error"
            );
        } finally {
            setSavingCalendar(false);
        }
    }

    async function generatePlan() {
        if (!isAdmin) {
            toast.push("Admin only", "error");
            return;
        }

        setPlanning(true);
        setPlanResult(null);

        try {
            const result = await api.post<PlanResult>(
                "/agents/calendar/plan",
                {
                    monthIndex: selectedMonth,
                    year: selectedYear,
                }
            );

            setPlanResult({
                slotsFound:
                    Number(result?.slotsFound) || 0,
                planned:
                    Number(result?.planned) || 0,
                skipped:
                    Number(result?.skipped) || 0,
                failed:
                    Number(result?.failed) || 0,
                needsReview:
                    Number(result?.needsReview) || 0,
                errors: Array.isArray(result?.errors)
                    ? result.errors
                    : [],
                reasons: Array.isArray(result?.reasons)
                    ? result.reasons
                    : [],
            });

            toast.push(
                `Monthly plan complete · ${result?.planned ?? 0} planned, ${result?.skipped ?? 0} skipped, ${result?.failed ?? 0} failed`
            );

            await Promise.all([
                loadCalendar(),
                load(),
            ]);
        } catch (e: any) {
            toast.push(
                e?.error || "Unable to generate calendar plan",
                "error"
            );
        } finally {
            setPlanning(false);
        }
    }

    async function toggleScheduler() {
        if (!isAdmin) {
            toast.push("Admin only", "error");
            return;
        }

        setSchedulerBusy(true);

        try {
            const path = scheduler?.running
                ? "/agents/scheduler/stop"
                : "/agents/scheduler/start";

            await api.post(path, {});

            toast.push(
                scheduler?.running
                    ? "Scheduler stopped"
                    : "Scheduler started"
            );

            await loadCalendar();
        } catch (e: any) {
            toast.push(
                e?.error || "Unable to change scheduler status",
                "error"
            );
        } finally {
            setSchedulerBusy(false);
        }
    }

    const enabledCount = agents.filter(
        (a) => a.enabled
    ).length;

    const theme = calendar?.theme ?? DEFAULT_THEME;
    const themeList = theme.themes ?? [];
    const hashtags = theme.hashtags ?? [];
    const postDays = theme.postDays ?? [];
    const scheduledPosts = calendar?.scheduledPosts ?? [];
    const programAreas = calendar?.programAreas ?? [];
    const upcomingSlots = calendar?.upcomingSlots ?? [];
    const events = calendar?.events ?? [];

    const years = Array.from(
        { length: 6 },
        (_, index) => now.getFullYear() - 1 + index
    );

    return (
        <>
            <style>{`
                .ag-summary {
                    display:flex;
                    align-items:center;
                    justify-content:space-between;
                    gap:1rem;
                    flex-wrap:wrap;
                    margin-bottom:1.1rem;
                }

                .ag-summary-title {
                    display:flex;
                    align-items:center;
                    gap:.85rem;
                    min-width:0;
                }

                .ag-summary-title h3 {
                    margin:0;
                    font-size:1.05rem;
                    line-height:1.2;
                }

                .ag-summary-icon {
                    width:42px;
                    height:42px;
                    border-radius:12px;
                    flex:0 0 auto;
                    display:inline-flex;
                    align-items:center;
                    justify-content:center;
                    background:rgba(124,58,237,.12);
                    color:#7c3aed;
                    font-size:1.15rem;
                }

                .ag-summary-sub {
                    margin:.25rem 0 0;
                    font-size:.8rem;
                    color:var(--muted);
                    display:flex;
                    align-items:center;
                    gap:.5rem;
                    flex-wrap:wrap;
                }

                .ag-summary-sub .dot {
                    width:3px;
                    height:3px;
                    border-radius:50%;
                    background:var(--muted);
                    opacity:.6;
                }

                .ag-summary-sub strong {
                    color:var(--text);
                    font-weight:600;
                }

                .ag-card {
                    padding:1.35rem 1.5rem;
                    display:flex;
                    flex-direction:column;
                    gap:.9rem;
                    transition:border-color .15s ease,box-shadow .15s ease;
                }

                .ag-card:hover {
                    box-shadow:0 6px 20px rgba(15,23,42,.07);
                }

                .ag-card.is-disabled {
                    opacity:.78;
                }

                .ag-head {
                    display:flex;
                    align-items:flex-start;
                    gap:.85rem;
                }

                .ag-icon {
                    width:46px;
                    height:46px;
                    border-radius:14px;
                    flex:0 0 auto;
                    display:inline-flex;
                    align-items:center;
                    justify-content:center;
                    font-size:1.25rem;
                }

                .ag-head-body {
                    min-width:0;
                    flex:1 1 auto;
                }

                .ag-name {
                    margin:0;
                    font-size:1rem;
                    font-weight:700;
                    line-height:1.25;
                }

                .ag-id {
                    font-size:.72rem;
                    color:var(--muted);
                    margin-top:.1rem;
                }

                .ag-status {
                    display:inline-flex;
                    align-items:center;
                    gap:.35rem;
                    font-size:.72rem;
                    font-weight:600;
                    padding:.2rem .6rem;
                    border-radius:999px;
                    white-space:nowrap;
                }

                .ag-status.on {
                    color:#059669;
                    background:rgba(5,150,105,.12);
                    border:1px solid rgba(5,150,105,.3);
                }

                .ag-status.off {
                    color:#6b7280;
                    background:rgba(107,114,128,.12);
                    border:1px solid rgba(107,114,128,.3);
                }

                .ag-desc {
                    margin:0;
                    font-size:.85rem;
                    line-height:1.55;
                    color:var(--muted);
                }

                .ag-stats {
                    display:flex;
                    gap:1.25rem;
                    flex-wrap:wrap;
                }

                .ag-stat {
                    display:flex;
                    flex-direction:column;
                    gap:.15rem;
                    min-width:0;
                }

                .ag-stat-label {
                    font-size:.68rem;
                    text-transform:uppercase;
                    letter-spacing:.07em;
                    font-weight:600;
                    color:var(--muted);
                }

                .ag-stat-value {
                    font-size:.95rem;
                    font-weight:700;
                    display:inline-flex;
                    align-items:center;
                    gap:.35rem;
                }

                .ag-bar {
                    height:6px;
                    border-radius:999px;
                    overflow:hidden;
                    background:rgba(107,114,128,.15);
                }

                .ag-bar-fill {
                    height:100%;
                    border-radius:999px;
                    transition:width .3s ease;
                }

                .ag-tags {
                    display:flex;
                    align-items:center;
                    gap:.5rem;
                    flex-wrap:wrap;
                }

                .ag-tag {
                    display:inline-flex;
                    align-items:center;
                    gap:.3rem;
                    font-size:.72rem;
                    font-weight:600;
                    padding:.18rem .55rem;
                    border-radius:999px;
                    white-space:nowrap;
                }

                .ag-meta {
                    font-size:.74rem;
                    color:var(--muted);
                    display:inline-flex;
                    align-items:center;
                    gap:.3rem;
                }

                .ag-actions {
                    display:flex;
                    gap:.5rem;
                    flex-wrap:wrap;
                    align-items:center;
                    padding-top:.3rem;
                }

                .ag-btn {
                    display:inline-flex;
                    align-items:center;
                    gap:.4rem;
                    padding:.48rem .9rem;
                    border-radius:9px;
                    font-size:.8rem;
                    font-weight:600;
                    border:1px solid var(--line);
                    background:transparent;
                    color:var(--text);
                    cursor:pointer;
                    transition:color .15s ease,border-color .15s ease,background .15s ease,opacity .15s ease;
                }

                .ag-btn:hover:not(:disabled) {
                    border-color:rgba(37,99,235,.4);
                    color:#2563eb;
                    background:rgba(37,99,235,.06);
                }

                .ag-btn:disabled {
                    opacity:.55;
                    cursor:not-allowed;
                }

                .ag-btn-primary {
                    background:#2563eb;
                    border-color:#2563eb;
                    color:#fff;
                }

                .ag-btn-primary:hover:not(:disabled) {
                    background:#1d4ed8;
                    border-color:#1d4ed8;
                    color:#fff;
                }

                .ag-spin {
                    animation:ag-spin .9s linear infinite;
                }

                @keyframes ag-spin {
                    to { transform:rotate(360deg); }
                }

                .ag-empty {
                    display:flex;
                    flex-direction:column;
                    align-items:center;
                    gap:.5rem;
                    padding:3rem 1rem;
                    text-align:center;
                    color:var(--muted);
                }

                .ag-empty i {
                    font-size:2.1rem;
                    opacity:.45;
                }

                .ag-empty-title {
                    font-weight:600;
                    color:var(--text);
                }

                .ag-cal {
                    padding:1.25rem 1.5rem;
                    margin-bottom:1.1rem;
                }

                .ag-cal-head {
                    display:flex;
                    align-items:flex-start;
                    justify-content:space-between;
                    gap:1rem;
                    flex-wrap:wrap;
                }

                .ag-cal-title {
                    display:flex;
                    align-items:center;
                    gap:.85rem;
                    min-width:0;
                }

                .ag-cal-icon {
                    width:44px;
                    height:44px;
                    border-radius:12px;
                    flex:0 0 auto;
                    display:inline-flex;
                    align-items:center;
                    justify-content:center;
                    background:rgba(37,99,235,.12);
                    color:#2563eb;
                    font-size:1.2rem;
                }

                .ag-cal-title h3 {
                    margin:0;
                    font-size:1.05rem;
                    line-height:1.2;
                }

                .ag-cal-sub {
                    margin:.3rem 0 0;
                    font-size:.8rem;
                    color:var(--muted);
                    display:flex;
                    align-items:center;
                    gap:.5rem;
                    flex-wrap:wrap;
                }

                .ag-cal-sub .dot {
                    width:3px;
                    height:3px;
                    border-radius:50%;
                    background:var(--muted);
                    opacity:.6;
                }

                .ag-pill {
                    display:inline-flex;
                    align-items:center;
                    gap:.35rem;
                    font-size:.72rem;
                    font-weight:600;
                    padding:.2rem .6rem;
                    border-radius:999px;
                    white-space:nowrap;
                }

                .ag-pill.on {
                    color:#059669;
                    background:rgba(5,150,105,.12);
                    border:1px solid rgba(5,150,105,.3);
                }

                .ag-pill.off {
                    color:#dc2626;
                    background:rgba(220,38,38,.1);
                    border:1px solid rgba(220,38,38,.3);
                }

                .ag-pill.program {
                    color:#7c3aed;
                    background:rgba(124,58,237,.12);
                    border:1px solid rgba(124,58,237,.25);
                }

                .ag-cal-grid {
                    margin-top:1.1rem;
                    display:grid;
                    gap:.9rem;
                    grid-template-columns:repeat(auto-fit,minmax(220px,1fr));
                }

                .ag-cal-block {
                    background:rgba(107,114,128,.06);
                    border-radius:12px;
                    padding:.85rem 1rem;
                    display:flex;
                    flex-direction:column;
                    gap:.35rem;
                }

                .ag-cal-block-title {
                    font-size:.68rem;
                    text-transform:uppercase;
                    letter-spacing:.07em;
                    font-weight:700;
                    color:var(--muted);
                }

                .ag-cal-block-body {
                    font-size:.82rem;
                    line-height:1.45;
                }

                .ag-cal-block-body strong {
                    color:var(--text);
                }

                .ag-cal-hash {
                    font-size:.72rem;
                    color:#2563eb;
                    font-weight:600;
                    word-break:break-word;
                }

                .ag-cal-days {
                    display:flex;
                    gap:.3rem;
                    flex-wrap:wrap;
                }

                .ag-cal-day {
                    font-size:.68rem;
                    font-weight:700;
                    padding:.18rem .5rem;
                    border-radius:6px;
                    background:rgba(37,99,235,.1);
                    color:#2563eb;
                }

                .ag-cal-list {
                    margin-top:1rem;
                    display:flex;
                    flex-direction:column;
                    gap:.4rem;
                }

                .ag-cal-row {
                    display:flex;
                    align-items:flex-start;
                    gap:.75rem;
                    padding:.55rem .75rem;
                    border-radius:10px;
                    background:rgba(107,114,128,.06);
                }

                .ag-cal-row-time {
                    font-size:.72rem;
                    color:var(--muted);
                    min-width:120px;
                    font-variant-numeric:tabular-nums;
                }

                .ag-cal-row-body {
                    flex:1 1 auto;
                    font-size:.8rem;
                    line-height:1.5;
                    min-width:0;
                }

                .ag-cal-row-area {
                    font-weight:700;
                    color:#7c3aed;
                    margin-right:.4rem;
                }

                .ag-cal-row-platforms {
                    font-size:.7rem;
                    color:var(--muted);
                    white-space:nowrap;
                    display:inline-flex;
                    align-items:center;
                    gap:.25rem;
                }

                .ag-cal-empty {
                    padding:1rem;
                    text-align:center;
                    font-size:.82rem;
                    color:var(--muted);
                    font-style:italic;
                }

                .ag-cal-error {
                    margin-top:.85rem;
                    font-size:.75rem;
                    color:#dc2626;
                    display:flex;
                    align-items:center;
                    gap:.4rem;
                }

                .ag-cal-foot {
                    margin-top:.9rem;
                    display:flex;
                    align-items:center;
                    justify-content:space-between;
                    gap:.5rem;
                    flex-wrap:wrap;
                    font-size:.72rem;
                    color:var(--muted);
                }

                .ag-editor {
                    margin-top:1.2rem;
                    padding:1rem;
                    border:1px solid var(--line);
                    border-radius:12px;
                }

                .ag-editor h4 {
                    margin:0 0 .9rem;
                    font-size:.95rem;
                }

                .ag-form-grid {
                    display:grid;
                    grid-template-columns:repeat(auto-fit,minmax(200px,1fr));
                    gap:.9rem;
                }

                .ag-field {
                    display:flex;
                    flex-direction:column;
                    gap:.35rem;
                    min-width:0;
                }

                .ag-field label {
                    font-size:.75rem;
                    font-weight:700;
                    color:var(--muted);
                }

                .ag-field input,
                .ag-field select,
                .ag-field textarea {
                    width:100%;
                    border:1px solid var(--line);
                    border-radius:8px;
                    padding:.62rem .7rem;
                    background:var(--surface,transparent);
                    color:var(--text);
                    font:inherit;
                    font-size:.84rem;
                }

                .ag-field textarea {
                    min-height:92px;
                    resize:vertical;
                }

                .ag-day-options {
                    display:flex;
                    gap:.45rem;
                    flex-wrap:wrap;
                }

                .ag-day-option {
                    display:inline-flex;
                    align-items:center;
                    gap:.35rem;
                    border:1px solid var(--line);
                    border-radius:8px;
                    padding:.45rem .55rem;
                    font-size:.75rem;
                    cursor:pointer;
                }

                .ag-day-option input {
                    width:auto;
                    margin:0;
                }

                .ag-plan-result {
                    margin-top:1rem;
                    border:1px solid var(--line);
                    border-radius:12px;
                    padding:1rem;
                }

                .ag-plan-counts {
                    display:grid;
                    grid-template-columns:repeat(auto-fit,minmax(110px,1fr));
                    gap:.6rem;
                    margin:.8rem 0;
                }

                .ag-plan-count {
                    padding:.7rem;
                    border-radius:9px;
                    background:rgba(107,114,128,.07);
                }

                .ag-plan-count strong {
                    display:block;
                    font-size:1.3rem;
                }

                .ag-plan-count span {
                    font-size:.7rem;
                    color:var(--muted);
                }

                .ag-reasons {
                    margin:.5rem 0 0;
                    padding-left:1.2rem;
                    font-size:.78rem;
                    line-height:1.6;
                    color:var(--muted);
                }

                /* Actual calendar event display */

                .ag-event-list {
                    display:flex;
                    flex-direction:column;
                    gap:.65rem;
                    margin-top:.4rem;
                }

                .ag-event {
                    display:flex;
                    align-items:flex-start;
                    gap:.8rem;
                    padding:.8rem;
                    border:1px solid var(--line);
                    border-radius:10px;
                    background:rgba(107,114,128,.04);
                }

                .ag-event-date {
                    min-width:115px;
                    font-size:.75rem;
                    font-weight:700;
                    color:#2563eb;
                }

                .ag-event-body {
                    flex:1;
                    min-width:0;
                    font-size:.82rem;
                    line-height:1.5;
                }

                .ag-event-title {
                    font-weight:700;
                    color:var(--text);
                }

                .ag-event-meta {
                    display:flex;
                    flex-wrap:wrap;
                    gap:.35rem;
                    margin-top:.4rem;
                }

                .ag-event-status {
                    display:inline-flex;
                    align-items:center;
                    padding:.15rem .5rem;
                    border-radius:999px;
                    font-size:.67rem;
                    font-weight:700;
                    background:rgba(107,114,128,.12);
                    color:var(--muted);
                }

                .ag-event-status.past {
                    background:rgba(107,114,128,.14);
                    color:#6b7280;
                }

                .ag-event-status.upcoming {
                    background:rgba(5,150,105,.12);
                    color:#059669;
                }

                .ag-event-status.pending {
                    background:rgba(217,119,6,.12);
                    color:#d97706;
                }

                .ag-event-note {
                    margin-top:.3rem;
                    font-size:.75rem;
                    color:var(--muted);
                }

                @media (max-width:640px) {
                    .ag-card {
                        padding:1.15rem 1.25rem;
                    }

                    .ag-stats {
                        gap:.9rem;
                    }

                    .ag-cal {
                        padding:1.15rem 1.25rem;
                    }

                    .ag-cal-row {
                        flex-direction:column;
                        gap:.3rem;
                    }

                    .ag-cal-row-time {
                        min-width:0;
                    }

                    .ag-event {
                        flex-direction:column;
                        gap:.3rem;
                    }
                }
            `}</style>

            {calendar && (
                <div className="card ag-cal">
                    <div className="ag-cal-head">
                        <div className="ag-cal-title">
                            <span className="ag-cal-icon" aria-hidden="true">
                                <i className={`bi ${programAreaIcon(theme.programArea)}`} />
                            </span>

                            <div>
                                <h3>Content calendar</h3>

                                <p className="ag-cal-sub">
                                    <span>
                                        <strong>
                                            {theme.monthName} {selectedYear}
                                        </strong>{" "}
                                        focus
                                    </span>

                                    <span className="dot" />

                                    <span className="ag-pill program">
                                        {theme.programArea}
                                    </span>

                                    <span className="dot" />

                                    <span>
                                        Scheduler:{" "}
                                        <span className={`ag-pill ${scheduler?.running ? "on" : "off"}`}>
                                            <i className={`bi ${scheduler?.running ? "bi-check-circle-fill" : "bi-pause-circle-fill"}`} />
                                            {scheduler?.running ? "running" : "stopped"}
                                        </span>
                                    </span>
                                </p>
                            </div>
                        </div>

                        <div className="ag-actions" style={{ paddingTop: 0 }}>
                            <button
                                type="button"
                                className="ag-btn ag-btn-primary"
                                onClick={saveCalendar}
                                disabled={!isAdmin || savingCalendar}
                                title={!isAdmin ? "Admin only" : undefined}
                            >
                                <i className={`bi ${savingCalendar ? "bi-arrow-repeat ag-spin" : "bi-save"}`} />
                                {savingCalendar ? "Saving…" : "Save calendar"}
                            </button>

                            <button
                                type="button"
                                className="ag-btn ag-btn-primary"
                                onClick={generatePlan}
                                disabled={!isAdmin || planning}
                                title={!isAdmin ? "Admin only" : undefined}
                            >
                                <i className={`bi ${planning ? "bi-arrow-repeat ag-spin" : "bi-stars"}`} />
                                {planning ? "Generating…" : "Generate selected month"}
                            </button>

                            <button
                                type="button"
                                className="ag-btn"
                                onClick={toggleScheduler}
                                disabled={!isAdmin || schedulerBusy}
                                title={!isAdmin ? "Admin only" : undefined}
                            >
                                <i className={`bi ${schedulerBusy
                                    ? "bi-arrow-repeat ag-spin"
                                    : scheduler?.running
                                        ? "bi-stop-circle"
                                        : "bi-play-circle"
                                    }`} />

                                {scheduler?.running
                                    ? "Stop auto-scheduler"
                                    : "Start auto-scheduler"}
                            </button>
                        </div>
                    </div>

                    <div className="ag-editor">
                        <h4>Monthly calendar settings</h4>

                        <div className="ag-form-grid">
                            <div className="ag-field">
                                <label htmlFor="calendar-month">
                                    Month
                                </label>

                                <select
                                    id="calendar-month"
                                    value={selectedMonth}
                                    onChange={(e) => {
                                        setSelectedMonth(Number(e.target.value));
                                        setPlanResult(null);
                                    }}
                                >
                                    {MONTH_NAMES.map((month, index) => (
                                        <option key={month} value={index}>
                                            {month}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div className="ag-field">
                                <label htmlFor="calendar-year">
                                    Year
                                </label>

                                <select
                                    id="calendar-year"
                                    value={selectedYear}
                                    onChange={(e) => {
                                        setSelectedYear(Number(e.target.value));
                                        setPlanResult(null);
                                    }}
                                >
                                    {years.map((year) => (
                                        <option key={year} value={year}>
                                            {year}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div className="ag-field">
                                <label htmlFor="calendar-area">
                                    Program area
                                </label>

                                <select
                                    id="calendar-area"
                                    value={theme.programArea}
                                    onChange={(e) =>
                                        updateSelectedMonth((m) => ({
                                            ...m,
                                            programArea: e.target.value,
                                        }))
                                    }
                                >
                                    {(programAreas.length
                                        ? programAreas
                                        : [
                                            "Maternal Health Services",
                                            "Child Nutrition and Education",
                                            "Community Outreach",
                                            "Women Empowerment",
                                        ]
                                    ).map((area) => (
                                        <option key={area} value={area}>
                                            {area}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            <div className="ag-field">
                                <label htmlFor="calendar-event">
                                    Monthly event or campaign
                                </label>

                                <input
                                    id="calendar-event"
                                    value={theme.event}
                                    placeholder="Enter an event or campaign (optional)"
                                    onChange={(e) =>
                                        updateSelectedMonth((m) => ({
                                            ...m,
                                            event: e.target.value,
                                        }))
                                    }
                                />
                            </div>

                            <div className="ag-field">
                                <label htmlFor="calendar-themes">
                                    Themes (one per line)
                                </label>

                                <textarea
                                    id="calendar-themes"
                                    value={themeList.join("\n")}
                                    placeholder={
                                        "Child nutrition education\nFamily wellbeing\nCommunity awareness"
                                    }
                                    onChange={(e) =>
                                        updateSelectedMonth((m) => ({
                                            ...m,
                                            themes: splitLines(e.target.value),
                                        }))
                                    }
                                />
                            </div>

                            <div className="ag-field">
                                <label htmlFor="calendar-hashtags">
                                    Hashtags (one per line or separated by spaces)
                                </label>

                                <textarea
                                    id="calendar-hashtags"
                                    value={hashtags.join("\n")}
                                    placeholder={
                                        "#HHHealingHearts\n#CommunityCare"
                                    }
                                    onChange={(e) =>
                                        updateSelectedMonth((m) => ({
                                            ...m,
                                            hashtags: e.target.value
                                                .split(/[\n\s]+/)
                                                .map((v) => v.trim())
                                                .filter(Boolean)
                                                .map((v) =>
                                                    v.startsWith("#")
                                                        ? v
                                                        : `#${v}`
                                                ),
                                        }))
                                    }
                                />
                            </div>

                            <div className="ag-field">
                                <label htmlFor="calendar-time">
                                    Posting time (Ghana time)
                                </label>

                                <select
                                    id="calendar-time"
                                    value={theme.postHour}
                                    onChange={(e) =>
                                        updateSelectedMonth((m) => ({
                                            ...m,
                                            postHour: Number(e.target.value),
                                        }))
                                    }
                                >
                                    {Array.from(
                                        { length: 24 },
                                        (_, hour) => (
                                            <option key={hour} value={hour}>
                                                {String(hour).padStart(2, "0")}:00
                                            </option>
                                        )
                                    )}
                                </select>
                            </div>
                        </div>

                        <div
                            className="ag-field"
                            style={{ marginTop: "1rem" }}
                        >
                            <label>Posting days</label>

                            <div className="ag-day-options">
                                {DAY_LABELS.map((day, index) => (
                                    <label
                                        className="ag-day-option"
                                        key={day}
                                    >
                                        <input
                                            type="checkbox"
                                            checked={postDays.includes(index)}
                                            onChange={(e) =>
                                                updateSelectedMonth((m) => ({
                                                    ...m,
                                                    postDays: e.target.checked
                                                        ? [
                                                            ...m.postDays,
                                                            index,
                                                        ].sort((a, b) => a - b)
                                                        : m.postDays.filter(
                                                            (d) => d !== index
                                                        ),
                                                }))
                                            }
                                        />

                                        {day}
                                    </label>
                                ))}
                            </div>
                        </div>

                        {!isAdmin && (
                            <p className="small" style={{ marginTop: ".8rem" }}>
                                You can view the calendar, but only an administrator can edit or save settings.
                            </p>
                        )}
                    </div>

                    <div className="ag-cal-grid">
                        <div className="ag-cal-block">
                            <span className="ag-cal-block-title">
                                Themes this month
                            </span>

                            <div className="ag-cal-block-body">
                                {themeList.length > 0
                                    ? themeList.join(" · ")
                                    : "No themes configured yet."}
                            </div>
                        </div>

                        <div className="ag-cal-block">
                            <span className="ag-cal-block-title">
                                Posting days
                            </span>

                            <div className="ag-cal-days">
                                {postDays.length > 0
                                    ? postDays.map((day) => (
                                        <span
                                            key={day}
                                            className="ag-cal-day"
                                        >
                                            {DAY_LABELS[day].slice(0, 3)}
                                        </span>
                                    ))
                                    : (
                                        <span className="small">
                                            No posting days configured
                                        </span>
                                    )}

                                <span
                                    className="ag-cal-day"
                                    style={{
                                        background: "rgba(5,150,105,.12)",
                                        color: "#059669",
                                    }}
                                >
                                    {String(theme.postHour).padStart(2, "0")}:00
                                </span>
                            </div>
                        </div>

                        <div className="ag-cal-block">
                            <span className="ag-cal-block-title">
                                Hashtags
                            </span>

                            <div className="ag-cal-hash">
                                {hashtags.length > 0
                                    ? hashtags.join(" ")
                                    : "No hashtags configured"}
                            </div>
                        </div>

                        <div className="ag-cal-block">
                            <span className="ag-cal-block-title">
                                Monthly event
                            </span>

                            <div className="ag-cal-block-body">
                                {theme.event ||
                                    "No event or campaign entered."}
                            </div>
                        </div>
                    </div>

                    {/* Actual events for the selected month */}

                    <div className="ag-cal-list">
                        <div className="ag-cal-block-title">
                            Actual events for {theme.monthName} {selectedYear}
                        </div>

                        {events.length === 0 ? (
                            <div className="ag-cal-empty">
                                No event records were returned for this month.
                            </div>
                        ) : (
                            <div className="ag-event-list">
                                {events.map((event, index) => (
                                    <div
                                        className="ag-event"
                                        key={event.id ?? `${event.event}-${index}`}
                                    >
                                        <div className="ag-event-date">
                                            <i className="bi bi-calendar-event" />{" "}
                                            {event.dateLabel ||
                                                event.eventDate ||
                                                "Date to be confirmed"}
                                        </div>

                                        <div className="ag-event-body">
                                            <div className="ag-event-title">
                                                {event.event}
                                            </div>

                                            {event.theme && (
                                                <div>{event.theme}</div>
                                            )}

                                            {event.programAreas?.length > 0 && (
                                                <div className="ag-event-note">
                                                    {event.programAreas.join(" · ")}
                                                </div>
                                            )}

                                            {event.activityNotes && (
                                                <div className="ag-event-note">
                                                    {event.activityNotes}
                                                </div>
                                            )}

                                            <div className="ag-event-meta">
                                                <span
                                                    className={`ag-event-status ${eventStatusClass(event)}`}
                                                >
                                                    {eventStatusLabel(event)}
                                                </span>

                                                {event.canSchedule && !event.isPast && (
                                                    <span className="ag-event-status upcoming">
                                                        Eligible for scheduling
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    {calendarError && (
                        <div className="ag-cal-error">
                            <i className="bi bi-exclamation-triangle-fill" />
                            {calendarError}
                        </div>
                    )}

                    {planResult && (
                        <div className="ag-plan-result">
                            <strong>
                                Plan generation results — {theme.monthName} {selectedYear}
                            </strong>

                            <div className="ag-plan-counts">
                                <div className="ag-plan-count">
                                    <strong>{planResult.slotsFound}</strong>
                                    <span>Available slots</span>
                                </div>

                                <div className="ag-plan-count">
                                    <strong>{planResult.planned}</strong>
                                    <span>Posts created</span>
                                </div>

                                <div className="ag-plan-count">
                                    <strong>{planResult.skipped}</strong>
                                    <span>Skipped</span>
                                </div>

                                <div className="ag-plan-count">
                                    <strong>{planResult.failed}</strong>
                                    <span>Failed</span>
                                </div>

                                <div className="ag-plan-count">
                                    <strong>{planResult.needsReview ?? 0}</strong>
                                    <span>Needs human review</span>
                                </div>
                            </div>

                            {planResult.errors.length > 0 && (
                                <>
                                    <strong style={{ fontSize: ".8rem" }}>
                                        Errors and reasons
                                    </strong>

                                    <ul className="ag-reasons">
                                        {planResult.errors.map(
                                            (reason, index) => (
                                                <li key={`error-${index}`}>
                                                    {reason}
                                                </li>
                                            )
                                        )}
                                    </ul>
                                </>
                            )}

                            {planResult.reasons &&
                                planResult.reasons.length > 0 && (
                                    <>
                                        <strong style={{ fontSize: ".8rem" }}>
                                            Skipped slot reasons
                                        </strong>

                                        <ul className="ag-reasons">
                                            {planResult.reasons.map(
                                                (reason, index) => (
                                                    <li key={`reason-${index}`}>
                                                        {reason}
                                                    </li>
                                                )
                                            )}
                                        </ul>
                                    </>
                                )}

                            {planResult.slotsFound === 0 && (
                                <p className="small">
                                    No future posting slots were found for this month. Check the selected posting days and month.
                                </p>
                            )}
                        </div>
                    )}

                    <div className="ag-cal-list">
                        <div className="ag-cal-block-title">
                            Scheduled posts for {theme.monthName}
                        </div>

                        {scheduledPosts.length === 0 ? (
                            <div className="ag-cal-empty">
                                No scheduled posts are currently available for this month.
                            </div>
                        ) : (
                            scheduledPosts.slice(0, 12).map((post) => (
                                <div
                                    key={post.id}
                                    className="ag-cal-row"
                                >
                                    <span className="ag-cal-row-time">
                                        <i className="bi bi-clock" />{" "}
                                        {formatScheduled(post.scheduled_for)}
                                    </span>

                                    <span className="ag-cal-row-body">
                                        {post.external_ids?.program_area && (
                                            <span className="ag-cal-row-area">
                                                [{post.external_ids.program_area}]
                                            </span>
                                        )}

                                        {(post.content ?? "").slice(0, 120)}

                                        {(post.content ?? "").length > 120
                                            ? "…"
                                            : ""}

                                        <span className="small">
                                            {" · "}{post.status}
                                        </span>
                                    </span>

                                    <span className="ag-cal-row-platforms">
                                        {(post.platforms ?? []).includes("facebook") && (
                                            <i className="bi bi-facebook" />
                                        )}

                                        {(post.platforms ?? []).includes("instagram") && (
                                            <i className="bi bi-instagram" />
                                        )}

                                        {post.media_url && (
                                            <i className="bi bi-image" />
                                        )}
                                    </span>
                                </div>
                            ))
                        )}
                    </div>

                    {scheduler?.lastError && (
                        <div className="ag-cal-error">
                            <i className="bi bi-exclamation-triangle-fill" />
                            {scheduler.lastError}
                        </div>
                    )}

                    {scheduler?.lastRunAt && (
                        <div className="ag-cal-foot">
                            <span>
                                Last scheduler run{" "}
                                {relativeTime(scheduler.lastRunAt)}

                                {scheduler.lastResult && (
                                    <>
                                        {" · "}
                                        {scheduler.lastResult.planned} planned,{" "}
                                        {scheduler.lastResult.published} published
                                    </>
                                )}
                            </span>

                            <span>
                                {upcomingSlots.length} upcoming slot
                                {upcomingSlots.length === 1 ? "" : "s"}
                            </span>
                        </div>
                    )}
                </div>
            )}

            <div className="ag-summary">
                <div className="ag-summary-title">
                    <span className="ag-summary-icon" aria-hidden="true">
                        <i className="bi bi-robot" />
                    </span>

                    <div>
                        <h3>AI agents</h3>

                        <p className="ag-summary-sub">
                            <span>
                                <strong>{agents.length}</strong>{" "}
                                {agents.length === 1 ? "agent" : "agents"}
                            </span>

                            <span className="dot" />

                            <span>
                                <strong>{enabledCount}</strong> enabled
                            </span>

                            {!isAdmin && (
                                <>
                                    <span className="dot" />
                                    <span>
                                        read-only · admin required to toggle
                                    </span>
                                </>
                            )}
                        </p>
                    </div>
                </div>
            </div>

            {agents.length === 0 ? (
                <div className="card">
                    <div className="ag-empty">
                        <i className="bi bi-robot" />

                        <div className="ag-empty-title">
                            No agents configured
                        </div>

                        <div className="small">
                            Automation agents will appear here once created.
                        </div>
                    </div>
                </div>
            ) : (
                <div className="grid cols-2">
                    {agents.map((agent) => {
                        const visual = agentVisual(agent.id);
                        const mode = modeStyle(agent.mode);
                        const rate = Number(agent.success_rate) || 0;
                        const rateColor = successColor(rate);
                        const isRunning = busy === agent.id;

                        const canRun =
                            agent.id === "publishing" ||
                            agent.id === "engagement";

                        return (
                            <article
                                key={agent.id}
                                className={`card ag-card${agent.enabled ? "" : " is-disabled"}`}
                            >
                                <div className="ag-head">
                                    <span
                                        className="ag-icon"
                                        style={{
                                            background: visual.soft,
                                            color: visual.color,
                                        }}
                                        aria-hidden="true"
                                    >
                                        <i className={`bi ${visual.icon}`} />
                                    </span>

                                    <div className="ag-head-body">
                                        <h3 className="ag-name">
                                            {agent.name}
                                        </h3>

                                        <div className="ag-id">
                                            {agent.id}
                                        </div>
                                    </div>

                                    <span
                                        className={`ag-status ${agent.enabled ? "on" : "off"}`}
                                    >
                                        <i className={`bi ${agent.enabled
                                            ? "bi-check-circle-fill"
                                            : "bi-pause-circle-fill"
                                            }`} />

                                        {agent.enabled ? "Enabled" : "Disabled"}
                                    </span>
                                </div>

                                <p className="ag-desc">
                                    {agent.description}
                                </p>

                                <div className="ag-stats">
                                    <div className="ag-stat">
                                        <span className="ag-stat-label">
                                            Tasks today
                                        </span>

                                        <span className="ag-stat-value">
                                            <i
                                                className="bi bi-list-task"
                                                style={{ color: visual.color }}
                                            />

                                            {(Number(agent.tasks_today) || 0).toLocaleString()}
                                        </span>
                                    </div>

                                    <div
                                        className="ag-stat"
                                        style={{ flex: 1, minWidth: 120 }}
                                    >
                                        <span className="ag-stat-label">
                                            Success rate
                                        </span>

                                        <span
                                            className="ag-stat-value"
                                            style={{ color: rateColor }}
                                        >
                                            {rate}%
                                        </span>

                                        <div className="ag-bar">
                                            <div
                                                className="ag-bar-fill"
                                                style={{
                                                    width: `${Math.max(0, Math.min(100, rate))}%`,
                                                    background: rateColor,
                                                }}
                                            />
                                        </div>
                                    </div>
                                </div>

                                <div className="ag-tags">
                                    <span
                                        className="ag-tag"
                                        style={{
                                            color: mode.color,
                                            background: mode.soft,
                                        }}
                                    >
                                        <i className={`bi ${mode.icon}`} />
                                        {mode.label}
                                    </span>

                                    {agent.last_run_at && (
                                        <span
                                            className="ag-meta"
                                            title={new Date(
                                                agent.last_run_at
                                            ).toLocaleString()}
                                        >
                                            <i className="bi bi-clock-history" />
                                            Last run{" "}
                                            {relativeTime(agent.last_run_at)}
                                        </span>
                                    )}
                                </div>

                                <div className="ag-actions">
                                    {canRun && (
                                        <button
                                            type="button"
                                            className="ag-btn ag-btn-primary"
                                            onClick={() =>
                                                run(
                                                    agent.id as
                                                    | "publishing"
                                                    | "engagement"
                                                )
                                            }
                                            disabled={
                                                isRunning ||
                                                !agent.enabled
                                            }
                                            title={
                                                !agent.enabled
                                                    ? "Enable this agent to run it"
                                                    : undefined
                                            }
                                        >
                                            <i className={`bi ${isRunning
                                                ? "bi-arrow-repeat ag-spin"
                                                : "bi-play-fill"
                                                }`} />

                                            {isRunning
                                                ? "Running…"
                                                : "Run now"}
                                        </button>
                                    )}

                                    <button
                                        type="button"
                                        className="ag-btn"
                                        onClick={() => toggle(agent)}
                                        disabled={!isAdmin}
                                        title={
                                            !isAdmin
                                                ? "Admin only"
                                                : undefined
                                        }
                                    >
                                        <i className={`bi ${agent.enabled
                                            ? "bi-pause-circle"
                                            : "bi-play-circle"
                                            }`} />

                                        {agent.enabled
                                            ? "Disable"
                                            : "Enable"}
                                    </button>
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}
        </>
    );
}
