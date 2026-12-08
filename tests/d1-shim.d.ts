// Minimal Cloudflare binding types so unit tests can import Worker modules (the Worker build uses the real ones).
interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<{ results?: unknown[] }[]>;
}
interface R2Bucket {
  put(key: string, value: ArrayBuffer, options?: unknown): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream } | null>;
}
type Fetcher = unknown;
