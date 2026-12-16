/** The HTTP side of sync. No Expo imports, so it can be tested with a fake fetch. */
import type {
  DemoSession,
  LocationPointInput,
  LoginResponse,
  PullResponse,
  PushResponse,
  SignRequest,
  SignResponse,
} from '@fieldrun/shared';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`${status} ${code}`);
  }
}

export interface TokenStore {
  get(): Promise<{ accessToken: string; refreshToken: string } | null>;
  set(session: LoginResponse): Promise<void>;
  /** The refresh token no longer works, so the user has to sign in again. */
  expire(): Promise<void>;
}

export interface ClientOptions {
  baseUrl: string;
  tokens: TokenStore;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function createApiClient({
  baseUrl,
  tokens,
  fetch: fetchImpl = (input, init) => fetch(input, init),
  timeoutMs = 20_000,
}: ClientOptions) {
  async function send(path: string, init: RequestInit = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(`${baseUrl}${path}`, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  async function parse<T>(res: Response): Promise<T> {
    if (res.ok) return (res.status === 204 ? undefined : await res.json()) as T;
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(res.status, body.error ?? 'HTTP_ERROR');
  }

  const json = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  // Shared, so parallel 401s cause one refresh.
  let refreshing: Promise<boolean> | null = null;

  async function doRefresh(): Promise<boolean> {
    const current = await tokens.get();
    if (!current) return false;
    const res = await send('/auth/refresh', json({ refreshToken: current.refreshToken }));
    if (res.status === 401) {
      await tokens.expire();
      return false;
    }
    await tokens.set(await parse<LoginResponse>(res));
    return true;
  }

  async function authed<T>(path: string, init: RequestInit = {}): Promise<T> {
    const call = async () => {
      const current = await tokens.get();
      if (!current) throw new ApiError(401, 'SIGNED_OUT');
      return send(path, {
        ...init,
        headers: { ...init.headers, authorization: `Bearer ${current.accessToken}` },
      });
    };

    let res = await call();
    if (res.status === 401) {
      refreshing ??= doRefresh().finally(() => {
        refreshing = null;
      });
      if (await refreshing) res = await call();
    }
    return parse<T>(res);
  }

  return {
    login: async (email: string, password: string) =>
      parse<LoginResponse>(await send('/auth/login', json({ email, password }))),
    /** Only answered by a server in demo mode. */
    demo: async (center?: { lat: number; lng: number }) =>
      parse<DemoSession>(await send('/demo/session', json({ center }))),
    push: (ops: unknown[]) => authed<PushResponse>('/sync/push', json({ ops })),
    pull: (cursor: number) => authed<PullResponse>(`/sync/pull?cursor=${cursor}`),
    sign: (request: SignRequest) => authed<SignResponse>('/attachments/sign', json(request)),
    sendLocations: (points: LocationPointInput[]) =>
      authed<{ received: number }>('/locations/batch', json({ points })),
    registerDevice: (pushToken: string) => authed<void>('/devices', json({ pushToken })),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
