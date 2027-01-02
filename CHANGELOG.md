# Changelog

## 0.20.0 — US Airspace

- Add three optional FAA overlays in **Layers → United States** and a shortcut to the contiguous US.
- Show TFR polygons alongside the published notice list, including notices without a mapped area. Select a notice for its UTC window, an FAA link and a map view covering all available parts.
- Filter Special Use Airspace by category and switch ARTCC boundaries between upper and lower airspace.
- Fetch data on demand and share it in RAM. Remove expired overlays if refresh fails. Published areas do not indicate activation.

## 0.19.0 — Satellite & Weather

- Combine NOAA infrared imagery with RainViewer, DWD, IEM NEXRAD or NOAA radar. Adjust opacity independently.
- Play recent observations or select a UTC image with a slider. Traffic continues at receiver time.
- Fetch imagery only on demand and share a bounded in-memory tile cache across browsers.

## 0.18.0 — Map Layer Center

- Group overlays by region, adjust opacity and remember built-in preferences locally.
- Load six optional historical European references on demand and open personal GeoJSON in memory.

## 0.17.2 — German ultralights

- Add the community report for D-MMLW (3FFD71) and show its searchable nickname separately from the model. Keep the type field empty when no type is known.
- Recognize German D-M registrations in the live view and replay. Add a compact ultralight symbol and recognize the ICAO special designators ULAC, UHEL and GYRO.
- Use the registration as the display label when a callsign is missing. Raw decoder data and callsign fields remain unchanged.

## 0.17.1 — Aircraft photos and MapLibre source maps

- Request photo metadata from the official Planespotters API through the receiver after a click. Accept the provider's separate thumbnail host, show specific failure messages and retain a manual photo link.
- Match the selected registration to the current decoder snapshot. Keep successful metadata in RAM for ten minutes. The browser still loads the credited thumbnail directly.
- Install and serve the pinned MapLibre JavaScript source map. Offline upgrades with the older bundle omit its missing map reference from the response.

## 0.17.0 — Airports, runways and distance measurement

- Display local airport labels, runway ends and optional extended centerlines on the Airspace map. Select an airport code to zoom in.
- Measure great-circle distances and initial true bearings between two points in aviation or metric units.
- Refresh the separate OurAirports cache weekly when reference updates are enabled. Support offline imports and a marker-only VRS fallback.

## 0.16.0 — Rare Aircraft, first sightings and optional photos

- Find first sightings and locally rare aircraft types in retained Flight History. Open matching sessions from History or the live aircraft card.
- Request an optional photo by registration only after clicking. Link each thumbnail to Planespotters.net and credit the photographer.
- Cache type summaries in memory. Keep the offline demo separate from receiver history and external photos.

## 0.15.0 — Directional reception and range warnings

- Compare 36 ADS-B sectors with the same UTC hour on up to seven previous days in Health.
- Highlight observed losses and require traffic, history and confirmation before alerting. Tune the percentage in Alert rules.
- Reuse the existing coverage database. Show all distances in aviation or metric units.

## 0.14.0 — Airspace map controls

- Reduce overlapping callsigns with optional smart labels. Give the selected aircraft priority.
- Follow the selected aircraft while zooming. Manual panning, losing a fresh position or filtering out the aircraft ends follow mode.
- Show live trails for one aircraft or all visible aircraft over 1–30 minutes. Keep recent fixes in browser memory and leave reception gaps visible.
- Save named map views in the browser, with separate lists for live and demo use. No new receiver writes or database changes.

## 0.13.0 — Storage profiles and write monitoring

- Keep sampling intervals unchanged and group Analytics, coverage and Flight History writes. Balanced is the new default, with a 60-second target. Performance saves every sample. SD Card Saver targets 120 seconds.
- Drain batches on a normal stop or restart, roll back and retry failed transactions and report skipped observations when queues fill. Power loss may discard the current batch.
- Check **Health → Storage & writes** for process and device activity, space, database growth, buffer status and an adjustable hourly alert. Short windows show measured totals.
- Choose a profile in **Setup → Receiver storage** and apply the generated command on the receiver. Existing databases and custom retention settings are preserved.

## 0.12.3 — Wheel and trackpad zoom

- Zoom proportionally around the pointer in Airspace, Analytics and Replay. Normalize pixel, line and page input, limit bursts and ignore horizontal motion.
- Adjust sensitivity in Setup → Appearance (25–200%). Keep the keyboard, buttons and double click at one level per step. Ctrl/Command wheel events remain available to the browser.

## 0.12.2 — Airport vehicles and aircraft profiles

