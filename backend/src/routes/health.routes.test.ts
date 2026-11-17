import { describe, it, expect } from "vitest";
import request from "supertest";
import app from "../app";

describe("Health check routes", () => {
  it("GET /health returns 200 and status ok", async () => {
    const response = await request(app).get("/health");
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ok");
    expect(response.body).toHaveProperty("timestamp");
    expect(response.body).toHaveProperty("uptime");
  });

  it("GET /api/v1/health returns 200 and status ok", async () => {
    const response = await request(app).get("/api/v1/health");
    expect(response.status).toBe(200);
    expect(response.body.status).toBe("ok");
  });

  it("allows requests from configured CORS origin", async () => {
    const response = await request(app)
      .get("/health")
      .set("Origin", "http://localhost:3000");
    expect(response.status).toBe(200);
    expect(response.headers["access-control-allow-origin"]).toBe(
      "http://localhost:3000"
    );
  });

  it("GET /ready returns database readiness status", async () => {
    const response = await request(app).get("/ready");
    expect([200, 503]).toContain(response.status);
    expect(["ready", "not_ready"]).toContain(response.body.status);
  });
});
