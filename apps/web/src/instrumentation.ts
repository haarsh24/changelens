/** Runs once when the server starts, before it answers anything. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const [{ installEgressGuard }, { trackEgress }] = await Promise.all([import("@changelens/shared"), import("@changelens/db")]);
  // From here on, the only hosts this process can reach are GitHub (and AI, if switched on).
  installEgressGuard(trackEgress);
}
