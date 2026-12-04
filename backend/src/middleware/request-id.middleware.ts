import crypto from "node:crypto";
import { NextFunction, Request, Response } from "express";
import { normalizeErrorEnvelope } from "./error-handler";

const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9_.-]{1,128}$/;

export function getRequestId(req: Request, res: Response): string {
  if (typeof res.locals.requestId === "string" && res.locals.requestId) {
    return res.locals.requestId;
  }
  if (typeof req.requestId === "string" && req.requestId) {
    return req.requestId;
  }
  return "unknown";
}

export function requestIdMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const inbound = req.header("x-request-id")?.trim();
  const requestId =
    inbound && SAFE_REQUEST_ID_PATTERN.test(inbound)
      ? inbound
      : crypto.randomUUID();

  req.requestId = requestId;
  res.locals.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);

  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.statusCode >= 400) {
      return originalJson(normalizeErrorEnvelope(res.statusCode, body, requestId));
    }
    return originalJson(body);
  }) as Response["json"];

  const originalSendStatus = res.sendStatus.bind(res);
  res.sendStatus = ((code: number) => {
    if (code >= 400) {
      return res
        .status(code)
        .json(normalizeErrorEnvelope(code, undefined, requestId));
    }
    return originalSendStatus(code);
  }) as Response["sendStatus"];

  next();
}

declare global {
  namespace Express {
    interface Request {
      requestId?: string;
    }
  }
}
