/** The Ubuntu card in Settings: install, toolkit, files, running jobs and the approval trust. */
import type { UbuntuBridge } from "./tools";

const size = (bytes: number): string => (bytes / 1024 ** 3).toFixed(1) + " GB";

export function mountUbuntuSettings(root: HTMLElement, bridge: UbuntuBridge, available: boolean): void {
  root.textContent = "";
  const heading = document.createElement("span");
  heading.textContent = "Ultron's Ubuntu";
  const about = document.createElement("small");
  about.textContent = "A real Ubuntu Linux built into Ultron where he writes and runs code, makes documents, uses skills and builds his own tools. Commands ask for your approval.";
  const status = document.createElement("p");
  status.className = "native-model-status";
  status.setAttribute("role", "status");
  const actions = document.createElement("div");
  actions.className = "sheet-actions";
  root.append(heading, about, status, actions);
  if (!available) { status.textContent = "Ubuntu runs in the Android app."; return; }

  let busy = false;
  const button = (label: string, className: string, run: () => Promise<string | void>): HTMLButtonElement => {
    const element = document.createElement("button");
    element.type = "button";
    element.className = className;
    element.textContent = label;
    element.addEventListener("click", async () => {
      if (busy) return;
      busy = true;
      actions.querySelectorAll("button").forEach((item) => { item.disabled = item !== stop; });
      let message: string | void = undefined;
      try { message = await run(); } catch (error) { message = error instanceof Error ? error.message : "That did not work."; }
      busy = false;
      await refresh(message || undefined);
    });
    return element;
  };

  // A toolkit install is a job: follow it until it ends.
  const setup = async (profile: "core" | "full"): Promise<string> => {
    let job = await bridge.setup({ profile });
    while (job.status === "running" && job.jobId) {
      status.textContent = "Installing the toolkit… " + (job.output ?? "").trim().split("\n").pop()?.slice(-120);
      await new Promise((resolve) => window.setTimeout(resolve, 2000));
      job = await bridge.job({ jobId: job.jobId, action: "status" });
    }
    return job.status === "succeeded" ? "Toolkit installed." : "Toolkit install " + job.status + ": " + (job.output ?? "").slice(-300);
  };

  // A built-in image already carries the toolkit; a downloaded one still needs it.
  const install = button("Set up Ubuntu", "solid", async () => { await bridge.install(); return (await bridge.getStatus()).toolkitReady ? "Ubuntu is ready." : await setup("core"); });
  const update = button("Update Ubuntu", "solid", async () => { await bridge.install(); return "Ubuntu updated. Your files, tools and skills were kept; add extra packages again if you need them."; });
  const toolkit = button("Set up toolkit", "solid", () => setup("core"));
  const extras = button("Add C/C++ compiler", "ghost", () => setup("full"));
  const add = button("Give him a file", "ghost", async () => { const picked = await bridge.importFromPhone(); return picked.path ? "Added " + picked.path : undefined; });
  const stop = button("Stop jobs", "ghost", async () => { await bridge.stopAll(); return "Stopped."; });
  stop.addEventListener("click", () => { if (busy) void bridge.stopAll(); });
  const untrust = button("End trust", "ghost", async () => { await bridge.revokeTrust(); return "Ultron will ask before each command again."; });
  const remove = button("Reset Ubuntu", "ghost danger", async () => ((await bridge.reset()).approved ? "Ubuntu was reset." : undefined));
  actions.append(install, update, toolkit, extras, add, stop, untrust, remove);

  async function refresh(note?: string): Promise<void> {
    try {
      const state = await bridge.getStatus();
      actions.querySelectorAll("button").forEach((item) => { item.disabled = false; });
      install.hidden = state.installed || !state.engineAvailable || Boolean(state.installing);
      update.hidden = !state.installed || !state.updateAvailable || Boolean(state.installing);
      for (const item of [toolkit, extras, add, stop, untrust, remove]) item.hidden = !state.installed;
      toolkit.hidden ||= state.toolkitReady;
      extras.hidden ||= !state.toolkitReady || state.fullToolkitReady;
      stop.hidden ||= state.runningJobs === 0;
      untrust.hidden ||= state.trustMinutesLeft === 0;
      const summary = !state.engineAvailable ? "This phone's processor is not supported."
        : state.installing ? `Setting up Ubuntu… ${state.installPercent ?? 0}%`
          : !state.installed ? (state.installError ? state.installError + " " : "") + (state.builtIn ? `Built into the app; needs about 1.5 GB to set up. ${size(state.freeBytes)} free.`
            : `Not installed. About 30 MB to download, about 1 GB with the toolkit. ${size(state.freeBytes)} free.`)
            : [`Ubuntu ${state.version} ready`, state.toolkitReady ? "toolkit installed" : "toolkit not installed",
              `${state.coreSkills?.length ?? 0} core skills${state.library ? " + library" : ""}`, `${state.ownSkills?.length ?? 0} own skills`, `${state.tools.length} own tools`, state.runningJobs ? `${state.runningJobs} running` : "",
              state.trustMinutesLeft ? `trusted for ${state.trustMinutesLeft} min` : "", `${size(state.freeBytes)} free`].filter(Boolean).join(" · ");
      status.textContent = note ? note + " " + summary : summary;
    } catch {
      status.textContent = "Ubuntu status could not be read.";
    }
  }

  void bridge.addListener("ubuntuProgress", (event) => {
    if (event.phase === "done") { if (!busy) window.setTimeout(() => void refresh(), 300); return; }
    status.textContent = event.phase === "download" && event.total > 0 ? `Downloading Ubuntu · ${Math.round(event.done / event.total * 100)}%`
      : event.phase === "unpack" ? "Setting up Ubuntu…" + (event.total > 0 ? ` ${Math.min(99, Math.round(event.done / event.total * 100))}%` : "") : event.phase === "configure" ? "Configuring Ubuntu…" : "Checking the official image…";
  }).catch(() => undefined);
  // The card is hidden inside Settings; refresh whenever it becomes visible.
  if ("IntersectionObserver" in window) new IntersectionObserver((entries) => { if (!busy && entries.some((entry) => entry.isIntersecting)) void refresh(); }).observe(root);
  void refresh();
}
