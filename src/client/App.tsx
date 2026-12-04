import { BrowserRouter, Route, Routes } from "react-router-dom";
import { MODULES } from "@shared/modules";
import { ApiError } from "@/lib/api";
import { SessionProvider, useSessionQueries } from "@/lib/session";
import { AppShell } from "@/components/layout/app-shell";
import { Spinner } from "@/components/ui/states";
import { HomePage } from "@/pages/home";
import { ClientsListPage, ClientRecordPage } from "@/pages/clients";
import { AdminPage } from "@/pages/admin";
import { UserAccessPage } from "@/pages/admin-users";
import { ImportPage } from "@/pages/admin-import";
import { ProjectRecordPage, ProjectsListPage } from "@/pages/projects";
import { ProductRecordPage, ProductsListPage } from "@/pages/products";
import { SupplierRecordPage, SuppliersListPage } from "@/pages/suppliers";
import { LoginPage } from "@/pages/login";
import { ComingSoonPage, GateScreen, NotFoundPage } from "@/pages/misc";

const BUILT = new Set(["home", "clients", "projects", "products", "suppliers", "admin"]);

export function App() {
  const { me, divisions } = useSessionQueries();
  if (me.isError) {
    const e = me.error;
    if (e instanceof ApiError && e.status === 401) return <LoginPage />;
    if (e instanceof ApiError && e.status === 403) return <GateScreen kind="auth" message={e.message} />;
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
            <Route path="projects" element={<ProjectsListPage />} />
            <Route path="projects/:id" element={<ProjectRecordPage />} />
            <Route path="products" element={<ProductsListPage />} />
            <Route path="products/:id" element={<ProductRecordPage />} />
            <Route path="suppliers" element={<SuppliersListPage />} />
            <Route path="suppliers/:id" element={<SupplierRecordPage />} />
            <Route path="admin" element={<AdminPage />} />
            <Route path="admin/users" element={<UserAccessPage />} />
            <Route path="admin/import" element={<ImportPage />} />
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
