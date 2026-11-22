/**
 * Canonical identity for an author email: lowercased, and GitHub noreply addresses
 * (`12345+login@users.noreply.github.com`, `login@users.noreply.github.com`) reduced to the login.
 */
export function normaliseEmail(email: string): string {
  const lower = email.trim().toLowerCase();
  const noreply = /^(?:\d+\+)?([^@+]+)@users\.noreply\.github\.com$/.exec(lower);
  return noreply ? `${noreply[1]}@users.noreply.github.com` : lower;
}
