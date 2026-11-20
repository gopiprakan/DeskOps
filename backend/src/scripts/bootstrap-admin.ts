
import "dotenv/config";
import bcrypt from "bcryptjs";
import {
  PrismaClient,
  Prisma,
  UserRole,
} from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  const organisationName = process.env.BOOTSTRAP_ORG_NAME?.trim();
  const adminName = process.env.BOOTSTRAP_ADMIN_NAME?.trim();
  const adminEmail = process.env.BOOTSTRAP_ADMIN_EMAIL?.trim().toLowerCase();
  const adminPassword = process.env.BOOTSTRAP_ADMIN_PASSWORD;

  if (!organisationName || !adminName || !adminEmail || !adminPassword) {
    throw new Error("Missing bootstrap environment variables.");
  }

  if (adminPassword.length < 12) {
    throw new Error("Admin password must contain at least 12 characters.");
  }

  if (Buffer.byteLength(adminPassword, "utf8") > 72) {
    throw new Error("Admin password must not exceed 72 bytes.");
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
    throw new Error("Please provide a valid admin email address.");
  }

  const passwordHash = await bcrypt.hash(adminPassword, 12);

  const result = await prisma.$transaction(
    async (tx) => {
      const organisationCount = await tx.organisation.count();
      const userCount = await tx.user.count();

      if (organisationCount !== 0 || userCount !== 0) {
        throw new Error(
          "Bootstrap stopped: organisations or users already exist."
        );
      }

      const organisation = await tx.organisation.create({
        data: {
          name: organisationName,
        },
      });

      const admin = await tx.user.create({
        data: {
          organisationId: organisation.organisationId,
          name: adminName,
          email: adminEmail,
          passwordHash,
          role: UserRole.ADMIN,
        },
      });

      return {
        organisationId: organisation.organisationId,
        adminId: admin.id,
      };
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    }
  );

  console.log("Initial admin account created successfully.");
  console.log("Organisation ID:", result.organisationId);
  console.log("Admin ID:", result.adminId);
  console.log("Email:", adminEmail);
}

main()
  .catch((error) => {
    console.error("Bootstrap failed:", error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
