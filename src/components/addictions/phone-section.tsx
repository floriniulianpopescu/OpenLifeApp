import { useEffect, useState } from "react";
import { CheckCircle2, Clock, Plus, Search, Smartphone, Trash2, TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { WhysEditor } from "@/components/addictions/habit-detail-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n";
import { errorText } from "@/i18n/errors";
import { useWhys } from "@/lib/api/addictions";
import {
  formatScreenTime,
  phoneApi,
  useInstalledApps,
  useManagedApps,
  usePhoneMutation,
  usePhoneStatus,
  useUsageToday,
  type InstalledApp,
} from "@/lib/api/phone";

const PAUSES = ["5", "10", "15", "30", "60"];

/** Phone addiction: permissions, today's screen time, pause-screen apps and phone WHYs. */
export function PhoneSection() {
  const { i18n } = useTranslation();
  const status = usePhoneStatus();
  const managed = useManagedApps();
  const whys = useWhys(null);
  const usage = useUsageToday(!!status.data?.usageAccess);
  const [picking, setPicking] = useState(false);

  const save = usePhoneMutation(({ app, seconds }: { app: InstalledApp; seconds: number }) =>
    phoneApi.saveApp(app.packageName, app.label, seconds),
  );
  const remove = usePhoneMutation(phoneApi.deleteApp);
  const onError = (e: unknown) => toast.error(errorText(e));

  // Keep the Android service's rules in step with the database (and the UI language).
  useEffect(() => {
    if (status.data?.supported && managed.data && whys.data) phoneApi.sync().catch(onError);
  }, [status.data?.supported, managed.data, whys.data, i18n.language]); // re-sync on any change

  if (!status.data) return null;
  if (!status.data.supported) {
    return (
      <Card size="sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Smartphone className="size-4" /> {t("addictions.phone")}
          </CardTitle>
          <CardDescription>{t("phone.androidOnly")}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const top = usage.data?.apps.slice(0, 8) ?? [];
  const max = top[0]?.foregroundMs ?? 1;

  return (
    <>
      <Card size="sm">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Smartphone className="size-4" /> {t("phone.permissions")}
          </CardTitle>
          <CardDescription>{t("phone.permissionsDesc")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          <PermissionRow
            ok={status.data.usageAccess}
            label={t("phone.usageAccess")}
            hint={t("phone.usageAccessHint")}
            onAllow={() => phoneApi.openUsageSettings().catch(onError)}
          />
          <PermissionRow
            ok={status.data.accessibility}
            label={t("phone.pauseService")}
            hint={status.data.accessibilityStuck ? t("phone.pauseServiceStuck") : t("phone.pauseServiceHint")}
            warn={status.data.accessibilityStuck}
            onAllow={() => phoneApi.openAccessibilitySettings().catch(onError)}
          />
          <PermissionRow
            ok={status.data.backgroundAllowed}
            label={t("phone.background")}
            hint={t("phone.backgroundHint")}
            onAllow={() => phoneApi.requestBackground().catch(onError)}
          />
          <p className="text-xs text-muted-foreground">
            {status.data.selfRepair ? t("phone.selfRepairOn") : t("phone.selfRepairOff")}
          </p>
          {status.data.xiaomi && (
            <div className="flex flex-col gap-2 rounded-lg bg-muted/50 p-3">
              <p className="text-xs text-muted-foreground">{t("phone.xiaomiHint")}</p>
              <p className="text-xs text-muted-foreground">{t("phone.lockInRecents")}</p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" className="flex-1" onClick={() => phoneApi.openAutostartSettings().catch(onError)}>
                  {t("phone.autostart")}
                </Button>
                <Button variant="outline" size="sm" className="flex-1" onClick={() => phoneApi.openBatterySettings().catch(onError)}>
                  {t("phone.batterySaver")}
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {status.data.usageAccess && usage.data && (
        <Card size="sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Clock className="size-4" /> {t("phone.today")}
            </CardTitle>
            <CardDescription>
              {t("phone.todaySummary", { time: formatScreenTime(usage.data.totalMs), count: usage.data.unlocks })}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ul className="flex flex-col gap-2">
              {top.map((a) => (
                <li key={a.packageName} className="flex flex-col gap-1">
                  <span className="flex justify-between text-sm">
                    <span className="truncate">{a.label}</span>
                    <span className="shrink-0 tabular-nums text-muted-foreground">{formatScreenTime(a.foregroundMs)}</span>
                  </span>
                  <span className="h-1.5 rounded-full bg-primary/70" style={{ width: `${Math.max(4, (a.foregroundMs / max) * 100)}%` }} />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card size="sm">
        <CardHeader>
          <CardTitle>{t("phone.pauseApps")}</CardTitle>
          <CardDescription>{t("phone.pauseAppsDesc")}</CardDescription>
          <CardAction>
            <Button variant="outline" size="sm" onClick={() => setPicking(true)}>
              <Plus /> {t("phone.addApp")}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {(!status.data.accessibility || !status.data.backgroundAllowed) && (managed.data?.length ?? 0) > 0 && (
            <p className="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-400">
              <TriangleAlert className="size-3.5" /> {t("phone.serviceOff")}
            </p>
          )}
          {(managed.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("phone.noPauseApps")}</p>
          ) : (
            <ul className="divide-y">
              {managed.data!.map((m) => (
                <li key={m.id} className="flex min-h-12 items-center gap-2">
                  <span className="flex-1 truncate text-sm">{m.label}</span>
                  <Select
                    items={PAUSES.map((p) => ({ value: p, label: t("phone.seconds", { count: Number(p) }) }))}
                    value={String(m.pauseSeconds ?? 10)}
                    onValueChange={(v) =>
                      v && save.mutate({ app: { packageName: m.packageName, label: m.label }, seconds: Number(v) }, { onError })
                    }
                  >
                    <SelectTrigger className="w-28" aria-label={t("phone.pauseLength")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PAUSES.map((p) => (
                        <SelectItem key={p} value={p}>
                          {t("phone.seconds", { count: Number(p) })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("common.deleteNamedShort", { name: m.label })}
                    onClick={() => remove.mutate(m.id, { onError })}
                  >
                    <Trash2 />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card size="sm">
        <CardHeader>
          <CardTitle>{t("phone.whysTitle")}</CardTitle>
          <CardDescription>{t("phone.whysDesc")}</CardDescription>
        </CardHeader>
        <CardContent>
          <WhysEditor habitId={null} />
        </CardContent>
      </Card>

      <AppPicker
        open={picking}
        onOpenChange={setPicking}
        exclude={new Set(managed.data?.map((m) => m.packageName))}
        onPick={(app) => save.mutate({ app, seconds: 10 }, { onError })}
      />
    </>
  );
}

function PermissionRow({
  ok,
  label,
  hint,
  warn,
  onAllow,
}: {
  ok: boolean;
  label: string;
  hint: string;
  warn?: boolean;
  onAllow: () => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm">{label}</span>
        <span className={warn ? "text-xs text-amber-600 dark:text-amber-400" : "text-xs text-muted-foreground"}>{hint}</span>
      </span>
      {ok ? (
        <Badge variant="secondary">
          <CheckCircle2 /> {t("phone.allowed")}
        </Badge>
      ) : (
        <Button size="sm" onClick={onAllow}>
          {t("phone.allow")}
        </Button>
      )}
    </div>
  );
}

function AppPicker({
  open,
  onOpenChange,
  exclude,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  exclude: Set<string>;
  onPick: (app: InstalledApp) => void;
}) {
  const apps = useInstalledApps(open);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const list = (apps.data ?? []).filter((a) => !exclude.has(a.packageName) && (!q || a.label.toLowerCase().includes(q)));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("phone.addApp")}</DialogTitle>
          <DialogDescription>{t("phone.pickerDesc")}</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-8" placeholder={t("common.search")} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
        </div>
        <ul className="flex flex-col divide-y">
          {list.map((a) => (
            <li key={a.packageName}>
              <button
                type="button"
                className="flex min-h-11 w-full flex-col items-start justify-center py-1.5 text-left"
                onClick={() => {
                  onPick(a);
                  onOpenChange(false);
                }}
              >
                <span className="text-sm">{a.label}</span>
                <span className="text-xs text-muted-foreground">{a.packageName}</span>
              </button>
            </li>
          ))}
        </ul>
        {apps.isLoading && <p className="text-sm text-muted-foreground">{t("common.loading")}</p>}
      </DialogContent>
    </Dialog>
  );
}
