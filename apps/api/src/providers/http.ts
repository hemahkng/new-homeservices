/** An outside service said no, or did not answer. `retry` tells whether trying again can help. */
export class ProviderError extends Error {
  constructor(
    readonly provider: string,
    message: string,
    readonly retry: boolean,
    readonly status?: number,
    readonly body?: any,
  ) {
    super(message);
  }
}

/** One HTTP call to a provider with a time limit. Error texts never contain keys or phone numbers. */
export async function callProvider(provider: string, url: string, init: RequestInit, timeoutMs = 10000): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new ProviderError(provider, (e as Error).name === 'TimeoutError' ? 'no answer in time' : 'could not connect', true);
  }
  const text = await res.text();
  let body: any = null;
  try {
    body = JSON.parse(text);
  } catch {
    /* some errors are plain text */
  }
  if (!res.ok) {
    const said = body?.error?.description ?? body?.error?.message ?? body?.message ?? body?.RestException?.Message ?? '';
    throw new ProviderError(provider, `HTTP ${res.status} ${String(said).replace(/\d{8,}/g, '…').slice(0, 160)}`.trim(), res.status >= 500 || res.status === 429, res.status, body);
  }
  return body;
}
