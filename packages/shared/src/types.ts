export type UserRole = "customer" | "admin";

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
}

export interface JwtPayload extends AuthUser {
  iat?: number;
  exp?: number;
}

export interface PaginationQuery {
  page?: number;
  limit?: number;
}

export interface PaginatedResult<T> {
  data: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export type OrderStatus =
  | "pending"
  | "awaiting_payment"
  | "paid"
  | "confirmed"
  | "cancelled"
  | "failed";

export type PaymentStatus = "pending" | "succeeded" | "failed" | "refunded";

export type ReservationStatus = "held" | "committed" | "released";
