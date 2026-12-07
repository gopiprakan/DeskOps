export type UserRole = "ADMIN" | "MANAGER" | "TECHNICIAN" | "RESIDENT";

export type TicketStatus =
  | "NEW"
  | "TRIAGED"
  | "ASSIGNED"
  | "IN_PROGRESS"
  | "ON_HOLD"
  | "RESOLVED"
  | "CLOSED";

export type TicketPriority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

export type CommentVisibility = "PUBLIC" | "INTERNAL";

export type AttachmentState = "PENDING" | "QUEUED" | "READY" | "FAILED";

export type ManagedQueueName = "attachments" | "attachments-dlq";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  organisationId: string;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  user: AuthUser;
}

export interface LoginResponse {
  message: string;
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  expiresIn: number;
  refreshExpiresIn: number;
  user: AuthUser;
}

export interface TicketListItem {
  id: string;
  organisationId: string;
  propertyId: string;
  unitId: string;
  residentId: string | null;
  requiredSkillId: string | null;
  createdById: string;
  assignedToId: string | null;
  title: string;
  description: string;
  priority: TicketPriority;
  status: TicketStatus;
  isTemperatureControlled: boolean;
  temperatureZone: string | null;
  temperatureReading: string | number | null;
  mergedIntoTicketId: string | null;
  mergedAt: string | null;
  mergedById: string | null;
  resolvedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  property: { id: string; name: string };
  unit: { id: string; unitNumber: string };
  resident: { id: string; name: string } | null;
  assignedTo: { id: string; name: string } | null;
  requiredSkill: { id: string; name: string } | null;
}

export interface PaginationMeta {
  limit: number;
  hasMore: boolean;
  nextCursor: string | null;
}

export interface TicketsListResponse {
  message: string;
  count: number;
  tickets: TicketListItem[];
  nextCursor: string | null;
  pagination: PaginationMeta;
}

export interface TicketDetailResponse {
  message: string;
  ticket: TicketListItem & {
    property: { id: string; name: string; address: string };
    createdBy: { id: string; name: string; role: UserRole };
    assignedTo: { id: string; name: string; role: UserRole } | null;
  };
}

export interface TicketEventItem {
  id: string;
  organisationId: string;
  ticketId: string;
  actorId: string;
  fromStatus: TicketStatus | null;
  toStatus: TicketStatus;
  note: string | null;
  createdAt: string;
  actor: { id: string; name: string; role: UserRole };
}

export interface TicketHistoryResponse {
  message: string;
  ticketId: string;
  count: number;
  events: TicketEventItem[];
}

export interface TicketCommentItem {
  id: string;
  organisationId: string;
  ticketId: string;
  authorId: string;
  body: string;
  visibility: CommentVisibility;
  temperatureReading: string | number | null;
  isFollowUpCheck?: boolean;
  createdAt: string;
  author: { id: string; name: string; role: UserRole };
}

export interface CommentsListResponse {
  message: string;
  count: number;
  comments: TicketCommentItem[];
}

export interface TicketWatcherItem {
  organisationId: string;
  ticketId: string;
  userId: string;
  createdAt: string;
  user: { id: string; name: string; role: UserRole };
}

export interface WatchersListResponse {
  message: string;
  count: number;
  watchers: TicketWatcherItem[];
}

export interface AttachmentItem {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  state: AttachmentState;
  createdAt: string;
}

export interface AttachmentsListResponse {
  attachments: AttachmentItem[];
}

export interface AttachmentInitiateResponse {
  id: string;
  uploadUrl: string;
  expiresIn: number;
}

export interface AttachmentDownloadResponse {
  url: string;
  thumbnailUrl: string | null;
}

export interface MergeTicketResponse {
  message: string;
  targetTicketId: string;
  duplicateTicketId: string;
  commentsTransferred: number;
  watchersTransferred: number;
  watchersDeduplicated: number;
}

export interface SkillItem {
  id: string;
  organisationId: string;
  name: string;
  createdAt: string;
}

export interface TechnicianProfileDetail {
  id: string;
  organisationId: string;
  userId: string;
  availability: boolean;
  user: { id: string; name: string; email: string; role: UserRole };
  skills: Array<{
    id: string;
    skillId: string;
    skill: { id: string; name: string };
  }>;
  propertyCoverages: Array<{
    id: string;
    propertyId: string;
    property: { id: string; name: string; address: string };
  }>;
}

export interface FailedJobItem {
  id: string;
  queueName: ManagedQueueName;
  name: string;
  state: string;
  attemptsMade: number;
  failedReason: string | null;
  timestamp: number;
  finishedOn: number | null;
  data: {
    attachmentId: string | null;
    organisationId: string;
  };
}

export interface FailedJobsResponse {
  message: string;
  queueName: ManagedQueueName;
  count: number;
  totalMatching: number;
  jobs: FailedJobItem[];
}

export interface AuditLogItem {
  id: string;
  organisationId: string;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string;
  requestId: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface AuditLogsResponse {
  message: string;
  count: number;
  auditLogs: AuditLogItem[];
  nextCursor: string | null;
  pagination: PaginationMeta;
}

export interface PropertyOption {
  id: string;
  name: string;
  address: string;
}

export interface UnitOption {
  id: string;
  propertyId: string;
  unitNumber: string;
  property: {
    id: string;
    name: string;
  };
}

export interface TechnicianLookupItem {
  id: string;
  userId: string;
  availability: boolean;
  eligible: boolean;
  user: {
    id: string;
    name: string;
    email: string;
    role: UserRole;
  };
  skills: Array<{
    id: string;
    skillId: string;
    skill: { id: string; name: string };
  }>;
  propertyCoverages: Array<{
    id: string;
    propertyId: string;
    property: { id: string; name: string; address: string };
  }>;
}

export interface TicketMetrics {
  total: number;
  open: number;
  resolved: number;
  closed: number;
  highUrgentOpen: number;
  tempControlledOpen: number;
  byStatus: Record<TicketStatus, number>;
}

export interface TicketMetricsResponse {
  message: string;
  metrics: TicketMetrics;
}

export interface ManagedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  createdAt: string;
}

export interface ManagedUsersResponse {
  message: string;
  count: number;
  adminCount: number;
  maxAdmins: number;
  users: ManagedUser[];
}
