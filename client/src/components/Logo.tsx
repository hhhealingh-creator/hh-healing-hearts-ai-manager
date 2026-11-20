export function Logo({ size = 40 }: { size?: number }) {
    return (
        <img
            src="/logo.svg"
            alt="HH Healing Hearts Inc."
            width={size}
            height={size}
            style={{ borderRadius: "50%", background: "var(--cream)", padding: 2 }}
        />
    );
}