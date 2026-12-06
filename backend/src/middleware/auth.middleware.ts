
import { RequestHandler } from "express";
import * as jwt from "jsonwebtoken";
import { UserRole } from "@prisma/client";
import { runWithTenantContext } from "../config/tenant-context";

export interface AuthUser {
    userId: string;
    organisationId: string;
    role: UserRole | string;
}

export const authenticate: RequestHandler = (req, res, next) => {
    const secret = process.env.JWT_ACCESS_SECRET;

    if (!secret) {
        res.status(500).json({
            message: "Authentication configuration is missing",
        });
        return;
    }

    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        res.status(401).json({
            message: "Authentication token is required",
        });
        return;
    }

    const token = authHeader.slice(7);

    try {
        const decoded = jwt.verify(token, secret, {
            algorithms: ["HS256"],
        });

        if (
            typeof decoded === "string" ||
            typeof decoded.sub !== "string" ||
            typeof decoded.organisationId !== "string" ||
            typeof decoded.role !== "string"
        ) {
            res.status(401).json({
                message: "Invalid authentication token",
            });
            return;
        }

        res.locals.auth = {
            userId: decoded.sub,
            organisationId: decoded.organisationId,
            role: decoded.role,
        } satisfies AuthUser;

        runWithTenantContext(decoded.organisationId, () => next());
    } catch {
        res.status(401).json({
            message: "Invalid or expired authentication token",
        });
    }
};

export const requireRole = (...allowedRoles: (UserRole | string)[]): RequestHandler => {
    return (_req, res, next) => {
        const auth = res.locals.auth as AuthUser | undefined;

        if (!auth || !auth.role) {
            res.status(401).json({
                message: "Authentication token is required",
            });
            return;
        }

        if (!allowedRoles.includes(auth.role)) {
            res.status(403).json({
                message: "Insufficient permissions for this resource",
            });
            return;
        }

        next();
    };
};
