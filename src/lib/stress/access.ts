/**
 * A stress run can make hundreds of calls on the server's keys, so the API is
 * off on a hosted deployment unless STRESS_TEST_API=on. Locally it is on.
 */
export function stressApiEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  const setting = env.STRESS_TEST_API?.trim().toLowerCase();
  if (setting === "on") return true;
  if (setting === "off") return false;
  return !env.VERCEL;
}
