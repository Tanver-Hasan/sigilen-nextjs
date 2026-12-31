# Security policy for @sigilen/nextjs

## Report privately

Use **Report a vulnerability** on the [repository Security page](https://github.com/Tanver-Hasan/sigilen-nextjs/security). If the button is unavailable, ask for a private reporting channel in a public issue **without describing the problem**. Do not post sensitive details in public issues, pull requests or discussions.

Include the SDK version and commit, Next.js and Node.js versions, whether the issue affects the SDK or the sample, and the expected and observed behavior. Indicate whether you use cookie-only or shared sessions and whether a proxy is involved. Use a minimal example with fictional data.

Do not attach credentials, session keys, cookies, authentication headers, callback URLs, tokens, user records, database dumps or unredacted logs and browser traces. Do not test against other people's accounts or infrastructure.

This project is in alpha. Identify the exact revision in your report; two source builds can have the same version. A passing test suite does not certify a deployment.

## If credentials may have been exposed

Contact your deployment operator immediately. Use your incident process to revoke affected grants and sessions, rotate exposed credentials and check that all replicas use the new configuration. Retire a compromised session key immediately rather than keeping it in a normal rotation window. A new sign-in may be required. Do not rely on deleting a browser cookie to revoke an issuer grant.

## Maintainer handling

Keep reports and remediation work private until coordinated disclosure. Confirm the affected revisions, distinguish SDK behavior from application configuration, and add a regression test with synthetic data. Verify the fix against the supported runtime matrix and review the packed artifact. Communicate affected versions, mitigations and upgrade instructions without publishing private report data.
