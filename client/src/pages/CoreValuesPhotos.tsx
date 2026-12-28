
import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";

type CoreValueKey =
    | "maternal_health_services"
    | "child_nutrition_education"
    | "community_outreach"
    | "women_empowerment";

type Photo = {
    id: string;
    public_url: string;
    image_url?: string | null;
    storage_key?: string | null;
    original_filename: string | null;
    mime_type: string;
    file_size: number;
    core_value: CoreValueKey | null;
    status: string;
    created_at: string;
};

const CORE_VALUES: Array<{
    key: CoreValueKey;
    number: string;
    title: string;
    description: string;
    icon: string;
}> = [
        {
            key: "maternal_health_services",
            number: "01",
            title: "Maternal Health Services",
            icon: "🤰",
            description:
                "We work to ensure that pregnant women have access to quality prenatal care, safe delivery services and postpartum support.",
        },
        {
            key: "child_nutrition_education",
            number: "02",
            title: "Child Nutrition and Education",
            icon: "🍎",
            description:
                "We provide nutritious meals and educational resources to children who may not have access to these essential services.",
        },
        {
            key: "community_outreach",
            number: "03",
            title: "Community Outreach",
            icon: "🤝",
            description:
                "We partner with local organizations and community leaders to raise awareness of the needs of pregnant women and less privileged children, and advocate for systemic change.",
        },
        {
            key: "women_empowerment",
            number: "04",
            title: "Women Empowerment",
            icon: "💚",
            description:
                "We prioritize vulnerable pregnant women, including those facing marginalization or domestic violence, and support them to reprioritize and take responsibility for their well-being. We complement health department efforts through coaching and support.",
        },
    ];

