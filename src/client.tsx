"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { Session } from "./session.js";

export type { Session } from "./session.js";

const Context = createContext<Session | null | undefined>(undefined);

export function SigilenProvider({ session, children }: { session: Session | null; children: ReactNode }) {
  return <Context.Provider value={session}>{children}</Context.Provider>;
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
