"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Session } from "./session.js";

export type { Session } from "./session.js";

const Context = createContext<Session | null | undefined>(undefined);
const Permissions = createContext<readonly string[]>([]);

export function SigilenProvider({
  session,
  children,
  permissions = [],
}: {
  session: Session | null;
  children: ReactNode;
  permissions?: readonly string[];
}) {
  return (
    <Context.Provider value={session}>
      <Permissions.Provider value={permissions}>{children}</Permissions.Provider>
    </Context.Provider>
  );
}

/** Display only: permissions are the server's last decisions, not an authorization check. */
export function usePermission(action: string) {
  const session = useSession();
  const permissions = useContext(Permissions);
  return !!session && !!action.trim() && permissions.includes(action);
}

export function useSession(): Session | null {
  const session = useContext(Context);
  if (session === undefined) throw new Error("Wrap this component in <SigilenProvider>.");
  return session;
}

export function useAuth() {
  const session = useSession();
  return { isAuthenticated: session !== null, user: session?.user ?? null, organization: session?.organization ?? null };
}

export function useOrganization() {
  return useSession()?.organization ?? null;
}
