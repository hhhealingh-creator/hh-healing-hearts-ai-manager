// server/src/lib/brand.ts
export const BRAND = {
    name: "Healing Hearts Inc",
    shortName: "Healing Hearts",
    tagline: "Touching Hearts. Transforming Lives. Restoring Hope.",
    colors: {
        red: "#A6192E",
        redDeep: "#8A1424",
        green: "#3D6B1F",
        greenDeep: "#2E5216",
        gold: "#C9A24B",
        goldDeep: "#A88438",
        cream: "#FAF3E0",
        paper: "#FFFFFF",
        ink: "#1F1B16",
    },
    fonts: {
        display: "elegant high-contrast editorial serif (Think: Playfair, Canela)",
        body: "clean humanist sans-serif (Think: Inter, Source Sans)",
    },
} as const;

export function brandGuide(): string {
    const c = BRAND.colors;
    return [
        `Brand: ${BRAND.name} — a registered non-profit.`,
        `Tagline: "${BRAND.tagline}"`,
        `Strict palette (use ONLY these accents, no other hues):`,
        `  • deep crimson red ${c.red} (primary accent)`,
        `  • forest green ${c.green} (secondary accent)`,
        `  • warm antique gold ${c.gold} (fine rules, dividers, borders)`,
        `  • soft cream ${c.cream} (backgrounds, cards, paper)`,
        `  • near-black ink ${c.ink} (body copy)`,
        `Typography: ${BRAND.fonts.display} for headlines; ${BRAND.fonts.body} for body.`,
        `Mood: warm, hopeful, dignified, human-centred, quietly premium.`,
        `Hard rules: no political symbols, no gore, no stock-photo clichés, no watermarks, ` +
        `no signatures, no gibberish / misspelled text. Real English words only.`,
        `Do NOT draw or recreate any logo — the official logo is composited later.`,
        `Keep a clean ~6% safe margin on all sides; leave the bottom 8% clear of critical content.`,
    ].join("\n");
}