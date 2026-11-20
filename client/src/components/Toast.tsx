import { createContext, useCallback, useContext, useState, ReactNode } from "react";

type Kind = "success" | "error" | "info";
interface Toast { id: number; kind: Kind; message: string }

const Ctx = createContext<{ push: (message: string, kind?: Kind) => void }>(null as any);

export function ToastProvider({ children }: { children: ReactNode }) {
    const [toasts, setToasts] = useState<Toast[]>([]);
    const push = useCallback((message: string, kind: Kind = "success") => {
        const id = Date.now() + Math.random();
        setToasts((t) => [...t, { id, kind, message }]);
        setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3600);
    }, []);
    return (
        <Ctx.Provider value={{ push }}>
            {children}
            <div className="toast-wrap">
                {toasts.map((t) => (
                    <div key={t.id} className={`toast ${t.kind === "success" ? "" : t.kind}`}>{t.message}</div>
                ))}
            </div>
        </Ctx.Provider>
    );
}

export function useToast() {
    return useContext(Ctx);
}