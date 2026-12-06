-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "requiredSkillId" TEXT;

-- CreateTable
CREATE TABLE "Skill" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Skill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TechnicianSkill" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "technicianProfileId" TEXT NOT NULL,
    "skillId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TechnicianSkill_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TechnicianPropertyCoverage" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "technicianProfileId" TEXT NOT NULL,
    "propertyId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TechnicianPropertyCoverage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Skill_organisationId_idx" ON "Skill"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "Skill_organisationId_id_key" ON "Skill"("organisationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Skill_organisationId_name_key" ON "Skill"("organisationId", "name");

-- CreateIndex
CREATE INDEX "TechnicianSkill_organisationId_skillId_idx" ON "TechnicianSkill"("organisationId", "skillId");

-- CreateIndex
CREATE UNIQUE INDEX "TechnicianSkill_organisationId_technicianProfileId_skillId_key" ON "TechnicianSkill"("organisationId", "technicianProfileId", "skillId");

-- CreateIndex
CREATE INDEX "TechnicianPropertyCoverage_organisationId_propertyId_idx" ON "TechnicianPropertyCoverage"("organisationId", "propertyId");

-- CreateIndex
CREATE UNIQUE INDEX "TechnicianPropertyCoverage_organisationId_technicianProfile_key" ON "TechnicianPropertyCoverage"("organisationId", "technicianProfileId", "propertyId");

-- CreateIndex
CREATE INDEX "Ticket_organisationId_requiredSkillId_idx" ON "Ticket"("organisationId", "requiredSkillId");

-- AddForeignKey
ALTER TABLE "Skill" ADD CONSTRAINT "Skill_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("organisationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicianSkill" ADD CONSTRAINT "TechnicianSkill_organisationId_technicianProfileId_fkey" FOREIGN KEY ("organisationId", "technicianProfileId") REFERENCES "TechnicianProfile"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicianSkill" ADD CONSTRAINT "TechnicianSkill_organisationId_skillId_fkey" FOREIGN KEY ("organisationId", "skillId") REFERENCES "Skill"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicianPropertyCoverage" ADD CONSTRAINT "TechnicianPropertyCoverage_organisationId_technicianProfil_fkey" FOREIGN KEY ("organisationId", "technicianProfileId") REFERENCES "TechnicianProfile"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicianPropertyCoverage" ADD CONSTRAINT "TechnicianPropertyCoverage_organisationId_propertyId_fkey" FOREIGN KEY ("organisationId", "propertyId") REFERENCES "Property"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_organisationId_requiredSkillId_fkey" FOREIGN KEY ("organisationId", "requiredSkillId") REFERENCES "Skill"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
