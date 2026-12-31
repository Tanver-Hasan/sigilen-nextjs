import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";
import { SigilenProvider, useAuth, useOrganization, useSession, type Session } from "./client.js";
import { Can, OrganizationSwitcher, Protect, SignedIn, SignedOut, SignInButton, SignOutButton } from "./components.js";
import { sessionSnapshot } from "./testing.js";

it("never lets an anonymous display inherit permissions", () => {
  const children = createElement(Can, { permission: "orders:read" }, "Orders");
  const render = (session: Session | null) =>
    renderToStaticMarkup(createElement(SigilenProvider, { session, permissions: ["orders:read"], children }));
  expect(render(sessionSnapshot("user"))).toBe("Orders");
  expect(render(null)).toBe("");
});

it("renders native navigation, POST forms and display-only access conditions", () => {
  const children = [
    createElement(SignedOut, { key: "out" }, createElement(SignInButton, { returnTo: "/settings" })),
    createElement(SignedIn, { key: "in" }, createElement(SignOutButton)),
    createElement(Protect, { key: "policy", organizationId: "org_a", role: "admin" }, "Admin tools"),
    createElement(OrganizationSwitcher, { key: "org", action: "/switch", organizations: [{ id: "org_a", name: "Northwind" }] }),
  ];
  const render = (session: Session | null) => renderToStaticMarkup(createElement(SigilenProvider, { session, children }));
  expect(render(null)).toContain('href="/api/auth/login?returnTo=%2Fsettings"');
  expect(render(null)).not.toContain("Northwind");
  const session = {
    user: { name: null, email: null, sub: "u" },
    organization: { id: "org_a", name: null, roles: ["admin"] },
    expiresAt: 1000,
  };
  expect(render(session)).toContain("Admin tools");
  expect(render(session)).toContain('action="/api/auth/logout"');
  expect(render(session)).toContain('name="organizationId"');
  expect(render({ ...session, organization: { ...session.organization, id: "org_b" } })).not.toContain("Admin tools");
});

function Status() {
  const { user, isAuthenticated } = useAuth();
  const organization = useOrganization();
  const session = useSession();
  return isAuthenticated ? `${user?.name}/${organization?.id}/${session?.expiresAt}` : "signed out";
}

it("renders each server snapshot independently, without a browser fetch", () => {
  function render(session: Session | null) {
    return renderToStaticMarkup(createElement(SigilenProvider, { session, children: createElement(Status) }));
  }
  expect(
    render({
      user: { name: "Alex", email: null, sub: "demo" },
      organization: { id: "north", name: null, roles: [] },
      expiresAt: 123,
    }),
  ).toBe("Alex/north/123");
  expect(render(null)).toBe("signed out");
  expect(() => renderToStaticMarkup(createElement(Status))).toThrow("SigilenProvider");
});
