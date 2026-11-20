export type CommentCategory =
    | "routine"
    | "sensitive"
    | "complaint"
    | "medical"
    | "donation"
    | "beneficiary";

const RULES: Array<{ category: CommentCategory; words: RegExp[] }> = [
    {
        category: "medical",
        words: [/medical/i, /doctor/i, /hospital/i, /medic/i, /diagnos/i, /prescri/i, /bills?\b/i],
    },
    {
        category: "donation",
        words: [/donat/i, /sponsor/i, /give\b/i, /contribut/i, /fundrais/i],
    },
    {
        category: "beneficiary",
        words: [/need help/i, /assistance/i, /struggl/i, /apply/i, /eligib/i, /family in need/i],
    },
    {
        category: "complaint",
        words: [/unorganized/i, /disappoint/i, /complain/i, /refund/i, /worst/i, /terrible/i],
    },
    {
        category: "sensitive",
        words: [/private/i, /confidential/i, /sensitive/i, /attorney/i, /lawsuit/i, /suicid/i],
    },
];

export function classifyComment(text: string): CommentCategory {
    for (const r of RULES) {
        if (r.words.some((w) => w.test(text))) return r.category;
    }
    return "routine";
}

export function shouldEscalate(category: CommentCategory) {
    return category !== "routine";
}