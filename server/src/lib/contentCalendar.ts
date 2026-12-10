export const CORE_PROGRAM_AREAS = [
    "Maternal Health Services",
    "Child Nutrition and Education",
    "Community Advocacy and Campaigns",
    "Women Empowerment",
] as const;

export type ProgramArea = (typeof CORE_PROGRAM_AREAS)[number];

export interface MonthlyTheme {
    monthIndex: number;
    monthName: string;
    programArea: ProgramArea;
    themes: string[];
    hashtags: string[];
    postDays: number[];   // 0=Sun … 6=Sat
    postHour: number;     // local hour
}

export const MONTHLY_THEMES: MonthlyTheme[] = [
    {
        monthIndex: 0, monthName: "January",
        programArea: "Women Empowerment",
        themes: ["New year, new strength for women and girls", "Setting goals and breaking barriers", "Starting the year with hope"],
        hashtags: ["#WomenEmpowerment", "#NewYearGoals", "#HealingHearts"],
        postDays: [1, 3, 5], postHour: 10
    },

    {
        monthIndex: 1, monthName: "February",
        programArea: "Maternal Health Services",
        themes: ["Heart health for mothers", "Love starts with self-care during pregnancy", "Supporting healthy pregnancies"],
        hashtags: ["#MaternalHealth", "#HeartMonth", "#HealingHearts"],
        postDays: [1, 3, 5], postHour: 10
    },

    {
        monthIndex: 2, monthName: "March",
        programArea: "Child Nutrition and Education",
        themes: ["National Nutrition Month: healthy meals for kids", "Reading and learning together", "Nourishing young minds"],
        hashtags: ["#ChildNutrition", "#Education", "#NutritionMonth"],
        postDays: [1, 3, 5], postHour: 10
    },

    {
        monthIndex: 3, monthName: "April",
        programArea: "Community Advocacy and Campaigns",
        themes: ["Earth Month: healthy communities, healthy families", "Volunteer appreciation", "Advocacy for change"],
        hashtags: ["#CommunityAdvocacy", "#EarthMonth", "#Volunteer"],
        postDays: [1, 3, 5], postHour: 10
    },

    {
        monthIndex: 4, monthName: "May",
        programArea: "Maternal Health Services",
        themes: ["Celebrating mothers and mother figures", "Mental health during motherhood", "Postpartum care matters"],
        hashtags: ["#MothersDay", "#MaternalHealth", "#HealingHearts"],
        postDays: [1, 3, 5], postHour: 10
    },

    {
        monthIndex: 5, monthName: "June",
        programArea: "Child Nutrition and Education",
        themes: ["Summer reading programs", "Healthy summer snacks for kids", "Father figures and family nutrition"],
        hashtags: ["#SummerReading", "#ChildNutrition", "#HealingHearts"],
        postDays: [1, 3, 5], postHour: 10
    },

    {
        monthIndex: 6, monthName: "July",
        programArea: "Community Advocacy and Campaigns",
        themes: ["Summer community drives", "Advocacy in action", "Neighborhood partnerships"],
        hashtags: ["#CommunityAdvocacy", "#SummerCampaign", "#HealingHearts"],
        postDays: [1, 3, 5], postHour: 10
    },

    {
        monthIndex: 7, monthName: "August",
        programArea: "Women Empowerment",
        themes: ["Back-to-school for moms returning to work", "Women-owned business spotlight", "Women's health and wellness"],
        hashtags: ["#WomenEmpowerment", "#BackToSchool", "#HealingHearts"],
        postDays: [1, 3, 5], postHour: 10
    },

    {
        monthIndex: 8, monthName: "September",
        programArea: "Child Nutrition and Education",
        themes: ["Back-to-school nutrition", "Homework help and tutoring", "Healthy breakfasts for focus"],
        hashtags: ["#BackToSchool", "#ChildNutrition", "#Education"],
        postDays: [1, 3, 5], postHour: 10
    },

    {
        monthIndex: 9, monthName: "October",
        programArea: "Maternal Health Services",
        themes: ["Breast Cancer Awareness Month", "Maternal mental health", "Preventive care for mothers"],
        hashtags: ["#BreastCancerAwareness", "#MaternalHealth", "#HealingHearts"],
        postDays: [1, 3, 5], postHour: 10
    },

    {
        monthIndex: 10, monthName: "November",
        programArea: "Community Advocacy and Campaigns",
        themes: ["Gratitude and giving", "Community advocacy month", "Holiday drives for families"],
        hashtags: ["#GivingSeason", "#CommunityAdvocacy", "#HealingHearts"],
        postDays: [1, 3, 5], postHour: 10
    },

    {
        monthIndex: 11, monthName: "December",
        programArea: "Women Empowerment",
        themes: ["Celebrating women leaders", "Giving back to women in need", "Year in review of impact"],
        hashtags: ["#WomenEmpowerment", "#HolidayGiving", "#HealingHearts"],
        postDays: [1, 3, 5], postHour: 10
    },
];

export function getMonthlyTheme(date: Date = new Date()): MonthlyTheme {
    return MONTHLY_THEMES[date.getMonth()];
}

export interface PlannedSlot {
    scheduledFor: Date;
    programArea: ProgramArea;
    theme: string;
    hashtags: string[];
}

/** Return upcoming posting slots for the next `daysAhead` days. */
export function getUpcomingPostSlots(
    daysAhead = 7,
    from: Date = new Date()
): PlannedSlot[] {
    const slots: PlannedSlot[] = [];
    const start = new Date(from);
    start.setHours(0, 0, 0, 0);
    const now = new Date();

    for (let i = 0; i < daysAhead; i++) {
        const d = new Date(start);
        d.setDate(start.getDate() + i);
        const theme = MONTHLY_THEMES[d.getMonth()];
        if (!theme.postDays.includes(d.getDay())) continue;

        const scheduledFor = new Date(d);
        scheduledFor.setHours(theme.postHour, 0, 0, 0);
        if (scheduledFor <= now) continue;

        slots.push({
            scheduledFor,
            programArea: theme.programArea,
            theme: theme.themes[i % theme.themes.length],
            hashtags: theme.hashtags,
        });
    }
    return slots;
}