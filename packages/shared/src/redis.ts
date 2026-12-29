import { Redis } from "ioredis";
import { requiredEnv } from "./env.js";

export function createRedis(): Redis {
  return new Redis(requiredEnv("REDIS_URL", "redis://localhost:6379"), {
    maxRetriesPerRequest: 3,
    lazyConnect: false,
  });
}
