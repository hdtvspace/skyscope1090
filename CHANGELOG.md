# Changelog

## 0.1.2 — high-contrast aircraft in light mode

- Automatic ADS-B marker color: deep teal (`#006b63`) in light mode and original bright turquoise (`#49e0c1`) in dark mode.
- Keep the map, source badges and legend consistent across themes.
- Migrate the previous default color automatically while preserving non-default settings and allowing an explicit custom color.
- Add a Setup option to restore automatic contrast and regression tests.

## 0.1.1 — port conflict fix

- Change the default HTTP port from 8088 (used by Wingbits Diagnostics on some receivers) to 8089.
- Check the requested port before modifying the installation; allow a same-port SkyScope upgrade without stopping another service.
- Verify the dashboard responds with its own HTTP server identity before reporting installation success.
- Document migration and add tests for the port preflight and HTTP readiness checks.

## 0.1.0 — initial development preview

- Independent responsive receiver dashboard and map renderer.
- Read-only local JSON server, systemd install and uninstall scripts.
- Data source filters, sortable aircraft data, local signal metrics, settings, two unit systems and optional weather/aviation/satellite layers.
- Offline synthetic demo, CSV, MIT license, automated unit/API tests and optional browser smoke test.
- Real receiver, live map-provider and full browser verification still required before stable release.
