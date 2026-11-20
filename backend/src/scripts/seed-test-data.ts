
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

  console.log({
    propertyId: property.id,
    unitId: unit.id,
    residentId: resident.id,
  });
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
