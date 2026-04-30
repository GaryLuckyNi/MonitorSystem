const monitorServer = import.meta.env.VITE_MONITOR_SERVER || 'http://127.0.0.1:3001';

export const monitorContext = {
  monitorServer,
  projectId: import.meta.env.VITE_MONITOR_PROJECT_ID,
  environment: import.meta.env.VITE_MONITOR_ENVIRONMENT,
  release: import.meta.env.VITE_APP_RELEASE,
};

function buildUrl(path: string, params?: Record<string, string | number | undefined>) {
  const url = new URL(`${monitorServer}${path}`);

  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === '') {
        continue;
      }
      url.searchParams.set(key, String(value));
    }
  }

  return url.toString();
}

async function request<T>(path: string, init?: RequestInit, params?: Record<string, string | number | undefined>) {
  const response = await fetch(buildUrl(path, params), init);
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status}`);
  }

  return (await response.json()) as T;
}

export function apiGet<T>(path: string, params?: Record<string, string | number | undefined>) {
  return request<T>(path, undefined, params);
}

export function apiPatch<T>(path: string, body: Record<string, unknown>) {
  return request<T>(path, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
}
