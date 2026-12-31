"use client";

import type { ReactNode } from "react";
import { usePermission, useSession } from "./client.js";

type Content = { children?: ReactNode; className?: string };
type Navigation = Content & { returnTo?: string };

function local(path: string) {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\") || /\p{Cc}/u.test(path)) throw new TypeError("Use an app path");
  return path;
}

function destination(path: string, returnTo?: string) {
  return returnTo ? `${path}?returnTo=${encodeURIComponent(local(returnTo))}` : path;
}

export function SignInButton({ children = "Sign in", className, returnTo }: Navigation) {
  return (
    <a className={className} href={destination("/api/auth/login", returnTo)}>
      {children}
    </a>
  );
}

export function SignUpButton({ children = "Create account", className, returnTo }: Navigation) {
  return (
    <a className={className} href={destination("/api/auth/signup", returnTo)}>
      {children}
    </a>
  );
}

export function SignOutButton({ children = "Sign out", className }: Content) {
  return (
    <form method="post" action="/api/auth/logout">
      <button className={className} type="submit">
        {children}
      </button>
    </form>
  );
}

export function SignedIn({ children }: Content) {
  return useSession() ? children : null;
}

export function Can({ permission, children, fallback = null }: Content & { permission: string; fallback?: ReactNode }) {
  return usePermission(permission) ? children : fallback;
}

export function SignedOut({ children }: Content) {
  return useSession() ? null : children;
}

/** Display only. The server must independently authorize every data read and mutation. */
export function Protect({
  children,
  organizationId,
  role,
  allowed = true,
  fallback = null,
}: Content & {
  organizationId?: string;
  role?: string;
  allowed?: boolean;
  fallback?: ReactNode;
}) {
  const session = useSession();
  const org = session?.organization;
  if (
    !session ||
    !allowed ||
    (organizationId !== undefined && org?.id !== organizationId) ||
    (role !== undefined && (!organizationId || !org?.roles.includes(role)))
  )
    return fallback;
  return children;
}

export function UserButton({ children, className, href = "/account" }: Content & { href?: string }) {
  const session = useSession();
  if (!session) return null;
  return (
    <details className={className}>
      <summary>{session.user.name ?? "Account"}</summary>
      <a href={local(href)}>My Account</a>
      {children}
      <SignOutButton />
    </details>
  );
}

type HostedLink = Content & { href: string };
function hosted(href: string) {
  const url = new URL(href);
  if (url.protocol !== "https:" || url.username || url.password) throw new TypeError("Provide the SDK's HTTPS portal URL");
  return url.href;
}

export function UserProfile({ href, children = "My Account", className }: HostedLink) {
  return (
    <a href={hosted(href)} className={className} referrerPolicy="no-referrer">
      {children}
    </a>
  );
}

export function OrganizationProfile({ href, children = "Organization settings", className }: HostedLink) {
  return (
    <a href={hosted(href)} className={className} referrerPolicy="no-referrer">
      {children}
    </a>
  );
}

export function OrganizationSwitcher({
  action,
  organizations,
  children = "Switch organization",
  className,
}: Content & {
  action: string;
  organizations: readonly { id: string; name: string }[];
}) {
  const session = useSession();
  if (!session || !organizations.length) return null;
  return (
    <form method="post" action={local(action)} className={className}>
      <select name="organizationId" aria-label="Organization" defaultValue={session.organization?.id}>
        {organizations.map(({ id, name }) => (
          <option key={id} value={id}>
            {name}
          </option>
        ))}
      </select>
      <button type="submit">{children}</button>
    </form>
  );
}

export function RequireStepUp({ action, satisfied, children, className }: Content & { action: string; satisfied: boolean }) {
  return satisfied ? (
    children
  ) : (
    <form method="post" action={local(action)}>
      <button type="submit" className={className}>
        Verify identity
      </button>
    </form>
  );
}

export function ApprovalStatus({ status }: { status: "pending" | "approved" | "denied" | "expired" }) {
  return <output aria-live="polite">{status}</output>;
}
