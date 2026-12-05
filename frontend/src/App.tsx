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

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 10_000,
      refetchOnWindowFocus: false,
    },
  },
});

function PlaceholderPage({ title }: { title: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <h1 className="text-lg font-semibold text-slate-900">{title}</h1>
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
              <PlaceholderPage title="Skills & Coverage" />
            </RoleGuard>
          }
        />
        <Route
          path="/admin/audit-logs"
          element={
            <RoleGuard allowedRoles={["ADMIN"]}>
              <PlaceholderPage title="Audit Logs" />
            </RoleGuard>
          }
        />
        <Route
          path="/admin/queues"
          element={
            <RoleGuard allowedRoles={["ADMIN"]}>
              <PlaceholderPage title="Failed Jobs Queue" />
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
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <RealtimeProvider>
            <AppRoutes />
          </RealtimeProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  );
}
