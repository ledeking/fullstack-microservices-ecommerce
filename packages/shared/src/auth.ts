import jwt from "jsonwebtoken";
import { requiredEnv } from "./env.js";
import { UnauthorizedError } from "./errors.js";
import type { AuthUser, JwtPayload, UserRole } from "./types.js";

export function signToken(user: AuthUser): string {
  const secret = requiredEnv("JWT_SECRET", "dev-secret-change-me");
  const expiresIn = process.env.JWT_EXPIRES_IN ?? "7d";
  return jwt.sign(user, secret, { expiresIn } as jwt.SignOptions);
}

export function verifyToken(token: string): JwtPayload {
  const secret = requiredEnv("JWT_SECRET", "dev-secret-change-me");
  try {
    return jwt.verify(token, secret) as JwtPayload;
  } catch {
    throw new UnauthorizedError("Invalid or expired token");
  }
}

export function extractBearer(header?: string): string | null {
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) return null;
  return token;
}

export function hasRole(user: AuthUser | undefined, role: UserRole): boolean {
  return Boolean(user && user.role === role);
}
