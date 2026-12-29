import pg from "pg";
import { requiredEnv } from "./env.js";

const { Pool } = pg;

export function createPool(database: string): pg.Pool {
  return new Pool({
    host: requiredEnv("POSTGRES_HOST", "localhost"),
    port: Number.parseInt(process.env.POSTGRES_PORT ?? "5432", 10),
    user: requiredEnv("POSTGRES_USER", "commerce"),
    password: requiredEnv("POSTGRES_PASSWORD", "commerce"),
    database,
    max: 10,
  });
}

export async function waitForDb(pool: pg.Pool, attempts = 30, delayMs = 1000): Promise<void> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      await pool.query("SELECT 1");
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

export async function withTransaction<T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
