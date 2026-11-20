export function Spinner({ label = "Loading…" }: { label?: string }) {
    return (
        <div className="row" style={{ padding: "1rem" }}>
            <span className="spinner" aria-hidden="true" />
            <span className="muted small">{label}</span>
        </div>
    );
}