import { ReactNode } from "react";

export function Modal({
    title, onClose, children, actions,
}: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
    return (
        <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
                <h3>{title}</h3>
                {children}
                <div className="modal-actions">
                    {actions ?? <button className="btn-ghost" onClick={onClose}>Close</button>}
                </div>
            </div>
        </div>
    );
}