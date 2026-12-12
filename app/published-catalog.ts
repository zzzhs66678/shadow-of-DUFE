type CatalogLocation = { revision: number; version: string; coreUrl?: string; fullUrl?: string; url?: string };
type PublishedCatalog = { courses: CatalogLocation; materials: CatalogLocation };
const fullLocations = new Map<string, string>();
let manifestRequest: Promise<PublishedCatalog | null> | null = null;

function safeLocation(value: unknown, suffix: string): value is string {
  return typeof value === "string" && new RegExp(`^/api/catalog/releases/[0-9a-f]{64}/${suffix}$`).test(value);
}

async function fetchManifest(): Promise<PublishedCatalog | null> {
  const request = (timeout: number) => fetch("/api/catalog/current", {
    cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(timeout),
  });
  let response = await request(3_000).catch(() => null);
  // One retry for transient transport failures, with jitter for group arrivals.
  if (!response || [502, 503, 504].includes(response.status)) {
    await new Promise(resolve => setTimeout(resolve, 100 + Math.random() * 200));
    response = await request(2_500);
  }
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("catalog manifest unavailable");
  const value = await response.json() as PublishedCatalog;
  if (!safeLocation(value.courses?.coreUrl, "core") ||
      !safeLocation(value.courses?.fullUrl, "full") ||
      !safeLocation(value.materials?.url, "materials") ||
      value.courses.coreUrl.split("/")[4] !== value.courses.fullUrl.split("/")[4]) {
    throw new Error("catalog manifest invalid");
  }
  return value;
}

// Pin successful manifests for this page. A failed request must not poison later attempts.
function manifest(): Promise<PublishedCatalog | null> {
  manifestRequest ??= fetchManifest().catch(error => {
    manifestRequest = null;
    throw error;
  });
  return manifestRequest;
}

async function readJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { credentials: "omit" });
  if (!response.ok) throw new Error("catalog snapshot unavailable");
  return response.json() as Promise<T>;
}

export async function loadPublishedCourseCore<T extends { catalogId: string }>(): Promise<T> {
  const locations = await manifest();
  const payload = await readJson<T>(locations?.courses.coreUrl ?? "/data/course-core.json");
  fullLocations.set(payload.catalogId, locations?.courses.fullUrl ?? "/data/course-data.json");
  return payload;
}

export function loadPublishedCourseFull<T>(catalogId: string): Promise<T> {
  return readJson<T>(fullLocations.get(catalogId) ?? "/data/course-data.json");
}

export async function loadPublishedMaterials<T>(): Promise<T> {
  const locations = await manifest();
  return readJson<T>(locations?.materials.url ?? "/data/resource-manifest.json");
}
