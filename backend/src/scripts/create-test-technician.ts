
import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient, UserRole } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const organisationId = process.env.TEST_ORGANISATION_ID;
  const name = process.env.TEST_TECHNICIAN_NAME;
  const email = process.env.TEST_TECHNICIAN_EMAIL?.trim().toLowerCase();
  const password = process.env.TEST_TECHNICIAN_PASSWORD;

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

  const technician = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        organisationId,
        name,
        email,
        passwordHash,
        role: UserRole.TECHNICIAN,
      },
    });

    await tx.technicianProfile.create({
      data: {
        organisationId,
        userId: user.id,
        availability: true,
      },
    });

    return user;
  });

  console.log("Test technician created successfully.");
  console.log("Technician ID:", technician.id);
  console.log("Name:", technician.name);
  console.log("Email:", technician.email);
}

main()
  .catch((error) => {
    console.error("Technician creation failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
