import { Link } from "react-router-dom";
import { Hammer, Lock, KeyRound } from "lucide-react";
import type { ModuleDef } from "@shared/modules";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/states";
import { t } from "@/lib/i18n";

export function ComingSoonPage({ module }: { module: ModuleDef }) {
  return (
    <Card>
      <EmptyState icon={<Hammer />} title={t("coming.title", { module: module.label, phase: module.phase })} body={t("coming.body", { phase: module.phase })} />
    </Card>
  );
}

export function NotFoundPage() {
  return (
    <Card>
      <EmptyState
        title={t("notFound.title")}
        action={
          <Button asChild>
            <Link to="/">{t("notFound.back")}</Link>
          </Button>
        }
      />
    </Card>
  );
}

/** Full-page message shown before the app can load (sign-in problems). */
export function GateScreen({ kind, message }: { kind: "access" | "auth" | "error"; message?: string }) {
  const title = kind === "access" ? t("access.title") : kind === "auth" ? t("auth.title") : (message ?? "Something went wrong");
  const body = kind === "access" ? t("access.body") : kind === "auth" ? (message ?? t("auth.body")) : "Reload the page. If it keeps happening, contact the administrator.";
  return (
    <div className="grid min-h-dvh place-items-center p-4">
      <Card className="w-full max-w-md overflow-hidden">
        <div className="h-1.5 bg-[linear-gradient(90deg,#1a1a1a_0_70%,#f2e030_70%)]" aria-hidden />
        <div className="p-6 text-center">
          <img src="/brand/logo-elec-qatar-line.png" alt="Elec Qatar" className="mx-auto mb-4 h-14" />
          <div className="mx-auto mb-2 grid size-10 place-items-center rounded-full bg-canvas text-ink-2">{kind === "access" ? <KeyRound className="size-5" /> : <Lock className="size-5" />}</div>
          <h1 className="text-lg font-semibold">{title}</h1>
          <p className="mt-2 text-muted">{body}</p>
          {kind !== "access" && (
            <Button className="mt-4" onClick={() => window.location.reload()}>
              {t("auth.reload")}
            </Button>
          )}
        </div>
      </Card>
    </div>
  );
}
