
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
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
    onSelectFile?: (file: File) => void;
    onClose: () => void;
}

export function MediaPicker({
    value,
    onSelect,
    onSelectFile,
    onClose,
}: Props) {
    const [items, setItems] = useState<MediaItem[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [query, setQuery] = useState("");
    const [manualUrl, setManualUrl] = useState("");
    const [selectedFileName, setSelectedFileName] = useState("");

    const fileInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        let cancelled = false;

        (async () => {
            try {
                const res = await api.get<MediaItem[] | { items: MediaItem[] }>("/media");
                const list = Array.isArray(res) ? res : res.items ?? [];

                if (!cancelled) {
                    setItems(list);
                }
            } catch (e: any) {
                if (!cancelled) {
                    setItems([]);
                    setError(
                        e?.error ??
                        "Media library unavailable. You can browse images from your device."
                    );
                }
            }
        })();

        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === "Escape") onClose();
        };

        window.addEventListener("keydown", onKey);

        return () => window.removeEventListener("keydown", onKey);
    }, [onClose]);

    const filtered = useMemo(() => {
        const list = items ?? [];
        const q = query.trim().toLowerCase();

        if (!q) return list;

        return list.filter((m) =>
            (m.name ?? "").toLowerCase().includes(q) ||
            m.url.toLowerCase().includes(q)
        );
    }, [items, query]);

    function pick(url: string) {
        onSelect(url);
        onClose();
    }

    function handleDeviceImage(event: React.ChangeEvent<HTMLInputElement>) {
        const file = event.target.files?.[0];

        if (!file) return;

        const allowedTypes = [
            "image/jpeg",
            "image/png",
            "image/webp",
        ];

        if (!allowedTypes.includes(file.type)) {
            setError("Please select a JPG, PNG, or WEBP image.");
            event.target.value = "";
            return;
        }

        if (file.size > 10 * 1024 * 1024) {
            setError("Image size must not exceed 10MB.");
            event.target.value = "";
            return;
        }

        if (!onSelectFile) {
            setError(
                "Device image selected, but the parent component must provide an upload handler before it can be saved."
            );
            return;
        }

        setError(null);
        setSelectedFileName(file.name);

        onSelectFile(file);
        onClose();
    }

    return (
        <div style={backdrop} onClick={onClose}>
            <div
                className="card"
                style={panel}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="card-header">
                    <h3>Select an image</h3>

                    <button
                        type="button"
                        className="btn-sm"
                        onClick={onClose}
                    >
                        Close
                    </button>
                </div>

                {/* Browse images from computer or phone */}
                <div className="form-row">
                    <label>Upload from your device</label>

                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={handleDeviceImage}
                        style={{ display: "none" }}
                    />

                    <button
                        type="button"
                        className="btn-primary"
                        onClick={() => fileInputRef.current?.click()}
                    >
                        Browse images on this device
                    </button>

                    <small>
                        JPG, PNG or WEBP. Maximum file size: 10MB.
                    </small>

                    {selectedFileName && (
                        <small>{selectedFileName}</small>
                    )}
                </div>

                <hr />

                {/* Existing media library */}
                <h4>Or select from your media library</h4>

                <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search the media library..."
                />

                {items === null ? (
                    <Spinner />
                ) : filtered.length === 0 ? (
                    <div className="empty">
                        {error ??
                            (items.length === 0
                                ? "No images in the library yet."
                                : "No matching images found.")}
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
                                        outline: selected
                                            ? "2px solid var(--primary, #2563eb)"
                                            : "none",
                                    }}
                                >
                                    <img
                                        src={m.url}
                                        alt={m.name ?? ""}
                                        style={thumbImg}
                                    />
                                </button>
                            );
                        })}
                    </div>
                )}

                {error && (
                    <div className="empty">
                        {error}
                    </div>
                )}

                {/* Manual URL */}
                <div className="form-row" style={{ marginBottom: 0 }}>
                    <label>Or paste an image URL</label>

                    <div className="row">
                        <input
                            value={manualUrl}
                            onChange={(e) => setManualUrl(e.target.value)}
                            placeholder="https://..."
                            onKeyDown={(e) => {
                                if (
                                    e.key === "Enter" &&
                                    manualUrl.trim()
                                ) {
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
    position: "fixed",
    inset: 0,
    background: "rgba(0,0,0,.45)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "1rem",
    zIndex: 50,
};

const panel: CSSProperties = {
    width: "min(760px, 100%)",
    maxHeight: "85vh",
    overflowY: "auto",
    display: "flex",
    flexDirection: "column",
    gap: ".75rem",
};

const grid: CSSProperties = {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))",
    gap: ".5rem",
};

const thumbBtn: CSSProperties = {
    padding: 0,
    border: "1px solid var(--border, #e5e7eb)",
    borderRadius: 8,
    background: "transparent",
    cursor: "pointer",
    overflow: "hidden",
    aspectRatio: "1 / 1",
};

const thumbImg: CSSProperties = {
    width: "100%",
    height: "100%",
    objectFit: "cover",
    display: "block",
};
