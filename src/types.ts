import { LovelaceCardConfig } from "custom-card-helpers";

export type Styles = Record<string, string>;

export interface TabAttributes {
  label?: string;
  icon?: string;
  isFadingIndicator?: boolean;
  minWidth?: boolean;
  isMinWidthIndicator?: boolean;
  stacked?: boolean;
}

export interface TabbedCardOptions {
  defaultTabIndex?: number;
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
