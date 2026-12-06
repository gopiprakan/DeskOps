import { prisma } from "../config/prisma";

async function main() {
  const admin = await prisma.user.findFirst({
    where: { role: "ADMIN" },
  });

  if (!admin) {
    throw new Error("Admin user not found");
  }

  const property = await prisma.property.create({
    data: {
      organisationId: admin.organisationId,
      name: "LogicVeda Test Property",
      address: "Test Address, India",
    },
  });

  const unit = await prisma.unit.create({
    data: {
      organisationId: admin.organisationId,
      propertyId: property.id,
      unitNumber: "101",
    },
  });

  const resident = await prisma.resident.create({
    data: {
      organisationId: admin.organisationId,
      unitId: unit.id,
      name: "Test Resident",
      email: "resident-test@example.com",
    },
  });

  const skillName = process.env.TEST_SKILL_NAME?.trim() || "General Maintenance";
  const skill = await prisma.skill.upsert({
    where: {
      organisationId_name: {
        organisationId: admin.organisationId,
        name: skillName,
      },
    },
    update: {},
    create: {
      organisationId: admin.organisationId,
      name: skillName,
    },
  });

  console.log({
    organisationId: admin.organisationId,
    propertyId: property.id,
    unitId: unit.id,
    residentId: resident.id,
    skillId: skill.id,
    skillName: skill.name,
  });
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
