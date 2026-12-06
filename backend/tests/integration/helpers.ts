import bcrypt from "bcryptjs";
import request from "supertest";
import { Express } from "express";
import { TicketPriority, TicketStatus, UserRole } from "@prisma/client";
import { prisma } from "../../src/config/prisma";
import { assertSafeTestDatabaseUrl } from "../../src/config/test-db-guard";

export function assertIntegrationEnv(): string {
  if (process.env.DESKOPS_INTEGRATION_TEST !== "true") {
    throw new Error(
      "Safety check failed: DESKOPS_INTEGRATION_TEST must be 'true'."
    );
  }
  if (process.env.NODE_ENV !== "test") {
    throw new Error("Safety check failed: NODE_ENV must be 'test'.");
  }
  return assertSafeTestDatabaseUrl(
    process.env.TEST_DATABASE_URL,
    process.env.DATABASE_URL
  );
}

export async function cleanTestDatabase(): Promise<void> {
  assertIntegrationEnv();

  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "AuditLog",
      "RefreshToken",
      "IdempotencyRecord",
      "InboundEmailMessage",
      "Attachment",
      "Watcher",
      "TicketComment",
      "TicketEvent",
      "Ticket",
      "TechnicianPropertyCoverage",
      "TechnicianSkill",
      "Skill",
      "TechnicianProfile",
      "Resident",
      "Unit",
      "Property",
      "User",
      "Organisation"
    CASCADE;
  `);
}

export interface OrgFixture {
  organisationId: string;
  propertyId: string;
  unitId: string;
  residentRecordId: string;
  skillId: string;
  admin: { id: string; email: string; password: string };
  manager: { id: string; email: string; password: string };
  technician1: { id: string; profileId: string; email: string; password: string };
  technician2: { id: string; profileId: string; email: string; password: string };
  resident1: { id: string; email: string; password: string };
  resident2: { id: string; email: string; password: string };
}

export async function seedOrganisationFixture(
  prefix: string
): Promise<OrgFixture> {
  assertIntegrationEnv();

  const password = "TestPassword123!";
  const passwordHash = await bcrypt.hash(password, 4);

  const org = await prisma.organisation.create({
    data: { name: `${prefix} Organisation` },
  });

  const property = await prisma.property.create({
    data: {
      organisationId: org.organisationId,
      name: `${prefix} Property`,
      address: `100 ${prefix} Street`,
    },
  });

  const unit = await prisma.unit.create({
    data: {
      organisationId: org.organisationId,
      propertyId: property.id,
      unitNumber: `${prefix}-101`,
    },
  });

  const residentRecord = await prisma.resident.create({
    data: {
      organisationId: org.organisationId,
      unitId: unit.id,
      name: `${prefix} Resident Profile`,
      email: `${prefix.toLowerCase()}-profile@example.com`,
    },
  });

  const createUser = async (name: string, email: string, role: UserRole) =>
    prisma.user.create({
      data: {
        organisationId: org.organisationId,
        name,
        email,
        passwordHash,
        role,
      },
    });

  const admin = await createUser(
    `${prefix} Admin`,
    `${prefix.toLowerCase()}-admin@example.com`,
    UserRole.ADMIN
  );
  const manager = await createUser(
    `${prefix} Manager`,
    `${prefix.toLowerCase()}-manager@example.com`,
    UserRole.MANAGER
  );
  const tech1 = await createUser(
    `${prefix} Tech 1`,
    `${prefix.toLowerCase()}-tech1@example.com`,
    UserRole.TECHNICIAN
  );
  const tech2 = await createUser(
    `${prefix} Tech 2`,
    `${prefix.toLowerCase()}-tech2@example.com`,
    UserRole.TECHNICIAN
  );
  const resident1 = await createUser(
    `${prefix} Resident 1`,
    `${prefix.toLowerCase()}-res1@example.com`,
    UserRole.RESIDENT
  );
  const resident2 = await createUser(
    `${prefix} Resident 2`,
    `${prefix.toLowerCase()}-res2@example.com`,
    UserRole.RESIDENT
  );

  const prof1 = await prisma.technicianProfile.create({
    data: {
      organisationId: org.organisationId,
      userId: tech1.id,
      availability: true,
    },
  });

  const prof2 = await prisma.technicianProfile.create({
    data: {
      organisationId: org.organisationId,
      userId: tech2.id,
      availability: true,
    },
  });

  const skill = await prisma.skill.create({
    data: {
      organisationId: org.organisationId,
      name: `${prefix} General Maintenance`,
    },
  });

  await prisma.technicianPropertyCoverage.createMany({
    data: [
      {
        organisationId: org.organisationId,
        technicianProfileId: prof1.id,
        propertyId: property.id,
      },
      {
        organisationId: org.organisationId,
        technicianProfileId: prof2.id,
        propertyId: property.id,
      },
    ],
  });

  await prisma.technicianSkill.create({
    data: {
      organisationId: org.organisationId,
      technicianProfileId: prof1.id,
      skillId: skill.id,
    },
  });

  return {
    organisationId: org.organisationId,
    propertyId: property.id,
    unitId: unit.id,
    residentRecordId: residentRecord.id,
    skillId: skill.id,
    admin: { id: admin.id, email: admin.email, password },
    manager: { id: manager.id, email: manager.email, password },
    technician1: { id: tech1.id, profileId: prof1.id, email: tech1.email, password },
    technician2: { id: tech2.id, profileId: prof2.id, email: tech2.email, password },
    resident1: { id: resident1.id, email: resident1.email, password },
    resident2: { id: resident2.id, email: resident2.email, password },
  };
}

export async function createSeededTicket(params: {
  organisationId: string;
  propertyId: string;
  unitId: string;
  createdById: string;
  assignedToId?: string | null;
  status?: TicketStatus;
  title?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const ticket = await tx.ticket.create({
      data: {
        organisationId: params.organisationId,
        propertyId: params.propertyId,
        unitId: params.unitId,
        createdById: params.createdById,
        assignedToId: params.assignedToId ?? null,
        status: params.status ?? TicketStatus.NEW,
        priority: TicketPriority.MEDIUM,
        title: params.title ?? "Seeded Integration Ticket",
        description: "Integration test ticket description",
      },
    });

    await tx.ticketEvent.create({
      data: {
        organisationId: params.organisationId,
        ticketId: ticket.id,
        actorId: params.createdById,
        fromStatus: null,
        toStatus: ticket.status,
        note: "Seeded ticket",
      },
    });

    return ticket;
  });
}

export async function loginAndGetToken(
  app: Express,
  organisationId: string,
  user: { email: string; password: string }
): Promise<string> {
  const res = await request(app).post("/api/v1/auth/login").send({
    organisationId,
    email: user.email,
    password: user.password,
  });

  if (res.status !== 200 || typeof res.body.accessToken !== "string") {
    throw new Error(`Login helper failed with status ${res.status}`);
  }

  return res.body.accessToken;
}
