/**
 * Every UI string lives here so Arabic can be added later (SPEC §3).
 * Usage: t("nav.more"), t("list.showing", { from: 1, to: 50, total: 120 }).
 */
const en = {
  "app.name": "Elec Qatar Group CRM",
  "app.loading": "Loading…",
  "nav.more": "More",
  "nav.menu": "Menu",
  "division.all": "All Divisions",
  "division.switch": "Switch division",
  "division.allHint": "Combined view of every division",
  "search.placeholder": "Search clients, projects, products…",
  "search.noResults": "Nothing found for “{q}”.",
  "search.minChars": "Type at least 2 characters.",
  "user.signedInAs": "Signed in as",
  "user.superAdmin": "Group Super Admin",
  "user.signOut": "Log out",
  "user.changePassword": "Change password",
  "user.setPassword": "Set a password",
  "login.product": "CUSTOMER RELATIONSHIP MANAGEMENT",
  "login.email": "Employee code or email",
  "login.password": "Password",
  "login.submit": "Log in",
  "login.busy": "Logging in…",
  "login.forgot": "Forgot your password? Ask the office to set a new one.",
  "login.footer": "© Elec Qatar W.L.L. · CRM · Internal use only",
  "login.failed": "Logging in did not work. Check your connection and try again.",
  "password.change": "Change password",
  "password.set": "Set your password",
  "password.save": "Save password",
  "password.current": "Current password",
  "password.new": "New password",
  "password.repeat": "Repeat new password",
  "password.rules": "At least 8 characters, with a letter and a number.",
  "password.mismatch": "The two new passwords are not the same.",
  "password.forced": "You logged in with a temporary password. Choose your own password to continue.",
  "notifications.title": "Notifications",
  "notifications.empty": "No approvals waiting for you.",
  "list.search": "Search this list",
  "list.columns": "Columns",
  "list.export": "Export",
  "list.showing": "{from}–{to} of {total}",
  "list.prev": "Previous page",
  "list.next": "Next page",
  "list.empty": "No records match these filters.",
  "list.loading": "Loading records…",
  "list.error": "This list could not be loaded. Check your connection and try again.",
  "list.retry": "Try again",
  "list.total": "Total",
  "record.details": "Details",
  "record.related": "Related",
  "record.activity": "Activity",
  "record.noActivity": "No activity yet.",
  "record.viewAll": "View all",
  "record.none": "None yet",
  "form.required": "Required",
  "form.save": "Save",
  "form.cancel": "Cancel",
  "form.saving": "Saving…",
  "coming.title": "{module} arrives in Phase {phase}",
  "coming.body": "The database tables are ready. The screens for this area are built in Phase {phase} of the plan.",
  "access.title": "Sign-in is not switched on yet",
  "access.body": "This app is protected by Cloudflare Access. In the Cloudflare dashboard open Workers & Pages, choose elec-crm, open the Access tab and select Protect this Worker behind Access. The steps are in the README.",
  "auth.title": "Please sign in again",
  "auth.body": "Your sign-in could not be verified. Reload the page to get a new one-time code.",
  "auth.reload": "Reload",
  "notFound.title": "This page does not exist",
  "notFound.back": "Go to Home",
} as const;

export type MessageKey = keyof typeof en;
const messages: Record<MessageKey, string> = en;

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  let s = messages[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}
