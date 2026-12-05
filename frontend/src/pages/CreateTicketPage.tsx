import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { z } from "zod";
import { ArrowLeft, PlusCircle } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api-client";
import { canViewSkillsAndCoverage } from "../lib/permissions";
import {
  SkillItem,
  TicketDetailResponse,
  TicketPriority,
  TicketsListResponse,
} from "../types/api";
import { ErrorBanner } from "../components/ErrorBanner";

const createTicketSchema = z
  .object({
    propertyId: z.string().trim().min(1, "Property ID is required"),
    unitId: z.string().trim().min(1, "Unit ID is required"),
    residentId: z.string().trim().optional(),
    requiredSkillId: z.string().trim().optional(),
    title: z.string().trim().min(1, "Title is required").max(500),
    description: z.string().trim().min(1, "Description is required").max(5000),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]),
    isTemperatureControlled: z.boolean(),
    temperatureZone: z.string().trim().optional(),
    temperatureReading: z.string().trim().optional(),
  })
  .superRefine((val, ctx) => {
    if (val.isTemperatureControlled) {
      if (!val.temperatureZone) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["temperatureZone"],
          message: "Temperature zone is required when temperature control is enabled",
        });
      }
      const num = Number(val.temperatureReading);
      if (
        val.temperatureReading === "" ||
        val.temperatureReading === undefined ||
        !Number.isFinite(num) ||
        num < -9999.99 ||
        num > 9999.99
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["temperatureReading"],
          message: "Enter a numeric temperature reading between -9999.99 and 9999.99",
        });
      }
    }
  });

