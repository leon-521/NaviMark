export class ApiRequestError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = 'ApiRequestError';
    this.code = code;
    this.status = status;
  }
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    credentials: 'include',
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const payload = (await res.json()) as
    | { ok: true; data: T }
    | { ok: false; error: { code: string; message: string } };

  if (!res.ok || !payload.ok) {
    const code = !payload.ok ? payload.error.code : 'HTTP_ERROR';
    const msg = !payload.ok ? payload.error.message : `HTTP ${res.status}`;
    throw new ApiRequestError(code, msg, res.status);
  }

  return payload.data;
}
