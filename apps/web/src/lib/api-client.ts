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

  if (res.status === 204) {
    return undefined as T;
  }

  let payload:
    | { ok: true; data: T }
    | { ok: false; error?: { code?: string; message?: string } }
    | null = null;

  try {
    payload = (await res.json()) as
      | { ok: true; data: T }
      | { ok: false; error?: { code?: string; message?: string } };
  } catch {
    throw new ApiRequestError(
      'HTTP_ERROR',
      res.ok ? '服务端响应格式异常' : `请求失败 (HTTP ${res.status})`,
      res.status,
    );
  }

  if (!res.ok || !payload || !payload.ok) {
    const errObj = payload && !payload.ok ? payload.error : undefined;
    const code = errObj?.code ?? 'HTTP_ERROR';
    const msg = errObj?.message ?? `请求失败 (HTTP ${res.status})`;
    throw new ApiRequestError(code, msg, res.status);
  }

  return payload.data;
}
