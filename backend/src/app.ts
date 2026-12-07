import swaggerUi from "swagger-ui-express";
import attachmentRoutes from "./routes/attachment.routes";
import mergeRoutes from "./routes/merge.routes";
import ticketRoutes from "./routes/ticket.routes";
import commentRoutes from "./routes/comment.routes";
import watcherRoutes from "./routes/watcher.routes";
import technicianRoutes from "./routes/technician.routes";
import lookupRoutes from "./routes/lookup.routes";
import emailRoutes from "./routes/email.routes";
import adminRoutes from "./routes/admin.routes";
import userAdminRoutes from "./routes/user-admin.routes";
import express, { Express } from "express";
import cors, { CorsOptions } from "cors";
import helmet from "helmet";
import healthRoutes from "./routes/health.routes";
import authRoutes from "./routes/auth.routes";
import { requestIdMiddleware } from "./middleware/request-id.middleware";
import { httpLoggerMiddleware } from "./config/logger";
import { globalErrorHandler, notFoundHandler } from "./middleware/error-handler";
import { openApiSpec } from "./docs/openapi";

const app: Express = express();

const allowedOrigins: string[] = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map((origin) => origin.trim())
  : [
      "http://localhost:3000",
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      "http://localhost:4173",
      "http://127.0.0.1:4173",
    ];

const corsOptions: CorsOptions = {
  origin: (origin, callback) => {
    // Allow non-browser requests (e.g. server-to-server, curl, tests) with no origin header
    if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes("*")) {
      callback(null, true);
    } else {
      callback(new Error(`Origin '${origin}' not allowed by CORS policy`));
    }
  },
  credentials: true,
};

app.use(requestIdMiddleware);
app.use(httpLoggerMiddleware);
app.use(
  helmet({
    contentSecurityPolicy: false,
  })
);
app.use(cors(corsOptions));
app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

app.get("/docs/openapi.json", (_req, res) => {
  res.status(200).json(openApiSpec);
});
app.use(
  "/docs",
  swaggerUi.serve,
  swaggerUi.setup(openApiSpec, {
    customSiteTitle: "DeskOps Phase 1 API Docs",
  })
);

app.use("/api/v1", authRoutes);
app.use("/api/v1", ticketRoutes);
app.use("/api/v1", mergeRoutes);
app.use("/api/v1", attachmentRoutes);
app.use("/api/v1", technicianRoutes);
app.use("/api/v1", lookupRoutes);
app.use("/api/v1", commentRoutes);
app.use("/api/v1", watcherRoutes);
app.use("/api/v1", emailRoutes);
app.use("/api/v1", adminRoutes);
app.use("/api/v1", userAdminRoutes);

// Base health check endpoints (/health, /ready)
app.use(healthRoutes);

// Versioned health check endpoints (/api/v1/health, /api/v1/ready)
app.use("/api/v1", healthRoutes);

app.use(notFoundHandler);
app.use(globalErrorHandler);

export default app;
