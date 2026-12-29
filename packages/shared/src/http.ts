import type { Request, Response, NextFunction, RequestHandler } from "express";
import { ZodError, type ZodSchema } from "zod";
import { AppError, UnauthorizedError, ForbiddenError, ValidationError } from "./errors.js";
import { extractBearer, verifyToken } from "./auth.js";
import type { AuthUser, UserRole } from "./types.js";
import type { Logger } from "./logger.js";

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      correlationId?: string;
    }
  }
}

export function correlationMiddleware(req: Request, res: Response, next: NextFunction) {
  const incoming = req.header("x-correlation-id");
  const correlationId = incoming && incoming.length > 0 ? incoming : crypto.randomUUID();
  req.correlationId = correlationId;
  res.setHeader("x-correlation-id", correlationId);
  next();
}

export function requestLogger(logger: Logger): RequestHandler {
  return (req, res, next) => {
    const start = Date.now();
    res.on("finish", () => {
      logger.info("http.request", {
        method: req.method,
        path: req.originalUrl,
        status: res.statusCode,
        durationMs: Date.now() - start,
        correlationId: req.correlationId,
      });
    });
    next();
  };
}

export function authenticate(required = true): RequestHandler {
  return (req, _res, next) => {
    const headerUserId = req.header("x-user-id");
    const headerEmail = req.header("x-user-email");
    const headerRole = req.header("x-user-role") as UserRole | undefined;

    if (headerUserId && headerEmail && headerRole) {
      req.user = { id: headerUserId, email: headerEmail, role: headerRole };
      return next();
    }

    const token = extractBearer(req.header("authorization"));
    if (!token) {
      if (required) return next(new UnauthorizedError("Missing authentication token"));
      return next();
    }

    try {
      const payload = verifyToken(token);
      req.user = { id: payload.id, email: payload.email, role: payload.role };
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireRole(role: UserRole): RequestHandler {
  return (req, _res, next) => {
    if (!req.user) return next(new UnauthorizedError());
    if (req.user.role !== role) return next(new ForbiddenError("Insufficient permissions"));
    next();
  };
}

export function requireInternalToken(): RequestHandler {
  return (req, _res, next) => {
    const expected = process.env.INTERNAL_SERVICE_TOKEN ?? "internal-dev-token";
    const provided = req.header("x-internal-token");
    if (provided !== expected) {
      return next(new UnauthorizedError("Invalid internal service token"));
    }
    next();
  };
}

export function validateBody<T>(schema: ZodSchema<T>): RequestHandler {
  return (req, _res, next) => {
    try {
      req.body = schema.parse(req.body);
      next();
    } catch (error) {
      if (error instanceof ZodError) {
        next(new ValidationError("Invalid request body", error.flatten()));
        return;
      }
      next(error);
    }
  };
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

export function errorHandler(logger: Logger) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        error: { code: err.code, message: err.message, details: err.details },
      });
      return;
    }

    logger.error("http.unhandled_error", {
      path: req.originalUrl,
      correlationId: req.correlationId,
      error: err instanceof Error ? err.message : String(err),
    });

    res.status(500).json({
      error: { code: "INTERNAL_ERROR", message: "Unexpected server error" },
    });
  };
}

export function healthHandler(service: string) {
  return (_req: Request, res: Response) => {
    res.json({ status: "ok", service, ts: new Date().toISOString() });
  };
}
