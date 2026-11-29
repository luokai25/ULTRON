import { contextIdFor, createAccount, parseAccounts, removeAccount, renameAccount, startUrl, touchAccount, AccountError, type AccountProvider, type BrowserAccount } from "./accounts";
import type { BrowserNative } from "./browser-native";

/**
 * Everything the "Accounts & Browser" screen does, without any screen: keep the account list, open an account's browser, and remove
 * an account together with its sign-in data. The native side is passed in, so this runs (and is tested) without a phone.
 */

export type AccountStore = { read(): unknown; write(accounts: BrowserAccount[]): void };
export type OpenTarget = "signin" | "account" | "flow";

export class BrowserAccountsController {
  private accounts: BrowserAccount[];
  private busy = false;

  constructor(private readonly deps: { native: BrowserNative; store: AccountStore; now?: () => Date; random?: () => Uint8Array }) {
    this.accounts = parseAccounts(deps.store.read());
  }

  list(): readonly BrowserAccount[] { return this.accounts; }

  private save(next: BrowserAccount[]): void { this.accounts = next; this.deps.store.write(next); }
  private now(): Date { return (this.deps.now ?? (() => new Date()))(); }
  private random(): Uint8Array { return (this.deps.random ?? (() => crypto.getRandomValues(new Uint8Array(6))))(); }

  /** Whether this phone can run the browser, and why not if it cannot. A phone without the plugin counts as "not available". */
  async availability(): Promise<{ available: boolean; reason?: string }> {
    try { return await this.deps.native.isAvailable(); }
    catch { return { available: false, reason: "The account browser is only available in the Ultron Android app." }; }
  }

  private async requireBrowser(): Promise<void> {
    const a = await this.availability();
    if (!a.available) throw new AccountError(a.reason ?? "The account browser is not available on this phone.");
  }

  private find(id: string): BrowserAccount {
    const account = this.accounts.find((a) => a.id === id);
    if (!account) throw new AccountError("That account was not found.");
    return account;
  }

  add(label: string, provider: AccountProvider): BrowserAccount {
    const { list, account } = createAccount(this.accounts, label, provider, this.now(), () => this.random());
    this.save(list);
    return account;
  }

  rename(id: string, label: string): void { this.find(id); this.save(renameAccount(this.accounts, id, label)); }

  /** Opens the account's browser and waits until the owner is done with it. Only one browser can be open at a time. */
  async open(id: string, target: OpenTarget): Promise<{ url: string; title: string }> {
    const account = this.find(id);
    contextIdFor(account.id);
    if (this.busy) throw new AccountError("A browser is already open.");
    this.busy = true;
    try {
      await this.requireBrowser();
      const result = await this.deps.native.open({ accountId: account.id, url: startUrl(account, target), label: account.label });
      this.save(touchAccount(this.accounts, account.id, result.url, this.now()));
      return result;
    } finally { this.busy = false; }
  }

  /** The first time, a Google account goes to sign-in; after that to its account page. */
  openDefault(id: string): Promise<{ url: string; title: string }> {
    const account = this.find(id);
    return this.open(id, account.lastOpenedAt ? "account" : "signin");
  }

  /** Deletes the account's sign-in data first. If that fails the account stays listed, so data is never left behind unseen. */
  async wipeAndRemove(id: string): Promise<void> {
    const account = this.find(id);
    await this.requireBrowser();
    await this.deps.native.wipe({ accountId: account.id });
    this.save(removeAccount(this.accounts, account.id));
  }
}