export function CreateTicketPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [propertyId, setPropertyId] = useState("");
  const [unitId, setUnitId] = useState("");
  const [residentId, setResidentId] = useState("");
  const [requiredSkillId, setRequiredSkillId] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<TicketPriority>("MEDIUM");
  const [isTemperatureControlled, setIsTemperatureControlled] = useState(false);
  const [temperatureZone, setTemperatureZone] = useState("");
  const [temperatureReading, setTemperatureReading] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Discover real Property/Unit pairs already seen on accessible tickets (no invented data)
  const existingTicketsQuery = useQuery({
    queryKey: ["tickets", "suggestions", user?.organisationId, user?.id],
    queryFn: () => apiRequest<TicketsListResponse>("/api/v1/tickets?limit=25"),
  });

  const skillsQuery = useQuery({
    queryKey: ["skills", user?.organisationId],
    queryFn: () =>
      apiRequest<{ skills: SkillItem[] }>("/api/v1/skills"),
    enabled: Boolean(user && canViewSkillsAndCoverage(user.role)),
  });

  const unitSuggestions = useMemo(() => {
    const seen = new Map<
      string,
      { propertyId: string; propertyName: string; unitId: string; unitNumber: string }
    >();
    for (const t of existingTicketsQuery.data?.tickets ?? []) {
      const key = `${t.propertyId}:${t.unitId}`;
      if (!seen.has(key)) {
        seen.set(key, {
          propertyId: t.propertyId,
          propertyName: t.property.name,
          unitId: t.unitId,
          unitNumber: t.unit.unitNumber,
        });
      }
    }
    return Array.from(seen.values());
  }, [existingTicketsQuery.data]);

  const createMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiRequest<TicketDetailResponse>("/api/v1/tickets", {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
        body: payload,
      }),
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ["tickets"] });
      navigate(`/tickets/${data.ticket.id}`);
    },
  });

  if (!user) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();

    const parsed = createTicketSchema.safeParse({
      propertyId,
      unitId,
      residentId,
      requiredSkillId,
      title,
      description,
      priority,
      isTemperatureControlled,
      temperatureZone,
      temperatureReading,
    });

    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = String(issue.path[0] || "form");
        if (!next[key]) next[key] = issue.message;
      }
      setFieldErrors(next);
      return;
    }

    setFieldErrors({});
    createMutation.mutate({
      propertyId: parsed.data.propertyId,
      unitId: parsed.data.unitId,
      ...(parsed.data.residentId ? { residentId: parsed.data.residentId } : {}),
      ...(parsed.data.requiredSkillId
        ? { requiredSkillId: parsed.data.requiredSkillId }
        : {}),
      title: parsed.data.title,
      description: parsed.data.description,
      priority: parsed.data.priority,
      isTemperatureControlled: parsed.data.isTemperatureControlled,
      ...(parsed.data.isTemperatureControlled
        ? {
            temperatureZone: parsed.data.temperatureZone,
            temperatureReading: Number(parsed.data.temperatureReading),
          }
        : {}),
    });
  };

  const skills = skillsQuery.data?.skills ?? [];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link
          to="/tickets"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Tickets</span>
        </Link>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
          Create Maintenance Ticket
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Submit a new work request scoped to your organisation
        </p>
      </div>

      {unitSuggestions.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Quick-fill Location from Recent Tickets
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {unitSuggestions.map((s) => (
              <button
                key={`${s.propertyId}:${s.unitId}`}
                type="button"
                onClick={() => {
                  setPropertyId(s.propertyId);
                  setUnitId(s.unitId);
                }}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100"
              >
                {s.propertyName} — Unit {s.unitNumber}
              </button>
            ))}
          </div>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        noValidate
        className="space-y-5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
      >
        {createMutation.error ? <ErrorBanner error={createMutation.error} /> : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="propertyId"
              className="block text-sm font-medium text-slate-800"
            >
              Property ID *
            </label>
            <input
              id="propertyId"
              type="text"
              value={propertyId}
              onChange={(e) => setPropertyId(e.target.value)}
              className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 focus:border-sky-600 focus:outline-none"
            />
            {fieldErrors.propertyId && (
              <p className="mt-1 text-xs text-red-700" role="alert">
                {fieldErrors.propertyId}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="unitId"
              className="block text-sm font-medium text-slate-800"
            >
              Unit ID *
            </label>
            <input
              id="unitId"
              type="text"
              value={unitId}
              onChange={(e) => setUnitId(e.target.value)}
              className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 focus:border-sky-600 focus:outline-none"
            />
            {fieldErrors.unitId && (
              <p className="mt-1 text-xs text-red-700" role="alert">
                {fieldErrors.unitId}
              </p>
            )}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label
              htmlFor="priority"
              className="block text-sm font-medium text-slate-800"
            >
              Priority
            </label>
            <select
              id="priority"
              value={priority}
              onChange={(e) => setPriority(e.target.value as TicketPriority)}
              className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
            >
              <option value="LOW">LOW</option>
              <option value="MEDIUM">MEDIUM</option>
              <option value="HIGH">HIGH</option>
              <option value="URGENT">URGENT</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="requiredSkillId"
              className="block text-sm font-medium text-slate-800"
            >
              Required Skill (Optional)
            </label>
            {skills.length > 0 ? (
              <select
                id="requiredSkillId"
                value={requiredSkillId}
                onChange={(e) => setRequiredSkillId(e.target.value)}
                className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
              >
                <option value="">None specified</option>
                {skills.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="requiredSkillId"
                type="text"
                value={requiredSkillId}
                onChange={(e) => setRequiredSkillId(e.target.value)}
                placeholder="Optional skill ID"
                className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 focus:border-sky-600 focus:outline-none"
              />
            )}
          </div>
        </div>

        <div>
          <label htmlFor="residentId" className="block text-sm font-medium text-slate-800">
            Resident Record ID (Optional)
          </label>
          <input
            id="residentId"
            type="text"
            value={residentId}
            onChange={(e) => setResidentId(e.target.value)}
            placeholder="Optional resident profile ID in this unit"
            className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 focus:border-sky-600 focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="title" className="block text-sm font-medium text-slate-800">
            Summary Title *
          </label>
          <input
            id="title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Chiller room compressor alarm"
            className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
          />
          {fieldErrors.title && (
            <p className="mt-1 text-xs text-red-700" role="alert">
              {fieldErrors.title}
            </p>
          )}
        </div>

        <div>
          <label
            htmlFor="description"
            className="block text-sm font-medium text-slate-800"
          >
            Detailed Description *
          </label>
          <textarea
            id="description"
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe the observed maintenance issue and impact..."
            className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
          />
          {fieldErrors.description && (
            <p className="mt-1 text-xs text-red-700" role="alert">
              {fieldErrors.description}
            </p>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3">
          <label className="flex items-center gap-2.5 text-sm font-medium text-slate-800">
            <input
              type="checkbox"
              checked={isTemperatureControlled}
              onChange={(e) => setIsTemperatureControlled(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-slate-900"
            />
            <span>Temperature-Controlled Environment / Asset</span>
          </label>

          {isTemperatureControlled && (
            <div className="grid gap-4 pt-1 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="temperatureZone"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Temperature Zone *
                </label>
                <input
                  id="temperatureZone"
                  type="text"
                  value={temperatureZone}
                  onChange={(e) => setTemperatureZone(e.target.value)}
                  placeholder="e.g. Cold Storage B2"
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
                />
                {fieldErrors.temperatureZone && (
                  <p className="mt-1 text-xs text-red-700" role="alert">
                    {fieldErrors.temperatureZone}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="temperatureReading"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Initial Temperature Reading (°C) *
                </label>
                <input
                  id="temperatureReading"
                  type="number"
                  step="0.01"
                  value={temperatureReading}
                  onChange={(e) => setTemperatureReading(e.target.value)}
                  placeholder="e.g. 6.5"
                  className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
                />
                {fieldErrors.temperatureReading && (
                  <p className="mt-1 text-xs text-red-700" role="alert">
                    {fieldErrors.temperatureReading}
                  </p>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-3 pt-2">
          <Link
            to="/tickets"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={createMutation.isPending}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
          >
            <PlusCircle className="h-4 w-4" aria-hidden="true" />
            <span>
              {createMutation.isPending ? "Creating..." : "Create Ticket"}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
}
