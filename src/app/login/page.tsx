import { redirect } from "next/navigation";
import { LoginForm } from "@/components/LoginForm";
import { isSignedIn } from "@/server/http";

export const dynamic = "force-dynamic";

export default async function Login() {
  if (await isSignedIn()) redirect("/");
  return (
    <div className="shell shell--narrow">
      <main className="panel" id="main">
        <div className="brand brand--large">
          <span className="brand__mark" aria-hidden="true" />
          <span className="brand__name">Railway Control</span>
        </div>
        <p className="state__detail">Starts and stops one container on Railway. Owner access only.</p>
        <LoginForm />
      </main>
      <footer className="footer">Independent take-home. Not an official Railway product.</footer>
    </div>
  );
}
