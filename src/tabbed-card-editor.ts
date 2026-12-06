/* eslint-disable @typescript-eslint/no-explicit-any */
import { LitElement, html, css, nothing, PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { keyed } from "lit/directives/keyed.js";
import {
  fireEvent,
  HomeAssistant,
  LovelaceCardConfig,
  LovelaceCardEditor,
} from "custom-card-helpers";
import {
  Styles,
  TabAttributes,
  TabbedCardConfig,
  TabbedCardOptions,
  TabConfig,
} from "./types";
import { clearEditorSelection, publishEditorSelection } from "./editor-sync";

type Variant = NonNullable<TabbedCardOptions["variant"]>;

const LABELS: Record<string, string> = {
  variant: "Style",
  defaultTabIndex: "Default tab",
  label: "Label",
  icon: "Icon",
  hide: "Hide tab when",
  disable: "Disable tab when",
  stacked: "Stack icon above label",
  minWidth: "Shrink tab to fit content",
  isFadingIndicator: "Fade indicator instead of sliding",
  isMinWidthIndicator: "Shrink indicator to content width",
  styles: "CSS custom properties",
};

const HELPERS: Record<string, string> = {
  defaultTabIndex:
    "Zero-based index of the tab shown when the dashboard loads, or a template that renders one.",
  label: "Text, or a template such as {{ states('sensor.temperature') }}.",
  hide: "true, or a template that renders true, to remove the tab from the bar.",
  disable: "true, or a template that renders true, to show the tab greyed out and unclickable.",
  styles: "Map of CSS custom properties, e.g. `--mdc-theme-primary: red`.",
};

const attributeToggles = (variant: Variant) => [
  { name: "stacked", selector: { boolean: {} } },
  { name: "minWidth", selector: { boolean: {} } },
  // indicator options only exist on the material tab bar
  ...(variant === "tabs"
    ? [
        { name: "isFadingIndicator", selector: { boolean: {} } },
        { name: "isMinWidthIndicator", selector: { boolean: {} } },
      ]
    : []),
];

const stylesSchema = (title: string) => ({
  name: "",
  type: "expandable",
  title,
  schema: [{ name: "styles", selector: { object: {} } }],
});

const globalSchema = (variant: Variant) => [
  {
    name: "options",
    type: "grid",
    schema: [
      {
        name: "variant",
        selector: {
          select: {
            mode: "dropdown",
            options: [
              { value: "tabs", label: "Tabs" },
              { value: "segmented", label: "Segmented" },
            ],
          },
        },
      },
      // text rather than number so it can hold a template
      { name: "defaultTabIndex", selector: { text: {} } },
    ],
  },
  {
    name: "attributes",
    type: "expandable",
    title: "Appearance for all tabs",
    schema: [
      { name: "icon", selector: { icon: {} } },
      { name: "", type: "grid", schema: attributeToggles(variant) },
    ],
  },
  stylesSchema("Tab bar styles"),
];

const tabSchema = (variant: Variant) => [
  {
    name: "attributes",
    type: "grid",
    schema: [
      { name: "label", selector: { text: {} } },
      { name: "icon", selector: { icon: {} } },
    ],
  },
  {
    name: "attributes",
    type: "expandable",
    title: "Tab appearance",
    schema: [{ name: "", type: "grid", schema: attributeToggles(variant) }],
  },
  {
    name: "attributes",
    type: "expandable",
    title: "Visibility",
    schema: [
      { name: "hide", selector: { template: {} } },
      { name: "disable", selector: { template: {} } },
    ],
  },
  stylesSchema("Tab styles"),
];

/** Caches the last result so ha-form gets a stable schema reference between renders. */
function memoize<A extends unknown[], R>(fn: (...args: A) => R) {
  let lastArgs: A | undefined;
  let lastResult: R;
  return (...args: A): R => {
    if (!lastArgs || args.some((arg, i) => arg !== lastArgs![i])) {
      lastArgs = args;
      lastResult = fn(...args);
    }
    return lastResult;
  };
}

/** Drops empty values; returns undefined when nothing is left so the key can be removed. */
function prune<T extends object>(obj: T | undefined | null): T | undefined {
  if (!obj || typeof obj !== "object") {
    return undefined;
  }
  const entries = Object.entries(obj).filter(
    ([, v]) => v !== undefined && v !== null && v !== "",
  );
  return entries.length ? (Object.fromEntries(entries) as T) : undefined;
}

/** Sets `key` on a copy of `obj`, or removes it when `value` is undefined (YAML can't dump undefined). */
function withKey<T extends object, K extends keyof T>(
  obj: T,
  key: K,
  value: T[K] | undefined,
): T {
  const copy = { ...obj };
  if (value === undefined) {
    delete copy[key];
  } else {
    copy[key] = value;
  }
  return copy;
}

/** `hide`/`disable` are edited as template text; show plain booleans as "true"/"false". */
function conditionsToForm(attributes: TabAttributes = {}): TabAttributes {
  const copy = { ...attributes };
  for (const key of ["hide", "disable"] as const) {
    if (typeof copy[key] === "boolean") {
      copy[key] = String(copy[key]);
    }
  }
  return copy;
}

/** Inverse of conditionsToForm: store "true"/"false" as booleans, keep templates as strings. */
function conditionsFromForm(attributes: TabAttributes = {}): TabAttributes {
  const copy = { ...attributes };
  for (const key of ["hide", "disable"] as const) {
    const value = copy[key];
    if (typeof value === "string") {
      const text = value.trim();
      if (text === "true" || text === "false") {
        copy[key] = text === "true";
      } else if (text === "") {
        delete copy[key];
      }
    }
  }
  return copy;
}

const TAB_LABEL_MAX = 18;
const TEMPLATE_PART = /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|\{#[\s\S]*?#\}/g;
const PLACEHOLDER = "{…}";

/**
 * Short label for the editor's tab strip: templates become `{…}` and long labels are cut to
 * TAB_LABEL_MAX characters. Falls back to "Tab N" when the label is empty or only templates.
 */
function editorTabLabel(label: string | undefined, index: number): string {
  const text = (label ?? "").replace(TEMPLATE_PART, PLACEHOLDER).trim();
  if (!text.split(PLACEHOLDER).join("").trim()) {
    return `Tab ${index + 1}`;
  }
  if (text.length <= TAB_LABEL_MAX) {
    return text;
  }
  // don't leave half a placeholder at the cut
  const cut = text.slice(0, TAB_LABEL_MAX - 1).replace(/\{…?$/, "").trimEnd();
  return `${cut}…`;
}

let haComponentsPromise: Promise<void> | undefined;

/**
 * `hui-card-element-editor`, `hui-card-picker` and `ha-form` are lazy-loaded by Home Assistant.
 * Loading the editors of built-in cards that use them registers them for us.
 */
function loadHaComponents(): Promise<void> {
  if (
    customElements.get("hui-card-element-editor") &&
    customElements.get("hui-card-picker") &&
    customElements.get("ha-form")
  ) {
    return Promise.resolve();
  }

  haComponentsPromise ??= (async () => {
    const helpers = await (window as any).loadCardHelpers();
    helpers.createCardElement({ type: "vertical-stack", cards: [] });
    helpers.createCardElement({ type: "entities", entities: [] });
    await Promise.all(
      ["hui-vertical-stack-card", "hui-entities-card"].map(async (tag) => {
        await customElements.whenDefined(tag);
        await (customElements.get(tag) as any)?.getConfigElement?.();
      }),
    );
    await customElements.whenDefined("hui-card-element-editor");
    await customElements.whenDefined("hui-card-picker");
  })();

  const timeout = new Promise<never>((_, reject) =>
    setTimeout(
      () => reject(new Error("Timed out loading Home Assistant editor components.")),
      15000,
    ),
  );

  return Promise.race([haComponentsPromise, timeout]);
}

@customElement("tabbed-card-editor")
export class TabbedCardEditor extends LitElement implements LovelaceCardEditor {
  @property({ attribute: false }) public hass?: HomeAssistant;
  @property({ attribute: false }) public lovelace?: any;

  @state() private _config?: TabbedCardConfig;
  /** Index of the tab being edited. `tabs.length` means the "add tab" card picker. */
  @state() private _selected = 0;
  @state() private _guiMode = true;
  @state() private _guiModeAvailable = true;
  @state() private _ready = false;
  @state() private _loadError?: string;
  /** Bumped whenever the edited card changes identity, so a fresh card editor is created. */
  @state() private _editorKey = 0;

  private _globalSchema = memoize(globalSchema);
  private _tabSchema = memoize(tabSchema);

  public setConfig(config: TabbedCardConfig): void {
    if (!config || !Array.isArray(config.tabs)) {
      // throwing makes Home Assistant fall back to the YAML editor
      throw new Error("`tabs` must be a list.");
    }
    if (config.tabs.some((tab) => !tab || typeof tab.card !== "object")) {
      throw new Error("Every tab needs a `card`.");
    }

    this._config = config;
    this._selected = Math.min(this._selected, config.tabs.length);
  }

  connectedCallback(): void {
    super.connectedCallback();
    if (!this._ready) {
      loadHaComponents()
        .then(() => (this._ready = true))
        .catch((err: Error) => (this._loadError = err.message));
    }
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    clearEditorSelection();
  }

  protected updated(changedProps: PropertyValues): void {
    // keep the preview on the tab being edited (the "+" picker leaves it where it is)
    if (
      (changedProps.has("_config") || changedProps.has("_selected")) &&
      this._config &&
      this._selected < this._config.tabs.length
    ) {
      publishEditorSelection(this._config.tabs, this._selected);
    }
  }

  protected render() {
    if (!this.hass || !this._config) {
      return nothing;
    }
    if (this._loadError) {
      return html`<ha-alert alert-type="error">${this._loadError}</ha-alert>`;
    }
    if (!this._ready) {
      return nothing;
    }

    const tabs = this._config.tabs;
    const variant: Variant = this._config.options?.variant ?? "tabs";

    return html`
      <ha-form
        .hass=${this.hass}
        .data=${this._globalData()}
        .schema=${this._globalSchema(variant)}
        .computeLabel=${this._computeLabel}
        .computeHelper=${this._computeHelper}
        @value-changed=${this._globalChanged}
      ></ha-form>

      <div class="card-config">
        <div class="toolbar">
          ${keyed(
            tabs.length,
            html`
              <mwc-tab-bar
                .activeIndex=${this._selected}
                @MDCTabBar:activated=${(ev: CustomEvent) =>
                  this._selectTab(ev.detail.index)}
              >
                ${tabs.map(
                  (tab, i) => html`
                    <mwc-tab
                      .label=${editorTabLabel(tab.attributes?.label, i)}
                      title=${tab.attributes?.label || nothing}
                    ></mwc-tab>
                  `,
                )}
                <mwc-tab hasImageIcon minWidth title="Add tab">
                  <ha-icon slot="icon" icon="mdi:plus"></ha-icon>
                </mwc-tab>
              </mwc-tab-bar>
            `,
          )}
        </div>

        <div id="editor">
          ${this._selected < tabs.length
            ? this._renderTabEditor(tabs[this._selected], variant)
            : html`
                <hui-card-picker
                  .hass=${this.hass}
                  .lovelace=${this.lovelace}
                  @config-changed=${this._cardPicked}
                ></hui-card-picker>
              `}
        </div>
      </div>
    `;
  }

  private _renderTabEditor(tab: TabConfig, variant: Variant) {
    const index = this._selected;
    const count = this._config!.tabs.length;

    return html`
      <div id="card-options">
        <ha-icon-button
          class="gui-mode-button"
          .label=${this._guiMode ? "Show code editor" : "Show visual editor"}
          .disabled=${!this._guiModeAvailable}
          @click=${this._toggleMode}
        >
          <ha-icon
            icon=${this._guiMode ? "mdi:code-braces" : "mdi:list-box-outline"}
          ></ha-icon>
        </ha-icon-button>
        <ha-icon-button
          .label=${"Move tab left"}
          .disabled=${index === 0}
          @click=${() => this._moveTab(-1)}
        >
          <ha-icon icon="mdi:arrow-left"></ha-icon>
        </ha-icon-button>
        <ha-icon-button
          .label=${"Move tab right"}
          .disabled=${index === count - 1}
          @click=${() => this._moveTab(1)}
        >
          <ha-icon icon="mdi:arrow-right"></ha-icon>
        </ha-icon-button>
        <ha-icon-button .label=${"Duplicate tab"} @click=${this._duplicateTab}>
          <ha-icon icon="mdi:content-duplicate"></ha-icon>
        </ha-icon-button>
        <ha-icon-button .label=${"Delete tab"} @click=${this._deleteTab}>
          <ha-icon icon="mdi:delete"></ha-icon>
        </ha-icon-button>
      </div>

      <ha-form
        .hass=${this.hass}
        .data=${{ attributes: conditionsToForm(tab.attributes), styles: tab.styles }}
        .schema=${this._tabSchema(variant)}
        .computeLabel=${this._computeLabel}
        .computeHelper=${this._computeHelper}
        @value-changed=${this._tabChanged}
      ></ha-form>

      ${keyed(
        this._editorKey,
        html`
          <hui-card-element-editor
            .hass=${this.hass}
            .lovelace=${this.lovelace}
            .value=${tab.card}
            @config-changed=${this._cardChanged}
            @GUImode-changed=${this._guiModeChanged}
          ></hui-card-element-editor>
        `,
      )}
    `;
  }

  private _computeLabel = (schema: { name: string }) =>
    LABELS[schema.name] ?? schema.name;

  private _computeHelper = (schema: { name: string }) =>
    HELPERS[schema.name];

  private _globalData() {
    const config = this._config!;
    return {
      options: {
        variant: "tabs",
        ...config.options,
        defaultTabIndex: String(config.options?.defaultTabIndex ?? 0),
      },
      attributes: config.attributes ?? {},
      styles: config.styles,
    };
  }

  // --- config updates -------------------------------------------------------

  private _commit(config: TabbedCardConfig) {
    this._config = config;
    fireEvent(this, "config-changed", { config });
  }

  private _setTabs(tabs: TabConfig[], selected: number) {
    this._selected = selected;
    this._resetCardEditor();
    this._commit({ ...this._config!, tabs });
  }

  private _globalChanged(ev: CustomEvent) {
    ev.stopPropagation();
    const value = ev.detail.value;

    const options = { ...value.options } as TabbedCardOptions;
    // don't write defaults into the YAML
    if (options.variant === "tabs") delete options.variant;
    // store plain numbers as numbers; anything else (a template) stays a string
    const defaultTabIndex = String(options.defaultTabIndex ?? "").trim();
    if (defaultTabIndex === "" || defaultTabIndex === "0") {
      delete options.defaultTabIndex;
    } else if (/^\d+$/.test(defaultTabIndex)) {
      options.defaultTabIndex = Number(defaultTabIndex);
    }

    let config = this._config!;
    config = withKey(config, "options", prune(options));
    config = withKey(config, "attributes", prune<TabAttributes>(value.attributes));
    config = withKey(config, "styles", prune<Styles>(value.styles));
    this._commit(config);
  }

  private _tabChanged(ev: CustomEvent) {
    ev.stopPropagation();
    const value = ev.detail.value;
    const tabs = [...this._config!.tabs];

    let tab = tabs[this._selected];
    tab = withKey(
      tab,
      "attributes",
      prune<TabAttributes>(conditionsFromForm(value.attributes)),
    );
    tab = withKey(tab, "styles", prune<Styles>(value.styles));
    tabs[this._selected] = tab;

    this._commit({ ...this._config!, tabs });
  }

  private _cardChanged(ev: CustomEvent) {
    ev.stopPropagation();
    const tabs = [...this._config!.tabs];
    tabs[this._selected] = {
      ...tabs[this._selected],
      card: ev.detail.config as LovelaceCardConfig,
    };
    this._guiModeAvailable = ev.detail.guiModeAvailable ?? true;
    this._commit({ ...this._config!, tabs });
  }

  private _cardPicked(ev: CustomEvent) {
    ev.stopPropagation();
    const tabs = this._config!.tabs;
    const tab: TabConfig = {
      attributes: { label: `Tab ${tabs.length + 1}` },
      card: ev.detail.config,
    };
    this._setTabs([...tabs, tab], tabs.length);
  }

  private _moveTab(offset: number) {
    const tabs = [...this._config!.tabs];
    const target = this._selected + offset;
    if (target < 0 || target >= tabs.length) {
      return;
    }
    const [tab] = tabs.splice(this._selected, 1);
    tabs.splice(target, 0, tab);
    this._setTabs(tabs, target);
  }

  private _duplicateTab() {
    const tabs = [...this._config!.tabs];
    tabs.splice(this._selected + 1, 0, structuredClone(tabs[this._selected]));
    this._setTabs(tabs, this._selected + 1);
  }

  private _deleteTab() {
    const tabs = [...this._config!.tabs];
    tabs.splice(this._selected, 1);
    this._setTabs(tabs, Math.max(0, this._selected - 1));
  }

  // --- selection / card editor mode ----------------------------------------

  private _selectTab(index: number) {
    if (index === this._selected) {
      return;
    }
    this._selected = index;
    this._resetCardEditor();
  }

  private _resetCardEditor() {
    this._editorKey++;
    this._guiMode = true;
    this._guiModeAvailable = true;
  }

  private _guiModeChanged(ev: CustomEvent) {
    ev.stopPropagation();
    this._guiMode = ev.detail.guiMode;
    this._guiModeAvailable = ev.detail.guiModeAvailable;
  }

  private _toggleMode() {
    (
      this.renderRoot.querySelector("hui-card-element-editor") as any
    )?.toggleMode();
  }

  static styles = css`
    ha-form {
      display: block;
      margin-bottom: 16px;
    }

    .toolbar {
      display: flex;
      align-items: center;
    }

    mwc-tab-bar {
      flex-grow: 1;
      min-width: 0;
      --mdc-theme-primary: var(--primary-color);
      --mdc-tab-text-label-color-default: var(--secondary-text-color);
      --mdc-tab-color-default: var(--secondary-text-color);
    }

    #card-options {
      display: flex;
      justify-content: flex-end;
      width: 100%;
      margin-bottom: 8px;
    }

    .gui-mode-button {
      margin-right: auto;
      margin-inline-end: auto;
      margin-inline-start: initial;
    }

    #editor {
      border: 1px solid var(--divider-color);
      padding: 12px;
    }

    @media (max-width: 450px) {
      #editor {
        margin: 0 -12px;
      }
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "tabbed-card-editor": TabbedCardEditor;
  }
}
