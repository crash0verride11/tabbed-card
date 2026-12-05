import { HomeAssistant } from "custom-card-helpers";

type Connection = HomeAssistant["connection"];
type Unsubscribe = () => Promise<void> | void;

/** Matches HA's own check: anything containing `{{`, `{%` or `{#` is rendered as a template. */
export function isTemplate(value: unknown): value is string {
  return typeof value === "string" && /\{[{%#]/.test(value);
}

/** Truthiness for `hide`/`disable`: HA returns native types, so accept booleans, numbers and their string forms. */
export function isTruthy(value: unknown): boolean {
  if (typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return value !== 0;
  }
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (["true", "on", "yes"].includes(text)) {
      return true;
    }
    const number = Number(text);
    return text !== "" && !Number.isNaN(number) && number !== 0;
  }
  return false;
}

/** Renders a resolved value as display text (labels, icons). */
export function toText(value: unknown): string {
  if (value === undefined || value === null) {
    return "";
  }
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export interface TemplateResult {
  value?: unknown;
  error?: string;
}

type RenderTemplateEvent =
  | { result: unknown; listeners: unknown }
  | { error: string; level: "ERROR" | "WARNING" };

interface Entry {
  unsubscribe: Promise<Unsubscribe | undefined>;
  result?: TemplateResult;
}

/**
 * Keeps one live `render_template` subscription per distinct template string.
 *
 * HA pushes a new result whenever an entity the template reads changes, so values stay current.
 * `sync` opens subscriptions for new templates and closes ones no longer in use, leaving unchanged
 * ones alone, so editing the config doesn't churn subscriptions.
 */
export class TemplateSubscriptions {
  private _entries = new Map<string, Entry>();

  constructor(private _onChange: () => void) {}

  public sync(
    connection: Connection,
    templates: Iterable<string>,
    variables: Record<string, unknown>,
  ): void {
    const wanted = new Set(templates);
    for (const [template, entry] of this._entries) {
      if (!wanted.has(template)) {
        this._entries.delete(template);
        this._close(entry);
      }
    }
    for (const template of wanted) {
      if (!this._entries.has(template)) {
        this._open(connection, template, variables);
      }
    }
  }

  /** The latest result, or undefined while the first one is pending. */
  public get(template: string): TemplateResult | undefined {
    return this._entries.get(template)?.result;
  }

  public get pending(): boolean {
    for (const entry of this._entries.values()) {
      if (!entry.result) {
        return true;
      }
    }
    return false;
  }

  public clear(): void {
    for (const entry of this._entries.values()) {
      this._close(entry);
    }
    this._entries.clear();
  }

  private _open(
    connection: Connection,
    template: string,
    variables: Record<string, unknown>,
  ) {
    const entry = {} as Entry;
    const current = () => this._entries.get(template) === entry;
    const setResult = (result: TemplateResult) => {
      if (current()) {
        entry.result = result;
        this._onChange();
      }
    };

    entry.unsubscribe = connection
      .subscribeMessage<RenderTemplateEvent>(
        (msg) => {
          if ("error" in msg) {
            console.warn(`tabbed-card: template ${msg.level.toLowerCase()}: ${msg.error}`, template);
            if (msg.level === "ERROR") {
              setResult({ error: msg.error });
            }
            return;
          }
          setResult({ value: msg.result });
        },
        {
          type: "render_template",
          template,
          variables,
          strict: true,
          report_errors: true,
        },
      )
      .catch((err: { message?: string }) => {
        // syntax errors reject the subscription itself
        const error = err?.message ?? String(err);
        console.warn(`tabbed-card: template error: ${error}`, template);
        setResult({ error });
        return undefined;
      });

    this._entries.set(template, entry);
  }

  private _close(entry: Entry) {
    entry.unsubscribe
      .then((unsubscribe) => unsubscribe?.())
      // the connection may already be gone; nothing left to clean up then
      .catch(() => undefined);
  }
}
