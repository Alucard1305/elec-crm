import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "@/lib/api";
import { t } from "@/lib/i18n";

/** Login screen in the same style as the Elec Qatar Workforce Tracker. */
export function LoginPage() {
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await api("/auth/login", { method: "POST", json: { login: email, password } });
      await qc.invalidateQueries();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : t("login.failed"));
      setBusy(false);
    }
  };

  const field =
    "h-10 w-full rounded-md border border-[#dcd8d3] bg-white px-3 text-sm text-ink focus:border-[#1a1a1a] focus:ring-1 focus:ring-[#1a1a1a] focus:outline-none";

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[radial-gradient(ellipse_at_top,#36302b,#1f1b19)] p-4">
      <main className="w-full max-w-[17rem] rounded-xl border-t-4 border-[#f2e030] bg-white px-5 pt-7 pb-6 shadow-[0_20px_50px_rgb(0_0_0/0.45)] sm:max-w-[17.5rem]">
        <img src="/brand/logo-elec-qatar-line.png" alt="Elec Qatar" className="mx-auto h-12" />
        <p className="mt-2 text-center text-[0.7rem] font-semibold tracking-[0.18em] text-[#5c5650]">{t("login.product")}</p>
        <form onSubmit={submit} className="mt-6 space-y-3" noValidate>
          <div className="space-y-1">
            <label htmlFor="email" className="text-xs font-semibold text-ink-2">
              {t("login.email")}
            </label>
            <input id="email" type="text" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} className={field} data-testid="login-email" />
          </div>
          <div className="space-y-1">
            <label htmlFor="password" className="text-xs font-semibold text-ink-2">
              {t("login.password")}
            </label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={field}
              data-testid="login-password"
            />
          </div>
          {error && (
            <p role="alert" className="rounded-md bg-[#fddde3] px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy || !email || !password} className="h-10 w-full rounded-md bg-[#231f1c] text-sm font-semibold text-white hover:bg-black disabled:opacity-60">
            {busy ? t("login.busy") : t("login.submit")}
          </button>
        </form>
        <p className="mt-4 text-center text-[0.7rem] text-muted">{t("login.forgot")}</p>
      </main>
      <p className="mt-10 text-[0.7rem] text-[#9a928a]">{t("login.footer")}</p>
    </div>
  );
}
