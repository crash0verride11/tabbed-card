import { LitElement, html, css, PropertyValueMap, nothing } from "lit";
import { customElement, state, property } from "lit/decorators.js";
import { styleMap } from "lit/directives/style-map.js";
import { ifDefined } from "lit/directives/if-defined.js";
import { classMap } from "lit/directives/class-map.js";
import { keyed } from "lit/directives/keyed.js";
import {
  HomeAssistant,
  LovelaceCard,
  LovelaceCardConfig,
  LovelaceCardEditor,
} from "custom-card-helpers";
import { Styles, TabAttributes, TabbedCardConfig } from "./types";
import { EDITOR_SELECT_EVENT, editorSelectionFor } from "./editor-sync";
import {
  isTemplate,
  isTruthy,
  TemplateSubscriptions,
  toText,
} from "./templates";
import "./registry-patch.ts";
import "./tabbed-card-editor";
import "@material/mwc-tab-bar";
import "@material/mwc-tab";

interface mwcTabBarEvent extends Event {
  detail: {
    index: number;
  };
}

interface RenderedTab {
  styles?: Styles;
  attributes?: TabAttributes;
  card: LovelaceCard;
}

/** A tab with its templated attributes resolved, as rendered in the tab bar. */
interface TabView {
  /** Position in `config.tabs`; selection always uses this, never the position among shown tabs. */
  index: number;
  tab: RenderedTab;
  label: string;
  icon: string;
  hidden: boolean;
  disabled: boolean;
}

const TEMPLATE_ATTRIBUTES = ["label", "icon", "hide", "disable"] as const;

/** How long to hold the first render for initial template results before rendering anyway. */
const TEMPLATE_WAIT_MS = 2000;

function collectTemplates(config: TabbedCardConfig, extra?: string): Set<string> {
  const templates = new Set<string>();
  const add = (attributes?: TabAttributes) =>
    TEMPLATE_ATTRIBUTES.forEach((key) => {
      const value = attributes?.[key];
      if (isTemplate(value)) {
        templates.add(value);
      }
    });
  add(config.attributes);
  config.tabs.forEach((tab) => add(tab?.attributes));
  if (extra) {
    templates.add(extra);
  }
  return templates;
}

function toIndex(value: unknown): number | undefined {
  const index = typeof value === "number" ? value : Number(toText(value).trim());
  return Number.isInteger(index) && index >= 0 ? index : undefined;
}

const DEFAULT_STYLES: Styles = {
  "--mdc-theme-primary": "var(--primary-text-color)", // Color of the activated tab's text, indicator, and ripple.
  // color-mix() instead of rgba(var(--rgb-*)) so themes that don't define the --rgb-* variants still work
  "--mdc-tab-text-label-color-default":
    "color-mix(in srgb, var(--primary-text-color) 80%, transparent)", // Color of an unactivated tab label.
  "--mdc-tab-color-default":
    "color-mix(in srgb, var(--primary-text-color) 70%, transparent)", // Color of an unactivated icon.
  "--mdc-typography-button-font-size": "14px",
  "--mdc-typography-button-text-transform": "none", // mwc uppercases labels by default; HA's own tabs don't.
  "--mdc-typography-button-letter-spacing": "normal", // mwc's wide tracking is meant for uppercase labels.
};

@customElement("tabbed-card")
export class TabbedCard extends LitElement {
  @property({ attribute: false }) public hass!: HomeAssistant;
  /** Set by HA in the card editor preview and (via hui-card) while the dashboard is in edit mode. */
  @property({ type: Boolean }) public preview = false;
  @property({ type: Boolean }) public editMode = false;
  @property() protected selectedTabIndex = 0;
  @property() private _helpers: any;

  @state() private _config!: TabbedCardConfig;
  @state() private _tabs!: RenderedTab[];
  // incremented per _createTabs call so a slow, stale build can't overwrite a newer one
  private _buildId = 0;
  @property() protected _styles: Styles = { ...DEFAULT_STYLES };

