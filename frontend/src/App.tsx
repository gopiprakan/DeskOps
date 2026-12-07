import * as Sentry from "@sentry/react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AuthProvider } from "./context/AuthContext";
import { RealtimeProvider } from "./context/RealtimeContext";
import { AppLayout } from "./components/AppLayout";
import { ProtectedRoute, RoleGuard } from "./components/ProtectedRoute";
import { LoginPage } from "./pages/LoginPage";
import { DashboardPage } from "./pages/DashboardPage";
import { TicketsListPage } from "./pages/TicketsListPage";
import { CreateTicketPage } from "./pages/CreateTicketPage";
import { TicketDetailPage } from "./pages/TicketDetailPage";
import { TechniciansPage } from "./pages/TechniciansPage";
import { AdminAuditLogsPage } from "./pages/AdminAuditLogsPage";
import { AdminQueuesPage } from "./pages/AdminQueuesPage";
import { AdminUsersPage } from "./pages/AdminUsersPage";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 10_000,
      refetchOnWindowFocus: false,
    },
  },
});

function AppErrorFallback() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
      <div className="max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-sm">
        <h1 className="text-lg font-semibold text-slate-900">
          Unexpected Application Error
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          Please reload the page or return to the dashboard.
        </p>
        <button
          type="button"
          onClick={() => window.location.assign("/dashboard")}
          className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
        >
          Reload Dashboard
        </button>
      </div>
    </div>
  );
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/tickets" element={<TicketsListPage />} />
        <Route
          path="/tickets/new"
          element={
            <RoleGuard allowedRoles={["ADMIN", "MANAGER", "RESIDENT"]}>
              <CreateTicketPage />
            </RoleGuard>
          }
        />
        <Route path="/tickets/:id" element={<TicketDetailPage />} />
        <Route
          path="/technicians"
          element={
            <RoleGuard allowedRoles={["ADMIN", "MANAGER", "TECHNICIAN"]}>
              <TechniciansPage />
            </RoleGuard>
          }
        />
        <Route
          path="/admin/audit-logs"
          element={
            <RoleGuard allowedRoles={["ADMIN"]}>
              <AdminAuditLogsPage />
            </RoleGuard>
          }
        />
        <Route
          path="/admin/users"
          element={
            <RoleGuard allowedRoles={["ADMIN"]}>
              <AdminUsersPage />
            </RoleGuard>
          }
        />
        <Route
          path="/admin/queues"
          element={
            <RoleGuard allowedRoles={["ADMIN"]}>
              <AdminQueuesPage />
            </RoleGuard>
          }
        />
      </Route>
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <Sentry.ErrorBoundary fallback={<AppErrorFallback />}>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AuthProvider>
            <RealtimeProvider>
              <AppRoutes />
            </RealtimeProvider>
          </AuthProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </Sentry.ErrorBoundary>
  );
}
