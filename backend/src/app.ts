import express, { Express } from "express";
import cors from "cors";
import helmet from "helmet";
import healthRoutes from "./routes/health.routes";

const app: Express = express();

app.use(helmet());
app.use(cors());
app.use(express.json());

// Base health check endpoints (/health, /ready)
app.use(healthRoutes);

// Versioned health check endpoints (/api/v1/health, /api/v1/ready)
app.use("/api/v1", healthRoutes);

export default app;
