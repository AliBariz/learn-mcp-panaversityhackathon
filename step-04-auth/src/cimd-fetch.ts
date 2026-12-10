const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function resolveUrl(input: RequestInfo | URL): URL {
  if (typeof input === "string") {
    return new URL(input);
  }
  if (input instanceof URL) {
    return input;
  }
  return new URL(input.url);
}

export async function fetchClientMetadataResource(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  const url = resolveUrl(input);
  if (url.protocol !== "https:") {
    throw new Error("CIMD metadata resources must use HTTPS.");
  }
  if (url.username || url.password) {
    throw new Error("CIMD metadata resources must not contain credentials.");
  }
  if (url.hash) {
    throw new Error("CIMD metadata resources must not contain a fragment.");
  }

  const source = input instanceof Request ? input : new Request(url, init);
  const method = (init?.method ?? source.method).toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    throw new Error("CIMD metadata fetches support only GET and HEAD.");
  }

  const headers = new Headers(source.headers);
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => headers.set(key, value));
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);
  const signal = init?.signal ?? source.signal;
  if (signal) {
    if (signal.aborted) {
      controller.abort();
    } else {
      signal.addEventListener("abort", () => controller.abort(), { once: true });
    }
  }

  try {
    const response = await fetch(url, {
      method,
      headers,
      redirect: "manual",
      signal: controller.signal,
    });

    if (
      response.status === 0 ||
      REDIRECT_STATUSES.has(response.status)
    ) {
      throw new Error(
        `CIMD metadata fetch refused redirect (${response.status}).`,
      );
    }

    return response;
  } finally {
    clearTimeout(timeout);
  }
}
