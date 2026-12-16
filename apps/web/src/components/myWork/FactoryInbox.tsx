import { useEffect, useRef } from "react";
import { useGT } from "gt-react";
import { useNavigate } from "@tanstack/react-router";

import { toastManager } from "~/components/ui/toast";
import { getClientSettings } from "~/hooks/useSettings";
import { myWorkEnvironment, useMyWorkEnvironmentId } from "~/state/myWork";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentSessionId } from "~/state/session";
import { hasDesktopNotifications } from "~/threadNotifications";

export function FactoryInbox() {
  const environmentId = useMyWorkEnvironmentId();
  const session = useEnvironmentSessionId(environmentId);
  const atom =
    environmentId && session ? myWorkEnvironment.factory(environmentId, 0, session) : null;
  const { data, refresh, error } = useEnvironmentQuery(atom);
  const seen = useRef(new Set<string>());
  const navigate = useNavigate();
  const gt = useGT();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Watch only this session's private inbox outside My work.
  useEffect(() => {
    if (!atom) return;
    const timer = window.setInterval(refresh, 45000);
    return () => window.clearInterval(timer);
  }, [atom, refresh]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Notify once per ready report during this client session.
  useEffect(() => {
    if (!atom || !data || error) return;
    for (const row of data.rows) {
      if (
        row.alert !== "ready" ||
        row.stale ||
        row.latestReport === false ||
        seen.current.has(row.id)
      )
        continue;
      seen.current.add(row.id);
      const title = gt`Review ready`;
      const body = row.repo + " #" + row.number + " · " + row.head.slice(0, 8);
      const open = () =>
        void navigate({ to: "/my-work", hash: "review-" + row.id, hashScrollIntoView: false });
      if (
        document.hidden &&
        hasDesktopNotifications(getClientSettings().notificationMode) &&
        typeof Notification !== "undefined" &&
        Notification.permission === "granted"
      ) {
        try {
          const notice = new Notification(title, { body, silent: true, tag: "factory:" + row.id });
          notice.addEventListener("click", () => {
            notice.close();
            window.focus();
            open();
          });
          continue;
        } catch {
          // Browsers may reject desktop presentation even after permission was granted.
        }
      }
      toastManager.add({
        type: "success",
        title,
        description: body,
        actionProps: { children: gt`Review factory`, onClick: open },
      });
    }
  }, [atom, data, error, gt, navigate]);
  return atom && data?.alerts && !error ? (
    <span
      className="pointer-events-none absolute top-1 right-1 size-2 rounded-full bg-primary ring-2 ring-sidebar"
      role="status"
      aria-label={gt`Review ready`}
    />
  ) : null;
}
