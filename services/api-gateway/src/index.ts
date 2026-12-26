import dotenv from "dotenv";
import { resolve } from "node:path";
dotenv.config({ path: resolve(process.cwd(), "../../.env") });
dotenv.config();
import express, { type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import {
  authenticate,
  correlationMiddleware,
  createLogger,
  errorHandler,
  extractBearer,
  healthHandler,
  intEnv,
  optionalEnv,
  requestLogger,
  verifyToken,
  NotFoundError,
} from "@commerce/shared";

const logger = createLogger("api-gateway");

const services = {
  auth: optionalEnv("AUTH_SERVICE_URL", "http://localhost:3001"),
  catalog: optionalEnv("CATALOG_SERVICE_URL", "http://localhost:3002"),
  inventory: optionalEnv("INVENTORY_SERVICE_URL", "http://localhost:3003"),
  cart: optionalEnv("CART_SERVICE_URL", "http://localhost:3004"),
  order: optionalEnv("ORDER_SERVICE_URL", "http://localhost:3005"),
  payment: optionalEnv("PAYMENT_SERVICE_URL", "http://localhost:3006"),
  notification: optionalEnv("NOTIFICATION_SERVICE_URL", "http://localhost:3007"),
};

function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const token = extractBearer(req.header("authorization"));
  if (!token) return next();
  try {
    const payload = verifyToken(token);
    req.user = { id: payload.id, email: payload.email, role: payload.role };
    next();
  } catch (error) {
    next(error);
  }
}

async function proxy(req: Request, res: Response, targetBase: string, targetPath: string) {
  const url = new URL(targetPath, targetBase);
  for (const [key, value] of Object.entries(req.query)) {
    if (typeof value === "string") url.searchParams.set(key, value);
  }

  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-correlation-id": req.correlationId ?? "",
  };

  const auth = req.header("authorization");
  if (auth) headers.authorization = auth;
  if (req.user) {
    headers["x-user-id"] = req.user.id;
    headers["x-user-email"] = req.user.email;
    headers["x-user-role"] = req.user.role;
  }

  const init: RequestInit = { method: req.method, headers };
  if (!["GET", "HEAD"].includes(req.method) && req.body && Object.keys(req.body).length > 0) {
    init.body = JSON.stringify(req.body);
  }

  const upstream = await fetch(url, init);
  const text = await upstream.text();
  res.status(upstream.status);
  const contentType = upstream.headers.get("content-type");
  if (contentType) res.setHeader("content-type", contentType);
  res.send(text);
}

function route(targetBase: string, rewrite: (req: Request) => string, auth: "none" | "optional" | "required" = "none") {
  const handlers = [];
  if (auth === "required") handlers.push(authenticate(true));
  if (auth === "optional") handlers.push(optionalAuth);
  handlers.push(async (req: Request, res: Response, next: NextFunction) => {
    try {
      await proxy(req, res, targetBase, rewrite(req));
    } catch (error) {
      next(error);
    }
  });
  return handlers;
}

async function main() {
  const app = express();
  app.use(cors({ origin: true, credentials: true }));
  app.use(express.json());
  app.use(correlationMiddleware);
  app.use(requestLogger(logger));

  app.get("/health", healthHandler("api-gateway"));
  app.get("/api/health", async (_req, res) => {
    const checks = await Promise.all(
      Object.entries(services).map(async ([name, base]) => {
        try {
          const response = await fetch(`${base}/health`);
          return [name, response.ok ? "ok" : "degraded"] as const;
        } catch {
          return [name, "down"] as const;
        }
      })
    );
    res.json({ gateway: "ok", services: Object.fromEntries(checks) });
  });

  app.post("/api/auth/register", ...route(services.auth, () => "/auth/register"));
  app.post("/api/auth/login", ...route(services.auth, () => "/auth/login"));
  app.get("/api/auth/me", ...route(services.auth, () => "/auth/me", "required"));
  app.get("/api/auth/users", ...route(services.auth, () => "/auth/users", "required"));

  app.get("/api/categories", ...route(services.catalog, () => "/categories"));
  app.get("/api/products", ...route(services.catalog, () => "/products", "optional"));
  app.get("/api/products/:id", ...route(services.catalog, (req) => `/products/${req.params.id}`));
  app.post("/api/products", ...route(services.catalog, () => "/products", "required"));
  app.put("/api/products/:id", ...route(services.catalog, (req) => `/products/${req.params.id}`, "required"));
  app.delete("/api/products/:id", ...route(services.catalog, (req) => `/products/${req.params.id}`, "required"));

  app.get("/api/inventory/:productId", ...route(services.inventory, (req) => `/inventory/${req.params.productId}`));
  app.post(
    "/api/inventory/:productId/adjust",
    ...route(services.inventory, (req) => `/inventory/${req.params.productId}/adjust`, "required")
  );

  app.get("/api/cart", ...route(services.cart, () => "/cart", "required"));
  app.post("/api/cart/items", ...route(services.cart, () => "/cart/items", "required"));
  app.patch("/api/cart/items/:productId", ...route(services.cart, (req) => `/cart/items/${req.params.productId}`, "required"));
  app.delete("/api/cart/items/:productId", ...route(services.cart, (req) => `/cart/items/${req.params.productId}`, "required"));
  app.delete("/api/cart", ...route(services.cart, () => "/cart", "required"));

  app.post("/api/checkout", ...route(services.order, () => "/checkout", "required"));
  app.get("/api/orders", ...route(services.order, () => "/orders", "required"));
  app.get("/api/orders/:id", ...route(services.order, (req) => `/orders/${req.params.id}`, "required"));
  app.post("/api/orders/:id/cancel", ...route(services.order, (req) => `/orders/${req.params.id}/cancel`, "required"));

  app.get("/api/payments/order/:orderId", ...route(services.payment, (req) => `/payments/order/${req.params.orderId}`, "required"));

  app.get("/api/notifications", ...route(services.notification, () => "/notifications", "required"));
  app.patch(
    "/api/notifications/:id/read",
    ...route(services.notification, (req) => `/notifications/${req.params.id}/read`, "required")
  );

  app.use((_req, _res, next) => next(new NotFoundError("Route not found")));
  app.use(errorHandler(logger));

  const port = intEnv("API_GATEWAY_PORT", 8080);
  app.listen(port, () => logger.info("service.started", { port }));
}

main().catch((error) => {
  logger.error("service.boot_failed", { error: error instanceof Error ? error.message : String(error) });
  process.exit(1);
});
