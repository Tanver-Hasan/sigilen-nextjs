import { sigilen } from "../../../auth";

export const GET = sigilen.withAuth(({ session }) =>
  Response.json({ subject: session.user.sub, organization: session.organization?.id ?? null }),
);
