export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  body?: unknown,
  method = "POST",
  signal?: AbortSignal,
  cache?: RequestCache,
): Promise<T> {
  const response = await fetch(
    "/api" + path,
    body === undefined
      ? { signal, cache }
      : {
          method,
          signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && !path.startsWith("/auth/"))
      location.assign("/login");
    throw new ApiError(
      data.error || `HTTP ${response.status}`,
      response.status,
    );
  }
  return data as T;
}
export function downloadJSON(data: unknown, filename: string) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function downloadURL(url: string) {
  const a = document.createElement("a");
  a.href = url;
  a.download = "";
  a.click();
}
export const time = (value: string) =>
  new Date(value).toLocaleString("th-TH", {
    timeZone: "Asia/Bangkok",
    hour12: false,
  });
