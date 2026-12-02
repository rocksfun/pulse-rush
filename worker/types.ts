export interface D1Result<T = Record<string, unknown>> {
  results?: T[];
  success: boolean;
  meta?: Record<string, unknown>;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch<T = unknown>(statements: D1PreparedStatement[]): Promise<Array<D1Result<T>>>;
  exec?(query: string): Promise<unknown>;
}

export interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

export interface WorkerEnv {
  DB?: D1Database;
  ALLOWED_ORIGIN?: string;
  MONETIZATION_MODE?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  ENTITLEMENT_HMAC_SECRET?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_PAYMENT_PROVIDER_TOKEN?: string;
  ADSENSE_CLIENT_ID?: string;
  APPLIXIR_ZONE_ID?: string;
  ADSGRAM_BLOCK_ID?: string;
}

export interface WorkerDeps {
  fetchFn?: typeof fetch;
  nowSec?: () => number;
}
