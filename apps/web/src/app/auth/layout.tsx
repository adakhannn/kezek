// apps/web/src/app/auth/layout.tsx
import React from "react";

/** The root layout already has <main>; auth pages draw their own column (AuthShell). */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
    return <div className="bg-[var(--surface-canvas)]">{children}</div>;
}
