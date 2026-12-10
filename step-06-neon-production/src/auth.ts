import { betterAuth } from "better-auth";
import { organization, jwt } from "better-auth/plugins";
import { cimd } from "@better-auth/cimd";
import { mcp } from "@better-auth/mcp";
import { fetchClientMetadataResource } from "./cimd-fetch";

const SCOPES = ["openid", "profile", "email", "offline_access"];

function firstOrganizationId(env: Env, userId: string) {
  return env.DB.prepare(
    "SELECT organizationId FROM member WHERE userId = ? ORDER BY createdAt ASC LIMIT 1",
  )
    .bind(userId)
    .first<{ organizationId: string }>();
}

export function createAuth(env: Env, baseURL: string) {
  const resource = `${baseURL}/mcp`;

  const auth = betterAuth({
    appName: "Stockroom notes",
    baseURL,
    secret: env.BETTER_AUTH_SECRET,
    database: env.DB,
    disabledPaths: ["/token"],
    emailAndPassword: {
      enabled: true,
    },
    trustedOrigins: [
      ...new Set([baseURL, "http://localhost:8787", "http://127.0.0.1:8787"]),
    ],
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            await auth.api.createOrganization({
              body: {
                name: `${user.name || user.email.split("@")[0]}'s company`,
                slug: `personal-${user.id}`,
                userId: user.id,
              },
            });
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const membership = await firstOrganizationId(env, session.userId);
            return {
              data: {
                ...session,
                activeOrganizationId: membership?.organizationId ?? null,
              },
            };
          },
        },
      },
    },
    plugins: [
      organization({
        creatorRole: "admin",
      }),
      jwt({
        disableSettingJwtHeader: true,
      }),
      mcp({
        loginPage: "/sign-in",
        consentPage: "/consent",
        resource,
        scopes: SCOPES,
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        clientRegistrationDefaultScopes: SCOPES,
        postLogin: {
          page: "/select-company",
          shouldRedirect: async () => false,
          consentReferenceId: async ({ user }) => {
            const membership = await firstOrganizationId(env, user.id);
            return membership?.organizationId ?? undefined;
          },
        },
        customAccessTokenClaims: ({ referenceId }) =>
          referenceId ? { org_id: referenceId } : {},
      }),
      cimd({
        fetchClientMetadataResource,
        metadataProfile: "mcp-2026-07-28",
      }),
    ],
  });

  return auth;
}
