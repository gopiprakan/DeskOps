import {beforeAll,beforeEach,afterAll,describe,it,expect,vi} from "vitest";
import request from "supertest";
import app from "../../src/app";
import {prisma} from "../../src/config/prisma";
import {assertIntegrationEnv,cleanTestDatabase,seedOrganisationFixture,createSeededTicket,loginAndGetToken} from "./helpers";
import * as storage from "../../src/services/attachment-storage";
vi.mock("../../src/services/attachment-storage",async importOriginal=>{
 const actual=await importOriginal<typeof storage>();
 return {...actual,uploadUrl:vi.fn(async()=> "https://storage.example.test/upload"),downloadUrl:vi.fn(async()=> "https://storage.example.test/download"),verifiedBytes:vi.fn(async()=>Buffer.from("%PDF-1.7")),putPrivate:vi.fn(async()=>{}),enqueueAttachment:vi.fn(async()=>{})};
});
describe("Attachment API with real PostgreSQL and mocked object storage",()=>{
 let ticket:string,owner:string,other:string,foreign:string,tech:string,manager:string;
 const meta={filename:"report.pdf",contentType:"application/pdf",size:8};
 const path=()=>`/api/v1/tickets/${ticket}/attachments`;
 const post=(token:string,body=meta)=>request(app).post(path()).set("Authorization","Bearer "+token).send(body);
 beforeAll(()=>{assertIntegrationEnv();});
 beforeEach(async()=>{
  vi.clearAllMocks();await cleanTestDatabase();
  const a=await seedOrganisationFixture("Attach"),b=await seedOrganisationFixture("Foreign");
  ticket=(await createSeededTicket({organisationId:a.organisationId,propertyId:a.propertyId,unitId:a.unitId,createdById:a.resident1.id,assignedToId:a.technician1.id})).id;
  owner=await loginAndGetToken(app,a.organisationId,a.resident1);other=await loginAndGetToken(app,a.organisationId,a.resident2);foreign=await loginAndGetToken(app,b.organisationId,b.admin);tech=await loginAndGetToken(app,a.organisationId,a.technician1);manager=await loginAndGetToken(app,a.organisationId,a.manager);
 });
 afterAll(async()=>{await cleanTestDatabase();await prisma.$disconnect();});
 it("rejects unauthenticated and unrelated users",async()=>{
  await request(app).post(path()).send(meta).expect(401);
  await post(other).expect(404);await post(foreign).expect(404);
  expect(storage.uploadUrl).not.toHaveBeenCalled();
 });
 it("validates metadata before signing",async()=>{
  await post(owner,{...meta,size:10485761}).expect(400);
  await post(owner,{...meta,contentType:"text/html"}).expect(400);
  await post(owner,{...meta,filename:"../report.pdf"}).expect(400);
  expect(storage.uploadUrl).not.toHaveBeenCalled();
 });
 it("allows assigned technician and manager",async()=>{await post(tech).expect(201);await post(manager).expect(201);});
 it("verifies upload, queues once by attachment ID and hides pending download",async()=>{
  const r=await post(owner).expect(201);const id=r.body.id;
  const complete=()=>request(app).post(path()+"/"+id+"/complete").set("Authorization","Bearer "+owner);
  await request(app).get(path()+"/"+id+"/download").set("Authorization","Bearer "+owner).expect(404);
  await request(app).post(path()+"/"+id+"/complete").set("Authorization","Bearer "+manager).expect(404);
  vi.mocked(storage.verifiedBytes).mockRejectedValueOnce(new Error("invalid signature"));
  await complete().expect(422);expect(storage.enqueueAttachment).not.toHaveBeenCalled();
  await complete().expect(202);
  const row=await prisma.attachment.findUniqueOrThrow({where:{id}});
  expect(row.state).toBe("QUEUED");expect(row.objectKey).not.toBe(row.uploadKey);
  expect(storage.putPrivate).toHaveBeenCalledWith(row.objectKey,Buffer.from("%PDF-1.7"),meta.contentType);
  expect(storage.enqueueAttachment).toHaveBeenCalledWith(id,row.organisationId);
  await prisma.attachment.update({where:{id},data:{state:"READY"}});
  await request(app).get(path()+"/"+id+"/download").set("Authorization","Bearer "+owner).expect(200);
  await request(app).get(path()+"/"+id+"/download").set("Authorization","Bearer "+foreign).expect(404);
 });
});
