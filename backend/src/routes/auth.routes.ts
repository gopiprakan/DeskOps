import { authenticate } from "../middleware/auth.middleware";
import { Router, Request, Response } from "express";
import bcrypt from "bcryptjs";
import * as jwt from "jsonwebtoken";
import { z } from "zod";
import { prisma } from "../config/prisma";

const router = Router();

const loginSchema = z.object({
  organisationId: z.string().trim().min(1),
  email: z.string().trim().email(),
  password: z.string().min(1),
});

router.post("/auth/login", async (req: Request, res: Response) => {
  try {
    const parsed = loginSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        message: "Organisation ID, email and password are required",
      });
      return;
    }

    const { organisationId, email, password } = parsed.data;

    const secret = process.env.JWT_ACCESS_SECRET;

    if (!secret) {
      res.status(500).json({
        message: "Authentication configuration is missing",
      });
      return;
    }

    const user = await prisma.user.findUnique({
      where: {
        organisationId_email: {
          organisationId,
          email: email.toLowerCase(),
        },
      },
    });

    if (!user) {
      res.status(401).json({
        message: "Invalid login credentials",
      });
      return;
    }

    const passwordMatches = await bcrypt.compare(
      password,
      user.passwordHash
    );

    if (!passwordMatches) {
      res.status(401).json({
        message: "Invalid login credentials",
      });
      return;
    }

    const accessToken = jwt.sign(
      {
        organisationId: user.organisationId,
        role: user.role,
      },
      secret,
      {
        subject: user.id,
        algorithm: "HS256",
        expiresIn: "15m",
      }
    );

    res.status(200).json({
      message: "Login successful",
      accessToken,
      tokenType: "Bearer",
      expiresIn: 900,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        organisationId: user.organisationId,
      },
    });
  } catch (error) {
    console.error("Login error:", error);

    res.status(500).json({
      message: "Login failed",
    });
  }
});
router.get("/auth/me", authenticate, (_req: Request, res: Response) => {
  res.status(200).json({
    message: "Authentication successful",
    user: res.locals.auth,
  });
});
export default router;
