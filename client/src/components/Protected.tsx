
import { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import { useAuth, Role } from "../lib/auth";

function getHomePath(role: Role): string {
    switch (role) {
        case "admin":
            return "/";
        case "editor":
            return "/content";
        case "viewer":
        default:
            return "/analytics";
    }
}

export function Protected({
    children,
    roles,
}: {
    children: ReactNode;
    roles?: Role[];
}) {
    const { user, loading } = useAuth();

    if (loading) {
        return (
            <div className="container">
                <div className="spinner" />
            </div>
        );
    }

    if (!user) {
        return <Navigate to="/login" replace />;
    }

    if (roles && !roles.includes(user.role)) {
        return <Navigate to={getHomePath(user.role)} replace />;
    }

    return <>{children}</>;
}
