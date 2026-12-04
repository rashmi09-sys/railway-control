import { redirect } from "next/navigation";
import { Shell } from "@/components/control/Shell";
import { TopBar } from "@/components/control/TopBar";
import { LoginForm } from "@/components/LoginForm";
import { isSignedIn } from "@/server/http";
import styles from "./page.module.css";

export const dynamic = "force-dynamic";

export default async function Login() {
  if (await isSignedIn()) redirect("/");
  return (
    <Shell mock={process.env.RAILWAY_MODE === "mock"} top={<TopBar signedIn={false} />} narrow>
      <section className={styles.card} aria-labelledby="login-title">
        <h1 id="login-title" className={styles.title}>
          Sign in
        </h1>
        <p className={styles.text}>Start and stop one container on Railway. Owner access only.</p>
        <LoginForm />
      </section>
    </Shell>
  );
}
