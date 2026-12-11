/** The few Cloudflare Workers types this package uses, so it doesn't need @cloudflare/workers-types (which clashes with Node's). */
declare module "cloudflare:workers" {
  export class DurableObject<Env = unknown> {
    protected ctx: { storage: { get<T>(key: string): Promise<T | undefined>; put<T>(key: string, value: T): Promise<void> } };
    protected env: Env;
    constructor(ctx: unknown, env: Env);
  }
}

interface Fetcher {
  fetch(input: Request | string | URL, init?: RequestInit): Promise<Response>;
}

interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface DurableObjectNamespace<T> {
  idFromName(name: string): unknown;
  get(id: unknown): T;
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}
