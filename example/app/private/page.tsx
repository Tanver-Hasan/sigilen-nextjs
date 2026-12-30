import { sigilen } from "../../auth";

export default async function PrivatePage() {
  const { user, organization } = await sigilen.requireSession("/private");
  return (
    <section>
      <small>Protected page</small>
      <h1>Signed in as {user.name ?? user.sub}</h1>
      <p>The server checked your session before rendering this page.</p>
      <pre>{JSON.stringify({ user, organization }, null, 2)}</pre>
      <a href="/">&larr; Back to session tester</a>
    </section>
  );
}
