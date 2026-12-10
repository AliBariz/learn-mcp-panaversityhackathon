import type { AuthInfo } from "@modelcontextprotocol/server";

export type Identity = {
  userId: string;
  orgId: string;
  role: "member" | "admin";
};

function stringClaim(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export async function loadIdentity(
  db: D1Database,
  claims: Record<string, unknown>,
): Promise<Identity | null> {
  const userId = stringClaim(claims.sub);
  const orgId = stringClaim(claims.org_id);
  if (!userId || !orgId) {
    return null;
  }

  const row = await db
    .prepare(
      "SELECT role FROM member WHERE userId = ? AND organizationId = ? LIMIT 1",
    )
    .bind(userId, orgId)
    .first<{ role: string }>();

  if (!row) {
    return null;
  }

  const role = row.role
    .split(",")
    .some((part) => part.trim() === "admin")
    ? "admin"
    : "member";

  return { userId, orgId, role };
}

function bearerToken(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1] ?? "";
}

function scopeList(value: unknown): string[] {
  if (typeof value === "string") {
    return value.split(/\s+/).filter(Boolean);
  }
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }
  return [];
}

function audience(value: unknown): URL | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string") {
    return undefined;
  }
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
}

export function authInfoFromRequest(
  request: Request,
  claims: Record<string, unknown>,
  identity: Identity,
): AuthInfo {
  const clientId =
    stringClaim(claims.azp) ?? stringClaim(claims.client_id) ?? "unknown";

  return {
    token: bearerToken(request),
    clientId,
    scopes: scopeList(claims.scope),
    expiresAt: typeof claims.exp === "number" ? claims.exp : undefined,
    resource: audience(claims.aud),
    extra: { ...identity },
  };
}

export function identityFromAuthInfo(
  authInfo: AuthInfo | undefined,
): Identity | null {
  const extra = authInfo?.extra;
  if (!extra) {
    return null;
  }
  const userId = stringClaim(extra.userId);
  const orgId = stringClaim(extra.orgId);
  const role = extra.role;
  if (!userId || !orgId || (role !== "member" && role !== "admin")) {
    return null;
  }
  return { userId, orgId, role };
}
