import React, { useState } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import {
  LayoutDashboard,
  Ticket,
  PlusCircle,
  Wrench,
  ShieldCheck,
  Activity,
  LogOut,
  Menu,
  X,
  Building2,
  Users,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import {
  canAccessAdminConsole,
  canCreateTicket,
  canViewSkillsAndCoverage,
} from "../lib/permissions";
import { RoleBadge } from "./StatusBadge";

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  visible: boolean;
}

export function AppLayout() {
  const { user, logout } = useAuth();
  const { connected: realtimeConnected, lastNotice, clearNotice } = useRealtime();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  if (!user) return null;

  const navItems: NavItem[] = [
    {
      to: "/dashboard",
      label: "Dashboard",
      icon: LayoutDashboard,
      visible: true,
    },
    {
      to: "/tickets",
      label: "Tickets",
      icon: Ticket,
      visible: true,
    },
    {
      to: "/tickets/new",
      label: "New Ticket",
      icon: PlusCircle,
      visible: canCreateTicket(user.role),
    },
    {
      to: "/technicians",
      label: "Skills & Coverage",
      icon: Wrench,
      visible: canViewSkillsAndCoverage(user.role),
    },
    {
      to: "/admin/users",
      label: "Users",
      icon: Users,
      visible: canAccessAdminConsole(user.role),
    },
    {
      to: "/admin/audit-logs",
      label: "Audit Logs",
      icon: ShieldCheck,
      visible: canAccessAdminConsole(user.role),
    },
    {
      to: "/admin/queues",
      label: "Failed Jobs Queue",
      icon: Activity,
      visible: canAccessAdminConsole(user.role),
    },
  ];

  const handleLogout = async () => {
    setSigningOut(true);
    await logout(false);
    setSigningOut(false);
    navigate("/login", { replace: true });
  };

  const renderLinks = (onNavigate?: () => void) => (
    <nav aria-label="Primary navigation" className="space-y-1 px-3 py-4">
      {navItems
        .filter((item) => item.visible)
        .map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/tickets"}
              onClick={onNavigate}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-slate-900 text-white"
                    : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
            </NavLink>
          );
        })}
    </nav>
  );

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <a
        href="#main-content"
        className="sr-only-focusable left-4 top-4 z-50 rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white"
      >
        Skip to main content
      </a>

      <div className="flex min-h-screen">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-200 bg-white lg:flex">
          <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white">
              <Building2 className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <p className="text-sm font-bold tracking-tight text-slate-900">
                DeskOps
              </p>
              <p className="text-xs text-slate-500">Ticketing Core</p>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">{renderLinks()}</div>

          <div className="border-t border-slate-200 p-4 text-xs text-slate-600">
            <p className="font-medium text-slate-800">Organisation Scope</p>
            <p
              className="mt-1 truncate font-mono text-[11px] text-slate-500"
              title={user.organisationId}
            >
              {user.organisationId}
            </p>
          </div>
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-40 flex lg:hidden" role="dialog" aria-modal="true">
            <div
              className="fixed inset-0 bg-slate-900/40"
              onClick={() => setMobileMenuOpen(false)}
            />
            <aside className="relative z-50 flex w-64 flex-col bg-white shadow-xl">
              <div className="flex h-16 items-center justify-between border-b border-slate-200 px-4">
                <span className="text-sm font-bold text-slate-900">DeskOps</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto">
                {renderLinks(() => setMobileMenuOpen(false))}
              </div>
            </aside>
          </div>
        )}

        {/* Main Shell */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white px-4 sm:px-6">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Open navigation menu"
                className="rounded-lg p-2 text-slate-700 hover:bg-slate-100 lg:hidden"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <span
                  className={`inline-block h-2 w-2 rounded-full ${
                    realtimeConnected ? "bg-emerald-500" : "bg-slate-300"
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {realtimeConnected ? "Live updates active" : "Connecting live channel"}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="hidden text-right sm:block">
                <p className="text-sm font-medium text-slate-900">{user.name}</p>
                <p className="text-xs text-slate-500">{user.email}</p>
              </div>
              <RoleBadge role={user.role} />
              <button
                type="button"
                onClick={() => void handleLogout()}
                disabled={signingOut}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{signingOut ? "Signing out..." : "Sign out"}</span>
              </button>
            </div>
          </header>

          <main id="main-content" className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6">
            {lastNotice && (
              <div
                role="status"
                className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-950"
              >
                <span className="font-medium">{lastNotice.label}</span>
                <button
                  type="button"
                  onClick={clearNotice}
                  className="font-semibold text-sky-800 hover:underline"
                >
                  Dismiss
                </button>
              </div>
            )}
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