  private _templates = new TemplateSubscriptions(() => this.requestUpdate());
  /** Set on connect so subscriptions closed on disconnect are reopened. */
  private _templatesStale = true;
  /** False until the first template results arrive (or TEMPLATE_WAIT_MS passes), so the bar doesn't jump. */
  private _ready = false;
  private _readyTimer?: number;
  /** A templated `defaultTabIndex` waiting for its first result. */
  private _pendingDefault?: string;
  /** Tabs with resolved attributes, rebuilt every update. */
  private _views: TabView[] = [];
  /** The views actually shown in the tab bar, in order. */
  private _shown: TabView[] = [];

  private async loadCardHelpers() {
    this._helpers = await (window as any).loadCardHelpers();
  }

  static async getConfigElement(): Promise<LovelaceCardEditor> {
    return document.createElement("tabbed-card-editor");
  }

  static getStubConfig() {
    return {
      options: {},
      tabs: [{ card: { type: "entity", entity: "sun.sun" }, attributes: { label: "Sun" } }],
    };
  }

  public setConfig(config: TabbedCardConfig) {
    if (!config) {
      throw new Error("No configuration.");
    }
    if (!Array.isArray(config.tabs)) {
      throw new Error("`tabs` must be a list.");
    }

    // only honor defaultTabIndex on first config so editor changes don't reset the selected tab
    if (!this._config) {
      const defaultTabIndex = config.options?.defaultTabIndex;
      if (isTemplate(defaultTabIndex)) {
        this._pendingDefault = defaultTabIndex;
      } else {
        this.selectedTabIndex = toIndex(defaultTabIndex) ?? 0;
      }
    }

    this._config = config;

    // start from the defaults each time so styles removed in the editor don't linger
    this._styles = {
      ...DEFAULT_STYLES,
      ...this._config.styles,
    };

    this._applyEditorSelection();

    if (!this._helpers) {
      this.loadCardHelpers();
    }
  }

  connectedCallback(): void {
    super.connectedCallback();
    window.addEventListener(EDITOR_SELECT_EVENT, this._applyEditorSelection);
    this._templatesStale = true;
    this.requestUpdate();
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    window.removeEventListener(EDITOR_SELECT_EVENT, this._applyEditorSelection);
    this._templates.clear();
  }

  private get _editing() {
    return this.preview || this.editMode;
  }

  /** Follows the tab selected in an open editor, if the editor is editing this card's tabs. */
  private _applyEditorSelection = () => {
    if (!this._config) {
      return;
    }
    const index = editorSelectionFor(this._config.tabs);
    if (index !== undefined && index < this._config.tabs.length) {
      this.selectedTabIndex = index;
    }
  };

  protected willUpdate(
    _changedProperties: PropertyValueMap<any> | Map<PropertyKey, unknown>,
  ): void {
    // rebuild when helpers first load, and on every later config change (e.g. from the editor)
    if (
      this._helpers &&
      (_changedProperties.has("_helpers") || _changedProperties.has("_config"))
    ) {
      this._createTabs(this._config);
    }
    if (_changedProperties.has("hass") && this._tabs?.length) {
      this._tabs.forEach((tab) => (tab.card.hass = this.hass));
    }

    this._updateTemplates(_changedProperties);
    this._views = (this._tabs ?? []).map((tab, index) => this._viewOf(tab, index));
    this._ensureSelectable();
  }

  private _updateTemplates(changed: PropertyValueMap<any> | Map<PropertyKey, unknown>) {
    if (!this.hass || !this._config || !this.isConnected) {
      return;
    }

    // a templated defaultTabIndex is applied once, when its first result arrives
    if (this._pendingDefault) {
      const result = this._templates.get(this._pendingDefault);
      if (result) {
        const index = toIndex(result.value);
        // an open editor's selection wins over the default
        if (index !== undefined && editorSelectionFor(this._config.tabs) === undefined) {
          this.selectedTabIndex = index;
        }
        this._pendingDefault = undefined;
        this._templatesStale = true; // drop its subscription
      }
    }

    const firstHass = changed.has("hass") && !changed.get("hass");
    if (this._templatesStale || firstHass || changed.has("_config")) {
      this._templatesStale = false;
      this._templates.sync(
        this.hass.connection,
        collectTemplates(this._config, this._pendingDefault),
        { user: this.hass.user?.name },
      );
    }

    if (!this._ready) {
      if (!this._templates.pending) {
        this._ready = true;
      } else if (this._readyTimer === undefined) {
        this._readyTimer = window.setTimeout(() => {
          this._ready = true;
          this.requestUpdate();
        }, TEMPLATE_WAIT_MS);
      }
    }
  }

