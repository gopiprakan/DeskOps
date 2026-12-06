import { beforeAll,beforeEach,afterAll,describe,it,expect } from "vitest";
import request from "supertest";
import app from "../../src/app";
import { prisma } from "../../src/config/prisma";
import { assertIntegrationEnv,cleanTestDatabase,seedOrganisationFixture,createSeededTicket,loginAndGetToken,OrgFixture } from "./helpers";
describe("CR-1 real PostgreSQL merge",()=>{
 let org:OrgFixture, other:OrgFixture, target:string, duplicate:string, foreign:string, manager:string, admin:string, resident:string, technician:string;
 const merge=(t:string,d:string,token=manager)=>request(app).post(`/api/v1/tickets/${t}/merge`).set("Authorization","Bearer "+token).send({duplicateTicketId:d});
 beforeAll(()=>{assertIntegrationEnv();});
 beforeEach(async()=>{
  await cleanTestDatabase(); org=await seedOrganisationFixture("Merge"); other=await seedOrganisationFixture("Other");
  const make=(o:OrgFixture)=>createSeededTicket({organisationId:o.organisationId,propertyId:o.propertyId,unitId:o.unitId,createdById:o.resident1.id});
  target=(await make(org)).id; duplicate=(await make(org)).id; foreign=(await make(other)).id;
  manager=await loginAndGetToken(app,org.organisationId,org.manager); admin=await loginAndGetToken(app,org.organisationId,org.admin); resident=await loginAndGetToken(app,org.organisationId,org.resident1); technician=await loginAndGetToken(app,org.organisationId,org.technician1);
 });
 afterAll(async()=>{await cleanTestDatabase();await prisma.$disconnect();});
 it("transfers both visibilities and unique watchers, closes duplicate and audits both",async()=>{
  const organisationId=org.organisationId;
  await prisma.ticketComment.createMany({data:[{organisationId,ticketId:duplicate,authorId:org.manager.id,body:"public",visibility:"PUBLIC"},{organisationId,ticketId:duplicate,authorId:org.manager.id,body:"internal",visibility:"INTERNAL",temperatureReading:4.25}]});
  await prisma.watcher.createMany({data:[{organisationId,ticketId:target,userId:org.manager.id},{organisationId,ticketId:duplicate,userId:org.manager.id},{organisationId,ticketId:duplicate,userId:org.admin.id}]});
  const r=await merge(target,duplicate).expect(200); expect(r.body).toMatchObject({commentsTransferred:2,watchersTransferred:1,watchersDeduplicated:1});
  expect(await prisma.ticket.findUniqueOrThrow({where:{id:duplicate}})).toMatchObject({status:"CLOSED",mergedIntoTicketId:target,mergedById:org.manager.id});
  expect((await prisma.ticket.findUniqueOrThrow({where:{id:target}})).status).toBe("NEW");
  expect(await prisma.ticketComment.count({where:{ticketId:duplicate}})).toBe(0);
  const comments=await prisma.ticketComment.findMany({where:{ticketId:target},orderBy:{body:"asc"}}); expect(comments.map(c=>c.visibility)).toEqual(["INTERNAL","PUBLIC"]); expect(comments[0].temperatureReading?.toString()).toBe("4.25");
  expect(await prisma.watcher.count({where:{ticketId:target}})).toBe(2); expect(await prisma.watcher.count({where:{ticketId:duplicate}})).toBe(0);
  expect(await prisma.ticketEvent.count({where:{organisationId,actorId:org.manager.id,ticketId:{in:[target,duplicate]}}})).toBe(2);
  await merge(target,duplicate).expect(409);
  await expect(prisma.ticketComment.create({data:{organisationId,ticketId:duplicate,authorId:org.manager.id,body:"late"}})).rejects.toThrow();
 });
 it("rejects unauthenticated, denied roles, self and cross-tenant merges without changes",async()=>{
  await request(app).post(`/api/v1/tickets/${target}/merge`).send({duplicateTicketId:duplicate}).expect(401);
  await merge(target,duplicate,resident).expect(403); await merge(target,duplicate,technician).expect(403);
  await merge(target,target).expect(400); await merge(target,foreign).expect(404); await merge(foreign,duplicate).expect(404);
  expect(await prisma.ticket.count({where:{mergedIntoTicketId:{not:null}}})).toBe(0);
  expect(await prisma.ticketEvent.count()).toBe(3);
 });
 it("rejects closed target and accepts admin",async()=>{
  await prisma.ticket.update({where:{id:target},data:{status:"CLOSED",closedAt:new Date()}});
  await merge(target,duplicate,admin).expect(400);
  await prisma.ticket.update({where:{id:target},data:{status:"NEW",closedAt:null}});
  await merge(target,duplicate,admin).expect(200);
 });
 it("serializes simultaneous duplicate merges",async()=>{
  const responses=await Promise.all([merge(target,duplicate),merge(target,duplicate)]);
  expect(responses.map(r=>r.status).sort()).toEqual([200,409]);
  expect(await prisma.ticketEvent.count({where:{actorId:org.manager.id}})).toBe(2);
 });
 it("rolls back closure and transfers if audit insert fails",async()=>{
  await prisma.ticketComment.create({data:{organisationId:org.organisationId,ticketId:duplicate,authorId:org.manager.id,body:"keep"}});
  await prisma.watcher.create({data:{organisationId:org.organisationId,ticketId:duplicate,userId:org.manager.id}});
  await prisma.$executeRawUnsafe(`CREATE FUNCTION cr1_test_fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test audit failure'; END; $$`);
  try {
   await prisma.$executeRawUnsafe(`CREATE TRIGGER cr1_test_fail_audit BEFORE INSERT ON "TicketEvent" FOR EACH ROW EXECUTE FUNCTION cr1_test_fail_audit()`);
   await merge(target,duplicate).expect(500);
   expect((await prisma.ticket.findUniqueOrThrow({where:{id:duplicate}})).status).toBe("NEW");
   expect(await prisma.ticketComment.count({where:{ticketId:duplicate}})).toBe(1);
   expect(await prisma.watcher.count({where:{ticketId:duplicate}})).toBe(1);
  } finally {await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS cr1_test_fail_audit ON "TicketEvent"');await prisma.$executeRawUnsafe("DROP FUNCTION IF EXISTS cr1_test_fail_audit()");}
 });
});
