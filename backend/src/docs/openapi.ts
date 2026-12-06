export const openApiSpec = {
  openapi: "3.0.3",
  info: {
    title: "DeskOps Phase 1 API",
    version: "1.0.0",
    description:
      "Multi-tenant SaaS facility maintenance ticketing platform (Phase 1 Ticketing Core). Includes JWT authentication, refresh-token rotation, tenant isolation, RBAC, cursor pagination, tenant-scoped idempotency keys, inbound email webhooks, and Socket.io realtime documentation.",
  },
  servers: [
    {
      url: "/",
      description: "Current server",
    },
  ],
  tags: [
    { name: "System", description: "Health and readiness probes" },
    { name: "Auth", description: "JWT login, refresh rotation, logout, and identity" },
    { name: "Tickets", description: "Ticket lifecycle, pagination, assignment, history, and merge" },
    { name: "Comments", description: "Public and internal ticket comments" },
    { name: "Watchers", description: "Ticket subscriptions" },
    { name: "Attachments", description: "Private S3 presigned uploads and thumbnail queueing" },
    { name: "Technicians", description: "Organisation skills and property coverage" },
    { name: "Lookups", description: "Tenant-scoped properties, units, and eligible technicians" },
    { name: "Email", description: "FR-1.05 inbound email webhook and admin mock endpoint" },
    { name: "Admin", description: "Admin failed-job queue replay and audit logs" },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: "http",
        scheme: "bearer",
        bearerFormat: "JWT",
      },
      emailWebhookSignature: {
        type: "apiKey",
        in: "header",
        name: "x-email-signature",
        description: "HMAC-SHA256 hex signature of raw JSON body using EMAIL_WEBHOOK_SECRET",
      },
    },
    parameters: {
      IdempotencyKey: {
        in: "header",
        name: "Idempotency-Key",
        required: false,
        schema: { type: "string", minLength: 1, maxLength: 128 },
        description:
          "Optional tenant-scoped idempotency key for safe retries on POST requests (1-128 chars).",
      },
      RequestIdHeader: {
        in: "header",
        name: "X-Request-Id",
        required: false,
        schema: { type: "string", maxLength: 128 },
        description: "Optional caller correlation ID propagated in response headers, errors, and logs.",
      },
    },
    schemas: {
      ErrorResponse: {
        type: "object",
        required: ["message", "error"],
        properties: {
          message: { type: "string", example: "Invalid request payload" },
          error: {
            type: "object",
            required: ["code", "message", "requestId"],
            properties: {
              code: { type: "string", example: "VALIDATION_ERROR" },
              message: { type: "string", example: "Invalid request payload" },
              requestId: { type: "string", format: "uuid" },
              details: { nullable: true },
            },
          },
        },
      },
      TicketStatus: {
        type: "string",
        enum: ["NEW", "TRIAGED", "ASSIGNED", "IN_PROGRESS", "ON_HOLD", "RESOLVED", "CLOSED"],
      },
      TicketPriority: {
        type: "string",
        enum: ["LOW", "MEDIUM", "HIGH", "URGENT"],
      },
      CommentVisibility: {
        type: "string",
        enum: ["PUBLIC", "INTERNAL"],
      },
    },
  },
  paths: {
    "/api/v1/health": {
      get: {
        tags: ["System"],
        summary: "Liveness check",
        responses: { "200": { description: "Service is running" } },
      },
    },
    "/api/v1/ready": {
      get: {
        tags: ["System"],
        summary: "Readiness check (PostgreSQL connectivity)",
        responses: {
          "200": { description: "Dependencies connected" },
          "503": { description: "Database unavailable", content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } } },
        },
      },
    },
    "/api/v1/auth/login": {
      post: {
        tags: ["Auth"],
        summary: "Authenticate with organisationId, email, and password",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["organisationId", "email", "password"],
                properties: {
                  organisationId: { type: "string" },
                  email: { type: "string", format: "email" },
                  password: { type: "string" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "Authenticated with access token and rotated refresh token" },
          "400": { description: "Validation error" },
          "401": { description: "Invalid credentials" },
        },
      },
    },
    "/api/v1/auth/refresh": {
      post: {
        tags: ["Auth"],
        summary: "Rotate a refresh token and issue a fresh access/refresh token pair",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["refreshToken"],
                properties: {
                  refreshToken: { type: "string" },
                  organisationId: { type: "string" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "Rotated token pair" },
          "401": { description: "Invalid, expired, revoked, or reused refresh token" },
          "404": { description: "Cross-tenant refresh token rejection" },
        },
      },
    },
    "/api/v1/auth/logout": {
      post: {
        tags: ["Auth"],
        security: [{ bearerAuth: [] }],
        summary: "Revoke a refresh token or all refresh tokens for the authenticated session user",
        requestBody: {
          required: false,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  refreshToken: { type: "string" },
                  allSessions: { type: "boolean" },
                },
              },
            },
          },
        },
        responses: {
          "200": { description: "Refresh token(s) revoked" },
          "401": { description: "Authentication required" },
        },
      },
    },
    "/api/v1/auth/me": {
      get: {
        tags: ["Auth"],
        security: [{ bearerAuth: [] }],
        summary: "Get current authenticated user claims",
        responses: { "200": { description: "Authenticated user claims" } },
      },
    },
    "/api/v1/tickets": {
      get: {
        tags: ["Tickets"],
        security: [{ bearerAuth: [] }],
        summary: "List tenant tickets with stable cursor pagination",
        parameters: [
          { in: "query", name: "status", schema: { $ref: "#/components/schemas/TicketStatus" } },
          { in: "query", name: "cursor", schema: { type: "string" }, description: "Opaque cursor returned in pagination.nextCursor" },
          { in: "query", name: "limit", schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } },
        ],
        responses: {
          "200": { description: "Paginated ticket list with nextCursor and pagination metadata" },
          "400": { description: "Invalid query parameters or cursor" },
        },
      },
      post: {
        tags: ["Tickets"],
        security: [{ bearerAuth: [] }],
        summary: "Create a maintenance ticket (supports Idempotency-Key)",
        parameters: [{ $ref: "#/components/parameters/IdempotencyKey" }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["propertyId", "unitId", "title", "description"],
                properties: {
                  propertyId: { type: "string" },
                  unitId: { type: "string" },
                  residentId: { type: "string", nullable: true },
                  requiredSkillId: { type: "string", nullable: true },
                  title: { type: "string" },
                  description: { type: "string" },
                  priority: { $ref: "#/components/schemas/TicketPriority" },
                  isTemperatureControlled: { type: "boolean" },
                  temperatureZone: { type: "string" },
                  temperatureReading: { type: "number", minimum: -9999.99, maximum: 9999.99 },
                },
              },
            },
          },
        },
        responses: {
          "201": { description: "Ticket created" },
          "400": { description: "Validation failed" },
          "404": { description: "Property, unit, resident, or skill not found" },
          "409": { description: "Idempotency conflict or in-progress" },
        },
      },
    },
    "/api/v1/tickets/{id}": {
      get: {
        tags: ["Tickets"],
        security: [{ bearerAuth: [] }],
        summary: "Get ticket details (enforces tenant & role isolation)",
        parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Ticket details" }, "403": { description: "Forbidden" }, "404": { description: "Not found" } },
      },
    },
    "/api/v1/tickets/{id}/history": {
      get: {
        tags: ["Tickets"],
        security: [{ bearerAuth: [] }],
        summary: "Get chronological TicketEvent timeline",
        parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Chronological events" } },
      },
    },
    "/api/v1/tickets/{id}/assign": {
      patch: {
        tags: ["Tickets"],
        security: [{ bearerAuth: [] }],
        summary: "Atomically assign a TRIAGED ticket to an eligible technician",
        parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["technicianId"],
                properties: { technicianId: { type: "string" } },
              },
            },
          },
        },
        responses: {
          "200": { description: "Technician assigned" },
          "400": { description: "Missing skill or property coverage or invalid state" },
          "409": { description: "Concurrent assignment conflict" },
        },
      },
    },
    "/api/v1/tickets/{id}/status": {
      patch: {
        tags: ["Tickets"],
        security: [{ bearerAuth: [] }],
        summary: "Transition ticket status (enforces state machine, RBAC, and reopen window)",
        parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["status"],
                properties: {
                  status: { $ref: "#/components/schemas/TicketStatus" },
                  note: { type: "string" },
                },
              },
            },
          },
        },
        responses: { "200": { description: "Status updated" }, "400": { description: "Invalid transition, expired reopen window, or missing staff follow-up temperature check" } },
      },
    },
    "/api/v1/tickets/{id}/merge": {
      post: {
        tags: ["Tickets"],
        security: [{ bearerAuth: [] }],
        summary: "Merge a duplicate ticket atomically into the target ticket (CR-1)",
        parameters: [
          { in: "path", name: "id", required: true, schema: { type: "string" } },
          { $ref: "#/components/parameters/IdempotencyKey" },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["duplicateTicketId"],
                properties: {
                  duplicateTicketId: { type: "string" },
                  note: { type: "string" },
                },
              },
            },
          },
        },
        responses: { "200": { description: "Tickets merged" }, "400": { description: "Invalid merge or missing staff follow-up on the controlled duplicate" }, "409": { description: "Duplicate already merged/closed or idempotency conflict" } },
      },
    },
    "/api/v1/tickets/{id}/comments": {
      get: {
        tags: ["Comments"],
        security: [{ bearerAuth: [] }],
        summary: "List ticket comments (INTERNAL excluded for RESIDENT)",
        parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Comment list" } },
      },
      post: {
        tags: ["Comments"],
        security: [{ bearerAuth: [] }],
        summary: "Add a PUBLIC or INTERNAL comment (supports Idempotency-Key)",
        parameters: [
          { in: "path", name: "id", required: true, schema: { type: "string" } },
          { $ref: "#/components/parameters/IdempotencyKey" },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["body"],
                properties: {
                  body: { type: "string", maxLength: 5000 },
                  visibility: { $ref: "#/components/schemas/CommentVisibility" },
                  isFollowUpCheck: { type: "boolean", default: false, description: "Staff may mark a follow-up check when temperatureReading is supplied." },
                  temperatureReading: { type: "number", minimum: -9999.99, maximum: 9999.99 },
                },
              },
            },
          },
        },
        responses: { "201": { description: "Comment added" } },
      },
    },
    "/api/v1/tickets/{id}/watchers": {
      get: {
        tags: ["Watchers"],
        security: [{ bearerAuth: [] }],
        summary: "List watchers on a ticket",
        parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Watchers list" } },
      },
      post: {
        tags: ["Watchers"],
        security: [{ bearerAuth: [] }],
        summary: "Subscribe authenticated user as watcher (supports Idempotency-Key)",
        parameters: [
          { in: "path", name: "id", required: true, schema: { type: "string" } },
          { $ref: "#/components/parameters/IdempotencyKey" },
        ],
        responses: { "201": { description: "Watcher added" } },
      },
      delete: {
        tags: ["Watchers"],
        security: [{ bearerAuth: [] }],
        summary: "Unsubscribe from ticket",
        parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Watcher removed" } },
      },
    },
    "/api/v1/tickets/{id}/attachments": {
      get: {
        tags: ["Attachments"],
        security: [{ bearerAuth: [] }],
        summary: "List ticket attachments",
        parameters: [{ in: "path", name: "id", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Attachment metadata list" } },
      },
      post: {
        tags: ["Attachments"],
        security: [{ bearerAuth: [] }],
        summary: "Initiate presigned attachment upload (supports Idempotency-Key)",
        parameters: [
          { in: "path", name: "id", required: true, schema: { type: "string" } },
          { $ref: "#/components/parameters/IdempotencyKey" },
        ],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["filename", "contentType", "size"],
                properties: {
                  filename: { type: "string" },
                  contentType: { type: "string", enum: ["image/jpeg", "image/png", "application/pdf"] },
                  size: { type: "integer", minimum: 1, maximum: 10485760 },
                },
              },
            },
          },
        },
        responses: { "201": { description: "Presigned URL generated" } },
      },
    },
    "/api/v1/tickets/{id}/attachments/{attachmentId}/complete": {
      post: {
        tags: ["Attachments"],
        security: [{ bearerAuth: [] }],
        summary: "Verify uploaded object signature and enqueue thumbnail generation",
        parameters: [
          { in: "path", name: "id", required: true, schema: { type: "string" } },
          { in: "path", name: "attachmentId", required: true, schema: { type: "string" } },
        ],
        responses: { "202": { description: "Queued for processing" } },
      },
    },
    "/api/v1/tickets/{id}/attachments/{attachmentId}/download": {
      get: {
        tags: ["Attachments"],
        security: [{ bearerAuth: [] }],
        summary: "Generate short-lived private download and thumbnail URLs",
        parameters: [
          { in: "path", name: "id", required: true, schema: { type: "string" } },
          { in: "path", name: "attachmentId", required: true, schema: { type: "string" } },
        ],
        responses: { "200": { description: "Signed download URLs" } },
      },
    },
    "/api/v1/skills": {
      get: {
        tags: ["Technicians"],
        security: [{ bearerAuth: [] }],
        summary: "List organisation skills",
        responses: { "200": { description: "Skills list" } },
      },
      post: {
        tags: ["Technicians"],
        security: [{ bearerAuth: [] }],
        summary: "Create organisation skill (supports Idempotency-Key)",
        parameters: [{ $ref: "#/components/parameters/IdempotencyKey" }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object", required: ["name"], properties: { name: { type: "string" } } } } },
        },
        responses: { "201": { description: "Skill created" } },
      },
    },
    "/api/v1/technicians/{userId}": {
      get: {
        tags: ["Technicians"],
        security: [{ bearerAuth: [] }],
        summary: "Get technician profile, skills, and property coverage",
        parameters: [{ in: "path", name: "userId", required: true, schema: { type: "string" } }],
        responses: { "200": { description: "Technician profile" } },
      },
    },
    "/api/v1/technicians/{userId}/skills": {
      post: {
        tags: ["Technicians"],
        security: [{ bearerAuth: [] }],
        summary: "Assign skill to technician (supports Idempotency-Key)",
        parameters: [
          { in: "path", name: "userId", required: true, schema: { type: "string" } },
          { $ref: "#/components/parameters/IdempotencyKey" },
        ],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object", required: ["skillId"], properties: { skillId: { type: "string" } } } } },
        },
        responses: { "201": { description: "Skill added to technician" }, "403": { description: "Forbidden" }, "404": { description: "Technician or skill not found" } },
      },
    },
    "/api/v1/technicians/{userId}/skills/{skillId}": {
      delete: {
        tags: ["Technicians"],
        security: [{ bearerAuth: [] }],
        summary: "Remove skill from technician (ADMIN/MANAGER only)",
        parameters: [
          { in: "path", name: "userId", required: true, schema: { type: "string" } },
          { in: "path", name: "skillId", required: true, schema: { type: "string" } },
        ],
        responses: { "200": { description: "Skill removed" }, "403": { description: "Forbidden" }, "404": { description: "Technician skill assignment not found" } },
      },
    },
    "/api/v1/technicians/{userId}/coverage": {
      post: {
        tags: ["Technicians"],
        security: [{ bearerAuth: [] }],
        summary: "Assign property coverage to technician (supports Idempotency-Key)",
        parameters: [
          { in: "path", name: "userId", required: true, schema: { type: "string" } },
          { $ref: "#/components/parameters/IdempotencyKey" },
        ],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object", required: ["propertyId"], properties: { propertyId: { type: "string" } } } } },
        },
        responses: { "201": { description: "Coverage added" }, "403": { description: "Forbidden" }, "404": { description: "Technician or property not found" } },
      },
    },
    "/api/v1/technicians/{userId}/coverage/{propertyId}": {
      delete: {
        tags: ["Technicians"],
        security: [{ bearerAuth: [] }],
        summary: "Remove property coverage from technician (ADMIN/MANAGER only)",
        parameters: [
          { in: "path", name: "userId", required: true, schema: { type: "string" } },
          { in: "path", name: "propertyId", required: true, schema: { type: "string" } },
        ],
        responses: { "200": { description: "Coverage removed" }, "403": { description: "Forbidden" }, "404": { description: "Technician coverage assignment not found" } },
      },
    },
    "/api/v1/email/inbound": {
      post: {
        tags: ["Email"],
        security: [{ emailWebhookSignature: [] }],
        summary: "Signed inbound email webhook (creates ticket or threads comment via HMAC reply token)",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["organisationId", "messageId", "senderEmail", "subject", "body"],
                properties: {
                  organisationId: { type: "string" },
                  messageId: { type: "string" },
                  senderEmail: { type: "string", format: "email" },
                  subject: { type: "string" },
                  body: { type: "string" },
                  propertyId: { type: "string" },
                  unitId: { type: "string" },
                  requiredSkillId: { type: "string" },
                  priority: { $ref: "#/components/schemas/TicketPriority" },
                  visibility: { $ref: "#/components/schemas/CommentVisibility" },
                  isFollowUpCheck: { type: "boolean", default: false, description: "Staff may mark a follow-up check when temperatureReading is supplied." },
                },
              },
            },
          },
        },
        responses: {
          "201": { description: "Inbound email processed" },
          "200": { description: "Duplicate providerMessageId ignored idempotently" },
          "401": { description: "Invalid webhook signature" },
          "403": { description: "Unauthorised sender or invalid reply token" },
          "409": { description: "Merged ticket cannot accept replies" },
        },
      },
    },
    "/api/v1/email/mock": {
      post: {
        tags: ["Email"],
        security: [{ bearerAuth: [] }],
        summary: "Authenticated ADMIN/MANAGER mock inbound email endpoint (supports Idempotency-Key)",
        parameters: [{ $ref: "#/components/parameters/IdempotencyKey" }],
        responses: { "201": { description: "Mock email processed" }, "200": { description: "Duplicate ignored" } },
      },
    },
    "/api/v1/admin/queues/failed": {
      get: {
        tags: ["Admin"],
        security: [{ bearerAuth: [] }],
        summary: "List tenant-scoped failed BullMQ jobs (ADMIN only)",
        responses: { "200": { description: "Failed jobs scoped to caller organisation" }, "403": { description: "Forbidden" } },
      },
    },
    "/api/v1/admin/queues/{queueName}/jobs/{jobId}/replay": {
      post: {
        tags: ["Admin"],
        security: [{ bearerAuth: [] }],
        summary: "Controlled replay of a failed tenant-scoped BullMQ job (ADMIN only)",
        parameters: [
          { in: "path", name: "queueName", required: true, schema: { type: "string", enum: ["attachments"] } },
          { in: "path", name: "jobId", required: true, schema: { type: "string" } },
        ],
        responses: { "200": { description: "Job replayed and audited" }, "404": { description: "Job not found in tenant scope" } },
      },
    },
    "/api/v1/admin/audit-logs": {
      get: {
        tags: ["Admin"],
        security: [{ bearerAuth: [] }],
        summary: "Inspect tenant-scoped administrative audit trail (ADMIN only)",
        parameters: [
          { in: "query", name: "cursor", schema: { type: "string" } },
          { in: "query", name: "limit", schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } },
          { in: "query", name: "action", schema: { type: "string" } },
        ],
        responses: { "200": { description: "Paginated tenant audit log entries" } },
      },
    },
    "/api/v1/tickets/metrics": {
      get: {
        tags: ["Tickets"],
        security: [{ bearerAuth: [] }],
        summary: "Retrieve database-aggregated ticket metrics scoped to caller tenant and role",
        responses: { "200": { description: "Aggregated status and priority metrics" } },
      },
    },
    "/api/v1/properties": {
      get: {
        tags: ["Lookups"],
        security: [{ bearerAuth: [] }],
        summary: "Search tenant-scoped properties",
        parameters: [{ in: "query", name: "search", schema: { type: "string" } }],
        responses: { "200": { description: "Properties list" } },
      },
    },
    "/api/v1/units": {
      get: {
        tags: ["Lookups"],
        security: [{ bearerAuth: [] }],
        summary: "Search tenant-scoped units optionally filtered by propertyId",
        parameters: [
          { in: "query", name: "propertyId", schema: { type: "string" } },
          { in: "query", name: "search", schema: { type: "string" } },
        ],
        responses: { "200": { description: "Units list" }, "404": { description: "Property not found in organisation" } },
      },
    },
    "/api/v1/technicians": {
      get: {
        tags: ["Lookups"],
        security: [{ bearerAuth: [] }],
        summary: "List tenant technicians with optional eligibility filtering (ADMIN/MANAGER only)",
        parameters: [
          { in: "query", name: "propertyId", schema: { type: "string" } },
          { in: "query", name: "requiredSkillId", schema: { type: "string" } },
          { in: "query", name: "eligibleForTicketId", schema: { type: "string" } },
          { in: "query", name: "availableOnly", schema: { type: "string", enum: ["true", "false"] } },
          { in: "query", name: "search", schema: { type: "string" } },
        ],
        responses: {
          "200": { description: "Technicians list with skills, coverage, and eligibility flag" },
          "403": { description: "Forbidden for TECHNICIAN/RESIDENT" },
          "404": { description: "Ticket/property/skill not found in organisation" },
        },
      },
    },
  },
} as const;
