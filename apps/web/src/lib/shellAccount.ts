/** Cabinets the header offers the signed-in account; computed on the server (lib/shellViewer). */
export type ShellRoles = {
    hasDashboard: boolean;
    hasStaff: boolean;
    /** Administrator of a salon's branch (docs/ADMINISTRATOR.md), not the platform admin. */
    hasAdministrator?: boolean;
    hasCabinet: boolean;
    hasAdmin: boolean;
};

/** Which reminder banner the shell shows: a missing name first, then Telegram notifications. */
export type ShellReminder = 'name' | 'telegram' | null;

/** What the client parts of the header need about the signed-in account. */
export type ShellAccount = {
    userId: string;
    /** Profile name, else the sign-in e-mail or phone; null when there is none. */
    label: string | null;
    roles: ShellRoles;
};

/** Owners, staff and admins: they are not invited to start a business (their menus and the home page; the profile keeps the entries). */
export function hasWorkspace(roles: ShellRoles): boolean {
    return Boolean(roles.hasDashboard || roles.hasAdministrator || roles.hasStaff || roles.hasAdmin);
}
