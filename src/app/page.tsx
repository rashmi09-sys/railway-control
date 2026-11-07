import { redirect } from "next/navigation";
import { ControlPanel } from "@/components/ControlPanel";
import { Shell } from "@/components/control/Shell";
import { TopBar } from "@/components/control/TopBar";
import { Callout } from "@/components/ui/Callout";
import { ConfigError, loadAuthConfig } from "@/server/config";
import { isSignedIn } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const dynamic = "force-dynamic";

export default async function Home() {
  if (configProblem()) return <ConfigProblem />;
  if (!(await isSignedIn())) redirect("/login");
  // Known on the server before any state loads, so even the loading screen says "simulated".
  return <ControlPanel simulated={process.env.RAILWAY_MODE === "mock"} />;
}

/**
 * The specific problem goes to the server log (the owner reads it in Railway),
 * not to the page: anyone can load this page before signing in.
 */
function configProblem(): boolean {
  try {
    loadAuthConfig();
  } catch (err) {
    if (err instanceof ConfigError) {
      logOnce(err.message);
      return true;
    }
    throw err;
  }
  return "configError" in getRuntime(); // runtime.ts already logged the detail
}

const logged = globalThis as { __rcConfigLogged?: Set<string> };
function logOnce(message: string) {
  logged.__rcConfigLogged ??= new Set();
  if (logged.__rcConfigLogged.has(message)) return;
  logged.__rcConfigLogged.add(message);
  console.error(`[railway-control] configuration error: ${message}`);
}

function ConfigProblem() {
  return (
    <Shell top={<TopBar signedIn={false} />} narrow>
      <Callout tone="err" title="This app isn't configured yet">
        <p>A required setting is missing or invalid. The server log names it; it never appears on this page, because anyone can load it.</p>
        <p>
          Compare the service&rsquo;s variables with <code>.env.example</code>, then redeploy.
        </p>
      </Callout>
    </Shell>
  );
}