export function CoreValuesPhotos() {
    const { user } = useAuth();
    const toast = useToast();
    const inputRef = useRef<HTMLInputElement>(null);

    const isAdmin = user?.role === "admin";

    const [activeKey, setActiveKey] = useState<CoreValueKey>(
        CORE_VALUES[0].key
    );

    const [photos, setPhotos] = useState<Photo[]>([]);
    const [loading, setLoading] = useState(true);
    const [uploading, setUploading] = useState(false);
    const [progress, setProgress] = useState("");

    const active = useMemo(
        () =>
            CORE_VALUES.find((item) => item.key === activeKey) ??
            CORE_VALUES[0],
        [activeKey]
    );

    // ---------------------------------------------------------
    // LOAD PHOTOS
    // ---------------------------------------------------------

    async function loadPhotos(key: CoreValueKey) {
        setLoading(true);

        try {
            const result = await api.get<{ photos: Photo[] }>(
                `/raw-photos?core_value=${encodeURIComponent(key)}`
            );

            setPhotos(result.photos ?? []);
        } catch (error: any) {
            console.error("LOAD PHOTOS ERROR:", error);

            toast.push(
                error?.error ||
                "Unable to load this core value photo directory.",
                "error"
            );
        } finally {
            setLoading(false);
        }
    }

    useEffect(() => {
        void loadPhotos(activeKey);
    }, [activeKey]);

    // ---------------------------------------------------------
    // UPLOAD PHOTOS
    // ---------------------------------------------------------

    async function uploadFiles(
        event: ChangeEvent<HTMLInputElement>
    ) {
        const files = Array.from(event.target.files ?? []);

        // Reset input so the same file can be selected again.
        event.target.value = "";

        if (!files.length) return;

        if (!isAdmin) {
            toast.push(
                "Only administrators can upload photos to core value directories.",
                "error"
            );
            return;
        }

        if (files.length > 20) {
            toast.push(
                "Upload a maximum of 20 photos at a time.",
                "error"
            );
            return;
        }

        const allowed = [
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/gif",
        ];

        const valid = files.filter(
            (file) =>
                allowed.includes(file.type) &&
                file.size <= 10 * 1024 * 1024
        );

        if (valid.length !== files.length) {
            toast.push(
                "Some files were skipped. Use JPG, PNG, WEBP or GIF images up to 10 MB each.",
                "error"
            );
        }

        if (!valid.length) return;

        setUploading(true);

        let saved = 0;
        const errors: string[] = [];

        try {
            for (
                let index = 0;
                index < valid.length;
                index += 1
            ) {
                const file = valid[index];

                setProgress(
                    `Uploading ${index + 1} of ${valid.length}: ${file.name}`
                );

                try {
                    // IMPORTANT:
                    // This endpoint now matches rawPhotos.ts:
                    // POST /raw-photos/upload
                    await api.upload(
                        "/raw-photos/upload",
                        file,
                        {
                            "x-file-name": encodeURIComponent(file.name),
                            "x-core-value": activeKey,
                        }
                    );

                    saved += 1;
                } catch (error: any) {
                    console.error(
                        `UPLOAD ERROR (${file.name}):`,
                        error
                    );

                    errors.push(
                        `${file.name}: ${error?.error || "Upload failed"
                        }`
                    );
                }
            }

            // Refresh the selected directory after uploading.
            await loadPhotos(activeKey);

            if (saved && !errors.length) {
                toast.push(
                    `${saved} photo(s) successfully saved in ${active.title}.`
                );
            } else if (saved) {
                toast.push(
                    `${saved} photo(s) saved; ${errors.length} failed.`,
                    "error"
                );
            } else {
                toast.push(
                    errors[0] || "No photos were uploaded.",
                    "error"
                );
            }
        } finally {
            setUploading(false);
            setProgress("");
        }
    }

    // ---------------------------------------------------------
    // LOADING STATE
    // ---------------------------------------------------------

    if (loading && photos.length === 0) {
        return <Spinner />;
    }

    // ---------------------------------------------------------
    // PAGE
    // ---------------------------------------------------------

    return (
        <div
            className="container"
            style={{ maxWidth: 1180 }}
        >
            <div style={{ marginBottom: "1.25rem" }}>
                <h1>Core Values Photo Library</h1>

                <p className="muted">
                    Organize original HH Healing Hearts photos by
                    the four core values. Each directory is stored
                    separately and can be browsed when preparing
                    future social media posts.
                </p>
            </div>

            {/* CORE VALUE DIRECTORIES */}

            <div
                className="grid cols-2"
                style={{ marginBottom: "1rem" }}
            >
                {CORE_VALUES.map((item) => (
                    <button
                        key={item.key}
                        type="button"
                        className="card"
                        onClick={() => setActiveKey(item.key)}
                        aria-pressed={activeKey === item.key}
                        style={{
                            textAlign: "left",
                            cursor: "pointer",
                            border:
                                activeKey === item.key
                                    ? "2px solid var(--green, #246b45)"
                                    : "1px solid var(--line)",
                            background:
                                activeKey === item.key
                                    ? "var(--surface-secondary, #f4f7f4)"
                                    : undefined,
                            minHeight: 150,
                        }}
                    >
                        <div
                            style={{
                                display: "flex",
                                alignItems: "center",
                                gap: ".65rem",
                                marginBottom: ".5rem",
                            }}
                        >
                            <span style={{ fontSize: "1.5rem" }}>
                                {item.icon}
                            </span>

                            <span className="muted small">
                                CORE VALUE {item.number}
                            </span>
                        </div>

                        <h3 style={{ margin: "0 0 .4rem" }}>
                            {item.title}
                        </h3>

                        <p
                            className="muted small"
                            style={{ margin: 0 }}
                        >
                            {item.description}
                        </p>
                    </button>
                ))}
            </div>

            {/* SELECTED DIRECTORY */}

            <section
                className="card"
                style={{ marginBottom: "1rem" }}
            >
                <div className="card-header">
                    <div>
                        <div className="muted small">
                            SELECTED DIRECTORY
                        </div>

                        <h2 style={{ margin: ".2rem 0" }}>
                            {active.icon} {active.title}
                        </h2>
                    </div>

                    <span className="pill gray">
                        {photos.length} photos
                    </span>
                </div>

                <p className="muted">
                    {active.description}
                </p>

                {isAdmin ? (
                    <div
                        style={{
                            display: "flex",
                            gap: ".75rem",
                            alignItems: "center",
                            flexWrap: "wrap",
                        }}
                    >
                        <button
                            className="btn btn-primary"
                            type="button"
                            disabled={uploading}
                            onClick={() =>
                                inputRef.current?.click()
                            }
                        >
                            {uploading
                                ? "Uploading photos…"
                                : `＋ Upload photos to ${active.title}`}
                        </button>

                        <input
                            ref={inputRef}
                            type="file"
                            multiple
                            accept="image/jpeg,image/png,image/webp,image/gif"
                            onChange={(event) =>
                                void uploadFiles(event)
                            }
                            disabled={uploading}
                            style={{ display: "none" }}
                        />

                        <span className="muted small">
                            Up to 20 images · 10 MB each · JPG,
                            PNG, WEBP or GIF
                        </span>
                    </div>
                ) : (
                    <p className="muted small">
                        Only administrators can add or move
                        photos. You can browse this directory
                        when preparing content.
                    </p>
                )}

                {uploading && (
                    <p className="muted small">
                        {progress}
                    </p>
                )}
            </section>

            {/* SAVED PHOTOS */}

            <section className="card">
                <div className="card-header">
                    <h3>{active.title} photos</h3>

                    <span className="pill gray">
                        Saved originals
                    </span>
                </div>

                {loading ? (
                    <Spinner />
                ) : photos.length === 0 ? (
                    <p className="muted">
                        This directory is empty.{" "}
                        {isAdmin
                            ? "Upload photos using the button above."
                            : "An administrator can add photos to this directory."}
                    </p>
                ) : (
                    <div className="grid cols-3">
                        {photos.map((photo) => (
                            <article
                                key={photo.id}
                                style={{
                                    border: "1px solid var(--line)",
                                    borderRadius: 10,
                                    overflow: "hidden",
                                    minWidth: 0,
                                }}
                            >
                                <img
                                    src={photo.image_url || photo.public_url}
                                    alt={
                                        photo.original_filename ||
                                        `${active.title} photo`
                                    }
                                    loading="lazy"
                                    onError={(event) => {
                                        const image = event.currentTarget;
                                        image.style.display = "none";
                                        const fallback = image.nextElementSibling as HTMLElement | null;
                                        if (fallback) fallback.style.display = "flex";
                                        console.error(
                                            "[CORE VALUE PHOTO IMAGE ERROR]",
                                            {
                                                photoId: photo.id,
                                                publicUrl: photo.public_url,
                                                storageKey: photo.storage_key,
                                            },
                                        );
                                    }}
                                    style={{
                                        width: "100%",
                                        height: 210,
                                        objectFit: "cover",
                                        display: "block",
                                        background: "var(--cream)",
                                    }}
                                />
                                <div
                                    role="img"
                                    aria-label="Photo could not be loaded"
                                    style={{
                                        display: "none",
                                        width: "100%",
                                        height: 210,
                                        alignItems: "center",
                                        justifyContent: "center",
                                        flexDirection: "column",
                                        gap: ".45rem",
                                        color: "var(--muted, #6b7280)",
                                        background: "var(--surface-secondary, #f4f4f4)",
                                        textAlign: "center",
                                        padding: "1rem",
                                    }}
                                >
                                    <span style={{ fontSize: "1.8rem" }}>▧</span>
                                    <span className="small">Image unavailable — check Supabase Storage</span>
                                </div>

                                <div style={{ padding: ".8rem" }}>
                                    <strong
                                        style={{
                                            overflowWrap: "anywhere",
                                        }}
                                    >
                                        {photo.original_filename ||
                                            `Photo ${photo.id.slice(0, 8)}`}
                                    </strong>

                                    <p
                                        className="muted small"
                                        style={{
                                            margin: ".35rem 0 0",
                                        }}
                                    >
                                        {new Date(
                                            photo.created_at
                                        ).toLocaleDateString()}{" "}
                                        ·{" "}
                                        {(
                                            photo.file_size /
                                            (1024 * 1024)
                                        ).toFixed(2)}{" "}
                                        MB
                                    </p>

                                    <span
                                        className="pill gray"
                                        style={{ marginTop: ".5rem" }}
                                    >
                                        {photo.status.replace(
                                            /_/g,
                                            " "
                                        )}
                                    </span>
                                </div>
                            </article>
                        ))}
                    </div>
                )}
            </section>
        </div>
    );
}
