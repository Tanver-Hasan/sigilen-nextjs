import type { ReactNode } from "react";
import "./style.css";

export const metadata = { title: "Session tester | Sigilen for Next.js", icons: { icon: "/sigilen.svg" } };

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header>
          <a className="brand" href="/">
            Sigilen
          </a>
          <span>Next.js SDK</span>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
