import type { ActivityLog } from "./timeline";

/**
 * Turns the short status messages the tool code already emits ("Finding the right tool", "Running send email") into steps in the
 * activity box, so every existing tool run becomes visible without changing that code.
 */
export function activityStatusFeed(log: ActivityLog): { say(label: string): void; end(problem?: string): void } {
  let current: { id: string; label: string } | null = null;

  const close = (problem?: string): void => {
    if (!current) return;
    log.finish(current.id, problem ? { status: "error", detail: problem } : {});
    current = null;
  };

  return {
    say(label: string): void {
      const text = label.trim();
      if (!text || current?.label === text) return;
      close();
      const waiting = /^waiting for your approval/i.test(text);
      current = { id: log.start("tool", text, waiting ? { status: "waiting" } : {}), label: text };
    },
    end(problem?: string): void { close(problem); },
  };
}
