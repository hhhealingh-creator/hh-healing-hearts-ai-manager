import { FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { Logo } from "../components/Logo";

export function Register() {
    const { register } = useAuth();
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [displayName, setDisplayName] = useState("");
    const [err, setErr] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const nav = useNavigate();

    async function onSubmit(e: FormEvent) {
        e.preventDefault();
        if (password.length < 8) { setErr("Password must be at least 8 characters."); return; }
        setBusy(true); setErr(null);
        try {
            await register(email, password, displayName);
            nav("/");
        } catch (e: any) {
            setErr(e.error || "Registration failed");
        } finally { setBusy(false); }
    }

    return (
        <div className="auth-shell">
            <aside className="auth-side">
                <Logo size={84} />
                <div>
                    <span className="tag">Join the team</span>
                    <h1>Create your account</h1>
                    <p style={{ opacity: .85, marginTop: "1rem" }}>
                        New sign-ups start as <strong>editors</strong>. An administrator can promote you to admin.
                    </p>
                </div>
                <div style={{ fontSize: ".8rem", opacity: .7 }}>Touching Hearts. Transforming Lives. Restoring Hope.</div>
            </aside>

            <div className="auth-main">
                <div className="auth-card">
                    <h1>Create account</h1>
                    <form onSubmit={onSubmit} noValidate>
                        <div className="form-row">
                            <label htmlFor="name">Display name</label>
                            <input id="name" required value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
                        </div>
                        <div className="form-row">
                            <label htmlFor="email">Email</label>
                            <input id="email" type="email" autoComplete="email" required
                                value={email} onChange={(e) => setEmail(e.target.value)} />
                        </div>
                        <div className="form-row">
                            <label htmlFor="password">Password (min 8 chars)</label>
                            <input id="password" type="password" autoComplete="new-password" required
                                value={password} onChange={(e) => setPassword(e.target.value)} />
                        </div>
                        {err && <div className="pill red" style={{ marginBottom: ".75rem" }}>{err}</div>}
                        <button className="btn-primary" style={{ width: "100%" }} disabled={busy}>
                            {busy ? "Creating…" : "Create account"}
                        </button>
                    </form>
                    <p className="small muted mt-2">
                        Already have an account? <Link to="/login">Sign in</Link>
                    </p>
                </div>
            </div>
        </div>
    );
}