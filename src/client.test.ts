import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vite-plus/test";
import { SigilenProvider, useAuth, useOrganization, useSession, type Session } from "./client.js";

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
