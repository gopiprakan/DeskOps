import { FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { UserPlus, Users } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api-client";
import { ManagedUser, ManagedUsersResponse, UserRole } from "../types/api";
import { ErrorBanner } from "../components/ErrorBanner";

const ROLES: UserRole[] = ["ADMIN", "MANAGER", "TECHNICIAN", "RESIDENT"];

const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: "Admin",
  MANAGER: "Manager",
  TECHNICIAN: "Technician",
  RESIDENT: "Resident",
};

const inputClass =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-500 focus:outline-none";

export function AdminUsersPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<UserRole>("TECHNICIAN");
  const [success, setSuccess] = useState<string | null>(null);

  const usersQuery = useQuery({
    queryKey: ["admin-users", user?.organisationId],
    queryFn: () => apiRequest<ManagedUsersResponse>("/api/v1/admin/users"),
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin-users"] });
    void queryClient.invalidateQueries({ queryKey: ["audit-logs"] });
  };

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest<{ message: string; user: ManagedUser }>("/api/v1/admin/users", {
        method: "POST",
        body: { name, email, password, role },
      }),
    onSuccess: (res) => {
      setSuccess(`Added ${res.user.name} (${res.user.email}) as ${ROLE_LABELS[res.user.role]}.`);
      setName("");
      setEmail("");
      setPassword("");
      refresh();
    },
  });

  const roleMutation = useMutation({
    mutationFn: (vars: { userId: string; role: UserRole }) =>
      apiRequest<{ message: string; user: ManagedUser }>(
        `/api/v1/admin/users/${encodeURIComponent(vars.userId)}/role`,
        { method: "PATCH", body: { role: vars.role } }
      ),
    onSuccess: (res) => {
      setSuccess(`${res.user.name} is now ${ROLE_LABELS[res.user.role]}.`);
      refresh();
    },
  });

  const data = usersQuery.data;
  const adminCount = data?.adminCount ?? 0;
  const maxAdmins = data?.maxAdmins ?? 3;
  const adminSeatsFull = adminCount >= maxAdmins;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSuccess(null);
    roleMutation.reset();
    createMutation.mutate();
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2.5">
        <Users className="h-6 w-6 text-slate-800" aria-hidden="true" />
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Users</h1>
          <p className="text-sm text-slate-600">
            Add people and choose their role. Admins in use:{" "}
            <span className="font-semibold" data-testid="admin-seats">
              {adminCount} of {maxAdmins}
            </span>
          </p>
        </div>
      </div>

      {success && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-950"
        >
          {success}
        </div>
      )}
      {createMutation.error ? <ErrorBanner error={createMutation.error} /> : null}
      {roleMutation.error ? <ErrorBanner error={roleMutation.error} /> : null}

      <form
        onSubmit={onSubmit}
        className="grid gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-5"
      >
        <label className="space-y-1 text-xs font-semibold text-slate-700">
          <span>Name</span>
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label className="space-y-1 text-xs font-semibold text-slate-700">
          <span>Email</span>
          <input
            className={inputClass}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <label className="space-y-1 text-xs font-semibold text-slate-700">
          <span>Temporary password (12+ characters)</span>
          <input
            className={inputClass}
            type="password"
            minLength={12}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            required
          />
        </label>
        <label className="space-y-1 text-xs font-semibold text-slate-700">
          <span>Role</span>
          <select className={inputClass} value={role} onChange={(e) => setRole(e.target.value as UserRole)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
                {r === "ADMIN" && adminSeatsFull ? " (limit reached)" : ""}
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-end">
          <button
            type="submit"
            disabled={createMutation.isPending}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            <span>Add user</span>
          </button>
        </div>
        {role === "ADMIN" && adminSeatsFull && (
          <p className="text-xs text-amber-800 sm:col-span-2 lg:col-span-5">
            There are already {maxAdmins} admins. Change one of them to another role below before adding a new admin.
          </p>
        )}
      </form>

      {usersQuery.error ? <ErrorBanner error={usersQuery.error} /> : null}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {usersQuery.isLoading ? (
          <div className="h-28 animate-pulse bg-slate-100 p-5" />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Name</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Role</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(data?.users ?? []).map((u) => {
                  const isSelf = u.id === user?.id;
                  return (
                    <tr key={u.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        {u.name}
                        {isSelf ? <span className="ml-1 font-normal text-slate-500">(you)</span> : null}
                      </td>
                      <td className="px-4 py-3 text-slate-700">{u.email}</td>
                      <td className="px-4 py-3">
                        <select
                          aria-label={`Role for ${u.name}`}
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs disabled:bg-slate-100"
                          value={u.role}
                          disabled={isSelf || roleMutation.isPending}
                          title={isSelf ? "You cannot change your own role" : undefined}
                          onChange={(e) => {
                            setSuccess(null);
                            createMutation.reset();
                            roleMutation.mutate({ userId: u.id, role: e.target.value as UserRole });
                          }}
                        >
                          {ROLES.map((r) => (
                            <option key={r} value={r} disabled={r === "ADMIN" && u.role !== "ADMIN" && adminSeatsFull}>
                              {ROLE_LABELS[r]}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