- Add the **Ground Vehicles** and **Aircraft only** filters to Airspace. Distinguish airport emergency, service and generic vehicles with separate symbols and detail cards.
- Exclude identified surface vehicles, fixed transmitters and obstacles from new aircraft counts, range and coverage samples, aircraft alerts and flight history. Parked and taxiing aircraft still count. Existing records stay intact.
- Expand offline labels for the Arrow, DA40, Commander 500, E170/E175, A220, A318/A319, 757 and Dash 8. Add map silhouettes for the Commander, A220, 757, Dash 8 and KC-135. Show C-32A/B and KC-135R/T variants only with unambiguous model details.

## 0.12.1 — Business jets

- Expand the local business jet catalog from one to 84 type codes. Display family names offline, preserve specific aircraft details and distinguish the Gulfstream G200 (`GALX`) from the Giles G-200 (`G200`).
- Use three relative symbol sizes and distinct silhouettes for Falcon trijets, HondaJet, Vision Jet, Stratos and JetStar. The selection badge shares the live and replay artwork.
- Compare the explicit EASy III label on the synthetic `DEMO29` Falcon 8X with a code-only record in the replay demo. Include decoder model text in the live search and retain it in new history samples when the description is missing or generic.

## 0.12.0 — Multi-Station Dashboard

- Add Stations navigation, live readings for up to eight receivers, a two-station demo and snapshot CSV export.
- Compare 24 complete UTC hours and 36 ADS-B range sectors using each receiver’s existing analytics database.
- Add read-only station summaries, independent background polling and an administrator-managed station list with a command builder. Existing installations start in local-only mode.

## 0.11.1 — Rescue helicopters and selection symbols

- Add 54 helicopter entries with 91 codes and aliases. Show a helicopter class when category A7 or a rotorcraft description is the only evidence.
- Add CHX, Christoph 42 in Rendsburg and Christoph Europa 5 in Niebüll to the Flight ID guide. Keep the usual DRF station model separate from the actual airframe.
- Show a small SVG beside the selected callsign in Airspace. Reuse map colors and shapes, including a five-blade H145 when explicit D-3 model data is available.

## 0.11.0 — Flight ID guide

- Search 43 local military, drone and balloon references from the aircraft list. Open a matching reference from the aircraft card or explore three synthetic examples in Demo.
- Separate published designators, radio names and historical registrations from unverified community reports. Remove the drone assumptions for RFR and NATO and suppress conflicting hints.
- Expand the aircraft catalog with heavy transports, tankers, bombers, unmanned aircraft and balloons. Add distinct silhouettes for heavy airlifters, the B-2, B-52, MQ-25 and upright balloons.

## 0.10.2 — Receiver antenna and service diagnostics

- Mark the receiver with a high-contrast antenna on the live and coverage maps. Use the antenna button to return to the receiver.
- Read systemd properties across output formats and retry with the unit list when no supported services are visible. Explain service access failures separately from missing MLAT statistics.
- Offer an optional local systemd timer for restricted receivers. It exports only supported service states, numeric MLAT statistics and timestamps. The web service keeps its existing permissions.

## 0.10.1 — Aircraft families and identity checks

- Add an offline catalog for light aircraft, military types, Antonov transports and uncrewed aircraft. Search by family name and use distinct local map silhouettes in live traffic and replay.
- Give the Lockheed U-2 Dragon Lady and ER-2 a dedicated high-altitude aircraft symbol. Distinguish variants using explicit model data.
- Recognize the Tecnam P2006T, Diamond DA62 and Piper PA-28 family. Identify the Archer LX and other subvariants from explicit model records.
- Add the Itzehoe D-EIIH reference and flag the disputed D-FERO address separately. Keep uncertain callsign hints out of type assignments, routes and type-based alerts.

## 0.10.0 — Receiver Health Center & Smart Alerts

- Add a Health page and a live dashboard badge for active receiver faults. Inspect host resources, decoder freshness, radio measurements, systemd services, MLAT peer reports and Chrony offset.
- Confirm faults and recoveries with two readings. Track favorites, aircraft types and observed ADS-B range records in a bounded local log.
- Export threshold and watch list settings as `health.env`. Enable optional ntfy, Telegram or Home Assistant delivery on the receiver. No destinations are configured by default.
- Include isolated demo events and desktop and mobile browser tests. The installer preserves existing receiver settings on `--upgrade`.

## 0.9.1 — Hardware selection in live mode

