import { describe, it, expect } from "vitest";
import request from "supertest";
import app from "../app";

describe("Auth routes", () => {
  it("POST /api/v1/auth/login returns 400 if required fields are missing", async () => {
    const res = await request(app).post("/api/v1/auth/login").send({});
    expect(res.status).toBe(400);
    expect(res.body.message).toContain(
      "Organisation ID, email and password are required"
    );
  });

  it("POST /api/v1/auth/login returns 400 if email is missing", async () => {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .send({ organisationId: "org-1", password: "password123" });
    expect(res.status).toBe(400);
  });
});
