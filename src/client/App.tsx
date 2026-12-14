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
import { ProjectCalendarPage } from "@/pages/project-calendar";
import { ProductRecordPage, ProductsListPage } from "@/pages/products";
import { SupplierRecordPage, SuppliersListPage } from "@/pages/suppliers";
import { LoginPage } from "@/pages/login";
import { DocEditorPage, DocListPage, DocRecordPage } from "@/pages/documents";
import { ApprovalsPage } from "@/pages/approvals";
import { PaymentEditorPage, PaymentRecordPage, PaymentsListPage } from "@/pages/payments";
import { BankRecordPage, BanksPage } from "@/pages/banks";
import { ExpenseEditorPage, ExpenseRecordPage, ExpensesListPage } from "@/pages/expenses";
import { AmcCalendarPage, AmcListPage, AmcRecordPage } from "@/pages/amc";
import { ProfitReportPage } from "@/pages/reports";
import { AttendancePage, EmployeeRecordPage, EmployeesListPage, SalaryRunRecordPage, SalaryRunsListPage } from "@/pages/people";
import { LetterEditorPage, LetterRecordPage, LettersListPage, LetterTemplatesPage } from "@/pages/letters";
import { DealsPage } from "@/pages/deals";
import { RentalsPage } from "@/pages/rentals";
import { AuditLogPage } from "@/pages/admin-settings";
import { PublicDocPage } from "@/pages/public-doc";
import { SALES_DOCS } from "@shared/documents";
import { ComingSoonPage, GateScreen, NotFoundPage } from "@/pages/misc";

const BUILT = new Set([
  "home",
  "clients",
  "projects",
  "products",
  "suppliers",
  "admin",
  "estimates",
  "client_pos",
  "invoices",
  "delivery_notes",
  "payments",
  "banks",
  "rfqs",
  "supplier_pos",
  "expenses",
  "amc",
  "reports",
  "employees",
  "letters",
  "deals",
  "rentals",
]);

export function App() {
  // Secure document links open without logging in.
  const publicToken = /^\/d\/([A-Za-z0-9_-]{20,64})$/.exec(window.location.pathname)?.[1];
  if (publicToken) return <PublicDocPage token={publicToken} />;
  return <SignedInApp />;
}

function SignedInApp() {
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
            <Route path="projects/calendar" element={<ProjectCalendarPage />} />
            <Route path="projects/:id" element={<ProjectRecordPage />} />
            <Route path="products" element={<ProductsListPage />} />
            <Route path="products/:id" element={<ProductRecordPage />} />
            <Route path="suppliers" element={<SuppliersListPage />} />
            <Route path="suppliers/:id" element={<SupplierRecordPage />} />
            {Object.values(SALES_DOCS).map((cfg) => [
              <Route key={`${cfg.type}-list`} path={cfg.path.slice(1)} element={<DocListPage type={cfg.type} />} />,
              <Route key={`${cfg.type}-new`} path={`${cfg.path.slice(1)}/new`} element={<DocEditorPage key={`${cfg.type}-new`} type={cfg.type} />} />,
              <Route key={`${cfg.type}-rec`} path={`${cfg.path.slice(1)}/:id`} element={<DocRecordPage type={cfg.type} />} />,
              <Route key={`${cfg.type}-edit`} path={`${cfg.path.slice(1)}/:id/edit`} element={<DocEditorPage type={cfg.type} />} />,
            ])}
            <Route path="payments" element={<PaymentsListPage />} />
            <Route path="payments/new" element={<PaymentEditorPage key="new" />} />
            <Route path="payments/:id" element={<PaymentRecordPage />} />
            <Route path="payments/:id/edit" element={<PaymentEditorPage />} />
            <Route path="expenses" element={<ExpensesListPage />} />
            <Route path="expenses/new" element={<ExpenseEditorPage key="new" />} />
            <Route path="expenses/:id" element={<ExpenseRecordPage />} />
            <Route path="expenses/:id/edit" element={<ExpenseEditorPage />} />
            <Route path="amc" element={<AmcListPage />} />
            <Route path="amc/calendar" element={<AmcCalendarPage />} />
            <Route path="amc/:id" element={<AmcRecordPage />} />
            <Route path="reports" element={<ProfitReportPage />} />
            <Route path="employees" element={<EmployeesListPage />} />
            <Route path="employees/attendance" element={<AttendancePage />} />
            <Route path="employees/:id" element={<EmployeeRecordPage />} />
            <Route path="salary-runs" element={<SalaryRunsListPage />} />
            <Route path="salary-runs/:id" element={<SalaryRunRecordPage />} />
            <Route path="letters" element={<LettersListPage />} />
            <Route path="letters/new" element={<LetterEditorPage key="new" />} />
            <Route path="letters/templates" element={<LetterTemplatesPage />} />
            <Route path="letters/:id" element={<LetterRecordPage />} />
            <Route path="letters/:id/edit" element={<LetterEditorPage />} />
            <Route path="banks" element={<BanksPage />} />
            <Route path="banks/:id" element={<BankRecordPage />} />
            <Route path="approvals" element={<ApprovalsPage />} />
            <Route path="deals" element={<DealsPage />} />
            <Route path="rentals" element={<RentalsPage />} />
            <Route path="admin" element={<AdminPage />} />
            <Route path="admin/users" element={<UserAccessPage />} />
            <Route path="admin/import" element={<ImportPage />} />
            <Route path="admin/audit" element={<AuditLogPage />} />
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
