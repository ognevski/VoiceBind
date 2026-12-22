import type {
  BindEntry,
  BindFolder,
  CatalogBuildFull,
  CatalogBuildSummary,
  CatalogSort,
  CatalogUser,
} from "./types";

export const CATALOG_API_URL = "https://voicebind.ognevskiiy.workers.dev";

const LS_TOKEN_KEY = "voicebind_catalog_token";
const LS_USER_KEY = "voicebind_catalog_user";
const LS_LIKED_KEY = "voicebind_catalog_liked";

const BUILDS_CACHE_TTL_MS = 60_000;
const buildsCache = new Map<string, { data: CatalogBuildSummary[]; ts: number }>();

export function invalidateBuildsCache(): void {
  buildsCache.clear();
}

function patchCachedBuildLikes(id: string, likes: number): void {
  for (const entry of buildsCache.values()) {
    entry.data = entry.data.map((item) => (item.id === id ? { ...item, likes } : item));
  }
}

function normalizeUtcIso(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    const ms = raw < 1e12 ? raw * 1000 : raw;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const num = Number(trimmed);
    if (!Number.isFinite(num) || num <= 0) return null;
    const ms = num < 1e12 ? num * 1000 : num;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  // Treat strings without an explicit timezone suffix as UTC.
  const hasTz = /[zZ]$|[+-]\d{2}:?\d{2}$/.test(trimmed);
  const candidate = hasTz ? trimmed.replace(" ", "T") : `${trimmed.replace(" ", "T")}Z`;
  const d = new Date(candidate);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export class CatalogAuthError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "CatalogAuthError";
    this.status = status;
  }
}

export function loadStoredAuth(): { token: string | null; user: CatalogUser | null } {
  try {
    const token = window.localStorage.getItem(LS_TOKEN_KEY);
    const rawUser = window.localStorage.getItem(LS_USER_KEY);
    const user = rawUser ? (JSON.parse(rawUser) as CatalogUser) : null;
    if (!token || !user?.id) {
      return { token: null, user: null };
    }
    return { token, user };
  } catch {
    return { token: null, user: null };
  }
}

