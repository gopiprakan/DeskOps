import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient, UserRole } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const organisationId = process.env.TEST_ORGANISATION_ID;
  const name = process.env.TEST_TECHNICIAN_NAME;
  const email = process.env.TEST_TECHNICIAN_EMAIL?.trim().toLowerCase();
  const password = process.env.TEST_TECHNICIAN_PASSWORD;
  const propertyId = process.env.TEST_PROPERTY_ID?.trim();
  const skillName = process.env.TEST_SKILL_NAME?.trim();

  if (!organisationId || !name || !email || !password) {
    throw new Error("Missing technician environment variables.");
  }

  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 72) {
    throw new Error("Password must be 12–72 bytes.");
  }

  const existing = await prisma.user.findUnique({
    where: {
      organisationId_email: { organisationId, email },
    },
  });

  if (existing) {
    throw new Error("A user with this email already exists.");
  }

  const passwordHash = await bcrypt.hash(password, 12);

  const result = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        organisationId,
        name,
        email,
        passwordHash,
        role: UserRole.TECHNICIAN,
      },
    });

    const profile = await tx.technicianProfile.create({
      data: {
        organisationId,
        userId: user.id,
        availability: true,
      },
    });

    let assignedPropertyId: string | null = null;
    if (propertyId) {
      const property = await tx.property.findFirst({
        where: { id: propertyId, organisationId },
      });
      if (!property) {
        throw new Error("TEST_PROPERTY_ID not found in this organisation.");
      }

      await tx.technicianPropertyCoverage.create({
        data: {
          organisationId,
          technicianProfileId: profile.id,
          propertyId: property.id,
        },
      });
      assignedPropertyId = property.id;
    }

    let assignedSkillId: string | null = null;
    if (skillName) {
      const skill = await tx.skill.upsert({
        where: {
          organisationId_name: { organisationId, name: skillName },
        },
        update: {},
        create: {
          organisationId,
          name: skillName,
        },
      });

      await tx.technicianSkill.create({
        data: {
          organisationId,
          technicianProfileId: profile.id,
          skillId: skill.id,
        },
      });
      assignedSkillId = skill.id;
    }

    return { user, profileId: profile.id, assignedPropertyId, assignedSkillId };
  });

  console.log("Test technician created successfully.");
  console.log("Technician ID:", result.user.id);
  console.log("Technician Profile ID:", result.profileId);
  console.log("Name:", result.user.name);
  console.log("Email:", result.user.email);
  if (result.assignedPropertyId) {
    console.log("Property Coverage ID:", result.assignedPropertyId);
  } else {
    console.log("Warning: No TEST_PROPERTY_ID supplied; add property coverage before assignment.");
  }
  if (result.assignedSkillId) {
    console.log("Skill ID:", result.assignedSkillId);
  }
}

main()
  .catch((error) => {
    console.error("Technician creation failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
