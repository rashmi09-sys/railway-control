import { isSignedIn, json } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  if (!(await isSignedIn())) return json(401, { error: { kind: "unauthorized", message: "Sign in required.", hint: "" } });

  const rt = getRuntime();
  if ("configError" in rt) return json(503, { error: { kind: "config", message: rt.configError, hint: "Fix the environment variables and redeploy." } });

  // ?fresh=1 is the manual Refresh button. Still shares reads with other
  // callers within 1s and still respects rate limits.
  const fresh = new URL(req.url).searchParams.get("fresh") === "1";
  return json(200, await rt.controller.getState(fresh ? 1_000 : undefined));
}
