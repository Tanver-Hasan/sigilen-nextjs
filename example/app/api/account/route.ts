import { sigilen } from "../../../auth";

export const GET = sigilen.withAuth(async ({ account, session }) => {
  const profile = await account.getProfile();
  if (profile.sub !== session.user.sub) return Response.json({ error: "forbidden" }, { status: 403 });
  const showSessions = process.env.SIGILEN_ACCOUNT_SCOPES?.split(/\s+/).includes("account:sessions:read");
  const sessionCount = showSessions ? (await account.listSessions()).length : undefined;
  return Response.json({ username: profile.username, updatedAt: profile.updatedAt, sessionCount });
});