export function saveStoredAuth(token: string, user: CatalogUser): void {
  try {
    window.localStorage.setItem(LS_TOKEN_KEY, token);
    window.localStorage.setItem(LS_USER_KEY, JSON.stringify(user));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearStoredAuth(): void {
  try {
    window.localStorage.removeItem(LS_TOKEN_KEY);
    window.localStorage.removeItem(LS_USER_KEY);
  } catch {
    // Ignore
  }
}

export function loadLikedIds(): Set<string> {
  try {
    const raw = window.localStorage.getItem(LS_LIKED_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function saveLikedIds(ids: Set<string>): void {
  try {
    window.localStorage.setItem(LS_LIKED_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore
  }
}

async function parseErrorMessage(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return `HTTP ${res.status}`;
    try {
      const json = JSON.parse(text) as Record<string, unknown>;
      const msg = json.error ?? json.message ?? json.detail;
      if (typeof msg === "string" && msg.trim()) return msg.trim();
    } catch {
      return text.slice(0, 240);
    }
    return `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

function normalizeUser(raw: Record<string, unknown>): CatalogUser {
  return {
    id: String(raw.id ?? raw.user_id ?? ""),
    username: String(raw.username ?? raw.name ?? raw.login ?? "User"),
    email: typeof raw.email === "string" ? raw.email : undefined,
  };
}

function normalizeBuildSummary(raw: Record<string, unknown>): CatalogBuildSummary {
  const iconRaw = raw.icon_url ?? raw.iconUrl;
  let bindsCount = Number(raw.binds_count ?? raw.bind_count ?? raw.bindsCount ?? 0);
  if (!Number.isFinite(bindsCount)) bindsCount = 0;

  if (bindsCount === 0 && raw.folder_data) {
    try {
      const parsed =
        typeof raw.folder_data === "string" ? JSON.parse(raw.folder_data) : raw.folder_data;
      if (parsed && Array.isArray((parsed as { binds?: unknown[] }).binds)) {
        bindsCount = (parsed as { binds: unknown[] }).binds.length;
      }
    } catch {
      // ignore
    }
  }

  return {
    id: String(raw.id ?? ""),
    userId: String(raw.user_id ?? raw.userId ?? ""),
    authorName: String(raw.author_name ?? raw.author ?? raw.username ?? "Anonymous"),
    name: String(raw.name ?? "Untitled"),
    game: String(raw.game ?? "Other"),
    description: String(raw.description ?? ""),
    iconUrl: typeof iconRaw === "string" && iconRaw.trim() ? iconRaw.trim() : null,
    bindsCount,
    downloads: Number(raw.downloads ?? raw.downloads_count ?? raw.download_count ?? 0) || 0,
    likes: Number(raw.likes ?? raw.likes_count ?? raw.like_count ?? 0) || 0,
    createdAt: normalizeUtcIso(raw.created_at ?? raw.createdAt),
  };
}

export async function authLogin(
  login: string,
  password: string
): Promise<{ token: string; user: CatalogUser }> {
  const res = await fetch(`${CATALOG_API_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login: login.trim(), password }),
  });
  if (!res.ok) {
    throw new CatalogAuthError(await parseErrorMessage(res), res.status);
  }
  const data = (await res.json()) as Record<string, unknown>;
  const token = String(data.token ?? data.access_token ?? "");
  const userObj = (data.user ?? data) as Record<string, unknown>;
  if (!token) throw new Error("Missing auth token in server response");
  return { token, user: normalizeUser(userObj) };
}

type RegisterResult =
  | { needsVerification: true; email: string }
  | { needsVerification: false; token: string; user: CatalogUser };

export async function authRegister(
  username: string,
  email: string,
  password: string
): Promise<RegisterResult> {
  const res = await fetch(`${CATALOG_API_URL}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: username.trim(),
      email: email.trim(),
      password,
    }),
  });
  if (!res.ok) {
    throw new CatalogAuthError(await parseErrorMessage(res), res.status);
  }
  const data = (await res.json()) as Record<string, unknown>;
  if (data.needs_verification === true || data.needsVerification === true) {
    const targetEmail =
      typeof data.email === "string" && data.email.trim() ? data.email.trim() : email.trim();
    return { needsVerification: true, email: targetEmail };
  }
  const token = String(data.token ?? data.access_token ?? "");
  const userObj = (data.user ?? data) as Record<string, unknown>;
  if (!token) throw new Error("Missing auth token in server response");
  return { needsVerification: false, token, user: normalizeUser(userObj) };
}

export async function authVerify(
  email: string,
  code: string
): Promise<{ token: string; user: CatalogUser }> {
  const res = await fetch(`${CATALOG_API_URL}/api/auth/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: email.trim(),
      code: code.trim(),
    }),
  });
  if (!res.ok) {
    throw new CatalogAuthError(await parseErrorMessage(res), res.status);
  }
  const data = (await res.json()) as Record<string, unknown>;
  const token = String(data.token ?? data.access_token ?? "");
  const userObj = (data.user ?? data) as Record<string, unknown>;
  if (!token) throw new Error("Missing auth token in server response");
  return { token, user: normalizeUser(userObj) };
}

export async function discordAuthStart(): Promise<{ url: string; state: string }> {
  const res = await fetch(`${CATALOG_API_URL}/api/auth/discord/start`, {
    method: "POST",
  });
  if (!res.ok) {
    throw new CatalogAuthError(await parseErrorMessage(res), res.status);
  }
  const data = (await res.json()) as Record<string, unknown>;
  const url = typeof data.url === "string" ? data.url.trim() : "";
  const state = typeof data.state === "string" ? data.state.trim() : "";
  if (!url || !state) {
    throw new Error("Invalid Discord OAuth response");
  }
  return { url, state };
}