- Offer ten editable receiver and component combinations in both Hardware A/B menus, even on the first visit. Keep demo profiles and synthetic measurements separate.
- Preserve the selected UTC window when switching templates. Restore dates only when selecting a saved profile.
- Include template details in comparison legends and CSV exports. Suggest SDRs, amplifiers and filters when saving a profile.

## 0.9.0 — Gain Analyzer and Hardware A/B

- Add a dedicated Gain view and read-only analysis API over existing Receiver Analytics data. No decoder configuration or schema changes.
- Compare stable, non-overlapping gain samples and display local message rate, strong share, noise, signal and peak. Suggest a test gain only with adequate shared-hour data and an adjustable strong-signal ceiling.
- Save browser-local hardware profiles with UTC windows. Compare measurements and observed range across 36 ADS-B bearing sectors, with incomplete coverage and site-change warnings.
- Include gain and A/B CSV exports, synthetic examples, metric and aviation units, dark and light themes, installation support and regression tests.

## 0.8.1 — Expanded aircraft identification

- Automatically supplement the VRS aircraft subset with the original Mictronics Aircraft Database (ODC-By 1.0), refreshed weekly in a separate atomic SQLite cache.
- Resolve missing type, registration and available aircraft model by exact ICAO24, retaining decoder/VRS precedence and rejecting conflicts. Existing route matching is unchanged.
- Add immediate exact-address references for SE-ROK (A20N) and SE-RPG (B738), including community-supplied year and serial number.
- Preserve data attribution in the details card and live/history CSVs; document offline import and licence requirements. Existing history and decoder configuration are untouched.

## 0.8.0 — Flight History & Replay

- Add a dedicated local SQLite collector of current, positioned decoder observations (15-second sampling, up to 7 days and 500,000 positions by default). Preserve decoder, analytics and standing-data databases; allow independent opt-out, retention and sampling.
- Group observations into bounded sessions by address, callsign, identity and reception gap. Add searchable/paged logbook, source filters, observed duration, altitude and range.
- Replay the selected session with an actual-sample timeline, playback speed, gap-aware track and altitude profile. Share light/dark mode, aviation/metric units and existing aircraft silhouettes.
- Add local CSV exports, offline synthetic demo, data/privacy notices, installer upgrade integration and automated regression tests.

## 0.7.1 — General aviation identification

- Fill absent aircraft type and registration in a dedicated live UI snapshot from compatible local VRS data and an exact ICAO24 reference supplement. Keep the original decoder endpoint unchanged.
- Add four community-reported aircraft (C206, P208, P68 and PIVI) with verified address associations, precise model, build year and serial number; available even while the database is unavailable.
- Add general aviation family labels and correct light piston/twin piston silhouettes. Distinguish an unverified general aviation route from an unknown aircraft. Never fabricate a destination.
- Document data provenance and extend offline, identity-conflict, HTTP and marker regression tests.

## 0.7.0 — Weather Center and ground stations

- Add regional DWD and AEMET profiles, airport METAR and TAF, SIGMET and weather warnings, wind arrows and optional radar. Cache observations on the receiver. Keep the optional AEMET key in a separate root-only configuration file.
- Compare local weather and receiver history in Analytics. Preserve previous measurements and keep observation sites separate.
- Identify AT75, AT76, E295, A400 and the A20N family locally. Show specific A320neo variants when the underlying record supports them.
- Show 7777XCAN as a fixed transmitter on Gran Canaria with its own radio mast and receiver details. Exclude it from new aircraft counts and coverage.
- Extend the offline examples, provider notices and automated tests.

## 0.6.0 — Aircraft Intelligence

- Select an Airspace aircraft or table row to see its identity, available model and engine details, airline, airport codes, countries and intermediate stops. Keep live receiver details accessible in the collapsible card.
- Show a probable callsign match with a dashed direct-to line, straight-line distance and approximate UTC ETA when justified. Preserve the observed session trail. Suppress misleading estimates for stale, conflicting or ambiguous traffic.
- Build a local SQLite cache from VRS Standing Data (CC0) and optional OurAirports airport records (public domain). The installed service refreshes daily in the background. There are no external calls on aircraft selection.
- Add an installer upgrade mode that preserves server.env, an automatic download opt-out, manual offline import, demo itineraries and regression tests.
- Publish third-party notices alongside the MIT license. Link both from Airspace and Analytics, update map attribution and include upstream license information in the local installation.

## 0.5.0 — aircraft and helicopter vectors

