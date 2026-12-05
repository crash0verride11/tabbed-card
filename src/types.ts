import { LovelaceCardConfig } from "custom-card-helpers";

export type Styles = Record<string, string>;

/** `label`, `icon`, `hide` and `disable` also accept a Jinja template string. */
export interface TabAttributes {
  label?: string;
  icon?: string;
  hide?: boolean | string;
  disable?: boolean | string;
  isFadingIndicator?: boolean;
  minWidth?: boolean;
  isMinWidthIndicator?: boolean;
  stacked?: boolean;
}

export interface TabbedCardOptions {
  /** A number, or a template that renders one. */
  defaultTabIndex?: number | string;
  variant?: "tabs" | "segmented";
}

export interface TabConfig {
  styles?: Styles;
  attributes?: TabAttributes;
  card: LovelaceCardConfig;
}

export interface TabbedCardConfig extends LovelaceCardConfig {
  options?: TabbedCardOptions;
  styles?: Styles;
  attributes?: TabAttributes;
  tabs: TabConfig[];
}
