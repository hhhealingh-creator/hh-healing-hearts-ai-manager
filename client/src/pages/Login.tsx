import { FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { Logo } from "../components/Logo";

export function Login() {
    const { login } = useAuth();
    const [email, setEmail] = useState("");
    const [password, setPassword] = useState("");
    const [err, setErr] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const nav = useNavigate();

    async function onSubmit(e: FormEvent) {
        e.preventDefault();
        setBusy(true); setErr(null);
        try {
            await login(email, password);
            nav("/");
        } catch (e: any) {
            setErr(e.error || "Login failed");
        } finally { setBusy(false); }
    }

    return (
        <div className="auth-shell">
            <aside className="auth-side">
                <Logo size={84} />
                <div>
                    <span className="tag">HH Healing Hearts Inc.</span>
                    <h1>Touching Hearts.<br />Transforming Lives.<br />Restoring Hope.</h1>
                    <p style={{ opacity: .85, marginTop: "1rem" }}>
                        A secure AI-powered operations dashboard for your content, community and analytics.
                    </p>
                </div>
                <div style={{ fontSize: ".8rem", opacity: .7 }}>© {new Date().getFullYear()} HH Healing Hearts Inc.</div>
            </aside>

            <div className="auth-main">
                <div className="auth-card">
                    <h1>Sign in</h1>
                    <p className="muted">Welcome back. Sign in to manage your accounts and agents.</p>
                    <form onSubmit={onSubmit} noValidate>
                        <div className="form-row">
                            <label htmlFor="email">Email</label>
                            <input id="email" type="email" autoComplete="email" required
                                value={email} onChange={(e) => setEmail(e.target.value)} />
                        </div>
                        <div className="form-row">
                            <label htmlFor="password">Password</label>
                            <input id="password" type="password" autoComplete="current-password" required
                                value={password} onChange={(e) => setPassword(e.target.value)} />
                        </div>
                        {err && <div className="pill red" style={{ marginBottom: ".75rem" }}>{err}</div>}
                        <button className="btn-primary" style={{ width: "100%" }} disabled={busy}>
                            {busy ? "Signing in…" : "Sign in"}
                        </button>
                    </form>
                    <p className="small muted mt-2">
                        New here? <Link to="/register">Create an account</Link>
                    </p>
                </div>
            </div>
        </div>
    );
}