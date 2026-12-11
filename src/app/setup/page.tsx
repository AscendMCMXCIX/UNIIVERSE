import { PAGE_TITLE } from "@/components/ui/page-header";
import { cn } from "@/lib/cn";
import { redirect } from "next/navigation";
import { getAuthState, isProductionDeployment, missingProductionSetup } from "@/server/auth/session";
import { getAppDb } from "@/server/bootstrap";
import { SetupForm } from "./setup-form";
import { defaultPlatform } from "@/server/riot/configured";
import { BrandFrame } from "@/components/auth/brand-frame";

export const dynamic = "force-dynamic";

/** First-run page: explains missing production configuration, or creates the owner account. */
export default async function SetupPage() {
  const missing = missingProductionSetup();
  if (missing.length > 0) {
    return (
      <BrandFrame eyebrow="FIRST RUN" width="max-w-lg">
        <h1 className={cn("mt-1", PAGE_TITLE)}>One step before the app can open</h1>
        <p className="mt-2 text-sm text-fg-muted">This production deployment is missing required settings. Add them in your hosting provider (on Vercel: Project → Settings → Environment Variables), then redeploy:</p>
        <pre className="mt-3 whitespace-pre-wrap rounded-md border border-border bg-bg-elevated p-3 text-xs">
          {missing.includes("DATABASE_URL") ? "DATABASE_URL=postgresql://…   (Supabase → Connect → Transaction pooler)\n" : ""}
          {missing.includes("UNIIVERSE_AUTH_SECRET") ? "UNIIVERSE_AUTH_SECRET=any-long-random-string\nUNIIVERSE_ACCESS_PASSWORD=setup-key-used-once-to-create-the-owner" : ""}
        </pre>
      </BrandFrame>
    );
  }
  const db = await getAppDb();
  const auth = await getAuthState(db);
  if (auth.mode !== "setup" && auth.mode !== "open") redirect("/login");
  if (auth.session && auth.mode === "open") redirect("/");
  if (isProductionDeployment() && !process.env.UNIIVERSE_ACCESS_PASSWORD) {
    return (
      <BrandFrame eyebrow="FIRST RUN" width="max-w-lg">
        <h1 className={cn("mt-1", PAGE_TITLE)}>Set the setup key first</h1>
        <p className="mt-2 text-sm text-fg-muted">The owner account can only be created with a setup key, so that nobody else can claim this deployment before you do. Add it in your hosting provider (on Vercel: Project → Settings → Environment Variables), redeploy, then return here:</p>
        <pre className="mt-3 whitespace-pre-wrap rounded-md border border-border bg-bg-elevated p-3 text-xs">UNIIVERSE_ACCESS_PASSWORD=a-long-random-string-you-will-type-once</pre>
      </BrandFrame>
    );
  }
  return (
    <BrandFrame eyebrow="FIRST RUN" width="max-w-md">
      <h1 className={cn("mt-1", PAGE_TITLE)}>Create the owner account</h1>
      <p className="mt-2 text-sm text-fg-muted">Your account and your player profile are created together. You will invite teammates from Settings afterwards.</p>
      <SetupForm needsKey={isProductionDeployment()} defaultPlatform={defaultPlatform()} />
    </BrandFrame>
  );
}
