# Tabbed Card

A custom card for home assistant that utilizes tabs to segregate individual cards.

![Tabbed Card](assets/tabbed-card.png)

## Installation

[![hacs_badge](https://img.shields.io/badge/HACS-Default-41BDF5.svg?style=for-the-badge)](https://github.com/hacs/integration)

Use [HACS](https://hacs.xyz) or follow this [guide](https://github.com/thomasloven/hass-config/wiki/Lovelace-Plugins)

## Visual Editor

The card can be configured entirely from the dashboard's visual editor, much like the built-in vertical stack card:

- **Style, default tab, appearance and styles** that apply to every tab are at the top.
- **The tab strip** lists each tab. Select a tab to edit it, or select **+** to pick a new card and add it as a tab.
- **For the selected tab** you can set its label, icon, appearance and styles, and edit its card with that card's own visual editor or in YAML. Use the buttons above it to move the tab left or right, duplicate it, or delete it.

Everything the editor writes is plain YAML using the schema below, so you can switch between the visual and code editors at any time.

## Card Schema

```yaml
type: custom:tabbed-card
options?:
  defaultTabIndex?: number
  variant?: tabs | segmented
styles?:
attributes?:
  label?: string
  icon?: string
  isFadingIndicator?: boolean
  minWidth?: boolean
  isMinWidthIndicator?: boolean
  stacked?: boolean
tabs:
  - card:
      type:
    styles?:
    attributes?:
      label?: string
      icon?: string
      isFadingIndicator?: boolean
      minWidth?: boolean
      isMinWidthIndicator?: boolean
      stacked?: boolean
```

### Example

```yaml
- type: custom:tabbed-card
  tabs:
    - card:
        type: button
        entity: light.bed_light
        tap_action:
          action: toggle
        show_name: true
        show_icon: true
        show_state: true
      attributes:
        label: Button
    - card:
        type: entities
        title: Air Quality
        entities:
          - air_quality.demo_air_quality_home
          - air_quality.demo_air_quality_office
      attributes:
        label: Air Quality
    - card:
        type: entities
        title: Binary sensor
        entities:
          - binary_sensor.basement_floor_wet
          - binary_sensor.movement_backyard
      attributes:
        label: Binary Sensor
    - card:
        type: entities
        title: Calendar
        entities:
          - entity: calendar.calendar_1
            name: "1"
          - entity: calendar.calendar_2
            name: "2"
      attributes:
        label: Calendar
```

## Configuration

You can apply global and per tab configuration to your card. Global configuration(top level properties) are expressed on all tabs in your card. You can also set local configuration, per tab styles and attributes that take precedence over any corresponding global configuration.

### **Options**

| Property          | Default | Description                    |
| ----------------- | ------- | ------------------------------ |
| `defaultTabIndex` | `0`     | tab to display on first render |
| `variant`         | `tabs`  | `tabs` for the classic material tab bar, `segmented` for a modern segmented control |

```yaml
type: custom:tabbed-card
options:
  defaultTabIndex: 1 # in a 0 based index, the second tab would be the active tab on render
tabs: ...
```

### **Segmented Variant**

Set `options.variant: segmented` to render the tabs as a rounded segmented control. The selected tab is raised and uses the theme's `--primary-color`. Attributes and per-tab `styles` work the same way. `stacked` and `minWidth` are supported. `isFadingIndicator` and `isMinWidthIndicator` have no effect because there is no indicator.

```yaml
type: custom:tabbed-card
options:
  variant: segmented
tabs:
  - attributes:
      label: 14 Days
      icon: mdi:calendar-blank
    card: ...
  - attributes:
      label: 30 Days
      icon: mdi:calendar-month
    card: ...
```

The segmented variant ignores the `--mdc-*` properties below and uses its own custom properties, which you can set under `styles`:

| Name                                       | Default                                         | Description                               |
| ------------------------------------------ | ----------------------------------------------- | ----------------------------------------- |
| `--tabbed-card-segmented-background`       | `rgba(var(--rgb-primary-text-color), 0.06)`     | Track background behind the segments.     |
| `--tabbed-card-segmented-border`           | `var(--ha-card-border-width, 1px) solid var(--ha-card-border-color, var(--divider-color))` | Track border. |
| `--tabbed-card-segmented-border-radius`    | `var(--ha-card-border-radius, 12px)`            | Track corner radius.                      |
| `--tabbed-card-segmented-padding`          | `4px`                                           | Space between the track and the segments. |
| `--tabbed-card-segmented-gap`              | `4px`                                           | Space between segments.                   |
| `--tabbed-card-segmented-margin-bottom`    | `8px`                                           | Space between the control and the card.   |
| `--tabbed-card-segment-height`             | `36px`                                          | Minimum segment height.                   |
| `--tabbed-card-segment-border-radius`      | `calc(var(--ha-card-border-radius, 12px) - 4px)` | Segment corner radius.                   |
| `--tabbed-card-segment-color`              | `var(--secondary-text-color)`                   | Unselected label and icon color.          |
| `--tabbed-card-segment-active-color`       | `var(--primary-color)`                          | Selected label and icon color.            |
| `--tabbed-card-segment-active-background`  | `var(--ha-card-background)`                     | Selected segment background.              |
| `--tabbed-card-segment-active-border-color`| `var(--ha-card-border-color, var(--divider-color))` | Selected segment border color. Width follows `--ha-card-border-width`. |
| `--tabbed-card-segment-active-shadow`      | `none`                                          | Selected segment shadow.                  |
| `--tabbed-card-segment-font-size`          | `14px`                                          | Label font size.                          |
| `--tabbed-card-segment-font-weight`        | `var(--ha-font-weight-medium, 500)`             | Label font weight.                        |
| `--tabbed-card-segment-text-transform`     | `none`                                          | Label text transform, e.g. `uppercase`.   |
| `--tabbed-card-segment-letter-spacing`     | `normal`                                        | Label letter spacing.                     |
| `--tabbed-card-segment-icon-size`          | `20px`                                          | Icon size.                                |

For a filled selected segment:

```yaml
type: custom:tabbed-card
options:
  variant: segmented
styles:
  --tabbed-card-segment-active-background: var(--primary-color)
  --tabbed-card-segment-active-color: var(--text-primary-color)
  --tabbed-card-segment-active-border-color: transparent
tabs: ...
```

### **Styling**

This card tries to closely match home assistants default tab styles. You can override and apply additional styling to the card via provided material web components custom properties.

Default Custom Properties:

| Name                                 | Default                    | Description                                                                                                                                                    |
| ------------------------------------ | -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--mdc-theme-primary`                | `--primary-text-color`     | Color of the activated tab's text, indicator, and ripple.                                                                                                      |
| `--mdc-tab-text-label-color-default` | `rgba(225, 225, 225, 0.8)` | Color of an unactivated tab label. **_If you want transpareny on the unactivated tabs, you need to use an `rgba` value incorporating the 4th alpha channel._** |
| `--mdc-typography-button-font-size`  | `14px`                     | Font size of the tab label.                                                                                                                                    |
| `--mdc-typography-button-text-transform` | `none`                 | Text transform of the tab label. Set to `uppercase` for the Material default.                                                                                  |
| `--mdc-typography-button-letter-spacing` | `normal`               | Letter spacing of the tab label. The Material default is `0.0892857143em`.                                                                                     |

```yaml
type: custom:tabbed-card
styles: # global styles applied to all tabs
  --mdc-theme-primary: yellow
  --mdc-tab-text-label-color-default: orange
tabs: ...
```

![Styling](assets/global-styles.png)

See the full list of exposed custom properties: [`<mwc-tab>`](https://github.com/material-components/material-web/blob/mwc/packages/tab/README.md#css-custom-properties)

### **Attributes**

| Name                  | Default | Description                                                     |
| --------------------- | ------- | --------------------------------------------------------------- |
| `label`               | `""`    | Text label to display in tab.                                   |
| `icon`                | `""`    | Home Assistant `mdi:icon` name.                                 |
| `isFadingIndicator`   | `false` | Indicator fades in and out instead of sliding.                  |
| `minWidth`            | `false` | Shrinks tab as narrow as possible without causing text to wrap. |
| `isMinWidthIndicator` | `false` | Shrinks indicator to be the size of the content.                |
| `stacked`             | `false` | Stacks icon on top of label text.                               |

Global attributes:

```yaml
type: custom:tabbed-card
styles:
  ...
attributes:
  icon: mdi:fire # global attribute applied to all tabs
tabs:
  - attributes:
      label: Button
    card:
      type: button
      entity: light.bed_light
      tap_action:
        action: toggle
      show_name: true
      show_icon: true
      show_state: true
  ...
```

![Global Attributes](assets/global-attributes.png)

Local attributes:

```yaml
type: custom:tabbed-card
styles: ...
tabs:
  - attributes:
      label: Button # local attributes that apply only to individual tabs
      icon: mdi:play
    card:
      type: button
      entity: light.bed_light
      tap_action:
        action: toggle
      show_name: true
      show_icon: true
      show_state: true
  - attributes:
      label: Sensors
      icon: mdi:pause
    card:
      type: entities
      title: Sensor
      entities:
        - sensor.carbon_dioxide
        - sensor.carbon_monoxide
        - sensor.outside_humidity
        - sensor.outside_temperature
        - sensor.power_consumption
        - sensor.today_energy
  - attributes:
      label: Air Quality
      icon: mdi:stop
    card:
      type: entities
      title: Air Quality
      entities:
        - air_quality.demo_air_quality_home
        - air_quality.demo_air_quality_office
```

![Local Attributes](assets/local-attributes.png)

## Appreciation

Thanks for the support and services provided ![Home Assistant](https://avatars.githubusercontent.com/u/13844975?s=24) [Home Assistant](https://www.home-assistant.io/), ![HACS](https://avatars.githubusercontent.com/u/56713226?s=24) [HACS](https://hacs.xyz/) and ![lit](https://avatars.githubusercontent.com/u/18489846?s=24) [lit](https://lit.dev/) 🥰 Aslo, thanks to the [swipe-card](https://github.com/bramkragten/swipe-card) for inspiration and all of the other open source cards/projects as references.
