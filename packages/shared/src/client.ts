import { AppError } from "./errors.js";

export interface ServiceClientOptions {
  baseUrl: string;
  internalToken?: string;
}

export async function serviceFetch<T>(
  options: ServiceClientOptions,
  path: string,
  init: RequestInit & { user?: { id: string; email: string; role: string }; correlationId?: string } = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");
  if (options.internalToken) {
    headers.set("x-internal-token", options.internalToken);
  }
  if (init.user) {
    headers.set("x-user-id", init.user.id);
    headers.set("x-user-email", init.user.email);
    headers.set("x-user-role", init.user.role);
  }
  if (init.correlationId) {
    headers.set("x-correlation-id", init.correlationId);
  }

  const response = await fetch(`${options.baseUrl}${path}`, {
    ...init,
    headers,
  });

  const text = await response.text();
  const body = text ? JSON.parse(text) : null;

  if (!response.ok) {
    const message = body?.error?.message ?? `Request failed with status ${response.status}`;
    const code = body?.error?.code ?? "UPSTREAM_ERROR";
    throw new AppError(response.status, code, message, body?.error?.details);
  }

  return body as T;
}
