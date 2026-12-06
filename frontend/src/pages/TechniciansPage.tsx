import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { Building2, Plus, Trash2, Wrench } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api-client";
import { canManageSkillsAndCoverage } from "../lib/permissions";
import {
  PropertyOption,
  SkillItem,
  TechnicianLookupItem,
  TechnicianProfileDetail,
} from "../types/api";
import { ErrorBanner } from "../components/ErrorBanner";
import { SearchableSelect } from "../components/SearchableSelect";

const createSkillSchema = z.object({
  name: z.string().trim().min(1, "Skill name is required").max(120),
});

export function TechniciansPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canManage = user ? canManageSkillsAndCoverage(user.role) : false;

  const [newSkillName, setNewSkillName] = useState("");
  const [skillValidationError, setSkillValidationError] = useState<string | null>(null);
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

  const techniciansQuery = useQuery({
    queryKey: ["lookup-technicians", user?.organisationId],
    queryFn: () =>
      apiRequest<{ count: number; technicians: TechnicianLookupItem[] }>(
        "/api/v1/technicians"
      ),
    enabled: canManage,
  });

  const propertiesQuery = useQuery({
    queryKey: ["lookup-properties", user?.organisationId],
    queryFn: () =>
      apiRequest<{ count: number; properties: PropertyOption[] }>(
        "/api/v1/properties"
      ),
    enabled: canManage,
  });

  const technicianOptions = useMemo(
    () =>
      (techniciansQuery.data?.technicians ?? []).map((t) => ({
        value: t.userId,
        label: t.user.name,
        hint: `${t.user.email} · ${t.availability ? "Available" : "Unavailable"}`,
      })),
    [techniciansQuery.data]
  );

  const propertyOptions = useMemo(
    () =>
      (propertiesQuery.data?.properties ?? []).map((p) => ({
        value: p.id,
        label: p.name,
        hint: p.address,
      })),
    [propertiesQuery.data]
  );

  const skillOptions = useMemo(
    () =>
      (skillsQuery.data?.skills ?? []).map((s) => ({
        value: s.id,
        label: s.name,
      })),
    [skillsQuery.data]
  );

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
            <SearchableSelect
              id="technician-directory-select"
              label="Select Technician"
              value={selectedTechUserId}
              onChange={(nextUserId) => {
                setSelectedTechUserId(nextUserId);
                setSkillToAssign("");
                setPropertyToAssign("");
              }}
              options={technicianOptions}
              allowClear
              placeholder="Choose a technician in your organisation..."
              searchPlaceholder="Search technicians by name or email..."
              isLoading={techniciansQuery.isLoading}
              emptyMessage="No technicians found in this organisation"
            />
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
                  <div className="flex flex-wrap items-end gap-2 pt-1">
                    <div className="min-w-[220px] flex-1">
                      <SearchableSelect
                        id="assign-skill-select"
                        label="Assign Skill"
                        value={skillToAssign}
                        onChange={setSkillToAssign}
                        options={skillOptions}
                        allowClear
                        placeholder="Choose a skill to assign..."
                        searchPlaceholder="Search organisation skills..."
                        isLoading={skillsQuery.isLoading}
                        emptyMessage="No skills available"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!skillToAssign || assignSkillMutation.isPending}
                      onClick={() => assignSkillMutation.mutate(skillToAssign)}
                      className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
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
                  <div className="flex flex-wrap items-end gap-2 pt-1">
                    <div className="min-w-[220px] flex-1">
                      <SearchableSelect
                        id="assign-coverage-select"
                        label="Add Property Coverage"
                        value={propertyToAssign}
                        onChange={setPropertyToAssign}
                        options={propertyOptions}
                        allowClear
                        placeholder="Select a property to cover..."
                        searchPlaceholder="Search properties by name or address..."
                        isLoading={propertiesQuery.isLoading}
                        emptyMessage="No properties available in this organisation"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={
                        !propertyToAssign.trim() || addCoverageMutation.isPending
                      }
                      onClick={() =>
                        addCoverageMutation.mutate(propertyToAssign.trim())
                      }
                      className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      Add Coverage
                    </button>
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
