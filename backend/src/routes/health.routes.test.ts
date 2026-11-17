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
});
