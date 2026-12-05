import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, "../../../backend");

const dotenv = require(path.join(backendDir, "node_modules/dotenv"));
dotenv.config({ path: path.join(backendDir, ".env") });

const { PrismaClient, UserRole } = require(
  path.join(backendDir, "node_modules/@prisma/client")
);
const bcrypt = require(path.join(backendDir, "node_modules/bcryptjs"));

const prisma = new PrismaClient();

export async function createE2EOrgFixture() {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
  const password = "E2ETestPassword123!";
  const passwordHash = await bcrypt.hash(password, 4);

  const org = await prisma.organisation.create({
    data: { name: `E2E Synthetic Org ${suffix}` },
  });

  const property = await prisma.property.create({
    data: {
      organisationId: org.organisationId,
      name: `Frostmere Plant ${suffix}`,
      address: "100 Cold Chain Way",
    },
  });

  const unit = await prisma.unit.create({
    data: {
      organisationId: org.organisationId,
      propertyId: property.id,
      unitNumber: "BAY-01",
    },
  });

  const skill = await prisma.skill.create({
    data: {
      organisationId: org.organisationId,
      name: "Refrigeration",
    },
  });

  const createUser = (name, emailPrefix, role) =>
    prisma.user.create({
      data: {
        organisationId: org.organisationId,
        name,
        email: `${emailPrefix}-${suffix}@e2e.example`,
        passwordHash,
        role,
      },
    });

  const admin = await createUser("E2E Admin", "admin", UserRole.ADMIN);
  const manager = await createUser("E2E Manager", "manager", UserRole.MANAGER);
  const technician = await createUser("E2E Tech", "tech", UserRole.TECHNICIAN);
  const resident = await createUser("E2E Resident", "resident", UserRole.RESIDENT);

  const techProfile = await prisma.technicianProfile.create({
    data: {
      organisationId: org.organisationId,
      userId: technician.id,
      availability: true,
    },
  });

  await prisma.technicianSkill.create({
    data: {
      organisationId: org.organisationId,
      technicianProfileId: techProfile.id,
      skillId: skill.id,
    },
  });

  await prisma.technicianPropertyCoverage.create({
    data: {
      organisationId: org.organisationId,
      technicianProfileId: techProfile.id,
      propertyId: property.id,
    },
  });

  return {
    organisationId: org.organisationId,
    propertyId: property.id,
    propertyName: property.name,
    unitId: unit.id,
    unitNumber: unit.unitNumber,
    skillId: skill.id,
    password,
    admin: { id: admin.id, email: admin.email, name: admin.name },
    manager: { id: manager.id, email: manager.email, name: manager.name },
    technician: {
      id: technician.id,
      email: technician.email,
      name: technician.name,
    },
    resident: { id: resident.id, email: resident.email, name: resident.name },
  };
}

export async function cleanupE2EOrgFixture(organisationId) {
  if (!organisationId) return;

  await prisma.$transaction([
    prisma.auditLog.deleteMany({ where: { organisationId } }),
    prisma.refreshToken.deleteMany({ where: { organisationId } }),
    prisma.idempotencyRecord.deleteMany({ where: { organisationId } }),
    prisma.inboundEmailMessage.deleteMany({ where: { organisationId } }),
    prisma.attachment.deleteMany({ where: { organisationId } }),
    prisma.watcher.deleteMany({ where: { organisationId } }),
    prisma.ticketComment.deleteMany({ where: { organisationId } }),
    prisma.ticketEvent.deleteMany({ where: { organisationId } }),
    prisma.ticket.deleteMany({ where: { organisationId } }),
    prisma.technicianPropertyCoverage.deleteMany({ where: { organisationId } }),
    prisma.technicianSkill.deleteMany({ where: { organisationId } }),
    prisma.skill.deleteMany({ where: { organisationId } }),
    prisma.technicianProfile.deleteMany({ where: { organisationId } }),
    prisma.resident.deleteMany({ where: { organisationId } }),
    prisma.unit.deleteMany({ where: { organisationId } }),
    prisma.property.deleteMany({ where: { organisationId } }),
    prisma.user.deleteMany({ where: { organisationId } }),
    prisma.organisation.deleteMany({ where: { organisationId } }),
  ]);
}

export async function disconnectE2EPrisma() {
  await prisma.$disconnect();
}