  /** A template's latest value; undefined while pending or on error. Non-templates pass through. */
  private _resolve(value: unknown): unknown {
    return isTemplate(value) ? this._templates.get(value)?.value : value;
  }

  private _viewOf(tab: RenderedTab, index: number): TabView {
    const attributes = tab.attributes ?? {};
    return {
      index,
      tab,
      label: toText(this._resolve(attributes.label)),
      icon: toText(this._resolve(attributes.icon)),
      hidden: isTruthy(this._resolve(attributes.hide)),
      disabled: isTruthy(this._resolve(attributes.disable)),
    };
  }

  /**
   * Moves off a selected tab that is hidden or disabled, to the first tab that is neither.
   * Skipped while editing so the preview can show whichever tab the editor has selected.
   * TODO: revisit. Jumping to the first available tab is a simple default; remembering the
   * previous selection, or the nearest neighbour, may be nicer.
   */
  private _ensureSelectable() {
    if (!this._ready || !this._views.length) {
      return;
    }
    if (this.selectedTabIndex >= this._views.length) {
      this.selectedTabIndex = this._views.length - 1;
    }
    if (this._editing) {
      return;
    }
    const current = this._views[this.selectedTabIndex];
    if (current?.hidden || current?.disabled) {
      const next = this._views.find((view) => !view.hidden && !view.disabled);
      if (next) {
        this.selectedTabIndex = next.index;
      }
    }
  }

  async _createTabs(config: TabbedCardConfig) {
    const buildId = ++this._buildId;
    const tabs = await Promise.all(
      config.tabs.map(async (tab) => {
        return {
          styles: tab?.styles,
          attributes: { ...config?.attributes, ...tab?.attributes },
          card: await this._createCard(tab.card),
        };
      }),
    );

    if (buildId !== this._buildId) {
      return;
    }

    this._tabs = tabs;

    if (this.selectedTabIndex >= tabs.length) {
      this.selectedTabIndex = Math.max(0, tabs.length - 1);
    }
  }

  async _createCard(cardConfig: LovelaceCardConfig) {
    const cardElement = await this._helpers.createCardElement(cardConfig);

    cardElement.hass = this.hass;

    cardElement.addEventListener(
      "ll-rebuild",
      (ev: Event) => {
        ev.stopPropagation();
        this._rebuildCard(cardElement, cardConfig);
      },
      { once: true },
    );

    return cardElement;
  }

  async _rebuildCard(
    cardElement: LovelaceCard,
    cardConfig: LovelaceCardConfig,
  ) {
    console.log("_rebuildCard: ", cardElement, cardConfig);

    const newCardElement = await this._helpers.createCardElement(cardConfig);

    cardElement.replaceWith(newCardElement);

    // TODO: figure out a way to update the tabs array with the rebuilt card
    // this._tabs.splice(this._tabs.indexOf(cardElement), 1, newCardElement);
  }

  render() {
    if (!this.hass || !this._config || !this._helpers || !this._tabs?.length || !this._ready) {
      return html``;
    }

    // while editing, hidden tabs stay in the bar (dimmed) so the tab being edited can be previewed
    this._shown = this._views.filter((view) => this._editing || !view.hidden);
    if (!this._shown.length) {
      return html``;
    }

    const tabBar =
      this._config.options?.variant === "segmented"
        ? this._renderSegmented()
        : this._renderTabBar();

    return html`
      ${tabBar}
      <section>
        <article>
          ${this._tabs.find((_, index) => index == this.selectedTabIndex)?.card}
        </article>
      </section>
    `;
  }

