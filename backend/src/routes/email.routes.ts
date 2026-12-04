import { Router, Request, Response } from "express";
import { UserRole } from "@prisma/client";
import { AuthUser, authenticate, requireRole } from "../middleware/auth.middleware";
import { idempotencyMiddleware } from "../middleware/idempotency.middleware";
import {
  InboundEmailError,
  inboundEmailBodySchema,
  processInboundEmail,
  verifyWebhookSignature,
} from "../services/email-inbound.service";

const router = Router();

interface RequestWithRawBody extends Request {
  rawBody?: Buffer;
}

router.post("/email/inbound", async (req: RequestWithRawBody, res: Response) => {
  const rawBody =
    req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}), "utf8");
  const signatureHeader = req.header("x-email-signature");

  const sigCheck = verifyWebhookSignature(rawBody, signatureHeader);
  if (!sigCheck.ok) {
    res.status(sigCheck.status).json({ message: sigCheck.message });
    return;
  }

  const parsed = inboundEmailBodySchema.safeParse(req.body);
  if (!parsed.success || !parsed.data.organisationId) {
    res.status(400).json({
      message: "Invalid inbound email payload; organisationId is required",
    });
    return;
  }

  try {
    const result = await processInboundEmail({
      organisationId: parsed.data.organisationId,
      payload: parsed.data,
    });
    const statusCode = result.status === "processed" ? 201 : 200;
    res.status(statusCode).json(result);
  } catch (error) {
    if (error instanceof InboundEmailError) {
      res.status(error.status).json({ message: error.message });
      return;
    }
    console.error("Inbound email webhook error:", error);
    res.status(500).json({ message: "Inbound email processing failed" });
  }
});

router.post(
  "/email/mock",
  authenticate,
  requireRole(UserRole.ADMIN, UserRole.MANAGER),
  idempotencyMiddleware,
  async (req: Request, res: Response) => {
    const auth = res.locals.auth as AuthUser;
    const parsed = inboundEmailBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: "Invalid mock email payload" });
      return;
    }

    if (
      parsed.data.organisationId &&
      parsed.data.organisationId !== auth.organisationId
    ) {
      res.status(404).json({ message: "Organisation not found" });
      return;
    }

    try {
      const result = await processInboundEmail({
        organisationId: auth.organisationId,
        payload: parsed.data,
      });
      const statusCode = result.status === "processed" ? 201 : 200;
      res.status(statusCode).json(result);
    } catch (error) {
      if (error instanceof InboundEmailError) {
        res.status(error.status).json({ message: error.message });
        return;
      }
      console.error("Mock email endpoint error:", error);
      res.status(500).json({ message: "Mock email processing failed" });
    }
  }
);

export default router;
