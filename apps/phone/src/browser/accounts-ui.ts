import type { BrowserAccountsController } from "./controller";
import type { BrowserAccount } from "./accounts";

/**
 * The "Accounts & Browser" block in the Plugins screen. A thin layer over the controller: it draws the list and forwards taps.
 * Everything the owner typed (account names) is put on screen as plain text, never as HTML.
 */

const NOTE = "Sign in to your accounts in a real browser. Each account is kept completely separate on this phone, and Ultron never sees your passwords.";

type FormMode = { kind: "add"; provider: "google" | "other" } | { kind: "rename"; id: string; label: string } | null;

export function mountBrowserAccounts(root: HTMLElement, controller: BrowserAccountsController): Promise<void> {
  const doc = root.ownerDocument;
  let form: FormMode = null;
  let confirming: string | null = null;
  let status = "";
  let available: { available: boolean; reason?: string } = { available: true };

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const button = (label: string, onClick: () => void | Promise<void>, opts: { primary?: boolean; disabled?: boolean } = {}): HTMLButtonElement => {
    const b = el("button", opts.primary ? "ba-primary" : undefined, label);
    b.type = "button";
    b.disabled = Boolean(opts.disabled);
    b.addEventListener("click", () => { void guard(onClick); });
    return b;
  };
  /**
   * Runs a tap and shows any failure on screen instead of leaving a silent button. Taps that only change what is shown (open a form,
   * ask for confirmation) re-draw straight away; taps that talk to the phone re-draw when they finish.
   */
  const fail = (error: unknown): void => { status = error instanceof Error && error.message ? error.message : "Something went wrong."; };
  const guard = (action: () => void | Promise<void>): void | Promise<void> => {
    try {
      const out = action();
      if (out && typeof (out as Promise<void>).then === "function") return (out as Promise<void>).then(() => { status = ""; }, fail).then(render);
      status = "";
    } catch (error) { fail(error); }
    render();
  };

  const lastOpened = (a: BrowserAccount): string => {
    if (!a.lastOpenedAt) return "Not opened yet";
    const d = new Date(a.lastOpenedAt);
    return Number.isNaN(d.getTime()) ? "Opened before" : `Last opened ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
  };

  const renderForm = (): HTMLElement => {
    const f = el("form", "ba-form"); const mode = form as NonNullable<FormMode>;
    const input = el("input"); input.type = "text"; input.maxLength = 40; input.autocomplete = "off";
    input.placeholder = mode.kind === "add" ? "Name, for example “Kai personal”" : "New name"; input.setAttribute("aria-label", "Account name");
    input.value = mode.kind === "rename" ? mode.label : "";
    const ok = el("button", "ba-primary", mode.kind === "add" ? "Add" : "Save"); ok.type = "submit";
    const cancel = button("Cancel", () => { form = null; });
    f.append(input, ok, cancel);
    f.addEventListener("submit", (event) => {
      event.preventDefault();
      void guard(() => { if (mode.kind === "add") controller.add(input.value, mode.provider); else controller.rename(mode.id, input.value); form = null; });
    });
    return f;
  };

  const renderRow = (a: BrowserAccount): HTMLElement => {
    const li = el("li");
    const head = el("div", "ba-head");
    head.append(el("strong", undefined, a.label), el("span", "ba-chip", a.provider === "google" ? "Google" : "Other"));
    li.append(head, el("small", "ba-meta", lastOpened(a)));
    if (confirming === a.id) {
      const row = el("div", "ba-actions");
      row.append(el("span", "ba-confirm", `Remove “${a.label}” and delete its sign-in data from this phone?`),
        button("Yes, remove", async () => { confirming = null; await controller.wipeAndRemove(a.id); }, { primary: true }),
        button("Cancel", () => { confirming = null; }));
      li.append(row);
      return li;
    }
    const actions = el("div", "ba-actions"); const off = !available.available;
    actions.append(button(a.lastOpenedAt ? "Open" : "Sign in", async () => { await controller.openDefault(a.id); }, { primary: true, disabled: off }));
    if (a.provider === "google") actions.append(button("Flow", async () => { await controller.open(a.id, "flow"); }, { disabled: off }));
    actions.append(button("Rename", () => { form = { kind: "rename", id: a.id, label: a.label }; }), button("Remove", () => { confirming = a.id; }));
    li.append(actions);
    return li;
  };

  function render(): void {
    root.replaceChildren();
    const box = el("section", "browser-accounts");
    box.append(el("h3", undefined, "Accounts & Browser"), el("p", "ba-note", NOTE));
    if (!available.available) box.append(el("p", "ba-warn", available.reason ?? "The account browser is not available on this phone."));
    const add = el("div", "ba-add");
    const off = !available.available;
    add.append(button("Add Google account", () => { form = { kind: "add", provider: "google" }; }, { primary: true, disabled: off }), button("Add other account", () => { form = { kind: "add", provider: "other" }; }, { disabled: off }));
    box.append(add);
    if (form) box.append(renderForm());
    const s = el("p", "ba-status", status); s.setAttribute("role", "status"); s.setAttribute("aria-live", "polite");
    box.append(s);
    const list = el("ul", "ba-list");
    const accounts = controller.list();
    if (!accounts.length) list.append(el("li", "ba-empty", "No accounts yet. Add one, then sign in to it here."));
    for (const a of accounts) list.append(renderRow(a));
    box.append(list);
    root.append(box);
  }

  render();
  return controller.availability().then((a) => { available = a; render(); });
}