  private _selectTab(index: number) {
    this.selectedTabIndex = index;
  }

  private async _onSegmentKeydown(ev: KeyboardEvent) {
    // move among the shown, enabled tabs only
    const selectable = this._shown.filter((view) => !view.disabled);
    const count = selectable.length;
    if (!count) {
      return;
    }
    const current = selectable.findIndex((view) => view.index === this.selectedTabIndex);
    const rtl = getComputedStyle(this).direction === "rtl";
    let next: number;

    switch (ev.key) {
      case "ArrowRight":
        next = current === -1 ? 0 : rtl ? current - 1 : current + 1;
        break;
      case "ArrowLeft":
        next = current === -1 ? 0 : rtl ? current + 1 : current - 1;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = count - 1;
        break;
      default:
        return;
    }

    ev.preventDefault();
    this._selectTab(selectable[(next + count) % count].index);
    await this.updateComplete;
    this.renderRoot
      .querySelector<HTMLButtonElement>(".segment.active")
      ?.focus();
  }

  private _renderSegmented() {
    return html`
      <div
        class="segmented"
        role="tablist"
        style=${styleMap(this._config.styles || {})}
        @keydown=${this._onSegmentKeydown}
      >
        ${this._shown.map((view) => {
          const { tab, index } = view;
          const active = index == this.selectedTabIndex;
          return html`
            <button
              class=${classMap({
                segment: true,
                active,
                stacked: !!tab?.attributes?.stacked,
                "min-width": !!tab?.attributes?.minWidth,
                "hidden-tab": view.hidden,
              })}
              role="tab"
              type="button"
              aria-selected=${active ? "true" : "false"}
              tabindex=${active ? 0 : -1}
              ?disabled=${view.disabled}
              style=${styleMap(tab?.styles || {})}
              @click=${() => this._selectTab(index)}
            >
              ${view.icon
                ? html`<ha-icon icon=${view.icon}></ha-icon>`
                : nothing}
              ${view.label
                ? html`<span class="label">${view.label}</span>`
                : nothing}
            </button>
          `;
        })}
      </div>
    `;
  }

  private _onTabActivated(ev: mwcTabBarEvent) {
    const view = this._shown[ev.detail.index];
    if (!view) {
      return;
    }
    if (view.disabled) {
      // clicks are blocked with pointer-events; this catches keyboard activation and puts the bar back
      const bar = ev.target as HTMLElement & { activeIndex: number };
      const active = this._shown.findIndex((v) => v.index === this.selectedTabIndex);
      requestAnimationFrame(() => (bar.activeIndex = active));
      return;
    }
    this._selectTab(view.index);
  }

  private _renderTabBar() {
    // recreated when the set of shown tabs changes so activeIndex is applied to the new tabs
    return keyed(
      this._shown.map((view) => view.index).join(","),
      html`
      <mwc-tab-bar
        @MDCTabBar:activated=${this._onTabActivated}
        style=${styleMap(this._styles)}
        .activeIndex=${this._shown.findIndex((view) => view.index === this.selectedTabIndex)}
      >
        <!-- no horizontal scrollbar shown when tabs overflow in chrome -->
        ${this._shown.map(
          ({ tab, label, icon, hidden, disabled }) =>
            html`
              <mwc-tab
                class=${classMap({ "hidden-tab": hidden, disabled })}
                aria-disabled=${disabled ? "true" : nothing}
                style=${ifDefined(styleMap(tab?.styles || {}))}
                label="${label || nothing}"
                ?hasImageIcon=${!!icon}
                ?isFadingIndicator=${tab?.attributes?.isFadingIndicator}
                ?minWidth=${tab?.attributes?.minWidth}
                ?isMinWidthIndicator=${tab?.attributes?.isMinWidthIndicator}
                ?stacked=${tab?.attributes?.stacked}
              >
                ${icon
                ? html`<ha-icon slot="icon" icon="${icon}"></ha-icon>`
                : html``}
              </mwc-tab>
            `,
        )}
      </mwc-tab-bar>
    `,
    );
  }

