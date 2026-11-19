
import { RequestHandler } from "express";
import * as jwt from "jsonwebtoken";

export interface AuthUser {
    userId: string;
    organisationId: string;
    role: string;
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

        next();
    } catch {
        res.status(401).json({
            message: "Invalid or expired authentication token",
        });
    }
};
