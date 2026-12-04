import { BrowserRouter, Route, Routes } from "react-router-dom";
import { MODULES } from "@shared/modules";
import { ApiError } from "@/lib/api";
import { SessionProvider, useSessionQueries } from "@/lib/session";
import { AppShell } from "@/components/layout/app-shell";
import { Spinner } from "@/components/ui/states";
import { HomePage } from "@/pages/home";
import { ClientsListPage, ClientRecordPage } from "@/pages/clients";
import { AdminPage } from "@/pages/admin";
import { ComingSoonPage, GateScreen, NotFoundPage } from "@/pages/misc";

const BUILT = new Set(["home", "clients", "admin"]);

export function App() {
  const { me, divisions } = useSessionQueries();
  if (me.isError) {
    const e = me.error;
    if (e instanceof ApiError && e.code === "access_not_configured") return <GateScreen kind="access" />;
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return <GateScreen kind="auth" message={e.message} />;
    return <GateScreen kind="error" message={e.message} />;
  }
  if (divisions.isError) return <GateScreen kind="error" message={divisions.error.message} />;
  if (!me.data || !divisions.data) return <Spinner />;

  return (
    <SessionProvider user={me.data} divisions={divisions.data}>
      <BrowserRouter>
        <Routes>
          <Route element={<AppShell />}>
            <Route index element={<HomePage />} />
            <Route path="clients" element={<ClientsListPage />} />
            <Route path="clients/:id" element={<ClientRecordPage />} />
            <Route path="admin" element={<AdminPage />} />
            {MODULES.filter((m) => !BUILT.has(m.key)).map((m) => (
              <Route key={m.key} path={`${m.path.slice(1)}/*`} element={<ComingSoonPage module={m} />} />
            ))}
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </SessionProvider>
  );
}
