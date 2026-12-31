
import { useEffect, useState } from "react";
import type { ChangeEvent, DragEvent } from "react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useToast } from "../components/Toast";
import { Spinner } from "../components/Spinner";

type Photo = {
    id: string;
    public_url: string;
    original_filename: string | null;
    mime_type: string;
    file_size: number;
    status: string;
    ai_description: string | null;
    ai_caption: string | null;
    ai_alt_text: string | null;
    ai_sensitive_flags: string[];
    ai_requires_human_review: boolean;
    consent_confirmed: boolean;
    privacy_reviewed: boolean;
    approved_for_auto: boolean;
    created_at: string;
};

type PublisherSettings = {
    photo_publishing_mode: "approval" | "automatic";
    photo_auto_publish_enabled: boolean;
    photo_auto_publish_platforms: string[];
    photo_max_per_day: number;
    auto_publish: boolean;
    emergency_stop: boolean;
};

type ResponseData = {
    photos?: Photo[];
    settings?: PublisherSettings;
};

export function RawPhotoPublisher() {
    const { user } = useAuth();
    const toast = useToast();

    const isAdmin =
        String(user?.role || "").toLowerCase() === "admin";

    // A stable identity lets the component reload after logout/login.
    const authIdentity = user?.email || user?.display_name || "";

    const [photos, setPhotos] = useState<Photo[]>([]);
    const [settings, setSettings] =
        useState<PublisherSettings | null>(null);

    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState("");

    const [busyId, setBusyId] = useState<string | null>(null);
    const [uploading, setUploading] = useState(false);
    const [uploadProgress, setUploadProgress] = useState("");
    const [isDragging, setIsDragging] = useState(false);
    const [savingSettings, setSavingSettings] = useState(false);

    /**
     * Load photos and publishing settings from the backend.
     *
     * Photos are retrieved from photo_library through
     * GET /raw-photos.
     */
    async function load() {
        setLoading(true);
        setLoadError("");

        try {
            const result =
                await api.get<ResponseData>("/raw-photos");

            if (!result || !Array.isArray(result.photos)) {
                throw new Error(
                    "The server returned an invalid photo library response."
                );
            }

            setPhotos(result.photos);
            setSettings(result.settings ?? null);
        } catch (error: any) {
            console.error(
                "[RAW PHOTO LIBRARY LOAD ERROR]",
                error
            );

            const message =
                error?.error ||
                error?.message ||
                "Unable to load the Original Photo Library.";

            setLoadError(message);

            toast.push(message, "error");
        } finally {
            setLoading(false);
        }
    }

    /**
     * Reload the library whenever the authenticated user changes.
     *
     * This is important after logout and login because the previous
     * component only loaded once when it first mounted.
     */
    useEffect(() => {
        if (!authIdentity) {
            setPhotos([]);
            setSettings(null);
            setLoading(false);
            setLoadError("");
            return;
        }

        void load();

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [authIdentity, user?.role]);

    /**
     * Upload original photos.
     */
    async function uploadPhotos(files: FileList | File[]) {
        const selected = Array.from(files);

        if (!selected.length) return;

        if (selected.length > 20) {
            toast.push(
                "Upload up to 20 photos at a time.",
                "error"
            );
            return;
        }

        const allowed = [
            "image/jpeg",
            "image/png",
            "image/webp",
            "image/gif"
        ];

        const invalid = selected.filter(
            (file) =>
                !allowed.includes(file.type) ||
                file.size > 10 * 1024 * 1024
        );

        if (invalid.length) {
            toast.push(
                `${invalid.length} file(s) were skipped. Use JPG, PNG, WEBP or GIF images up to 10 MB each.`,
                "error"
            );
        }

        const valid = selected.filter(
            (file) =>
                allowed.includes(file.type) &&
                file.size <= 10 * 1024 * 1024
        );

        if (!valid.length) return;

        setUploading(true);

        let saved = 0;
        const failures: string[] = [];

        try {
            for (
                let index = 0;
                index < valid.length;
                index += 1
            ) {
                const file = valid[index];

                setUploadProgress(
                    `Saving photo ${index + 1} of ${valid.length}: ${file.name}`
                );

                try {
                    await api.upload<{
                        url: string;
                        key: string;
                        photo: {
                            id: string;
                            status: string;
                        };
                    }>(
                        "/media/upload",
                        file,
                        {
                            "x-file-name": encodeURIComponent(
                                file.name
                            )
                        }
                    );

                    saved += 1;
                } catch (error: any) {
                    failures.push(
                        `${file.name}: ${error?.error || "Upload failed"
                        }`
                    );
                }
            }

            // Reload the library after uploads finish.
            await load();

            if (saved && !failures.length) {
                toast.push(
                    `${saved} original photo(s) uploaded and saved in your photo library.`
                );
            } else if (saved) {
                toast.push(
                    `${saved} photo(s) saved. ${failures.length} failed to upload.`,
                    "error"
                );
            } else {
                toast.push(
                    failures[0] || "No photos were saved.",
                    "error"
                );
            }
        } finally {
            setUploading(false);
            setUploadProgress("");
        }
    }

    async function uploadPhoto(
        event: ChangeEvent<HTMLInputElement>
    ) {
        const files = event.target.files;

        // Reset input so the same file can be selected again.
        event.target.value = "";

        if (files) {
            await uploadPhotos(files);
        }
    }

    async function handleDrop(
        event: DragEvent<HTMLDivElement>
    ) {
        event.preventDefault();
        setIsDragging(false);

        if (event.dataTransfer.files.length) {
            await uploadPhotos(event.dataTransfer.files);
        }
    }

    /**
     * Run AI analysis on a photo.
     */
    async function analyze(photo: Photo) {
        setBusyId(photo.id);

        try {
            await api.post(
                `/raw-photos/${photo.id}/analyze`,
                {}
            );

            toast.push("AI photo analysis completed.");

            await load();
        } catch (error: any) {
            toast.push(
                error?.error || "AI analysis failed.",
                "error"
            );
        } finally {
            setBusyId(null);
        }
    }

    /**
     * Update photo review details.
     */
    async function updatePhoto(
        photo: Photo,
        patch: Partial<Photo>
    ) {
        setBusyId(photo.id);

        try {
            await api.patch(
                `/raw-photos/${photo.id}`,
                patch
            );

            await load();

            toast.push("Photo review details saved.");
        } catch (error: any) {
            toast.push(
                error?.error || "Unable to update photo.",
                "error"
            );
        } finally {
            setBusyId(null);
        }
    }

    /**
     * Create a social media post using a saved photo.
     */
    async function createPost(photo: Photo) {
        setBusyId(photo.id);

        try {
            const result = await api.post<{
                automatic_queued: boolean;
                message: string;
            }>(
                `/raw-photos/${photo.id}/create-post`,
                {}
            );

            toast.push(result.message);

            await load();
        } catch (error: any) {
            toast.push(
                error?.error ||
                "Unable to create the photo post.",
                "error"
            );
        } finally {
            setBusyId(null);
        }
    }

    /**
     * Save publisher settings.
     */
    async function saveSettings(
        patch: Partial<PublisherSettings>
    ) {
        if (!settings || !isAdmin) return;

        setSavingSettings(true);

        try {
            const updated =
                await api.patch<PublisherSettings>(
                    "/settings",
                    patch
                );

            setSettings((current) =>
                current
                    ? { ...current, ...updated }
                    : updated
            );

            toast.push(
                "Raw Photo Publisher settings saved."
            );
        } catch (error: any) {
            toast.push(
                error?.error ||
                "Unable to save publishing settings.",
                "error"
            );

            await load();
        } finally {
            setSavingSettings(false);
        }
    }

    if (loading) {
        return <Spinner />;
    }

    return (
        <div
            className="container"
            style={{ maxWidth: 1180 }}
        >
            {/* PAGE HEADER */}
            <div
                style={{
                    marginBottom: "1rem",
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "1rem",
                    flexWrap: "wrap"
                }}
            >
                <div>
                    <h1>Photo Library</h1>

                    <p className="muted">
                        Upload, organize, review and reuse
                        original HH Healing Hearts photos
                        for social media content.
                    </p>
                </div>

                <button
                    className="btn"
                    onClick={() => void load()}
                    disabled={loading || uploading}
                >
                    ↻ Refresh library
                </button>
            </div>

            {/* UPLOAD AREA */}
            <div
                className="card"
                onDragOver={(event) => {
                    event.preventDefault();

                    if (!uploading) {
                        setIsDragging(true);
                    }
                }}
                onDragLeave={(event) => {
                    if (
                        !event.currentTarget.contains(
                            event.relatedTarget as Node | null
                        )
                    ) {
                        setIsDragging(false);
                    }
                }}
                onDrop={(event) => void handleDrop(event)}
                style={{
                    marginBottom: "1rem",
                    border: isDragging
                        ? "2px dashed var(--green, #246b45)"
                        : "1px dashed var(--line)",
                    background: isDragging
                        ? "var(--surface-secondary, #f4f7f4)"
                        : undefined,
                    textAlign: "center",
                    padding: "1.5rem"
                }}
            >
                <div
                    style={{
                        fontSize: "2rem",
                        marginBottom: ".35rem"
                    }}
                >
                    ▧
                </div>

                <h3 style={{ margin: ".25rem 0" }}>
                    Save original photos for future posts
                </h3>

                <p className="muted small">
                    Choose multiple images or drag and drop
                    them here. JPG, PNG, WEBP and GIF.
                    Maximum 10 MB per photo and up to
                    20 at a time.
                </p>

                <label
                    className="btn btn-primary"
                    style={{
                        display: "inline-flex",
                        alignItems: "center",
                        cursor: uploading ? "wait" : "pointer",
                        opacity: uploading ? 0.65 : 1
                    }}
                >
                    {uploading
                        ? "Saving photos…"
                        : "＋ Choose photos to upload"}

                    <input
                        type="file"
                        multiple
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        onChange={uploadPhoto}
                        disabled={uploading}
                        style={{ display: "none" }}
                    />
                </label>

                {uploading && (
                    <p
                        className="muted small"
                        style={{
                            marginBottom: 0,
                            marginTop: ".75rem"
                        }}
                    >
                        {uploadProgress}
                    </p>
                )}

                <p
                    className="muted small"
                    style={{
                        marginBottom: 0,
                        marginTop: ".75rem"
                    }}
                >
                    Photos are saved in Supabase Storage
                    and registered in the Original Photo
                    Library. Uploading does not publish them.
                </p>
            </div>

            {/* LOAD ERROR */}
            {loadError && (
                <div
                    className="card"
                    style={{
                        marginBottom: "1rem",
                        border: "1px solid #dc7777"
                    }}
                >
                    <strong>
                        Unable to load your photo library
                    </strong>

                    <p className="muted">
                        {loadError}
                    </p>

                    <button
                        className="btn btn-primary"
                        onClick={() => void load()}
                    >
                        Try again
                    </button>
                </div>
            )}

            {/* PUBLISHING SETTINGS */}
            {settings && (
                <section
                    className="card"
                    style={{ marginBottom: "1rem" }}
                >
                    <div className="card-header">
                        <h3>Publishing controls</h3>

                        <span
                            className={`pill ${settings.emergency_stop
                                ? "red"
                                : "green"
                                }`}
                        >
                            {settings.emergency_stop
                                ? "Emergency stop active"
                                : "Emergency stop inactive"}
                        </span>
                    </div>

                    <div className="grid cols-2">
                        <div>
                            <label>
                                Publishing mode
                            </label>

                            <select
                                value={
                                    settings.photo_publishing_mode
                                }
                                disabled={
                                    !isAdmin || savingSettings
                                }
                                onChange={(event) =>
                                    void saveSettings({
                                        photo_publishing_mode:
                                            event.target.value as
                                            | "approval"
                                            | "automatic"
                                    })
                                }
                            >
                                <option value="approval">
                                    Approval required
                                </option>

                                <option value="automatic">
                                    Automatic publishing
                                    (eligible photos only)
                                </option>
                            </select>

                            <p className="muted small">
                                Approval mode sends every
                                generated post to the
                                administrator. Automatic mode
                                only schedules photos that
                                pass all required checks.
                            </p>
                        </div>

                        <div>
                            <label>
                                Maximum raw-photo posts per day
                            </label>

                            <input
                                type="number"
                                min={1}
                                max={20}
                                value={settings.photo_max_per_day}
                                disabled={
                                    !isAdmin || savingSettings
                                }
                                onChange={(event) =>
                                    setSettings({
                                        ...settings,
                                        photo_max_per_day:
                                            Number(
                                                event.target.value
                                            )
                                    })
                                }
                                onBlur={() =>
                                    void saveSettings({
                                        photo_max_per_day:
                                            settings.photo_max_per_day
                                    })
                                }
                            />
                        </div>
                    </div>

                    <div
                        style={{
                            display: "flex",
                            gap: "1.5rem",
                            flexWrap: "wrap",
                            marginTop: ".75rem"
                        }}
                    >
                        <label
                            style={{
                                display: "flex",
                                alignItems: "center",
                                gap: ".5rem",
                                fontWeight: 500
                            }}
                        >
                            <input
                                type="checkbox"
                                checked={
                                    settings.photo_auto_publish_enabled
                                }
                                disabled={
                                    !isAdmin || savingSettings
                                }
                                onChange={(event) =>
                                    void saveSettings({
                                        photo_auto_publish_enabled:
                                            event.target.checked
                                    })
                                }
                                style={{ width: "auto" }}
                            />

                            Enable automatic raw-photo publishing
                        </label>

                        <label
                            style={{
                                display: "flex",
                                alignItems: "center",
                                gap: ".5rem",
                                fontWeight: 500
                            }}
                        >
                            <input
                                type="checkbox"
                                checked={settings.photo_auto_publish_platforms.includes(
                                    "facebook"
                                )}
                                disabled={
                                    !isAdmin || savingSettings
                                }
                                onChange={(event) => {
                                    const next =
                                        event.target.checked
                                            ? [
                                                ...settings.photo_auto_publish_platforms,
                                                "facebook"
                                            ]
                                            : settings.photo_auto_publish_platforms.filter(
                                                (platform) =>
                                                    platform !==
                                                    "facebook"
                                            );

                                    void saveSettings({
                                        photo_auto_publish_platforms:
                                            next
                                    });
                                }}
                                style={{ width: "auto" }}
                            />

                            Facebook
                        </label>

                        <label
                            style={{
                                display: "flex",
                                alignItems: "center",
                                gap: ".5rem",
                                fontWeight: 500
                            }}
                        >
                            <input
                                type="checkbox"
                                checked={settings.photo_auto_publish_platforms.includes(
                                    "instagram"
                                )}
                                disabled={
                                    !isAdmin || savingSettings
                                }
                                onChange={(event) => {
                                    const next =
                                        event.target.checked
                                            ? [
                                                ...settings.photo_auto_publish_platforms,
                                                "instagram"
                                            ]
                                            : settings.photo_auto_publish_platforms.filter(
                                                (platform) =>
                                                    platform !==
                                                    "instagram"
                                            );

                                    if (!next.length) {
                                        toast.push(
                                            "At least one platform must remain enabled.",
                                            "error"
                                        );
                                        return;
                                    }

                                    void saveSettings({
                                        photo_auto_publish_platforms:
                                            next
                                    });
                                }}
                                style={{ width: "auto" }}
                            />

                            Instagram
                        </label>
                    </div>

                    {!isAdmin && (
                        <p className="muted small">
                            Only administrators can change
                            publishing mode and automation
                            settings.
                        </p>
                    )}

                    {(
                        !settings.auto_publish ||
                        settings.emergency_stop
                    ) && (
                            <p
                                className="pill amber"
                                style={{ marginTop: ".75rem" }}
                            >
                                Automatic publishing is currently
                                blocked by the global auto-publish
                                setting or emergency stop.
                            </p>
                        )}
                </section>
            )}

            {/* ORIGINAL PHOTO LIBRARY */}
            <div className="card">
                <div className="card-header">
                    <h3>Original photo library</h3>

                    <span className="pill gray">
                        {photos.length} photos
                    </span>
                </div>

                {loadError ? (
                    <p className="muted">
                        Photos could not be loaded.
                        Please use the Try again button above.
                    </p>
                ) : photos.length === 0 ? (
                    <p className="muted">
                        No photos uploaded yet. Upload an
                        original photo to get started.
                    </p>
                ) : (
                    <div className="grid cols-2">
                        {photos.map((photo) => (
                            <article
                                key={photo.id}
                                style={{
                                    border: "1px solid var(--line)",
                                    borderRadius: 10,
                                    overflow: "hidden",
                                    minWidth: 0
                                }}
                            >
                                <img
                                    src={photo.public_url}
                                    alt={
                                        photo.ai_alt_text ||
                                        "Original uploaded photo"
                                    }
                                    loading="lazy"
                                    style={{
                                        width: "100%",
                                        height: 230,
                                        objectFit: "cover",
                                        display: "block",
                                        background: "var(--cream)"
                                    }}
                                />

                                <div style={{ padding: "1rem" }}>
                                    <div
                                        style={{
                                            display: "flex",
                                            justifyContent: "space-between",
                                            alignItems: "center",
                                            gap: ".5rem",
                                            marginBottom: ".65rem"
                                        }}
                                    >
                                        <strong>
                                            {photo.original_filename ||
                                                `Photo ${photo.id.slice(0, 8)}`}
                                        </strong>

                                        <span
                                            className={`pill ${photo.status ===
                                                "published"
                                                ? "green"
                                                : photo.ai_requires_human_review
                                                    ? "amber"
                                                    : "gray"
                                                }`}
                                        >
                                            {photo.status.replace(/_/g, " ")}
                                        </span>
                                    </div>

                                    <p className="muted small">
                                        {new Date(
                                            photo.created_at
                                        ).toLocaleString()}
                                    </p>

                                    {photo.ai_description && (
                                        <p>
                                            {photo.ai_description}
                                        </p>
                                    )}

                                    {photo.ai_sensitive_flags?.length >
                                        0 && (
                                            <div
                                                style={{
                                                    background: "#FFF1CC",
                                                    borderRadius: 8,
                                                    padding: ".65rem",
                                                    margin: ".65rem 0"
                                                }}
                                            >
                                                <strong>
                                                    Human review required
                                                </strong>

                                                <ul
                                                    style={{
                                                        margin: ".35rem 0 0",
                                                        paddingLeft: "1.2rem"
                                                    }}
                                                >
                                                    {photo.ai_sensitive_flags.map(
                                                        (flag, index) => (
                                                            <li key={index}>
                                                                {flag}
                                                            </li>
                                                        )
                                                    )}
                                                </ul>
                                            </div>
                                        )}

                                    {photo.ai_caption && (
                                        <div className="form-row">
                                            <label>
                                                AI-generated caption
                                            </label>

                                            <textarea
                                                rows={4}
                                                value={photo.ai_caption}
                                                onChange={(event) =>
                                                    setPhotos((current) =>
                                                        current.map((item) =>
                                                            item.id ===
                                                                photo.id
                                                                ? {
                                                                    ...item,
                                                                    ai_caption:
                                                                        event.target.value
                                                                }
                                                                : item
                                                        )
                                                    )
                                                }
                                                onBlur={(event) =>
                                                    void updatePhoto(
                                                        photo,
                                                        {
                                                            ai_caption:
                                                                event.currentTarget.value
                                                        }
                                                    )
                                                }
                                            />
                                        </div>
                                    )}

                                    {/* CONSENT AND PRIVACY */}
                                    <div
                                        style={{
                                            display: "grid",
                                            gap: ".45rem",
                                            margin: ".75rem 0"
                                        }}
                                    >
                                        <label
                                            style={{
                                                display: "flex",
                                                alignItems: "flex-start",
                                                gap: ".5rem",
                                                fontWeight: 500
                                            }}
                                        >
                                            <input
                                                type="checkbox"
                                                checked={
                                                    photo.consent_confirmed
                                                }
                                                disabled={
                                                    busyId === photo.id
                                                }
                                                onChange={(event) =>
                                                    void updatePhoto(
                                                        photo,
                                                        {
                                                            consent_confirmed:
                                                                event.target.checked
                                                        }
                                                    )
                                                }
                                                style={{
                                                    width: "auto",
                                                    marginTop: ".25rem"
                                                }}
                                            />

                                            I confirm we have permission
                                            to publish this photo and
                                            consent from identifiable
                                            people where required.
                                        </label>

                                        {isAdmin && (
                                            <>
                                                <label
                                                    style={{
                                                        display: "flex",
                                                        alignItems: "flex-start",
                                                        gap: ".5rem",
                                                        fontWeight: 500
                                                    }}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={
                                                            photo.privacy_reviewed
                                                        }
                                                        disabled={
                                                            busyId ===
                                                            photo.id
                                                        }
                                                        onChange={(event) =>
                                                            void updatePhoto(
                                                                photo,
                                                                {
                                                                    privacy_reviewed:
                                                                        event.target.checked
                                                                }
                                                            )
                                                        }
                                                        style={{
                                                            width: "auto",
                                                            marginTop: ".25rem"
                                                        }}
                                                    />

                                                    I have completed the
                                                    privacy and
                                                    safeguarding review.
                                                </label>

                                                <label
                                                    style={{
                                                        display: "flex",
                                                        alignItems: "flex-start",
                                                        gap: ".5rem",
                                                        fontWeight: 500
                                                    }}
                                                >
                                                    <input
                                                        type="checkbox"
                                                        checked={
                                                            photo.approved_for_auto
                                                        }
                                                        disabled={
                                                            busyId ===
                                                            photo.id
                                                        }
                                                        onChange={(event) =>
                                                            void updatePhoto(
                                                                photo,
                                                                {
                                                                    approved_for_auto:
                                                                        event.target.checked
                                                                }
                                                            )
                                                        }
                                                        style={{
                                                            width: "auto",
                                                            marginTop: ".25rem"
                                                        }}
                                                    />

                                                    Approve this photo
                                                    for automatic
                                                    publishing when
                                                    automatic mode is
                                                    active.
                                                </label>
                                            </>
                                        )}
                                    </div>

                                    {/* PHOTO ACTIONS */}
                                    <div
                                        style={{
                                            display: "flex",
                                            gap: ".5rem",
                                            flexWrap: "wrap"
                                        }}
                                    >
                                        <button
                                            className="btn-sm"
                                            disabled={
                                                busyId === photo.id
                                            }
                                            onClick={() =>
                                                void analyze(photo)
                                            }
                                        >
                                            {busyId === photo.id
                                                ? "Working…"
                                                : photo.ai_caption
                                                    ? "Re-analyze"
                                                    : "Analyze with AI"}
                                        </button>

                                        <button
                                            className="btn-primary btn-sm"
                                            disabled={
                                                busyId === photo.id ||
                                                !photo.ai_caption
                                            }
                                            onClick={() =>
                                                void createPost(photo)
                                            }
                                        >
                                            Create social post
                                        </button>
                                    </div>

                                    <p
                                        className="muted small"
                                        style={{
                                            marginBottom: 0,
                                            marginTop: ".65rem"
                                        }}
                                    >
                                        The uploaded original remains
                                        unchanged. AI analysis creates
                                        text only; it does not edit
                                        the photo.
                                    </p>
                                </div>
                            </article>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
