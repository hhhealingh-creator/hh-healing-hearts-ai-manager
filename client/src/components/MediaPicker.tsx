import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { api } from "../lib/api";
import { Spinner } from "./Spinner";

export interface MediaItem {
    id: string;
    url: string;
    name?: string | null;
    created_at?: string | null;
}

interface Props {
    value: string;
    onSelect: (url: string) => void;
    onClose: () => void;
}

export function MediaPicker({ value, onSelect, onClose }: Props) {
    const [items, setItems] = useState<MediaItem[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [query, setQuery] = useState("");
    const [manualUrl, setManualUrl] = useState("");

    // Load the media library once; degrade to "paste a URL" on failure.
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const res = await api.get<MediaItem[] | { items: MediaItem[] }>("/media");
                const list = Array.isArray(res) ? res : res.items ?? [];
                if (!cancelled) setItems(list);
            } catch (e: any) {
                if (!cancelled) {
                    setItems([]);
                    setError(e?.error ?? "Media library unavailable — paste an image URL instead.");
                }
            }
        })();
        return () => { cancelled = true; };
    }, []);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);

    const filtered = useMemo(() => {
        const list = items ?? [];
        const q = query.trim().toLowerCase();
        if (!q) return list;
        return list.filter((m) =>
            (m.name ?? "").toLowerCase().includes(q) || m.url.toLowerCase().includes(q)
        );
    }, [items, query]);

    function pick(url: string) {
        onSelect(url);
        onClose();
    }

    return (
        <div style={backdrop} onClick={onClose}>
            <div className="card" style={panel} onClick={(e) => e.stopPropagation()}>
                <div className="card-header">
                    <h3>Select an image</h3>
                    <button type="button" className="btn-sm" onClick={onClose}>Close</button>
                </div>

                <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search the media library…"
                />

                {items === null ? (
                    <Spinner />
                ) : filtered.length === 0 ? (
                    <div className="empty">
                        {error ?? (items.length === 0 ? "No images in the library yet." : "No matches.")}
                    </div>
                ) : (
                    <div style={grid}>
                        {filtered.map((m) => {
                            const selected = m.url === value;
                            return (
                                <button
                                    key={m.id}
                                    type="button"
                                    onClick={() => pick(m.url)}
                                    title={m.name ?? m.url}
                                    style={{
                                        ...thumbBtn,
                                        outline: selected ? "2px solid var(--primary, #2563eb)" : "none",
                                    }}
                                >
                                    <img src={m.url} alt={m.name ?? ""} style={thumbImg} />
                                </button>
                            );
                        })}
                    </div>
                )}

                <div className="form-row" style={{ marginBottom: 0 }}>
                    <label>Or paste an image URL</label>
                    <div className="row">
                        <input
                            value={manualUrl}
                            onChange={(e) => setManualUrl(e.target.value)}
                            placeholder="https://…"
                            onKeyDown={(e) => {
                                if (e.key === "Enter" && manualUrl.trim()) {
                                    e.preventDefault();
                                    pick(manualUrl.trim());
                                }
                            }}
                        />
                        <button
                            type="button"
                            className="btn-sm btn-primary"
                            disabled={!manualUrl.trim()}
                            onClick={() => pick(manualUrl.trim())}
                        >
                            Use URL
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

const backdrop: CSSProperties = {
    position: "fixed", inset: 0, background: "rgba(0,0,0,.45)",
    display: "flex", alignItems: "center", justifyContent: "center",
    padding: "1rem", zIndex: 50,
};
const panel: CSSProperties = {
    width: "min(760px, 100%)", maxHeight: "85vh", overflowY: "auto",
    display: "flex", flexDirection: "column", gap: ".75rem",
};
const grid: CSSProperties = {
    display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))", gap: ".5rem",
};
const thumbBtn: CSSProperties = {
    padding: 0, border: "1px solid var(--border, #e5e7eb)", borderRadius: 8,
    background: "transparent", cursor: "pointer", overflow: "hidden", aspectRatio: "1 / 1",
};
const thumbImg: CSSProperties = {
    width: "100%", height: "100%", objectFit: "cover", display: "block",
};