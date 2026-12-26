import dotenv from "dotenv";
import { resolve } from "node:path";
dotenv.config({ path: resolve(process.cwd(), "../../.env") });
dotenv.config();
import express from "express";
import cors from "cors";
import bcrypt from "bcryptjs";
import { v4 as uuid } from "uuid";
import { z } from "zod";
import {
  asyncHandler,
  authenticate,
  connectBroker,
  correlationMiddleware,
  createLogger,
  createPool,
  errorHandler,
  healthHandler,
  intEnv,
  requestLogger,
  requireRole,
  signToken,
  validateBody,
  waitForDb,
  ConflictError,
  UnauthorizedError,
  NotFoundError,
  RoutingKeys,
} from "@commerce/shared";
import { migrate } from "./migrate.js";

const logger = createLogger("auth-service");
const pool = createPool("auth_db");

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  fullName: z.string().min(2),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

async function seedAdmin() {
  const email = process.env.SEED_ADMIN_EMAIL ?? "admin@commerce.local";
  const password = process.env.SEED_ADMIN_PASSWORD ?? "Admin123!";
  const existing = await pool.query("SELECT id FROM users WHERE email = $1", [email]);
  if (existing.rowCount) return;

  const passwordHash = await bcrypt.hash(password, 10);
  await pool.query(
    `INSERT INTO users (id, email, password_hash, full_name, role)
     VALUES ($1, $2, $3, $4, 'admin')`,
    [uuid(), email, passwordHash, "Store Admin"]
  );
  logger.info("seed.admin_created", { email });
}

async function main() {
  await waitForDb(pool);
  await migrate(pool);
  await seedAdmin();
  const broker = await connectBroker(logger);

  const app = express();
  app.use(cors());
  app.use(express.json());
  app.use(correlationMiddleware);
  app.use(requestLogger(logger));

  app.get("/health", healthHandler("auth-service"));

  app.post(
    "/auth/register",
    validateBody(registerSchema),
    asyncHandler(async (req, res) => {
      const { email, password, fullName } = req.body;
      const existing = await pool.query("SELECT id FROM users WHERE email = $1", [email.toLowerCase()]);
      if (existing.rowCount) throw new ConflictError("Email is already registered");

      const id = uuid();
      const passwordHash = await bcrypt.hash(password, 10);
      await pool.query(
        `INSERT INTO users (id, email, password_hash, full_name, role)
         VALUES ($1, $2, $3, $4, 'customer')`,
        [id, email.toLowerCase(), passwordHash, fullName]
      );

      await broker.publish(
        RoutingKeys.USER_REGISTERED,
        { userId: id, email: email.toLowerCase(), fullName },
        req.correlationId
      );

      const user = { id, email: email.toLowerCase(), role: "customer" as const };
      res.status(201).json({ token: signToken(user), user: { ...user, fullName } });
    })
  );

  app.post(
    "/auth/login",
    validateBody(loginSchema),
    asyncHandler(async (req, res) => {
      const { email, password } = req.body;
      const result = await pool.query(
        "SELECT id, email, password_hash, full_name, role FROM users WHERE email = $1",
        [email.toLowerCase()]
      );
      const row = result.rows[0];
      if (!row) throw new UnauthorizedError("Invalid email or password");

      const ok = await bcrypt.compare(password, row.password_hash);
      if (!ok) throw new UnauthorizedError("Invalid email or password");

      const user = { id: row.id, email: row.email, role: row.role };
      res.json({ token: signToken(user), user: { ...user, fullName: row.full_name } });
    })
  );

  app.get(
    "/auth/me",
    authenticate(true),
    asyncHandler(async (req, res) => {
      const result = await pool.query(
        "SELECT id, email, full_name, role, created_at FROM users WHERE id = $1",
        [req.user!.id]
      );
      const row = result.rows[0];
      if (!row) throw new NotFoundError("User not found");
      res.json({
        id: row.id,
        email: row.email,
        fullName: row.full_name,
        role: row.role,
        createdAt: row.created_at,
      });
    })
  );

  app.get(
    "/auth/users",
    authenticate(true),
    requireRole("admin"),
    asyncHandler(async (_req, res) => {
      const result = await pool.query(
        "SELECT id, email, full_name, role, created_at FROM users ORDER BY created_at DESC"
      );
      res.json({
        data: result.rows.map((row) => ({
          id: row.id,
          email: row.email,
          fullName: row.full_name,
          role: row.role,
          createdAt: row.created_at,
        })),
      });
    })
  );

  app.use(errorHandler(logger));

  const port = intEnv("AUTH_SERVICE_PORT", 3001);
  app.listen(port, () => logger.info("service.started", { port }));
}

main().catch((error) => {
  logger.error("service.boot_failed", { error: error instanceof Error ? error.message : String(error) });
  process.exit(1);
});
