import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { Building2, Plus, Search, Trash2, Wrench } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api-client";
import { canManageSkillsAndCoverage } from "../lib/permissions";
import {
  SkillItem,
  TechnicianProfileDetail,
  TicketsListResponse,
} from "../types/api";
import { ErrorBanner } from "../components/ErrorBanner";

const createSkillSchema = z.object({
  name: z.string().trim().min(1, "Skill name is required").max(120),
});

export function TechniciansPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canManage = user ? canManageSkillsAndCoverage(user.role) : false;

  const [newSkillName, setNewSkillName] = useState("");
  const [skillValidationError, setSkillValidationError] = useState<string | null>(null);
  const [lookupInput, setLookupInput] = useState(
    user?.role === "TECHNICIAN" ? user.id : ""
  );
  const [selectedTechUserId, setSelectedTechUserId] = useState(
    user?.role === "TECHNICIAN" ? user.id : ""
  );
  const [skillToAssign, setSkillToAssign] = useState("");
  const [propertyToAssign, setPropertyToAssign] = useState("");

  const skillsQuery = useQuery({
    queryKey: ["skills", user?.organisationId],
    queryFn: () =>
      apiRequest<{ count: number; skills: SkillItem[] }>("/api/v1/skills"),
  });

  // Discover real technicians and properties from accessible tickets (no invented data)
  const ticketsQuery = useQuery({
    queryKey: ["tickets", "skills-discovery", user?.organisationId],
    queryFn: () => apiRequest<TicketsListResponse>("/api/v1/tickets?limit=50"),
    enabled: canManage,
  });

  const discoveredTechnicians = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of ticketsQuery.data?.tickets ?? []) {
      if (t.assignedTo) map.set(t.assignedTo.id, t.assignedTo.name);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [ticketsQuery.data]);

  const discoveredProperties = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of ticketsQuery.data?.tickets ?? []) {
      map.set(t.propertyId, t.property.name);
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [ticketsQuery.data]);

  const profileQuery = useQuery({
    queryKey: ["technician-profile", selectedTechUserId],
    queryFn: () =>
      apiRequest<{ technician: TechnicianProfileDetail }>(
        `/api/v1/technicians/${selectedTechUserId}`
      ),
    enabled: Boolean(selectedTechUserId),
  });

  const createSkillMutation = useMutation({
    mutationFn: (name: string) =>
      apiRequest("/api/v1/skills", {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
        body: { name },
      }),
    onSuccess: () => {
      setNewSkillName("");
      setSkillValidationError(null);
      void queryClient.invalidateQueries({ queryKey: ["skills"] });
    },
  });

  const assignSkillMutation = useMutation({
    mutationFn: (skillId: string) =>
      apiRequest(`/api/v1/technicians/${selectedTechUserId}/skills`, {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
        body: { skillId },
      }),
    onSuccess: () => {
      setSkillToAssign("");
      void queryClient.invalidateQueries({
        queryKey: ["technician-profile", selectedTechUserId],
      });
    },
  });

  const removeSkillMutation = useMutation({
    mutationFn: (skillId: string) =>
      apiRequest(
        `/api/v1/technicians/${selectedTechUserId}/skills/${skillId}`,
        { method: "DELETE" }
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["technician-profile", selectedTechUserId],
      });
    },
  });

  const addCoverageMutation = useMutation({
    mutationFn: (propertyId: string) =>
      apiRequest(`/api/v1/technicians/${selectedTechUserId}/coverage`, {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
        body: { propertyId },
      }),
    onSuccess: () => {
      setPropertyToAssign("");
      void queryClient.invalidateQueries({
        queryKey: ["technician-profile", selectedTechUserId],
      });
    },
  });

  const removeCoverageMutation = useMutation({
    mutationFn: (propertyId: string) =>
      apiRequest(
        `/api/v1/technicians/${selectedTechUserId}/coverage/${propertyId}`,
        { method: "DELETE" }
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["technician-profile", selectedTechUserId],
      });
    },
  });

  if (!user) return null;

  const handleCreateSkill = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = createSkillSchema.safeParse({ name: newSkillName });
    if (!parsed.success) {
      setSkillValidationError(parsed.error.issues[0]?.message || "Invalid skill name");
      return;
    }
    setSkillValidationError(null);
    createSkillMutation.mutate(parsed.data.name);
  };

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (lookupInput.trim()) {
      setSelectedTechUserId(lookupInput.trim());
    }
  };

  const skills = skillsQuery.data?.skills ?? [];
  const profile = profileQuery.data?.technician;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Technician Skills & Property Coverage
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Manage trade skills and eligible property assignments within your
          organisation
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Organisation Skills Directory */}
        <section
          aria-labelledby="org-skills-heading"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
        >
          <div className="flex items-center gap-2">
            <Wrench className="h-4 w-4 text-slate-600" aria-hidden="true" />
            <h2
              id="org-skills-heading"
              className="text-sm font-semibold text-slate-900"
            >
              Organisation Skills ({skills.length})
            </h2>
          </div>

          {skillsQuery.error ? <ErrorBanner error={skillsQuery.error} /> : null}
          {createSkillMutation.error ? (
            <ErrorBanner error={createSkillMutation.error} />
          ) : null}

          {canManage && (
            <form onSubmit={handleCreateSkill} className="space-y-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newSkillName}
                  onChange={(e) => setNewSkillName(e.target.value)}
                  placeholder="New skill name (e.g. HVAC)"
                  aria-label="New skill name"
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={createSkillMutation.isPending}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add</span>
                </button>
              </div>
              {skillValidationError && (
                <p role="alert" className="text-xs text-red-700">
                  {skillValidationError}
                </p>
              )}
            </form>
          )}

          {skillsQuery.isLoading ? (
            <div className="h-24 animate-pulse rounded-lg bg-slate-100" />
          ) : skills.length === 0 ? (
            <p className="text-xs text-slate-500">No skills configured yet.</p>
          ) : (
            <ul className="divide-y divide-slate-200 text-sm">
              {skills.map((skill) => (
                <li
                  key={skill.id}
                  className="flex items-center justify-between py-2"
                >
                  <span className="font-medium text-slate-800">{skill.name}</span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {skill.id}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Technician Profile Inspector & Editor */}
        <section
          aria-labelledby="tech-profile-heading"
          className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-5 lg:col-span-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2
              id="tech-profile-heading"
              className="text-base font-semibold text-slate-900"
            >
              Technician Eligibility Profile
            </h2>
          </div>

          {canManage && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
              {discoveredTechnicians.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-slate-600">
                    From tickets:
                  </span>
                  {discoveredTechnicians.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setLookupInput(t.id);
                        setSelectedTechUserId(t.id);
                      }}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100"
                    >
                      {t.name}
                    </button>
                  ))}
                </div>
              )}

              <form onSubmit={handleLookupSubmit} className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={lookupInput}
                  onChange={(e) => setLookupInput(e.target.value)}
                  placeholder="Enter Technician User ID"
                  aria-label="Technician User ID"
                  className="min-w-[220px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono text-slate-900 focus:border-sky-600 focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  <Search className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Load Profile</span>
                </button>
              </form>
            </div>
          )}

          {profileQuery.error ? <ErrorBanner error={profileQuery.error} /> : null}
          {assignSkillMutation.error ? (
            <ErrorBanner error={assignSkillMutation.error} />
          ) : null}
          {addCoverageMutation.error ? (
            <ErrorBanner error={addCoverageMutation.error} />
          ) : null}

          {!selectedTechUserId ? (
            <p className="rounded-lg border border-dashed border-slate-200 px-4 py-10 text-center text-xs text-slate-500">
              Enter or pick a technician User ID to inspect and update skills and
              property coverage.
            </p>
          ) : profileQuery.isLoading ? (
            <div className="h-40 animate-pulse rounded-lg bg-slate-100" />
          ) : profile ? (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-4">
                <div>
                  <p className="text-base font-semibold text-slate-900">
                    {profile.user.name}
                  </p>
                  <p className="text-xs text-slate-500">{profile.user.email}</p>
                </div>
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                    profile.availability
                      ? "bg-emerald-100 text-emerald-900"
                      : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {profile.availability ? "Available" : "Unavailable"}
                </span>
              </div>

              {/* Assigned Skills */}
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Assigned Skills ({profile.skills.length})
                </h3>
                {profile.skills.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No skills assigned to this technician.
                  </p>
                ) : (
                  <ul className="flex flex-wrap gap-2">
                    {profile.skills.map((item) => (
                      <li
                        key={item.id}
                        className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800"
                      >
                        <span>{item.skill.name}</span>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() =>
                              removeSkillMutation.mutate(item.skillId)
                            }
                            aria-label={`Remove skill ${item.skill.name}`}
                            className="text-slate-400 hover:text-red-700"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                {canManage && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <select
                      value={skillToAssign}
                      onChange={(e) => setSkillToAssign(e.target.value)}
                      aria-label="Select skill to assign"
                      className="min-w-[200px] flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                    >
                      <option value="">Choose a skill to assign…</option>
                      {skills.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!skillToAssign || assignSkillMutation.isPending}
                      onClick={() => assignSkillMutation.mutate(skillToAssign)}
                      className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      Assign Skill
                    </button>
                  </div>
                )}
              </div>

              {/* Property Coverage */}
              <div className="space-y-3 border-t border-slate-200 pt-4">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <Building2 className="h-4 w-4 text-slate-500" aria-hidden="true" />
                  <span>Property Coverage ({profile.propertyCoverages.length})</span>
                </h3>
                {profile.propertyCoverages.length === 0 ? (
                  <p className="text-xs text-amber-800">
                    No properties covered — technician cannot be assigned tickets
                    until coverage is added.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {profile.propertyCoverages.map((cov) => (
                      <li
                        key={cov.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-slate-900">
                            {cov.property.name}
                          </p>
                          <p className="text-slate-500">{cov.property.address}</p>
                        </div>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() =>
                              removeCoverageMutation.mutate(cov.propertyId)
                            }
                            aria-label={`Remove coverage ${cov.property.name}`}
                            className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-700"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                {canManage && (
                  <div className="space-y-2 pt-1">
                    {discoveredProperties.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {discoveredProperties.map((prop) => (
                          <button
                            key={prop.id}
                            type="button"
                            onClick={() => setPropertyToAssign(prop.id)}
                            className="rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                          >
                            {prop.name}
                          </button>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={propertyToAssign}
                        onChange={(e) => setPropertyToAssign(e.target.value)}
                        placeholder="Enter Property ID"
                        aria-label="Property ID for coverage"
                        className="min-w-[200px] flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono text-slate-900"
                      />
                      <button
                        type="button"
                        disabled={
                          !propertyToAssign.trim() || addCoverageMutation.isPending
                        }
                        onClick={() =>
                          addCoverageMutation.mutate(propertyToAssign.trim())
                        }
                        className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        Add Coverage
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