type DiscordPollResult =
  | { status: "pending" }
  | { status: "done"; token: string; user: CatalogUser }
  | { status: "error"; message: string };

export async function discordAuthPoll(state: string): Promise<DiscordPollResult> {
  const res = await fetch(
    `${CATALOG_API_URL}/api/auth/discord/poll?state=${encodeURIComponent(state)}`,
    { method: "GET" }
  );
  if (!res.ok) {
    if (res.status === 404 || res.status === 410 || res.status === 400) {
      return { status: "error", message: await parseErrorMessage(res) };
    }
    throw new Error(await parseErrorMessage(res));
  }
  const data = (await res.json()) as Record<string, unknown>;
  if (data.status === "done") {
    const token = String(data.token ?? data.access_token ?? "");
    const userObj = (data.user ?? data) as Record<string, unknown>;
    if (!token) {
      return { status: "error", message: "Missing token in Discord auth response" };
    }
    return { status: "done", token, user: normalizeUser(userObj) };
  }
  if (data.status === "error" || data.status === "expired") {
    const msg =
      typeof data.error === "string" && data.error.trim()
        ? data.error.trim()
        : "Discord login failed or expired";
    return { status: "error", message: msg };
  }
  return { status: "pending" };
}

export async function authMe(token: string): Promise<CatalogUser> {
  const res = await fetch(`${CATALOG_API_URL}/api/auth/me`, {
    method: "GET",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    throw new CatalogAuthError("Session expired", 401);
  }
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  const data = (await res.json()) as Record<string, unknown>;
  const userObj = (data.user ?? data) as Record<string, unknown>;
  return normalizeUser(userObj);
}

export async function fetchBuilds(
  q: string,
  sort: CatalogSort,
  forceRefresh = false
): Promise<CatalogBuildSummary[]> {
  const trimmed = q.trim();
  const cacheKey = `${trimmed}|${sort}`;

  if (forceRefresh) {
    invalidateBuildsCache();
  } else {
    const cached = buildsCache.get(cacheKey);
    if (cached && Date.now() - cached.ts < BUILDS_CACHE_TTL_MS) {
      return cached.data.map((item) => ({ ...item }));
    }
  }

  const params = new URLSearchParams();
  if (trimmed) params.set("q", trimmed);
  params.set("sort", sort);

  const res = await fetch(
    `${CATALOG_API_URL}/api/builds?${params.toString()}`,
    forceRefresh ? { cache: "no-store" } : undefined
  );
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  const data = (await res.json()) as unknown;
  const list = Array.isArray(data)
    ? data
    : Array.isArray((data as { builds?: unknown[] })?.builds)
      ? (data as { builds: unknown[] }).builds
      : Array.isArray((data as { items?: unknown[] })?.items)
        ? (data as { items: unknown[] }).items
        : [];
  const normalized = list
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
    .map(normalizeBuildSummary);
  buildsCache.set(cacheKey, { data: normalized, ts: Date.now() });
  return normalized.map((item) => ({ ...item }));
}

export async function fetchBuildById(id: string): Promise<CatalogBuildFull> {
  const res = await fetch(`${CATALOG_API_URL}/api/builds/${encodeURIComponent(id)}`);
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  const data = (await res.json()) as Record<string, unknown>;
  const buildObj = (
    data.build && typeof data.build === "object" ? data.build : data
  ) as Record<string, unknown>;
  const summary = normalizeBuildSummary(buildObj);
  const rawFolderData = buildObj.folder_data ?? buildObj.folderData;
  const folderData =
    typeof rawFolderData === "string"
      ? rawFolderData
      : JSON.stringify(rawFolderData ?? {});
  return { ...summary, folderData };
}

export async function trackBuildDownload(id: string): Promise<void> {
  try {
    await fetch(`${CATALOG_API_URL}/api/builds/${encodeURIComponent(id)}/download`, {
      method: "POST",
    });
  } catch {
    // Non-blocking analytics counter
  }
}

export async function likeBuild(id: string): Promise<number | null> {
  const res = await fetch(`${CATALOG_API_URL}/api/builds/${encodeURIComponent(id)}/like`, {
    method: "POST",
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  let likesCount: number | null = null;
  try {
    const data = (await res.json()) as Record<string, unknown>;
    const likes = data.likes ?? data.likes_count;
    if (typeof likes === "number" && Number.isFinite(likes)) {
      likesCount = Math.max(0, likes);
    }
  } catch {
    likesCount = null;
  }
  if (likesCount !== null) {
    patchCachedBuildLikes(id, likesCount);
  } else {
    invalidateBuildsCache();
  }
  return likesCount;
}

export async function unlikeBuild(id: string): Promise<number | null> {
  const res = await fetch(`${CATALOG_API_URL}/api/builds/${encodeURIComponent(id)}/like`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  let likesCount: number | null = null;
  try {
    const data = (await res.json()) as Record<string, unknown>;
    const likes = data.likes ?? data.likes_count;
    if (typeof likes === "number" && Number.isFinite(likes)) {
      likesCount = Math.max(0, likes);
    }
  } catch {
    likesCount = null;
  }
  if (likesCount !== null) {
    patchCachedBuildLikes(id, likesCount);
  } else {
    invalidateBuildsCache();
  }
  return likesCount;
}

export async function deleteBuild(id: string, token: string): Promise<void> {
  const res = await fetch(`${CATALOG_API_URL}/api/builds/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    throw new CatalogAuthError(await parseErrorMessage(res), 401);
  }
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  invalidateBuildsCache();
}

interface SafeFolderBundleStats {
  folderData: { folder: BindFolder; binds: BindEntry[] };
  keptBinds: number;
  excludedLaunchCount: number;
  strippedSoundSamplesCount: number;
}

/**
 * Builds an `ExportedFolderBundle` safe for public sharing:
 * - Excludes `launch` binds completely (no arbitrary exe/URL launchers)
 * - Clears local `soundSamples` WAV paths on sound binds
 */
export function buildSafeExportBundle(
  folder: BindFolder,
  allBinds: BindEntry[]
): SafeFolderBundleStats {
  const folderBinds = allBinds.filter((b) => (b.folderId ?? "general") === folder.id);
  let excludedLaunchCount = 0;
  let strippedSoundSamplesCount = 0;

  const safeBinds: BindEntry[] = [];
  for (const bind of folderBinds) {
    if (bind.actionType === "launch") {
      excludedLaunchCount += 1;
      continue;
    }
    const sampleCount = bind.soundSamples?.length ?? 0;
    if (sampleCount > 0) {
      strippedSoundSamplesCount += sampleCount;
    }
    safeBinds.push({
      ...bind,
      soundSamples: [],
      launchTarget: null,
    });
  }

  return {
    folderData: {
      folder: { ...folder },
      binds: safeBinds,
    },
    keptBinds: safeBinds.length,
    excludedLaunchCount,
    strippedSoundSamplesCount,
  };
}

interface PublishBuildPayload {
  name: string;
  game: string;
  description: string;
  icon_url: string | null;
  folder_data: { folder: BindFolder; binds: BindEntry[] };
}

export async function publishBuild(
  payload: PublishBuildPayload,
  token: string
): Promise<CatalogBuildSummary> {
  const res = await fetch(`${CATALOG_API_URL}/api/builds`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  if (res.status === 401) {
    throw new CatalogAuthError(await parseErrorMessage(res), 401);
  }
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  const data = (await res.json()) as Record<string, unknown>;
  const buildObj = (
    data.build && typeof data.build === "object" ? data.build : data
  ) as Record<string, unknown>;
  invalidateBuildsCache();
  return normalizeBuildSummary(buildObj);
}