- Redraw the traffic layer with local, cached vector silhouettes. Differentiate light twins, turboprops, business and regional jets, narrowbody and widebody families, and several rotorcraft configurations.
- Expand the local type lookup while keeping emitter-category fallbacks. Use a direction-neutral rotor when both track and true heading are missing.
- Outline symbols according to their fill color. Keep existing color, altitude, size, selection, stale-position and track behavior.
- Add a live preview of size and source-color edits in Setup. Expand synthetic traffic and cover marker paths, rendering, metadata and delivery in tests.
- Bundle the new module in systemd installs and the standalone demo. No new runtime dependency or external aircraft data request.

## 0.4.1 — HeyWhatsThat import hotfix

- Accept the live HeyWhatsThat API's decimal-string altitudes, as well as numeric altitudes in existing local exports; normalize them to numbers in the API response. Coordinate and file limits still apply.
- Ship an executable, working-directory-independent `upintheair.sh` importer. Validate downloads before atomic replacement; keep failed downloads for local troubleshooting and show a specific validation error.
- Add parser, HTTP and shell regression tests. No receiver configuration or history changes.

## 0.4.0 — terrain-based range outlines

- Add local HeyWhatsThat JSON import and an independent terrain layer on Airspace and Receiver Analytics. Select individual altitude contours, all heights or Off, and fit their extent.
- Display theme-aware dashed contour colors, source credit and metric/aviation altitude labels. Handle longitude wrapping and draw over raster, vector and offline maps without changing traffic/range rings.
- Discover common tar1090/SkyAware paths or accept an explicit local file. Validate bounded geometry, hide mismatched panorama/receiver coordinates when known, and leave the live radar functional if data is absent or invalid.
- Document safe download/validation and preserve the local files across upgrades and uninstall. No background requests to HeyWhatsThat, no panorama IDs or data committed.
- Add synthetic preview, parser, API, Canvas and optional browser integration tests.

## 0.3.1 — systemd startup hotfix

- Fix startup under systemd DynamicUser when no home directory is available. Resolve the configured analytics database path lazily; use systemd StateDirectory if applicable.
- Do not resolve any analytics storage path when analytics is disabled. A missing default home or inaccessible database now disables analytics gracefully without stopping the live radar.
- Add regression tests for startup with a configured database, systemd state directory, command-line override, disabled analytics and missing home directory.
- Keep the installed database path and existing history unchanged.

## 0.3.0 — receiver analytics

- New Receiver Analytics page with local background recording, configurable time windows and persistent SQLite history. No browser session, paid service or external database required.
- Historical all/local messages/s, local strong-signal share, reported SDR gain and observed gain transitions, signal/noise/peak, estimated PPM, dropped blocks, sampled aircraft counts and observed range. Missing measurements are explicitly unavailable.
- Separate ADS-B/MLAT coverage heatmap and polar range plot, altitude band filters, map controls, shared light/dark and unit preferences, CSV export and synthetic demo.
- Aggregate positions using hourly geographic cells and sectors, without storing aircraft IDs. Deduplicate receiver intervals and snapshots; bound history with configurable retention and a coverage row cap. Preserve storage across service upgrades and uninstall.
- Add installer settings, analytics API, collector and browser tests. Live traffic remains independent when analytics is disabled or storage unavailable.

## 0.2.0 — vector maps and map-first interface

- Add optional local MapLibre GL JS, OpenFreeMap styles with automatic day/night switching, and custom OpenMapTiles-compatible MapLibre style URLs.
- Verify the pinned npm archive before extracting the local JS, CSS and license. No Node/npm required on the receiver; no runtime JavaScript CDN.
- Automatically fall back to the configured raster map, then the offline grid when vector rendering or downloads fail; preserve current browser preferences and map credits.
- Larger map, collapsible aircraft list, fullscreen and kiosk controls, compact receiver metrics.
- Switch marker colors between source and altitude bands; adjust symbol scale independently of the aircraft class.
- Add type-prefix, altitude and distance filters across map, table and CSV. Retain all existing decoder functionality.
- Add vector lifecycle, integrity, filter and browser integration tests.

## 0.1.3 — MLAT contrast and aircraft silhouettes

- Automatic MLAT color: burnt orange (`#9a4304`) in light mode and original amber (`#f3b85c`) in dark mode, with an independent Setup override.
- Migrate the old MLAT default while retaining custom colors.
- Add original graduated aircraft silhouettes, based on known ICAO type designators or the reported emitter category. Unknown aircraft remain generic.
- Scale selection rings, hit targets and label offsets with marker size; preserve track orientation and data-source colors.
- No extra database download or decoder configuration required; optional open aircraft metadata sources documented.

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
