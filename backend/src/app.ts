import attachmentRoutes from "./routes/attachment.routes";
import mergeRoutes from "./routes/merge.routes";
import ticketRoutes from "./routes/ticket.routes";
import commentRoutes from "./routes/comment.routes";
import watcherRoutes from "./routes/watcher.routes";
import technicianRoutes from "./routes/technician.routes";
import emailRoutes from "./routes/email.routes";
import express, { Express } from "express";
import cors, { CorsOptions } from "cors";
import helmet from "helmet";
import healthRoutes from "./routes/health.routes";
import authRoutes from "./routes/auth.routes";

const app: Express = express();

const allowedOrigins: string[] = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map((origin) => origin.trim())
  : ["http://localhost:3000", "http://localhost:5173"];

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

app.use(helmet());
app.use(cors(corsOptions));
app.use(
  express.json({
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
    },
  })
);

app.use("/api/v1", authRoutes);
app.use("/api/v1", ticketRoutes);
app.use("/api/v1", mergeRoutes);
app.use("/api/v1", attachmentRoutes);
app.use("/api/v1", technicianRoutes);
app.use("/api/v1", commentRoutes);
app.use("/api/v1", watcherRoutes);
app.use("/api/v1", emailRoutes);

// Base health check endpoints (/health, /ready)
app.use(healthRoutes);

// Versioned health check endpoints (/api/v1/health, /api/v1/ready)
app.use("/api/v1", healthRoutes);

export default app;