  static styles = css`
    /* Center the icon in mwc-tab's 24px icon slot. Without this, ha-icon is
       inline and sits on the text baseline, which pushes the glyph down. */
    mwc-tab > ha-icon[slot="icon"] {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 24px;
      height: 24px;
      line-height: 0;
    }

    /* Tabs hidden by "hide" stay in the bar while editing, dimmed. */
    .hidden-tab {
      opacity: 0.5;
    }

    mwc-tab.disabled {
      pointer-events: none;
      opacity: 0.38;
    }

    .segmented {
      display: flex;
      gap: var(--tabbed-card-segmented-gap, 4px);
      padding: var(--tabbed-card-segmented-padding, 4px);
      margin-bottom: var(--tabbed-card-segmented-margin-bottom, 8px);
      background: var(
        --tabbed-card-segmented-background,
        color-mix(in srgb, var(--primary-text-color, #212121) 6%, transparent)
      );
      border: var(
        --tabbed-card-segmented-border,
        var(--ha-card-border-width, 1px) solid
          var(--ha-card-border-color, var(--divider-color, #e0e0e0))
      );
      border-radius: var(
        --tabbed-card-segmented-border-radius,
        var(--ha-card-border-radius, 12px)
      );
      overflow-x: auto;
      scrollbar-width: none;
    }

    .segmented::-webkit-scrollbar {
      display: none;
    }

    .segment {
      flex: 1 1 0;
      min-width: max-content;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      min-height: var(--tabbed-card-segment-height, 36px);
      padding: 0 16px;
      margin: 0;
      font: inherit;
      font-size: var(--tabbed-card-segment-font-size, 14px);
      font-weight: var(
        --tabbed-card-segment-font-weight,
        var(--ha-font-weight-medium, 500)
      );
      letter-spacing: var(--tabbed-card-segment-letter-spacing, normal);
      text-transform: var(--tabbed-card-segment-text-transform, none);
      color: var(--tabbed-card-segment-color, var(--secondary-text-color));
      background: transparent;
      border: var(--ha-card-border-width, 1px) solid transparent;
      border-radius: var(
        --tabbed-card-segment-border-radius,
        calc(var(--ha-card-border-radius, 12px) - 4px)
      );
      cursor: pointer;
      -webkit-tap-highlight-color: transparent;
      transition:
        background-color 150ms ease,
        color 150ms ease,
        box-shadow 150ms ease,
        border-color 150ms ease;
    }

    .segment.min-width {
      flex: 0 0 auto;
    }

    .segment.stacked {
      flex-direction: column;
      gap: 2px;
      padding: 6px 16px;
    }

    .segment:disabled {
      cursor: default;
      opacity: 0.38;
    }

    .segment:hover:not(.active):not(:disabled) {
      color: var(--primary-text-color);
      background: color-mix(
        in srgb,
        var(--primary-text-color, #212121) 4%,
        transparent
      );
    }

    .segment:focus-visible {
      outline: 2px solid var(--primary-color);
      outline-offset: 1px;
    }

    .segment.active {
      color: var(--tabbed-card-segment-active-color, var(--primary-color));
      background: var(
        --tabbed-card-segment-active-background,
        var(--ha-card-background, var(--card-background-color, #fff))
      );
      border-color: var(
        --tabbed-card-segment-active-border-color,
        var(--ha-card-border-color, var(--divider-color, #e0e0e0))
      );
      box-shadow: var(
        --tabbed-card-segment-active-shadow,
        none
      );
    }

    .segment ha-icon {
      --mdc-icon-size: var(--tabbed-card-segment-icon-size, 20px);
      flex-shrink: 0;
    }

    .label {
      white-space: nowrap;
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "tabbed-card": TabbedCard;
  }
}

(window as any).customCards = (window as any).customCards || [];
(window as any).customCards.push({
  type: "tabbed-card",
  name: "Tabbed Card",
  description: "A tabbed card of cards.",
});
