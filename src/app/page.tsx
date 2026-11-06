import { redirect } from "next/navigation";
import { ControlPanel } from "@/components/ControlPanel";
import { ConfigError, loadAuthConfig } from "@/server/config";
import { isSignedIn } from "@/server/http";
import { getRuntime } from "@/server/runtime";

export const dynamic = "force-dynamic";

export default async function Home() {
  const problem = configProblem();
  if (problem) return <ConfigProblem message={problem} />;
  if (!(await isSignedIn())) redirect("/login");
  return <ControlPanel />;
}

function configProblem(): string | null {
  try {
    loadAuthConfig();
  } catch (err) {
    if (err instanceof ConfigError) return err.message;
    throw err;
  }
  const rt = getRuntime();
  return "configError" in rt ? rt.configError : null;
}

function ConfigProblem({ message }: { message: string }) {
  return (
    <div className="shell">
      <main className="panel" id="main">
        <section className="empty">
          <h1 className="state__headline">This app isn&rsquo;t configured yet</h1>
          <p className="state__detail">{message}</p>
          <p className="state__detail">
            Set the variables listed in <code>.env.example</code>, then restart or redeploy.
          </p>
        </section>
      </main>
    </div>
  );
}
