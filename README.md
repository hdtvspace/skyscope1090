# SkyScope 1090

A small, independent, modern web interface for **readsb** and **dump1090-fa** receivers. Run it beside your current feeder and web interface without changing either. It uses standard browser APIs, a lightweight Canvas/Web Mercator aircraft renderer, optional locally installed MapLibre GL JS vector basemaps, and a read-only decoder HTTP server with optional local SQLite receiver analytics. No framework, npm build, external database server, runtime JavaScript CDN, or paid software subscription is required.

**Early release – v0.20.0.** The interface is independent and is not affiliated with tar1090, readsb, FlightAware, or any map provider. It is for local receiver monitoring, not aviation navigation.

[MIT software license](LICENSE) · [Data sources and third-party notices](THIRD_PARTY_NOTICES.md) · [Changes](CHANGELOG.md)

## Screenshots

[![SkyScope 1090 live dashboard for Maspalomas with LGL403 selected on the map, its aircraft details and probable route, and the aircraft list sorted by range](docs/screenshots/start-skyscope.png)](docs/screenshots/start-skyscope.png)

**Live traffic over the Canary Islands.** Select an aircraft on the map or in the list to see its details. For flight LGL403, the panel shows the Boeing 737 MAX 8 family and a probable route from Luxembourg (LUX) to Dakar (DSS).

*[© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) · Terrain by [HeyWhatsThat](https://www.heywhatsthat.com/) · Weather from [© AEMET](https://www.aemet.es/es/nota_legal) · Aircraft and route data from [Mictronics](https://github.com/Mictronics/aircraft-database) ([ODC-By 1.0](https://opendatacommons.org/licenses/by/1-0/)), [VRS](https://github.com/vradarserver/standing-data) and [OurAirports](https://ourairports.com/data/)*

Select any screenshot to view it at full resolution.

[Dark mode](#airspace-in-dark-mode) · [Aircraft Intelligence](#aircraft-intelligence) · [Weather Center](#weather-center) · [Receiver Analytics](#receiver-analytics) · [Smart Alerts](#receiver-health-center--smart-alerts) · [Gain Analyzer](#gain-analyzer) · [Hardware A/B](#hardware-ab) · [Flight History & Replay](#flight-history--replay) · [Display setup](#display-setup)

## Quick start (demo, any computer)

For a no-install offline preview, build the standalone HTML with `python3 build_preview.py` and open the resulting file in your browser. The preview has synthetic traffic and offline grid only; live mode/map providers require the normal server.

Requires Python 3.9+ and a modern browser with JSON module support (import attributes). Download/extract the source ZIP or clone the GitHub repository. From the project directory:

```sh
python3 fetch_maplibre.py  # optional, enables vector maps
python3 server.py
```

Open <http://127.0.0.1:8089/?demo=1> for synthetic traffic, or <http://127.0.0.1:8089/?demo=1&grid=1> for a fully offline demonstration. The demo mode is clearly marked and never represents real aircraft. Switch to **Go live** to use the decoder. Open **Analytics** to see a synthetic history in demo mode or use `/analytics.html?demo=1&grid=1` for the offline analytics demonstration. Open **History** or `/history.html?demo=1&grid=1` for a completely synthetic offline replay. Try [Gain Analyzer](http://127.0.0.1:8089/gain.html?demo=1) and [Hardware A/B](http://127.0.0.1:8089/gain.html?demo=1#hardware) with synthetic receiver windows. Try [Receiver Health](http://127.0.0.1:8089/health.html?demo=1&grid=1) for sample alerts without sending notifications. Press Ctrl-C to stop the server.

## Raspberry Pi / Debian / Ubuntu installation

On the receiver, extract the archive and enter its folder. Confirm that at least one decoder JSON directory exists:

```sh
ls -l /run/readsb/{aircraft,stats,receiver}.json
# or:
ls -l /run/dump1090-fa/{aircraft,stats,receiver}.json
```

Install alongside your existing tar1090, Wingbits, FR24, ADSB Exchange, etc.:

```sh
sudo bash install.sh --lan
```

Visit `http://<receiver-IP>:8089/` from a computer on your trusted LAN. The installer configures a dedicated hardened, unprivileged systemd service, starts it, and enables it after reboot. It also attempts to fetch a pinned version of MapLibre GL JS from the npm registry, verifies its SHA-512 archive integrity, and serves the JS, CSS and upstream license locally. No Node/npm installation is required on the Pi. If the optional download fails, raster maps and the offline grid still work; rerun the installer when online. It does **not** edit the decoder, set gain, open an external port in your router, restart feeders, or change tar1090/lighttpd. The default port is 8089 to avoid the Wingbits Diagnostics port 8088. If the selected port is occupied by another process, the installer aborts before changing configuration. Choose a free port with `--port 8090` (or any available port). Reinstalling on an existing SkyScope listener is supported. For a non-default directory, use `--data-dir /run/readsb` (or your own absolute path, readable by the service). Automatic detection prefers readsb when both are running. The web service dynamically checks for decoder data and can start before the decoder.

`--lan` binds the HTTP service to all IPv4 interfaces. The app has no authentication; **do not expose it directly on the public Internet**. The default installation (omit `--lan`) binds only to localhost. For private remote access, use e.g. an SSH tunnel or an authenticated HTTPS reverse proxy. The installation does not manage a firewall. Receiver JSON may contain the receiver coordinates; only grant access to users you trust. `DynamicUser` and `ProtectHome` mean a custom decoder JSON location must be readable by unprivileged users and outside protected home directories.

Manual start with an explicit decoder and LAN interface:

```sh
python3 server.py --host 0.0.0.0 --port 8089 --data-dir /run/readsb
```

Service administration:

```sh
systemctl status skyscope1090 --no-pager
journalctl -u skyscope1090 -n 40 --no-pager
sudo systemctl restart skyscope1090
sudo bash uninstall.sh
```

### Upgrade an existing systemd installation

From your Git clone, run the following on each receiver. The `--upgrade` option reuses the existing `/etc/skyscope1090/server.env` without rewriting it. This keeps the bind address, port, decoder path, terrain, station and retention settings. It does not erase receiver analytics, the flight logbook or change feeder services.

```sh
git pull --ff-only
sudo bash install.sh --upgrade
```

**Storage since 0.13.0** · [Balanced storage](#storage-profiles) is the default. Check Health → Storage & writes after upgrading.

**Stations in 0.12.0** · Upgrade each receiver. Then [connect the receivers](#multi-station-dashboard) on just the one you want to use as your dashboard.

**Service checks in 0.10.2** · If the **Services & MLAT** panel is empty, [check the diagnostic message](#services-and-mlat-troubleshooting) after upgrading. The optional helper is off by default.

**Health in 0.10.0** · Open **Health** after the upgrade. Monitoring starts locally with default thresholds. [Configure alerts](#receiver-health-center--smart-alerts) separately on each receiver. External delivery is off by default.

**Weather in 0.7.0** · The installed service selects a regional profile locally when coordinates are available. See [Weather Center](#weather-center) for setup and offline operation. To opt out before upgrading, set `SKYSCOPE_WEATHER=off` in the existing server.env if no separate weather.env is present.

**Aircraft data since 0.6.0** · The installed service automatically downloads public reference files in the background on first use and once per day. For an offline upgrade add `SKYSCOPE_INTELLIGENCE_UPDATE=0` to the existing `/etc/skyscope1090/server.env` before running the upgrade. On a new installation use `--no-intelligence-update`. A regular installation without `--upgrade` writes a fresh environment file, so repeat your custom arguments if you choose that mode.

To migrate a legacy installation from port 8088 to 8089, supply all intended options instead of using `--upgrade`. For example,

```sh
git pull --ff-only
sudo bash install.sh --lan --port 8089
```

Open the new port in your browser. The previous installation can be updated even if it failed due to the Wingbits port conflict. The installer only changes the SkyScope service and files. Browser settings are stored per origin (scheme, host and port), so settings on the old port may not carry over. The installer reports success only after the new SkyScope HTTP service responds.

## Features

- [US airspace](#us-airspace) with FAA temporary flight restrictions, category filters for Special Use Airspace and upper or lower ARTCC boundaries.
- [Multi-Station Dashboard](#multi-station-dashboard) with live readings, 24-hour trends and directional ADS-B range for up to eight receivers.
- [Flight ID guide](#flight-id-guide) for military callsigns, drones, rescue helicopters and balloons. Search by ID or radio name even when the receiver is offline.
- [Weather Center](#weather-center) in Airspace with regional observations, selectable airport reports, wind, radar, warnings and a receiver history comparison.

- [Aircraft Intelligence](#aircraft-intelligence) in Airspace. Select a symbol or row to inspect the aircraft, a possible route and estimates calculated locally. Try **DEMO03** for a direct flight or **DEMO01** for an itinerary with stops.
- Map-first layout with a collapsible aircraft list, fullscreen and kiosk modes (Esc exits kiosk), compact receiver metrics, and floating map controls.
- OpenFreeMap vector maps (Positron in light mode, Dark in dark mode by default; several optional styles), plus custom OpenMapTiles-compatible MapLibre style URLs. Existing raster, satellite, weather, aviation and offline maps remain available.
- Source/altitude coloring switch with a matching legend. Source colors in the table are unchanged. Aircraft symbol size adjusts from 65% to 160% in Setup.
- Advanced aircraft filters for ICAO type prefix, minimum/maximum altitude, and maximum receiver distance. The filter values retain their physical meaning across unit switches; results apply to the map, list and CSV. Missing values are excluded only when the corresponding filter is active.
- Aircraft and helicopters use original, locally drawn vector silhouettes. The map shows differences in wings, nacelles, tailplanes and rotor layouts. Configure the size from 65% to 160% and preview six examples with your preferred ADS-B and MLAT colors in **Setup → Appearance**.
- Live aircraft overview: callsign, ICAO, source, registration/type when included by decoder, baro/GNSS altitude, ground speed, V/S, track, squawk, range, RSSI, messages and age. Click headers to sort; search, filter sources, optionally restrict to position-bearing airplanes; select a row or map symbol. Both valid positions and aircraft without a position are counted. The recent-aircraft view excludes explicit message ages beyond 60 seconds.
- ADS-B, MLAT, Mode-S, TIS-B, ADS-R, ADS-C and unknown/other sources; color-coded symbols, receiver-centered range rings and [live trails for the selected aircraft or all visible aircraft](#airspace-map-controls). For older decoders with no source metadata, a position alone is not treated as proof of ADS-B. Unknown sources remain visible and filterable. Aircraft with reported position age above 60 seconds are not plotted; no artificial locations.
- Live receiver gain (reported dB value, where available), messages/s and local messages above −3 dBFS, plus mean/peak signal and noise where supplied. 1/5/15 minute and since-start statistics. No gain changes are made.
- Optional HeyWhatsThat terrain-based line-of-sight contours on both the live radar and Analytics coverage map, using a local `upintheair.json`; choose all contours, a single altitude, or off.
- Receiver Analytics: background recording of receiver statistics, gain change log, time-series charts, coverage heatmap and 360° range plot by altitude band and position source, with CSV export.
- [Receiver Health Center & Smart Alerts](#receiver-health-center--smart-alerts) monitors host resources, decoder data, feeder services, MLAT and Chrony. Get local alerts for faults, recoveries, aircraft and range records.
- **Gain Analyzer and Hardware A/B** compare stable SDR gain levels, local message rates, strong signals, signal and noise, and observed range by bearing. Save hardware profiles in the browser and export results to CSV.
- Flight History & Replay: a local observation logbook, search by aircraft identity, source filters, time slider, replay speeds, altitude profile and track CSV. Independent, bounded SQLite storage.
- Toggle aviation units (NM, ft, knots, ft/min) versus metric (km, m, km/h, m/s). Configurable font, theme, source/accent colors, labels, rings, station location/name, and polling interval. Automatic colors are bright turquoise (ADS-B) and amber (MLAT) in dark mode, and deep teal and burnt orange respectively in light mode. Choosing a custom source color in Setup disables automatic contrast for that source; re-enable its checkbox to restore it. Existing non-default color choices are preserved. The browser stores your preferences, not the server. CSV export uses clearly labeled native decoder units and km distance, with snapshot time and live/demo/stale flag.
- **Setup → Appearance → Wheel & trackpad zoom** sets sensitivity from 25% to 200% (default 100%) for Airspace, Analytics and Replay. Scroll for small changes anchored at the pointer. Predominantly horizontal motion is ignored. The +/− controls and keyboard still move by a full level. Save the setting in this browser and reload other open tabs.
- Interactive vector or raster map with zoom, pan, fit, home, and readable attribution. A geographic grid is available offline; unavailable tiles do not block access to receiver data. Live status reports missing/stale aircraft and labels stale statistics. Map view uses a simplified Mercator projection, not a navigation product.

### Airspace in dark mode

The antenna badge marks the receiver on the live map and the coverage heatmap. Use the antenna button to centre the live map on your receiver. Older screenshots show the previous RX marker.

Aircraft colours show altitude. The dashed yellow line marks the theoretical reception limit at 12,192 m. Airport markers show flight categories and arrows show wind direction.

[![SkyScope Airspace in dark mode over the Canary Islands with airport weather markers, wind arrows, a terrain contour and the aircraft list sorted by range](docs/screenshots/airspace-dark.png)](docs/screenshots/airspace-dark.png)

*[OpenFreeMap](https://openfreemap.org/) · [© OpenMapTiles](https://openmaptiles.org/) ([design license](https://creativecommons.org/licenses/by/4.0/)) · [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) · Terrain by [HeyWhatsThat](https://www.heywhatsthat.com/) · Weather data by [RainViewer](https://www.rainviewer.com/) · Airport reports from the [NOAA Aviation Weather Center](https://aviationweather.gov/data/api/)*

### Display setup

Open **Setup** and use the symbol preview to compare aircraft sizes as you move the slider. Under **Map providers**, choose an OpenFreeMap style or enter your own tile server settings. Select **Save settings** to keep these choices in the current browser.

| Appearance and receiver | Map providers |
| --- | --- |
| [![Aircraft symbol preview, font size, source colours, automatic contrast and receiver settings](docs/screenshots/setup-appearance.png)](docs/screenshots/setup-appearance.png) | [![OpenFreeMap style, OpenMapTiles style URLs, custom raster tiles and optional provider credentials](docs/screenshots/setup-map-providers.png)](docs/screenshots/setup-map-providers.png) |

## Terrain-based range outlines (HeyWhatsThat)

SkyScope can overlay theoretical terrain/line-of-sight contours from [HeyWhatsThat](https://www.heywhatsthat.com/) in both Airspace and the Analytics coverage heatmap. The **Terrain** selector in the map legend offers all available altitude contours, individual altitudes or Off; **Fit terrain** zooms to the visible contours. Colors and dashed outlines are theme-aware; altitudes follow the aviation/metric unit switch. The layer is independent of ordinary distance rings, aircraft colors and recorded coverage filters, and works over vector, raster and the offline grid. Demo mode uses clearly marked synthetic contours and never reads the real terrain file.

### Reuse an existing file

If you already use terrain outlines with tar1090 or SkyAware, SkyScope automatically looks for a local file in this order:

1. Explicit `--terrain-file /absolute/path/upintheair.json` (or `SKYSCOPE_TERRAIN_FILE`).
2. `/etc/skyscope1090/upintheair.json` (recommended, persists across upgrades).
3. `upintheair.json` beside `server.py` (manual startup) or in the selected decoder JSON directory.
4. `/usr/local/share/tar1090/html/upintheair.json`, then the SkyAware and dump1090-fa / mutability HTML directories.

For a separate tar1090 instance or multiple receivers on one system, explicitly select the correct file or copy it to SkyScope's own config directory. The explicit source takes precedence even if unavailable; a malformed preferred file does not silently fall back to another receiver's geometry. For example, on a systemd installation:

```sh
sudo install -m 0644 /usr/local/share/tar1090/html/upintheair.json /etc/skyscope1090/upintheair.json
```

Alternatively name a readable path outside protected home directories during installation: `sudo bash install.sh --lan --port 8089 --terrain-file /path/to/upintheair.json`. Preserve the option on upgrades. Only SkyScope files/configuration are changed.

### Generate your own contour

1. Visit [HeyWhatsThat](https://www.heywhatsthat.com/), choose **New panorama**, and enter your antenna's location and elevation accurately, including mounting height. Check the panorama's privacy setting; it need not be public. The service receives the location you enter.
2. Once the panorama is ready, copy its view ID from the panorama link (the value after `?view=`).
3. Download a file for the desired altitudes (in metres). For example, 3,048 / 6,096 / 9,144 / 12,192 m correspond to 10,000 / 20,000 / 30,000 / 40,000 ft. The example uses a refraction factor of 0.25 as a modeling assumption; adjust it according to your requirements.

With v0.4.1 or later installed, run the included importer from any directory:

```sh
sudo /opt/skyscope1090/upintheair.sh
```

Enter your panorama ID when prompted. On a source checkout, use `sudo sh /path/to/skyscope1090/upintheair.sh`. You can also specify the ID as the first argument and, optionally, a custom absolute output file as the second (for an explicit `--terrain-file` configuration). The default destination is `/etc/skyscope1090/upintheair.json`. The shipped script is POSIX shell compatible, uses the four altitude levels above, and requires Python 3 and curl.

If validation fails, the importer prints the precise error and retains the private temporary download for troubleshooting. Check it with `python3 /opt/skyscope1090/terrain.py /path/to/download`; remove the temporary file when finished. Do not post private panorama IDs or coordinates in issue reports. The validator supports the real HeyWhatsThat API's altitude strings (such as `"3048"`) as well as numeric values.

The existing file is replaced only if the downloaded file passes validation. Reload the browser; no decoder or SkyScope restart is necessary when changing the local JSON file. The map will display a missing/invalid-file state rather than fake a contour. The local read-only endpoint `/upintheair.json` serves only normalized geometry/altitude and, where available, panorama coordinates. The file and panorama ID are never bundled or committed to GitHub. Terrain data may reveal your receiving location; keep it on a trusted network. Respect the provider's terms and attribution. SkyScope does not submit your receiver coordinates or issue automatic requests to HeyWhatsThat.

### Interpretation

The terrain outline is a **modelled geometric visibility limit**, not a guaranteed 1090 MHz reception boundary. Antenna gain/pattern, local obstacles, buildings/trees, atmospheric conditions, installation accuracy and receiver sensitivity can all affect actual coverage. Receiver Analytics shows sampled decoder positions, separately from this theoretical layer. When the file includes panorama coordinates, SkyScope hides its contours if the configured/displayed receiver is more than 10 km away; otherwise verify the source manually. The check is only a guard against accidentally selecting another station's file, not a validation of antenna height or exact location. The importer accepts the HeyWhatsThat `rings[].alt` (metres) and `rings[].points` ([latitude, longitude]) format with a 4 MiB limit, up to 24 contours and 40,000 total points, and rejects broken or incomplete contours.

## Weather Center

Open **Weather ↗** above the map or select a coloured airport marker. The flight category comes from recent airport observations. An unknown or stale category is grey. Wind arrows point downwind. Directions in the detail view indicate where the wind comes from. Use the existing units button for speeds, heights and distances. Temperature stays in °C, precipitation in mm and pressure in hPa. Times on this panel use UTC.

**Gran Canaria example.** Select **GCLP** in the airport menu to see the decoded METAR and the original METAR and TAF. The coastal forecast above it covers Playa de Maspalomas. The warnings below give the affected area and validity period.

<p align="center">
  <a href="docs/screenshots/weather-center.png"><img src="docs/screenshots/weather-center.png" width="620" alt="Weather Center with the AEMET forecast for Maspalomas, a Gran Canaria Airport METAR classified as MVFR, the TAF and two dust warnings"></a>
</p>

*Fuente: [AEMET](https://www.aemet.es/es/nota_legal) · © AEMET · Airport reports from the [NOAA Aviation Weather Center](https://aviationweather.gov/data/api/). Issue times appear in the screenshot.*

For an existing systemd installation, [upgrade](#upgrade-an-existing-systemd-installation) first. Choose **one** profile per receiver, from the Git checkout or from /opt/skyscope1090.

```sh
sudo bash weather-setup.sh north     # Itzehoe and the Hamburg area
sudo bash weather-setup.sh canary    # Maspalomas and the Canary Islands
sudo bash weather-setup.sh auto      # determine the supported region locally
sudo bash weather-setup.sh off       # disable weather requests and radar
```

- **North** uses DWD Itzehoe (10142), an hourly MOSMIX outlook for the next 12 hours, Steinburg district warnings and nearby airport reports. Select **DWD radar** for precipitation over Germany.
- **Canary** uses AEMET Maspalomas (C689E), Gran Canaria Airport (C649I), the Playa de Maspalomas coastal forecast, warnings for east, south and west Gran Canaria (659004) and reports from eight Canary airports. AEMET regional radar opens as a separate original image with its own timestamp. The map can use **RainViewer** where coverage exists.
- **Both** use NOAA Aviation Weather Center METAR, raw TAF when available and regional SIGMET candidates. The SIGMET screen uses bounding box overlap. The **Airports**, **Wind** and **Alerts** switches control presentation. Map outlines require a supplied polygon. Weather can be incomplete, delayed or unavailable. Check official aviation briefings for flight decisions.

[Request an AEMET OpenData key](https://opendata.aemet.es/centrodedescargas/obtencionAPIKey) for direct observations and the regional radar. Enter it at the hidden prompt on the receiver. Enter keeps the current key. Enter a single minus sign to remove it. Select `canary` again to renew an expired key. Without a key the coastal forecast, zone bulletin and airport reports can still load. The strip identifies the actual source, including an alternate airport observation if the primary station is unavailable.

The setup script writes /etc/skyscope1090/weather.env with mode 0600 and restarts only SkyScope. This file overrides weather settings in server.env and survives upgrades and uninstall. Remove it separately if decommissioning the host. Never put a key into browser settings, Git, screenshots, issue reports or command arguments. The server sends it only to AEMET OpenData. The weather endpoint exposes a configuration flag.

The installed service defaults to `auto`. Only the supported parts of northern Germany and southern Gran Canaria select a region. This uses server coordinates or receiver.json. A browser location override changes the map only. Manual startup accepts `python3 server.py --weather north` or `--weather canary` with an optional `SKYSCOPE_AEMET_KEY` environment variable. Manual startup without a profile permits on-demand radar only. Use `--weather off` to disable both.

The server refreshes products about every ten minutes in a background thread, even with no open browser. **Refresh** rereads the local cache. Radar images are fetched on demand. Requests carry fixed weather site identifiers or the visible radar tile area. Aircraft and exact receiver coordinates are never sent as weather parameters. The demo supplies synthetic weather and disables radar downloads in that browser. For disconnected installations also disable server weather, reference updates and online map layers.

In **Analytics → Weather & reception**, select one observation site at a time. Compare temperature or pressure with maximum ADS-B range, humidity with mean signal, precipitation with message rate, or temperature with estimated PPM. Observations are stored once per source timestamp using the receiver history retention period. Only overlapping receiver measurements within the selected period are paired. The first pairs may take an observation cycle to appear. Missing values and periods before installation stay empty.

## Storage profiles

Open **Airspace → Setup → Receiver storage** to check the active profile and choose a different one. The receiver continues to sample the decoder at the same rate. The profile controls when Receiver Analytics (including coverage) and Flight History commit each group of observations to their separate SQLite databases.

| Profile | Value | Sampling by default | Save interval by default |
| --- | --- | --- | --- |
| Performance | `performance` | 15 s | 15 s |
| **Balanced** (default) | `balanced` | 15 s | 60 s |
| SD Card Saver | `saver` | 15 s | 120 s |

**Upgrade.** Run the usual `sudo bash install.sh --upgrade`. An existing installation without a profile uses Balanced automatically. Your decoder, history interval, database files and retention limits stay in place. To change the profile, copy the command from Setup and run it on that receiver. For example, to select SD Card Saver run

```sh
sudo /opt/skyscope1090/storage-profile.sh saver
```

The helper changes only `SKYSCOPE_STORAGE_PROFILE` in `/etc/skyscope1090/server.env` and restarts SkyScope. Verify the active profile under **Health → Storage & writes**. Use `balanced` to return to the default or `performance` to save each sample. Browser users have read-only access. The display settings button only saves browser preferences. New installations and manual server runs also accept `--storage-profile` followed by a value from the table.

**Durability and visibility.** The live map keeps updating between saves. Charts, exports and replay show committed data, which can lag by one batch. Custom history intervals use a whole number of samples per batch, rounded down to at least one sample. The interval shown in Health is the normal schedule. Dense traffic can trigger an earlier save at 16,000 buffered positions or coverage cells. Normal service stops, restarts and Ctrl-C drain pending batches. Sudden power loss or a forced stop can lose pending data, typically up to one minute with Balanced or two with Saver. A failed transaction is retried on the next poll. When a persistent error fills the queue (up to two batches or the row threshold), new observations can be skipped. Check Health and the service journal. Reference data imports, weather observations and alert state use their own schedules.

**Read the counters.** Health displays the active profile, queue counts, save times, available space, individual database sizes including their WAL files and the change in combined size. A change in file size is different from the amount written. The process line uses Linux [write_bytes](https://man7.org/linux/man-pages/man5/proc_pid_io.5.html) since SkyScope started, including imports and writes that can later be cancelled. The device line uses [sectors written](https://docs.kernel.org/block/stat.html) by all applications since the device counter started. It selects the block device of the analytics directory, then history or reference data if earlier sources are disabled. For a partition it reports the parent disk. Other drives are excluded. Both counters are estimates of host activity and cannot measure physical flash wear.

The 1 h and 24 h windows are kept in RAM. After a restart or counter reset they show only the elapsed window. Missing counters appear as a dash. The default alert requires two consecutive readings of at least 512 MiB of SkyScope writes over a full trailing hour. Adjust it under **Health → Alert rules** or set `SKYSCOPE_HEALTH_WRITES_MIB=0` in `health.env` to disable it. Choose the threshold for your station’s workload. Read-only `/api/storage` provides recorder status even when Health is off. `/api/health` includes the measured totals.

## Receiver Analytics

Open **Analytics** in the top bar. The collector runs inside the local SkyScope service, independently of any open browser. Upgrade using the existing installation procedure; analytics is enabled by default. History starts with the first real observations **after installing**, not retroactively. The decoder and its gain settings are never modified.

- Choose 1 hour, 6 hours, 24 hours, 7 days or 30 days. Charts show all-source and local SDR messages/s, local strong-signal percentage, gain (including minimum/maximum), mean signal/noise and peak levels, estimated PPM, dropped sample blocks, concurrent aircraft counts by source and maximum observed distances. The gain change log lists up to 50 most recent observed transitions, with the time between observations; it cannot tell exactly when or why gain changed. Missing measurements remain unavailable, never invented as zero.
- Reception stats use completed, fresh `last1min` decoder intervals, deduplicated by interval end timestamp even across restarts. Strong-signal percentages use consistent accepted/strong counter pairs and a weighted denominator when aggregating. Rates divide counts by measured interval duration. Gain and frequency error are recorded only where the decoder reports them. Signal/noise chart points are averages of reported interval values, not recomputed RF power measurements. Longer chart ranges aggregate to 5-minute (7 days) or 30-minute (30 days) buckets; the latest bucket may be incomplete.
- Aircraft snapshots are sampled every 15 seconds and combined into minute aggregates. Aircraft counts are concurrent samples, not unique daily flights. Coverage requires valid receiver coordinates and explicit position age of at most 15 seconds. The heatmap uses 0.1° geographic cells with log-scaled relative sample density, and the polar plot reports maximum observed distance in 10° bearing sectors, separated by altitude bands (ground, below 10,000 ft, 10,000–24,999 ft, at least 25,000 ft, unknown).
- ADS-B and MLAT coverage can be selected independently. **This is observed decoder coverage, not an RF propagation model, proof of direct local antenna reception, or an exact measure of the radio horizon.** Remote network-fed ADS-B positions can be included; MLAT indicates multilateration availability. Range samples beyond 1,000 km are excluded. The map uses OpenFreeMap, OSM or offline grid. Coverage is grouped by hour, so a period may include the preceding partial hour, and coverage is displayed for the most recently recorded station location.
- CSV exports the chart aggregates, with UTC timestamps, bucket duration and native metric distance (km). Unit and theme preferences are shared with the live dashboard. The demo has fictional traffic/history and is marked synthetic.

### Reading the coverage and history charts

Select a **Time range**, **Position source** and **Altitude** band. The 360° plot shows the farthest observed position in each direction. The heatmap shows where the decoder recorded the most position samples. The dashed terrain contour gives a separate estimate for the selected altitude.

[![Receiver Analytics in light mode with a 24-hour ADS-B range plot and a coverage heatmap around the Canary Islands](docs/screenshots/receiver-coverage.png)](docs/screenshots/receiver-coverage.png)

*[OpenFreeMap](https://openfreemap.org/) · [© OpenMapTiles](https://openmaptiles.org/) ([design license](https://creativecommons.org/licenses/by/4.0/)) · [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) · Terrain by [HeyWhatsThat](https://www.heywhatsthat.com/)*

Move the pointer over a history chart to read an interval. Compare the message rate and strong signals with SDR gain, then check the gain change log for the times when the receiver reported a new value.

| Signal and gain history | Traffic, range and gain changes |
| --- | --- |
| [![Message rate, signals above −3 dBFS, SDR gain and signal and noise levels over time](docs/screenshots/receiver-signals.png)](docs/screenshots/receiver-signals.png) | [![Estimated frequency error, aircraft counts, observed ADS-B and MLAT range, dropped blocks and the gain change log](docs/screenshots/receiver-range-and-gain.png)](docs/screenshots/receiver-range-and-gain.png) |

### Local storage and configuration

On a systemd installation, history is stored under `/var/lib/skyscope1090/analytics.sqlite3` (the state directory is managed by systemd); manual startup defaults to `~/.local/state/skyscope1090/analytics.sqlite3`. SQLite is part of Python's standard library. The collector uses a local database with WAL and does not upload data. Aircraft identifiers, individual flight tracks, and raw decoder JSON are not stored in history. Receiver coordinates are rounded to 0.001° for coverage grouping. Analytics and coordinates are available to anyone who can reach the unauthenticated SkyScope service; keep it on a trusted network. Map requests may still go to the selected map provider.

Default retention is **30 days** for receiver/traffic statistics and **7 days** for coverage, with an hourly cleanup and a cap of 250,000 hourly coverage aggregate rows (oldest hours are dropped first; a busy receiver may have shorter coverage history). At most 12,000 highest-density geographic cells are returned to the browser. SQLite may retain previously allocated disk space for reuse. The database survives restarts, upgrades and uninstall. Configurable ranges are 1–90 days for statistics and 1–30 days for coverage.

```sh
sudo bash install.sh --lan --port 8089 --analytics-days 30 --coverage-days 7
# Opt out of analytics (keeps existing stored history):
sudo bash install.sh --lan --port 8089 --no-analytics
```

Receiver location normally comes from `receiver.json`. If it is unavailable, receiver history still works, but coverage requires explicit coordinates at install/start time via `--station-lat LATITUDE --station-lon LONGITUDE` (replace placeholders with your own coordinates). The browser-only Setup coordinates are not sent to the collector. Keep station overrides local and do not commit them. For manual server operation, `--analytics-db /path/to/analytics.sqlite3` overrides the storage path. An unavailable analytics database is reported without disabling live traffic.

## Multi-Station Dashboard

Open **Stations** to see your local receiver and up to seven remote SkyScope installations together. **Try demo** opens two simulated stations without polling any receivers. A single receiver works without configuration.

### Connect two receivers

1. [Upgrade SkyScope](#upgrade-an-existing-systemd-installation) to 0.12.0 or later on both hosts. Choose one receiver to serve the dashboard. The other one only needs to accept connections from that host over a trusted LAN or private VPN such as Tailscale.
2. On the dashboard host, open **Stations → Configure**. Enter the local name, the remote name and the remote SkyScope origin, for example `http://receiver-b:8089`. Use the actual SkyScope port. Omit credentials, paths and query strings.
3. Copy the generated command, review the entire list and run it once in a terminal **on the dashboard host**. Close the dialog and click **Refresh**. No service restart is needed.

For example, the following command names the local station North and adds South.

```sh
sudo python3 /opt/skyscope1090/stations.py --local 'North' --station 'South' 'http://receiver-b:8089'
```

Repeat `--station NAME ORIGIN` in the same command for more receivers. Each run replaces the complete list. To remove all remote stations, run the command with only `--local 'North'`. Avoid adding this receiver under another address. Each server can have its own list.

The helper writes `/etc/skyscope1090/stations.json` atomically. Upgrades and uninstall preserve it. For a custom path, set `SKYSCOPE_STATIONS_FILE` or pass `--stations-file` to the server and use the same path with `--file` on the helper. The service must be able to read it. The default file is readable by local users and its names and addresses are visible to dashboard viewers. **Keep SkyScope on a trusted network.** It has no built-in authentication. Do not expose the port to the public internet. Use private networking or TLS for sensitive links.

### What the dashboard shows

- The overview refreshes about every ten seconds. Each card shows traffic, fresh positions, message rates, current ADS-B range, gain, strong-signal share, signal, noise and available health readings. The strong-signal percentage uses local accepted messages above −3 dBFS. The main rate includes all sources. Each station is counted separately because reception can overlap.
- Choose **A** and **B** for a comparison over the last 24 completed UTC hours. Switch between message rate, mean aircraft count, peak ADS-B range, gain and strong-signal percentage. The range plot compares maximum observed ADS-B distance in 36 ten-degree sectors relative to each receiver. Open **Hourly values and range by bearing** for exact figures. These measurements can include network feeds.
- History requires [Receiver Analytics](#receiver-analytics) on each host. For range, provide receiver coordinates in `receiver.json` or through the server station settings. Browser-only coordinates do not affect server measurements. Missing data stays blank. **CSV** exports the current snapshot in the selected units. Offline receivers retain a status and no live values.
- The dashboard host reads only `GET /api/station` from each configured peer. This endpoint returns numeric summaries without coordinates, aircraft identifiers, credentials or other peers. The original databases stay on each host. `GET /api/stations` returns the configured overview. The browser does not need cross-origin access. Direct links to a remote station require network access from the browser as well.

### Troubleshooting stations

Run `curl -fsS http://receiver-b:8089/api/station` on the dashboard host, substituting the remote address. A working endpoint returns JSON with `skyscope-station-v1`. For **Offline**, check DNS, the remote listener, firewall, VPN permissions and HTTPS certificates. A loopback-only listener cannot be reached from another machine. An upgrade preserves the previous bind address. **Check version or port** indicates a missing endpoint. **Check clock** indicates a time difference greater than a minute. Check synchronization on both hosts. For **No fresh traffic**, inspect the remote decoder and its `aircraft.json` timestamp. A disconnected peer retries independently while the page is open.

## Receiver Health Center & Smart Alerts

Open **Health** on the live dashboard. Its badge counts active faults. **Try demo** shows synthetic readings, a strong-signal warning and examples of each event type. These examples never enter the live log or the delivery queue. The real receiver keeps running independently of any open browser.

[![Smart Alerts with aircraft and range rules above a UTC event log showing strong-signal warnings, recoveries and a new ADS-B range record](docs/screenshots/smart-alerts.png)](docs/screenshots/smart-alerts.png)

**Reading the event log.** At 09:53 UTC, 10.6% of local messages exceeded −3 dBFS. The recovery at 09:55 shows when two readings confirmed the condition had cleared.

| Check | What to look for |
| --- | --- |
| Host | CPU temperature where Linux exposes thermal zone 0, RAM use, storage on the analytics volume (root volume without analytics) and time since boot. |
| Decoder | SkyScope checks the timestamps inside `aircraft.json` and `stats.json`. Aircraft data expires after 30 seconds. An empty fresh list is valid. A completed one-minute interval expires after 180 seconds. Missing stats on a decoder that has never provided them are shown as unavailable. |
| Radio | Local accepted messages per second, gain, noise, strong-signal share and dropped blocks depend on the SDR and decoder. Two intervals with dropped blocks trigger a warning. A strong-signal reading needs at least 1,000 local messages. |
| Services | Detected systemd units include readsb, dump1090-fa, Wingbits, PiAware, FR24, RadarBox and supported feed and MLAT clients. A failed unit or a previously active unit becoming inactive triggers an alert. Active only confirms local service state. |
| Clock and MLAT | Chrony reports the signed system clock error in ms. A positive value means fast. Missing synchronization or excessive absolute error can trigger a warning. For supported MLAT clients SkyScope shows peers, outlier percentage and reported sync status when available. |

The server samples the host and decoder about every 15 seconds and probes services and Chrony about every minute. A fault or recovery requires two readings. Re-reading one completed SDR interval, clock probe or MLAT report cannot confirm an alert. Unknown measurements cannot confirm a recovery. Check the event log for the UTC time and reason. A stopped SkyScope process, power failure or complete loss of connectivity requires a separate external monitor.

### Directional reception

Open **Health → Directional reception** for 36 ten-degree sectors. The chart compares the furthest observed ADS-B position in each direction with the median of the previous seven daily maxima at the same UTC hour. It uses existing Analytics coverage at the same site, excludes ground reports and MLAT, and adds no sampling or database writes. The table shows observed distances, comparable days and the number of position samples. Network feeds, traffic patterns and weather can all affect range.

After a three-minute allowance for buffered writes, the current hour is used from minute 45 onward. Until then the panel shows the previous hour. Each comparison needs 40 recorded minutes, at least three historical days with 20 or more fixes per sector, and at least 20 current fixes and 40% of the usual sector traffic. Sparse data and missing positions never count as zero range. Short retention may prevent comparisons.

The default alert requires a 30% drop in the same sector on two distinct readings. The monitor checks every five minutes. A fresh comparison is required to clear an alert. Set **Sector range drop** to zero in **Alert rules** to keep the comparison without alerts. Check the time and directions before investigating a hardware issue.

### Configure local rules

Choose **Health → Alert rules**, adjust the thresholds and lists, then download `health.env`. Copy the file to the receiver and review it. From that directory run

```sh
sudo install -m 0600 health.env /etc/skyscope1090/health.env
sudo systemctl restart skyscope1090
```

Refresh **Health** to verify the settings. The dashboard has read-only access. You can also edit `/etc/skyscope1090/health.env` directly. The following example uses the default thresholds plus two example watch lists. Both lists are empty by default.

```ini
SKYSCOPE_HEALTH_TEMP_C=80
SKYSCOPE_HEALTH_RAM_PCT=95
SKYSCOPE_HEALTH_DISK_PCT=90
SKYSCOPE_HEALTH_WRITES_MIB=512
SKYSCOPE_HEALTH_CLOCK_MS=100
SKYSCOPE_HEALTH_STRONG_PCT=10
SKYSCOPE_HEALTH_MIN_RATE=0
SKYSCOPE_HEALTH_RECORD_KM=100
SKYSCOPE_HEALTH_RANGE_DROP_PCT=30
SKYSCOPE_HEALTH_TYPES=AT76,E295,A400
SKYSCOPE_HEALTH_FAVORITES=DEMO42,000042
```

- Set `STRONG_PCT`, `MIN_RATE`, `WRITES_MIB` or `RECORD_KM` to zero to disable the corresponding alert. The minimum local rate is off by default to avoid warnings during quiet periods. Invalid settings are flagged and use their defaults.
- Use up to 50 comma-separated entries per list. Types use exact ICAO type codes. Favorites match an exact six-digit hex address, registration or callsign. Local aircraft data can fill in missing types and registrations. A favorite takes precedence over a type match. SkyScope alerts once per address until the matching aircraft has been absent for 30 minutes. Very short visits between samples may be missed.
- The first fresh ADS-B range sets a baseline for this site. A new maximum must reach the configured minimum and exceed the last notified distance by at least 1 km. Alerts are at least 15 minutes apart. Changing the server-side station coordinates (rounded to three decimals) resets the record. Observations may include network-fed aircraft. MLAT and positions older than 15 seconds are excluded.

### Optional external delivery

Without a destination SkyScope only displays events locally. To enable delivery, create `/etc/skyscope1090/notifications.env` as a root-owned file with mode `0600`. For a new file run `sudo touch /etc/skyscope1090/notifications.env` and `sudo chmod 0600 /etc/skyscope1090/notifications.env`, then use `sudoedit /etc/skyscope1090/notifications.env`. Add only the settings for your chosen service and restart `skyscope1090`. Keep secrets out of browser settings, terminal history, Git and screenshots.

| Destination | Variables in `notifications.env` |
| --- | --- |
| [ntfy](https://docs.ntfy.sh/publish/) | `SKYSCOPE_NTFY_URL` is a full HTTPS topic URL. Use a protected topic with a separate `SKYSCOPE_NTFY_TOKEN` where supported. Anyone with access to the topic can read alerts. |
| [Telegram](https://core.telegram.org/bots/api#sendmessage) | `SKYSCOPE_TELEGRAM_TOKEN` and `SKYSCOPE_TELEGRAM_CHAT` select a bot and chat. Start a conversation with the bot first. |
| [Home Assistant](https://www.home-assistant.io/docs/automation/trigger/#webhook-trigger) | `SKYSCOPE_HA_WEBHOOK` is the full `/api/webhook/<secret-id>` URL. Enable POST. Read `receiver`, `kind`, `title`, `detail` and Unix `time` from `trigger.json`. Prefer HTTPS. Plain HTTP is supported only with a private LAN or loopback IP literal. |

`SKYSCOPE_NOTIFY_NAME` optionally sets the receiver label. Only `fault,recovery` are forwarded by default. To include aircraft identifiers and range events explicitly set `SKYSCOPE_NOTIFY_EVENTS=fault,recovery,favorite,type,range`. Review recipient access first. Delivery is best effort. **Ready** means configured, **Delivered** means the endpoint returned HTTP success. The bounded in-memory queue expires messages after ten minutes and does not retry failed sends.

### Services and MLAT troubleshooting

**Health → Services & MLAT** checks the host running SkyScope. It can only see local services. A missing status alone does not establish a feeder outage. SkyScope first reads unit properties with `systemctl show`, then tries `systemctl list-units` if it finds no supported units. The dashboard distinguishes missing tools, system bus errors, denied access, timeouts and a successful query with no matching units.

Run this read-only check on the receiver. Adjust the names for your installation.

```sh
systemctl --system list-units --all --plain --no-pager --full \
  readsb.service dump1090-fa.service wingbits.service piaware.service \
  fr24feed.service rbfeeder.service chrony.service '*mlat*.service'
```

- **No matching units** — compare the names with the supported [decoder, feeder and MLAT units](health_probes.py). A remote decoder or a service in another container may have no local unit.
- **No systemd or missing systemctl** — check where SkyScope is running. The helper below requires a systemd installation on the same host.
- **Access denied or system bus unavailable** — if the terminal lists services but SkyScope cannot read them, enable the optional helper below. If the terminal also fails, check systemd on the receiver first.
- **Active with missing peers** — service state and MLAT reports are separate. SkyScope checks `/run/<unit>/stats.json` and recent readable journal entries. A client must report numeric statistics. Reports expire after 20 minutes. Zero peers or a positive `bad_sync_timeout` can trigger an alert. Peer count alone cannot establish synchronization.

#### Optional local helper

After [upgrading](#upgrade-an-existing-systemd-installation), enable the helper only if you need it.

```sh
sudo systemctl enable --now skyscope1090-probes.timer
```

Allow up to two minutes, then refresh **Health**. To inspect the last run, use `systemctl status skyscope1090-probes.service --no-pager`. A successful one-shot service can be inactive between runs.

The timer runs a separate, restricted root process once a minute. It has no network access to remote hosts and exports only supported unit states, numeric MLAT statistics and timestamps to `/run/skyscope1090-probes/status.json`. Local users can read this file. SkyScope still runs as an unprivileged dynamic user without additional journal permissions. Direct service readings take priority. Fallback unit readings expire after 150 seconds. Reusing the same snapshot cannot confirm an alert.

To turn off the helper and clear its last export, run

```sh
sudo systemctl disable --now skyscope1090-probes.timer
sudo systemctl stop skyscope1090-probes.service
sudo rm -f /run/skyscope1090-probes/status.json
```

### MLAT permissions and privacy

Existing `--export-mlat` cron jobs still work for numeric MLAT statistics alone. If you switch to the timer, remove the old SkyScope job from `/etc/cron.d/skyscope1090-mlat` and its `/run/skyscope1090-mlat.json` export. The timer also handles MLAT reports.

Keep the dashboard on a trusted network. Anyone with access can read the watch lists, events and service states via `/api/health`. Credentials and raw logs are excluded. The private file `analytics.sqlite3.health.json` next to the analytics database stores up to 200 events for 30 days, active faults, recent matches, known services, rounded site coordinates and the range record. When analytics is disabled the monitor uses memory only. Set `SKYSCOPE_HEALTH_ENABLED=0` in `server.env` or pass `--no-health` to disable the live monitor. Upgrades and uninstall preserve the state file and optional environment files. Remove them separately if retiring the receiver.

## Gain Analyzer

Open **Gain** from Live Traffic, Analytics or History. The analyzer uses the existing Receiver Analytics database and never writes to the decoder or changes automatic gain. It requires no additional service, key or database migration. The installed service records measurements with Analytics enabled. For the demo, open `/gain.html?demo=1` on your SkyScope server. This mode uses only synthetic measurements and a separate set of browser profiles.

1. Choose the last hour, 6 hours, 24 hours, 7 days, 30 days or a saved hardware window. Use **Refresh** to include newly recorded intervals.
2. Inspect **Gain response** and the table for each gain reported in dB. The selector switches between local accepted messages per second with strong signal share, and mean signal with noise. Move across the chart or inspect the corresponding table row for exact values.
3. Set a **Strong signal ceiling**. The initial 5% is an editable analysis preference, not a universal SDR limit. **Gain to test** is an observational suggestion for a controlled experiment. Auto-gain, traffic changes, interference and hardware changes can influence it. No setting is applied.
4. Use **CSV** to export stable measurement time, valid paired time, signal and noise, peak, local rate, strong share, matched rates, ceiling and assessment. Empty numeric fields indicate missing measurements.

### What qualifies as a measurement

The summary uses complete decoder intervals inside the selected window, ordered by end time. The analyzer skips overlapping intervals so rolling one-minute reports do not inflate duration or totals. Gain rows use a separate pass over eligible intervals. Reports must indicate the same gain from at least the start of the interval through its end. Changes, missing gain reports and gaps longer than the interval plus two seconds (minimum 30 seconds) reset this check. Changes between observations may go undetected. Short samples are listed even when a suggestion would be unreliable.

Local rate is accepted messages divided by measured seconds with counts. Strong share is the sum of valid strong counts above −3 dBFS divided by their paired local accepted counts. Invalid pairs and empty denominators are excluded. Reported signal, noise and mean gain use duration-weighted averages of the readings. Peak uses the highest reported value. These metrics do not use network message totals.

Each candidate must have at least **30 minutes** of valid paired observations within the selected strong-share ceiling. To limit traffic bias, the analyzer compares only UTC hours with at least three minutes per eligible setting. It requires at least two common hours and 15 matched minutes per setting. Each interval belongs to the hour containing its final included second. Each shared hour has equal weight in the matched rate. At least two settings must still meet the ceiling across matched data. The highest matched rate wins only if distinct at 0.1 msg/s precision. A fixed-gain receiver, disjoint trials, fast gain changes or insufficient data can legitimately produce **No recommendation**.

### Hardware A/B

Open **Gain → Hardware A/B**. Choose separate past UTC windows up to 30 days each. The defaults are the two preceding 24-hour periods ending on the last full hour. Use the same station and similar times of day and traffic. Record when you changed the hardware and vary one component at a time. For example, compare the same SDR and antenna before and after adding a filter.

[![Hardware A/B with the RTL-SDR Blog V3 template highlighted, receiver measurements for two UTC windows and a directional range plot](docs/screenshots/hardware-setup.jpg)](docs/screenshots/hardware-setup.jpg)

- In **Setup A** and **Setup B**, open **Hardware** and choose a **Hardware template** or leave **Custom window** selected for your own equipment. Templates keep the dates you entered. For example, choose **RTL-SDR Blog V3** for the period before you added a preamp and **RTL-SDR Blog V3 + Uputronics** for the period after. You can compare immediately. SkyScope cannot detect or configure your hardware. The demo has separate example profiles and synthetic measurements.
- **Save profile** lets you customize the name, SDR, antenna, amplifier / LNA, filter, cable and notes. Choose from suggestions or type your own values. A saved profile includes the selected UTC dates. Selecting it under **Saved profiles** restores those dates. **Edit profile** updates the saved window and details. **Save as new** keeps the old profile.
- Profiles stay in this browser for this server origin. Clearing browser storage removes them. A profile stores labels and dates only, so export results before the underlying history expires.
<p align="center">
  <a href="docs/screenshots/hardware-setup-gain-test.png"><img src="docs/screenshots/hardware-setup-gain-test.png" width="480" alt="Save setup A dialog for an RTL-SDR Blog V3 with antenna, Uputronics amplifier, filter, cable, notes and the selected UTC window"></a>
</p>

**Reading the comparison.** In this example, window B averaged 35.7 more local messages per second than window A, but its maximum observed ADS-B range was 15.2 km shorter.

- **Compare windows** reports B minus A. Strong signal differences are percentage points. The comparison includes complete, non-overlapping receiver intervals even when gain changes or the decoder provides no gain. Duration and coverage warnings highlight uneven samples. A higher rate or a longer maximum range by itself cannot establish a hardware improvement.
- **Directional range** uses maximum observed ADS-B distance in 36 ten-degree sectors. Only complete UTC hour buckets contained in the selected window are eligible. Coverage has its own retention and row cap (default up to 7 days). Missing bearings have no arc. A window containing multiple recorded sites has its ranges suppressed. Cross-site differences and the combined plot are hidden when locations differ. Positions can include network feeds. A receiver window cannot prove local RF coverage.
- **CSV** exports both profile descriptions, windows, measurements, differences and sectors in the selected distance units. The export can include personal notes. Check before sharing.

The read-only `/api/gain` endpoint accepts `period` or integer Unix seconds `start` and `end`, optionally paired with `startB` and `endB`. Other options are `limit` (0–100 percent, one decimal place) and `demo=1`. Profile names and notes stay in browser storage. Live mode returns HTTP 503 if Analytics is unavailable. The synthetic mode works without any receiver or Analytics database.

## Rare aircraft and first sightings

Open **History → Rare Aircraft & First Sightings**. Choose first sightings in the past 24 hours, rare local types or all recorded types. Select a type to find its sessions and replay a track. The logbook accepts exact filters such as `type:FA8X`. The live aircraft card links to the same log when a matching type has been recorded.

First seen means the earliest observation session for a type **still in the local log**. An expired record or a replacement history database can make a type appear new again. Rarity means at most two recorded sessions for a type, after the log has accumulated records on at least three UTC dates. Multiple flights by one aircraft can count separately. This describes local reception, without inferring global rarity. Only typed sessions with recorded positions contribute. The read-only `/api/history/types` summary covers up to 4,096 recently seen types and is cached in RAM for one minute. Recorder batching can delay new entries. With Flight History disabled, no sightings are inferred.

**Optional photo.** Click **Load photo** on a live aircraft card. SkyScope checks that the current decoder target still matches the selected registration. Only then does the receiver request metadata from the Planespotters.net public API over HTTPS. This sends the registration and receiver's public IP to the provider. The browser loads the linked thumbnail directly from the provider, exposing its public IP to the image host. A photo may show a previous holder of the registration.

No photo request runs automatically, in demo mode or for a disputed identity. Up to 128 successful metadata responses stay in RAM for ten minutes. SkyScope does not archive photos, send browser cookies to the API or relay image files. If loading fails, use the direct link to open the provider in a new tab. Complete any verification there. A browser check does not authenticate the receiver. The card distinguishes missing photos, denied requests, rate limits and thumbnail errors. Use **Retry photo** for a fresh attempt.

## Flight History & Replay

**New in v0.8.0.** Open **History** from Live Traffic or Receiver Analytics. The selected-aircraft card also has a **Flight history** link that searches its address. No account or API key is required. The recorder runs in the installed SkyScope service even when no browser is open.

- The logbook lists received observation sessions with callsign, registration, ICAO24, type, last observed time (UTC), sampled duration, position sources, highest reported altitude and maximum distance from the receiver when known. Search by callsign, address, registration, type or available decoder description. Select time range, ADS-B, MLAT or other position sources; use Previous / Next for the result pages.
- Click a row to fit the recorded track on the map. Play or pause at 1×, 10×, 30×, 60× or 120× time speed. Use the timeline, altitude profile or previous/next observation buttons to seek. Metric/aviation units and light/dark mode follow the shared settings. OpenFreeMap, OpenStreetMap and an offline geographic grid are available.
- The player shows an actual recorded position, not an interpolated flight path. Its time and the age of the last observation are distinct. After a gap of more than 90 seconds the aircraft marker disappears until a new recorded point is reached. The drawn track and altitude profile connect sampled fixes and break across gaps; these lines are not measured continuous paths. No route, takeoff, landing or flight duration is inferred.
- **Page CSV** exports the current 50-row result page; **Track CSV** exports the selected session's sampled positions with UTC timestamps, altitude (ft), speed (kt), range (km) and signal (dBFS). Raw export units are fixed and named in the headers. Synthetic exports are labelled as demo data.
- Try `/history.html?demo=1&grid=1` on an installed server for fully offline synthetic history. The demo makes no requests for real receiver history.

### Recording and retention

Each installed receiver gets its own private database at `/var/lib/skyscope1090/history.sqlite3`, separate from `analytics.sqlite3` and the aircraft reference cache. The upgrade enables history by default. It records only new, recent decoder positions; it cannot recreate flights from before the recorder was installed. Mode-S aircraft without positions, known surface-vehicle/obstruction categories and the identified fixed ground transmitter are excluded.

The default sampling interval is 15 seconds. Only decoder fixes whose reported position age is at most 15 seconds (or the configured shorter interval) are accepted. Duplicate snapshots/fixes are ignored, and missing measurements remain missing. Sessions split when a target disappears for over 20 minutes, when a nonempty callsign or identity conflicts, or at 12 hours. A session is an observed segment, not a confirmed individual flight. A receiver may include network-fed positions; a recorded position is not proof of local RF reception.

The default retention is **up to 7 days and 500,000 samples**, whichever is reached first. Pruning removes whole oldest sessions, not partial tracks, so actual retention may be shorter at busy receivers. SQLite reuses freed pages; the row limit bounds retained samples but is not a filesystem size quota. The UI displays the current point count and database/WAL size.

For a new installation, optional parameters include:

```sh
sudo bash install.sh --history-days 7 --history-interval 15 --history-max-points 500000
```

For an existing installation, use `sudo bash install.sh --upgrade` and set or add these values in `/etc/skyscope1090/server.env` if you want to adjust defaults:

```ini
SKYSCOPE_HISTORY_ENABLED=1
SKYSCOPE_HISTORY_DAYS=7
SKYSCOPE_HISTORY_INTERVAL=15
SKYSCOPE_HISTORY_MAX_POINTS=500000
```

Allowed ranges are 1–30 days, 5–60 seconds and 50,000–2,000,000 positions. Restart with `sudo systemctl restart skyscope1090`. Set `SKYSCOPE_HISTORY_ENABLED=0` to stop recording and disable history endpoints; existing records are preserved. For a new install use `--no-history`. A manual server run records only if explicitly enabled (e.g. `python3 server.py --history-db ./history.sqlite3`). It can use `--history-days`, `--history-interval`, `--history-max-points` and `--no-history` independently from Analytics.

History and receiver coordinates are private local data. No identifiers or tracks are sent to aircraft reference services. Online basemaps receive their usual geographic tile/style requests; choose Offline grid to avoid those requests. Because the web interface has no authentication, keep it behind a trusted LAN/private tunnel or an authenticated reverse proxy. Do not expose it directly on the Internet. Uninstall preserves history alongside receiver analytics and the aircraft cache.

## Aircraft Intelligence

Click a map symbol or select a table row with a mouse or the Enter key. The card keeps the callsign, model, airline, registration, year built, engine count and type where known. Open **Receiver & flight details** for Mode-S, GNSS, signal and avionics values. Use the minus button to collapse the card or Esc to close it. The sortable list and CSV describe decoder observations, with missing type and registration filled from local reference data where available.

- **Route** shows airports in order, including intermediate stops, IATA and ICAO identifiers, flags and names where available. A match comes from the transmitted callsign and a public reference table. It cannot confirm a filed flight plan, actual destination, schedule or diversion. A registration callsign, a reused flight number, a missing position or a private flight may have little or no useful route information.
- **Direct distance and approximate ETA** use the current fix, a great-circle distance and current ground speed. Distances follow the aviation/metric switch. Time is UTC, with +1d for a rollover. This ignores routing constraints, changes in wind, descent and holding. An unknown leg, ground contact, stale position, strong track mismatch or geographical mismatch suppresses the projection. No ETA is calculated outside 50–900 kt or beyond 24 hours.
- **Dashed line** shows the direct connection to a possible destination. The solid accent trail comes from positions received during this browser session. **Show direct line on map** fits the connection into the map. Toggle these layers independently in **Setup → Appearance**.
- **Try it offline** with `/?demo=1&grid=1`. Select **DEMO03** for a synthetic Airbus A321neo flight from Hamburg to Gran Canaria. **DEMO01** includes Fuerteventura and **DEMO02** has no known route. No receiver or reference download is needed for these examples.

**Example from v0.6.0.** Selecting **TAM8078** highlights the Boeing 787-9 in the list and opens its details on the map. The **Probable · callsign** label identifies São Paulo (GRU) to Amsterdam (AMS) as a possible route.

[![Light-mode Airspace map and aircraft list with the TAM8078 detail card showing a Boeing 787-9, its probable GRU to AMS route and receiver measurements](docs/screenshots/aircraft-intelligence.png)](docs/screenshots/aircraft-intelligence.png)

*[OpenFreeMap](https://openfreemap.org/) · [© OpenMapTiles](https://openmaptiles.org/) ([design license](https://creativecommons.org/licenses/by/4.0/)) · [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) · Terrain by [HeyWhatsThat](https://www.heywhatsthat.com/) · Reference data from [VRS](https://github.com/vradarserver/standing-data) and [OurAirports](https://ourairports.com/data/)*

### Local reference data

The systemd service uses `/var/lib/skyscope1090/aircraft.sqlite3`, separate from the analytics database. No extra web port, database server or API key is needed. The first import may take several minutes on a Pi. The dashboard starts immediately and the selected card retries a pending lookup automatically. Check progress in `journalctl -u skyscope1090 -n 40 --no-pager` for `Aircraft Intelligence ready` or a refresh error.

1. The installer enables a background worker in the SkyScope service. On an empty cache and subsequently about every 24 hours it retrieves the [VRS Standing Data](https://github.com/vradarserver/standing-data) GitHub ZIP from codeload.github.com. It imports versioned CSV tables into a private local cache. The [CC0 aircraft records](https://github.com/vradarserver/standing-data/tree/main/aircraft/schema-01) cover only a subset of aircraft. Decoder registration and type take precedence. No conflicting airframe details are merged. Ambiguous model variants only contribute shared attributes.
2. [OurAirports](https://ourairports.com/data/) provides a public-domain airports.csv supplement via davidmegginson.github.io. The VRS importer fills gaps on matching ICAO codes. The [airport overlay](#airports-runways-and-measurements) also uses runway endpoints from a separate weekly import. The bulk importer excludes private owners, serial numbers and airline regular expressions.
3. The worker checks the archive license marker, expected columns, record counts and SQLite integrity. A successful build replaces the old cache atomically. During refresh allow space for the existing database, its replacement and compressed downloads. A failed build leaves the last working cache available and retries after one hour. The displayed date is the local import date. Estimates pause after seven days without an import.
4. The live UI requests `/api/aircraft`, a copy of the current decoder snapshot with missing type and registration filled from compatible local references. The original `/data/aircraft.json` remains unchanged. Full details for the selected target are requested via `/api/intelligence?hex=…`, which matches the current receiver snapshot and looks up that aircraft locally. It normalizes callsigns, preserves significant suffixes and rejects ambiguous airline aliases. No aircraft identifiers, receiver coordinates or flight histories go to these data providers. After import the lookup works offline. Map layers have separate network requirements.

### Expanded aircraft coverage (v0.8.1)

SkyScope now imports the original [Mictronics Aircraft Database](https://github.com/Mictronics/aircraft-database) (ODC-By 1.0) into a separate local `aircraft-mictronics.sqlite3` cache next to the VRS database. The December 20, 2026 archive contained 457,696 individual addresses, including many previously missing aircraft. The live list, selected details, icons, and new history observations benefit from the additional identity coverage. VRS remains the route and airline reference; Mictronics supplies missing type, registration and available descriptions by exact ICAO24 only. Conflicting identities are not merged. It does not provide live schedules or guarantee a match for every aircraft.

The same update setting controls the aircraft and airport caches. Mictronics is refreshed at startup if missing and about every seven days thereafter; the previous database stays available during refresh. Allow additional storage for two copies of the cache and the ZIP. Check the log for `Mictronics aircraft cache ready`. No external flight-by-flight API, credentials, or decoder changes are needed. Source credit appears in the details card and CSV exports; see [third-party notices](THIRD_PARTY_NOTICES.md).

Two additional community-reported airframes are available immediately even without a bulk import:

| ICAO24 | Registration | Type | Model |
|---|---|---|---|
| 4AC9EB | SE-ROK | A20N | Airbus A320-251N |
| 4ACA07 | SE-RPG | B738 | Boeing 737-8JP |

These are exact-address references, not assignments to SAS827 or NSZ5422. Aircraft can change between flights; the normal callsign route lookup still applies.

### Ultralight aircraft

SkyScope recognizes **ULAC** (ultralight aircraft), **UHEL** (ultralight helicopter) and **GYRO** (ultralight autogyro). When a type is missing, a compatible German **D-M** registration with three further letters gives a visual UL hint on the map and in replay. A callsign alone never supplies a registration. The hint leaves the ICAO type field empty in statistics and exports.

The local supplement includes the community report **3FFD71 · D-MMLW · “Meine Liebe Wa Wa!”**. Search the live table by address, registration or nickname when the target is present. The nickname is displayed separately from the model. This address association has not been independently confirmed. Conflicting decoder, VRS or Mictronics identification takes precedence. The report supplies no manufacturer, model, engine or scheduled route.

### General aviation reference supplement

The ICAO type reference table can contain a model family even when no individual airframe exists in the public VRS aircraft subset. ADS-B broadcasts a 24-bit address; registration and model generally come from separate reference data. Missing type/registration can therefore also affect the map silhouette and aircraft filter.

Five individual airframes are available immediately, even before a bulk import:

| ICAO24 | Registration | Type | Model |
|---|---|---|---|
| 394C6C | F-GTDM | C206 | Cessna U206F Stationair |
| 3472CA | EC-NUV | P208 | Tecnam P2008JC MkII |
| 34334A | EC-GHS | P68 | Partenavia P.68 Observer |
| 398268 | F-HATI | PIVI | Pipistrel Explorer (Virus SW 121A) |
| 3D1A9F | D-EIIH | C172 | Reims-Cessna F172M Skyhawk |

The first four records include the community-supplied build year and serial number. A precise six-digit ICAO24 match is required; a callsign alone is never used to assign an identity. Compatible decoder and VRS fields take precedence, and conflicting registrations or types suppress the supplement. P68 uses a light twin-piston silhouette; C206, P208 and PIVI use small single-piston silhouettes. Other aircraft with these type codes get family names, not an asserted exact variant. The supplement is disclosed in the card's data credit (see [data notices](THIRD_PARTY_NOTICES.md)).

For these general aviation examples the card shows **No verified route · general aviation**. Training, parachute and other local flights may have no scheduled route to resolve. No origin, destination, mission or ETA is inferred from their registration or callsign. The received session trail is still available.

**Itzehoe (EDHF)** · The club Cessna D-EIIH is associated with `3D1A9F`. The separate address `3D55A8` has been reported as D-FERO with a transponder warning. A `DEIIH` callsign on that address is insufficient to identify the aircraft. SkyScope flags the row, displays the discrepancy on selection and skips automatic identity and route matching for that address. The reported label is searchable and is never copied into missing registration or type fields. Decoder-provided fields remain visible.

### Manual or disconnected operation

A manual server start leaves downloads disabled by default. To enable automatic updates choose a dedicated cache path outside the web directory.

```sh
python3 server.py --intelligence-db ./aircraft.sqlite3 --update-intelligence
```

To import on another computer, obtain the [VRS main branch ZIP](https://github.com/vradarserver/standing-data/archive/refs/heads/main.zip) and optionally [airports.csv](https://ourairports.com/data/). Keep the ZIP intact. Omit `--airports airports.csv` for a VRS-only offline import.

```sh
python3 standing_data.py --output aircraft.sqlite3 --archive standing-data-main.zip --airports airports.csv
python3 mictronics_data.py --output aircraft-mictronics.sqlite3 --archive aircraft_db.zip
python3 server.py --intelligence-db ./aircraft.sqlite3
```

Obtain the original [Mictronics aircraft_db.zip](https://github.com/Mictronics/aircraft-database/blob/main/aircraft_db.zip) if additional identity coverage is wanted. The last command reads existing databases without updating them. Use a recent snapshot. An installed service can also read a local file via `SKYSCOPE_INTELLIGENCE_DB` in its environment file. Place the file outside protected home directories with read permission for the service and set `SKYSCOPE_INTELLIGENCE_UPDATE=0` for read-only mode. Restart SkyScope after changing the environment file. Uninstall preserves the cache and analytics history.

## Aircraft type data

SkyScope uses the ICAO type designator (`t`) already supplied by readsb or another compatible decoder, with a built-in non-exhaustive classification of common aircraft types. If no recognized type is available, the ADS-B emitter `category` is used (A1–A7, B and C categories where meaningful). With neither field available, a recognizable helicopter description such as `H2T` can still supply the general class. Other unidentified targets use a generic marker. MLAT aircraft can also display type-specific markers when the decoder knows their type. No type is inferred from speed, altitude, callsign or the data-source field `type`.

The local display includes AT75 (ATR 72-500), AT76 (ATR 72-600), E295 (Embraer E195-E2), A400 (Airbus A400M Atlas military transport) and A20N (Airbus A320neo). The A320-251N variant is shown when a matching decoder or aircraft record supplies the detail. A20N alone covers multiple variants.

The exact identifier `7777XCAN` (callsign or registration, ignoring case and surrounding whitespace) identifies a fixed ADS-B transmitter on Gran Canaria. It has an upright radio mast, receiver details and no flight route. It remains selectable in the target list and on the map when a position is available. New aircraft totals, trails and coverage samples exclude this station. Existing aggregate history is preserved.

### Airport vehicles

In **Airspace → Targets**, select **Ground Vehicles** to see airport vehicles on the map and in the table. Select **Aircraft only** to keep parked and taxiing aircraft visible, or **All targets** to restore the full list.

| Demo callsign | Identification | Symbol |
| --- | --- | --- |
| `FIRE01` | Category `C1` or type `EMER` | Emergency truck |
| `OPS02` | Category `C2` or type `SERV` | Service vehicle |
| `RAMP03` | Type `GND` without a more specific category | Generic vehicle |

A vehicle category takes precedence over a generic type. Emergency vehicles can include airport fire crews. The category alone cannot identify the responding service. A ground altitude alone never marks an aircraft as a vehicle. Try the parked A220 `DEMO04` in the same demo.

Identified vehicles, fixed transmitters and obstacles (`C3`–`C5`) are excluded from aircraft totals, trails, new range and coverage samples, aircraft watch alerts and new flight history. The raw decoder feed, receiver message counts and previously saved records stay unchanged. Upgrade each station so its own statistics use these rules.

### Aircraft families and variants

The [local aircraft catalog](web/aircraft-types.json) supplements VRS and Mictronics with shared labels, categories and map profiles for live traffic and replay. It works before the first database download and survives daily cache rebuilds. Search the aircraft list by family name or code. A family entry helps display a known type. It cannot identify an unknown ICAO24 address by itself.

| Designators | Examples and limits |
| --- | --- |
| `P06T`, `DA62`, `P28A` | Tecnam P2006T, Diamond DA62 and the Piper PA-28 family. The Archer LX needs an explicit model match because Warrior and other Archer variants share P28A. |
| `A400`, `C130`, `C30J`, `A332` | Airbus A400M, Hercules and Super Hercules. A332 includes commercial A330s. The card identifies the A330 MRTT only with tanker model evidence. |
| `U2` | Lockheed U-2 Dragon Lady and ER-2 share the type code. An explicit U-2S, U-2R, TU-2S or ER-2 record refines the label. The long-wing symbol is independent of callsign and altitude. |
| `P8`, `E3CF`, `E3TF` | Boeing P-8 Poseidon and E-3 Sentry (AWACS). Explicit P-8A details take precedence. |
| `RFAL`, `EUFI`, `SB39`, `MIR2`, `TOR` | Rafale, Eurofighter Typhoon, JAS 39 Gripen, Mirage 2000 and Tornado. |
| `F4`, `F5`, `F16`, `F18H`, `F18S`, `F22`, `F35` | Phantom II, F-5, Fighting Falcon, Hornet, Super Hornet / Growler, Raptor and Lightning II. Specific records can identify F-4E, F-5M or EF-18A/B/M. |
| `HAWK`, `M346`, `K50`, `E314`, `Y130`, `L159`, `L39` | Hawk 51/66, M-346FA, FA-50GF/PL, Super Tucano, Yak-130, L-159A and L-39NG Skyfox where the variant is known. `FA50` denotes the Dassault Falcon 50 and `T50` the Cessna Bobcat. |
| `MG29`, `MG31`, `SU24`, `SU25`, `SU27`, `SU57` | MiG-29/35, MiG-31 and Sukhoi families. Su-30 shares SU27. No unverified Su-54 code is assigned. |
| `T22M`, `TU95`, `T160` | Tupolev Tu-22M, Tu-95 / Tu-142 and Tu-160. `TU22` is a separate designator. |
| `AN2`, `AN12`, `AN22`, `AN24`, `AN26`, `AN32`, `AN72`, `A124`, `A225` and others | Antonov families from the An-2 to heavy transports. Inclusion of a historical model does not imply active service. |
| `C5`, `C5M`, `C17`, `IL76`, `C27J`, `C295` | Galaxy, Super Galaxy, Globemaster III, Il-76 / Il-78, Spartan and C295. |
| `K35R`, `K35E`, `R135`, `C135`, `E6` | KC-135, RC-135 / TC-135, C-135 and E-6 Mercury. |
| `B1`, `B2`, `B52` | Lancer, Spirit and Stratofortress. The aircraft type field and ADS-B emitter category are separate fields. |
| `Q1`, `Q4`, `Q9`, `Q25` | Predator, Global Hawk, Phoenix, Triton, Reaper, Guardian and Stingray families. |
| `BALL` | The balloon icon stays upright, even when track is missing. Emitter category B2 alone is too broad to select this icon. |

The catalog also recognizes selected decoder spellings such as `C130J`, `RQ4D` and `MQ9`. These aliases are for display. Type filters, CSV and exact-match Health rules use the received or locally resolved code.

| Type codes | Offline names and model details |
| --- | --- |
| `P28R`, `P28S`, `P28T`, `P28U` | Piper Arrow, Turbo Arrow III, Arrow IV and Turbo Arrow IV |
| `AC50`, `DA40` | Aero Commander 500 / North American Rockwell Shrike Commander and Diamond DA40 |
| `E170`, `E75L`, `E75S` | Embraer E170 and E175 (ERJ-170-200). The E175 has long- and short-wing entries. The decoder label `E175` also works. |
| `BCS1`, `BCS3`, `A318`, `A319`, `A19N` | Airbus A220-100, A220-300, A318, A319 and A319neo |
| `B752`, `B753` | Boeing 757-200 and 757-300. Specific C-32A or C-32B model data can refine `B752`. |
| `K35E`, `K35R` | KC-135E and the KC-135 family. Identifying the R or T variant requires an explicit model. |
| `DH8A`, `DH8B`, `DH8C`, `DH8D` | Dash 8 series 100, 200, 300 and 400 (Q400) |

### Business jets

The [local catalog](web/aircraft-types.json) covers 84 business jet type codes. Live traffic, the selection card and replay use the same profiles. A type code is enough to show a family name offline. For example, `C56X` covers the Citation Excel, XLS and Ascend. A specific decoder or matching aircraft record can refine the label.

| Try in the offline demo | What to look for |
| --- | --- |
| `DEMO29` · `FA8X` | The live demo includes an explicit **Dassault Falcon 8X EASy III** description. In **History → Demo**, the same code alone gives **Dassault Falcon 8X**. |
| `DEMO35` · `FA6X` | The Falcon 6X uses a twinjet symbol. The Falcon 50, 900, 7X and 8X have three rear engines. |
| `DEMO30` · `HDJT`, `DEMO32` · `SF50` | The HondaJet has overwing engines and the Cirrus Vision Jet has a V-tail. |
| `DEMO11` · `C56X`, `DEMO31` · `GA7C` | Compare the midsize Citation with the larger Gulfstream G700. |

Use `GALX` for the Gulfstream G200 / IAI Galaxy. The designator `G200` belongs to the Akrotech / Giles G-200 light aircraft. Shared airliner codes such as `B738` keep their airliner symbols because the code alone cannot identify a VIP configuration. See [FAA aircraft type designators](https://www.faa.gov/documentLibrary/media/Order/FAA_Order_JO_7360.1K_Aircraft_Type_Designators.pdf) and Dassault's [8X flight deck update](https://www.dassaultfalcon.com/news/dassault-aviation-at-nbaa-bace-2023-convention/).

### Rescue helicopters

The local catalog includes 54 helicopter entries covering 91 type codes and decoder aliases. Examples include Airbus EC135 / H135 (`EC35`), EC145 / H145 (`EC45`), Leonardo AW139 (`A139`), Robinson R44, Sikorsky S-92 and Boeing CH-47 Chinook (`H47`). With only category `A7` or a generic helicopter description such as `H2T` the card can identify the class while leaving the type code blank.

Try **Demo → CHX42**. The synthetic target has an A7 category and no type code. Its card links to **Christoph 42** at DRF Luftrettung in Rendsburg. The usual station aircraft is an Airbus H145 with five blades. A substitute may fly under the same callsign. SkyScope keeps this reference separate from the received model and hides the usual station model on the card when a type is available.

Try **CHXE5** for an example with `EC45` and explicit BK117 D-3 model data. This displays **Airbus H145 (D-3)** and the five-blade symbol. A bare `EC45` covers several variants. The callsign alone never chooses a variant.

### Flight ID guide

Open **Aircraft → Flight IDs** next to **CSV**. Search by ID, name or radio name, or choose **Military**, **Drones**, **Helicopters** or **Balloons**. The [local guide](web/flight-ids.json) ships with SkyScope and needs no API key or extra download. You can browse all 46 entries without receiving a matching signal.

| Group | Examples | How to read a match |
| --- | --- | --- |
| Military (31) | `RCH` (REACH), `RRR` (ASCOT), `GAF`, `AME`, `QID`, `MMF` | The guide distinguishes three-letter designators from spoken radio names. `RFR` is a general Royal Air Force prefix. `NATO` is ambiguous. Neither identifies a drone. |
| Drones (7) | `MAG` (MAGMA), `NOU`, `FORTE`, `MAGMA`, `TROY`, `COMET`, `PHONX` | `MAG` and `NOU` are published designators. The five longer patterns are community reports and appear as **Unverified**. |
| Helicopters (3) | `CHX` (CHRISTOPH), `CHX42`, `CHXE5` | German air rescue prefix and two [DRF station references](#rescue-helicopters). Only exact station IDs show the station aircraft. |
| Balloons (5) | `HBAL` followed by digits, `HBAL AERO`, `D-O…`, `OH-FIN`, `HB-QIK` | These include a reported high-altitude series, a flight-planning example, a German registration format and two historical registrations. The guide lists historical examples such as `HBAL01` and `HBAL356`. |

Select a target on the map or in the list. When a reference applies, open it from **Aircraft Intelligence** to see its source and format. Try the synthetic **Demo** targets `RCH042`, `FORTE42` and `HBAL042`. The demo provides their type codes separately.

The guide accepts partial searches. Live checks use the whole ID. Exact station IDs take precedence over numeric prefix patterns. Existing route matches, disputed identities and conflicting type evidence can suppress a hint. Callsigns are reused. A reference never sets a target’s type, registration, operator, route, base or map marker, and cannot trigger an aircraft-type alert. For a rescue callsign without other evidence the card can show a generic helicopter badge labeled as a callsign match. An explicitly configured favorite callsign can still match the received callsign. See [sources and limitations](THIRD_PARTY_NOTICES.md).

### Reading the symbols

Select a map marker or an aircraft row. A small SVG beside the callsign in **Aircraft Intelligence** follows the selected object, its track or true heading and the active **Color by** setting. It remains visible when you collapse the card. Without direction data, the card shows the silhouette in its default orientation. The map keeps its neutral marker.

The silhouette represents an aircraft family. The type code in the aircraft list comes from the decoder or compatible local identity data when the decoder does not supply it. Sizes are relative screen sizes, independent of map zoom. Rotor blades are static and schematic. Shapes are shared across OpenFreeMap, OpenMapTiles, raster imagery and the offline grid. All paths are stored locally and cached by the browser.

| Example designators | What to look for |
| --- | --- |
| EUFI, F16, F35, MIR2, TOR | Canard, conventional fighter, stealth, delta and swept-wing profiles |
| E3CF, Q4, Q9, A225 | Radar disc, long-span uncrewed aircraft, pusher and six-engine transport |
| C172, DA42, PC12, GLID | Single or twin propellers, single turboprop or glider wings |
| AT75, AT76, A400 | Twin and four-engine turboprops |
| AC50, BCS1, BCS3, B752, B753 | Commander twin, A220 and short or stretched 757 |
| DH8A, DH8D, K35R | High-wing Dash 8 variants and a four-engine tanker with a refuelling boom |
| C510, C56X, GA7C, FA8X | Small, midsize and large business jets, plus the Falcon trijet |
| CRJ7, E190, E295 | Rear-mounted or wing-mounted regional jet engines |
| A320, A20N, B738, A21N | Shorter fuselage, upturned wing tips or stretched fuselage |
| A333, B789, A346, MD11 | Large twin, raked wing, four-engine and trijet forms |
| B748, A388 | Two different large four-engine silhouettes |
| R44, EC35, S92, EC25, H47 | Light, medium, large and tandem rotorcraft |

- Markers point along ground track, falling back to true heading if track is unavailable. With neither value present, fixed-wing traffic appears as a dot and rotorcraft use a round rotor without a tail. This avoids implying a direction while hovering.
- **Color by → Source** uses the configured colors. **Altitude** uses the altitude bands. An automatic light or dark outline keeps the shape visible when map and marker colors are similar.
- For a local preview open `/?demo=1&grid=1` on your SkyScope server. This uses synthetic traffic. If real traffic looks less varied, check whether the decoder is supplying `t` and `category` in `aircraft.json`.

SkyScope imports the original Mictronics database separately from the decoder. [tar1090-db](https://github.com/wiedehopf/tar1090-db) provides a readsb-compatible aircraft database. See [readsb](https://github.com/wiedehopf/readsb) for its database configuration and [JSON field documentation](https://github.com/wiedehopf/readsb/blob/dev/README-json.md). The decoder database is optional and is not installed by SkyScope. SkyScope sends no aircraft identifiers to an aircraft database service. Decoder settings and files are unchanged.


## Satellite and weather playback

Open **Layers → World → NOAA infrared** to see a satellite mosaic of cloud cover. The infrared layer works together with one precipitation source. Select radar in **Layers** or use the map toolbar. All new products start off. No additional key is needed. Demo mode and the receiver's weather-off setting disable image downloads.

| Product | Coverage | Available image sequence |
| --- | --- | --- |
| NOAA infrared | 60° S to 60° N, including the Canary Islands and northern Germany | Last six longwave mosaics, typically hourly |
| RainViewer | Worldwide where available | Up to two hours at ten-minute intervals |
| DWD radar | Germany | Up to ten images at five-minute intervals |
| NEXRAD via Iowa Environmental Mesonet | Contiguous US | Ten five-minute UTC archive slots, ending ten minutes behind the latest interval for ingestion |
| NOAA radar | Contiguous US | Up to ten nowCOAST base reflectivity images at the published times |

Use **▶** to animate, drag the slider to pause at a particular image or press **Latest** to follow updates. The counters and UTC times belong to each image layer independently. **Only the weather changes.** Aircraft continue to use receiver time. Playback pauses when the tab is hidden. Missing images, partial results and areas outside coverage are indicated separately. The AEMET Canary radar remains available as a regional image in the Weather Center.

The Pi reads time catalogs on demand from fixed sources, checks the age of the latest samples, and shares a RAM cache of up to 192 image tiles or 12 MiB of compressed image data, whichever limit is reached first. Up to four upstream tile downloads run at a time. No weather image files or animation frames are stored on the receiver SD card. External providers see the receiver's public IP and requested tile areas. The browser may use its own HTTP cache. Resolution is limited to zoom 7 and adjusted to the visible area. Large displays may see upscaled images. Use for observation only.

## Map Layer Center

Select **Layers** above the live map to mix overlays independently of the basemap. Use the sliders to set opacity or **Turn all off** to hide these layers. The OpenAIP and radar shortcuts share the same switches. Airport, terrain and measurement tools remain independent. Preferences for built-in layers stay in this browser.

**Europe** offers six optional historical references from [tar1090](https://github.com/wiedehopf/tar1090/tree/2658c46d962361cba11df30083af5d77ae73c21b/html/geojson). These include AWACS orbits for Germany, the Netherlands, Poland and the UK, UK radar corridors and UK aerial refueling areas. Dates in the list show file revisions (2020–2023). Geometry cannot establish current activity, activation or flight paths. Use only for observation.

Enabling a reference sends a direct request from the browser to raw.githubusercontent.com for the selected file. GitHub receives the browser IP and file name. No receiver coordinates or API keys are sent. The browser keeps the parsed shapes in memory. Online references are disabled in demo and standalone mode.

**Local GeoJSON** works offline. Select World, Europe or United States, then choose a file. Use WGS84 longitude / latitude with point, line or polygon geometry, including multi-geometries and collections. A short name property can be displayed at zoom 6 and above. Up to four files can be open at once, each up to 2 MiB, 30,000 positions and 1,000 shapes. Files stay in the current tab and are removed on reload. Import only data you may use.

## US airspace

Open **Layers → United States** in live mode. Use **Show contiguous US** to move the map from another region, then zoom or pan normally. You can combine all three FAA overlays with a basemap, radar and satellite imagery. The overlays start off. This browser remembers your switches, opacity, SUA category and ARTCC level.

| Layer | What the map shows | Controls |
| --- | --- | --- |
| Temporary Flight Restrictions (TFR) | Red outlines and shading for published polygons that match an entry in the FAA list | Choose a notice to read its description and request the overall UTC window. **Show area** fits all its mapped parts. **No shape** means the notice is listed but has no matching polygon. |
| Special Use Airspace (SUA) | Amber outlines and light shading | Show all areas or select military operations, restricted, warning, alert, prohibited or danger areas. |
| Air Route Traffic Control Centers (ARTCC) | Dashed blue boundaries with center identifiers | Select upper or lower airspace. Upper is the default. |

Select the **TFR** timestamp above the map to reopen the list. The timestamp is the map service response time. A notice may have several schedules, altitude ranges or unmapped areas. An unknown date remains unknown. Weather playback changes only the imagery. It does not reconstruct historical airspace.

**For observation only.** Boundaries are simplified and may be incomplete or delayed. Shading does not establish whether an area is active. Check the [FAA TFR list](https://tfr.faa.gov/tfr3/?page=list), individual NOTAMs and [SUA schedules](https://sua.faa.gov/). Never use SkyScope for navigation or flight planning.

**Network and storage.** The receiver fetches the selected layers on demand without an API key. FAA and its GIS provider receive the public IP of the receiver and the requested dataset or notice ID. No aircraft data or station coordinates are sent. The shared RAM cache holds the TFR list and polygons for up to five minutes, and each other dataset for up to 24 hours. Individual notice details are requested only for a selection and expire with the list. The server rejects TFR map timestamps older than ten minutes. Expired layers disappear on a failed refresh. Turn the layer off and on to retry, or wait for the automatic retry. No airspace files are written to the receiver SD card. These layers are disabled in demo mode and in the standalone preview.

## Airports, runways and measurements

Open **Airports** above the Airspace map. At zoom 7 and above, the map shows medium and large airports. Zoom 9 adds smaller airfields. Select a code to center on the airport and zoom in. At zoom 11 and above, **Runways** draws open surfaces with usable endpoint coordinates. **Approach axes** adds a dashed five-kilometre extension with arrows toward each end. These are geometric illustrations only. They do not indicate the active runway, an instrument procedure, a cleared approach or current operating conditions. Never use SkyScope for navigation.

Choose **Measure** and click or tap two map points. The readout shows great-circle distance in NM or km and the initial true bearing from A to B. The points remain tied to their coordinates while panning or zooming. A third click starts a new measurement. **Done** or Escape returns to aircraft selection. Try **Airports** and select **ZZ01** in the synthetic offline demo.

**Local data** · With automatic reference updates enabled, SkyScope fetches [OurAirports](https://ourairports.com/data/) airports.csv and runways.csv at startup if missing and then weekly. A separate cache is replaced only after validation. The default name is `aircraft-airports.sqlite3` in the receiver state directory. See **Health → Storage & writes** for its size. The existing `SKYSCOPE_INTELLIGENCE_UPDATE=0` setting also disables these downloads. With only VRS data available, the map can show airport markers without runways.

The browser requests at most 240 entries per view from the receiver's read-only `/api/airports` endpoint. Zoom in to separate nearby labels. No view coordinates are sent to OurAirports. Online basemaps retain their usual network requirements. The measurement tool works without airport data.

For an offline import, run this as the account that owns the receiver data. Use the same primary database path configured for the service.

```sh
python3 aerodromes.py --intelligence-db aircraft.sqlite3 --airports airports.csv --runways runways.csv
```

## Airspace map controls

- **Follow aircraft** in the selected aircraft card keeps a fresh position in view, beside the card on a desktop or above it on a phone. Zoom stays adjustable. Pan the map, open a bookmark, choose another aircraft or select **Stop following** to leave follow mode. Filtering the target out, losing the live feed or losing a current fix also ends tracking.
- **Setup → Appearance → Smart labels** tries several positions around each symbol. The selected callsign takes priority. In crowded areas, some other callsigns disappear until there is room. Their symbols and table entries remain selectable. Disable Smart labels for fixed placement.
- **Live trails** defaults to the selected aircraft and five minutes. Choose **All visible aircraft** or **Off**, with time windows of 1, 5, 10, 15 or 30 minutes. Trails respect filters. The selected trail uses the accent color. Other trails use the marker colors. Gaps over 90 seconds break the line.
- **Bookmarks** saves the current map center and zoom under a name. Click the name to return. Save the same name again to update it. Each browser origin has separate lists of up to 24 bookmarks for live and demo views. If browser storage is unavailable, new bookmarks last only until reload.

Live tracks use only this tab’s memory. Reloading or switching between live and demo clears them. The recent position buffer holds up to 1,024 aircraft with up to 362 points each. These controls add no receiver database writes and leave Flight History and its retention settings unchanged.

## Map providers, cost and licensing

The **application code** uses the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for software, aircraft and airport data, terrain, map services and weather terms. Browsers request visible basemap and aviation tiles directly and use normal HTTP caching. External map services receive the browser's IP address and requested map area. Radar is fetched through the Pi on demand with a bounded in-memory cache. Radar providers receive the server address and requested tile area.

| Provider | Integration | Conditions |
| --- | --- | --- |
| OpenFreeMap | Default for new browser profiles; key-free vector maps | Public instance or self-hosting; attribution to OpenFreeMap, OpenMapTiles and OpenStreetMap required. Provider availability is not guaranteed. |
| OpenMapTiles | Custom vector style URL | Open vector schema (BSD + CC-BY), OSM data ODbL; supply a hosted MapLibre style and provider attribution. Hosting/download costs and usage terms depend on the provider. |
| OpenStreetMap | Raster street basemap and automatic vector fallback | Open data (ODbL); community raster service subject to its tile policy, no bulk/offline downloading. Use your own compliant provider at larger scale. The standard attribution is displayed. |
| Esri/ArcGIS | Optional World Imagery | Supply a permitted, browser-restricted ArcGIS access token in Setup. Not license-free; pricing, account requirements and additional data attribution apply. Verify current provider terms before publishing. |
| OpenAIP | Optional aviation overlay | OpenAIP data uses [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/). Use an authorized browser key and follow the [provider terms](https://www.openaip.net/legal). Overlay starts at zoom 4. |
| DWD | Observations, forecast, district warnings and optional radar | Deutscher Wetterdienst, see the linked reuse terms. |
| AEMET | Coastal weather and optional regional radar | Fuente: AEMET. Authentication required for station records and regional radar. |
| NOAA Aviation Weather Center | METAR, TAF, SIGMET | Public API with request limits. |
| FAA | Optional TFR, SUA and ARTCC overlays | [FAA references and transformation notes](THIRD_PARTY_NOTICES.md#map-rendering-and-layers). |
| NOAA nowCOAST | Optional infrared and US radar | [NOAA nowCOAST](https://nowcoast.noaa.gov/) time-enabled WMS. |
| Iowa Environmental Mesonet | Optional US radar | [IEM tile services](https://mesonet.agron.iastate.edu/ogc/) for archived NEXRAD mosaics. |
| RainViewer | Optional weather overlay | Past radar frames only. Intended for personal/educational/small community use per current API guidance; zoom 7 native, upscaled beyond it. Coverage may be incomplete. |
| Offline grid | Local geographic grid | Grid layer is local. Disable online overlays and automatic reference downloads for disconnected use. |

Never commit API keys, decoder coordinates, or private network configuration into GitHub. Browser-accessible keys are necessarily visible to the browser: use provider-restricted, revocable keys, not server secrets. Custom XYZ tile URLs must contain `{z}`, `{x}`, `{y}` with attribution supplied in Setup. Check the provider's license and usage policy before use. The project does not represent that all map services are unrestricted or permanently free.

### Vector map setup

New browser profiles start with OpenFreeMap; existing saved basemap choices are preserved. Select **OpenFreeMap · Vector** in Airspace to switch an existing profile. Setup offers Auto (Positron/Dark), Positron, Liberty, Bright, Dark and Fiord. The aircraft colors still follow the UI theme, so Auto gives the intended contrast.

To use your own OpenMapTiles-compatible tile server, enter its complete MapLibre style JSON URL in Setup (e.g. `https://your-map-server/styles/basic/style.json`), its attribution, and optionally a night style URL. Then select **OpenMapTiles · Custom** in Airspace. A raw XYZ tile URL or a TileJSON URL is not sufficient. Styles, sources, glyphs and sprites need to be accessible to your browser, including appropriate CORS for cross-origin assets and HTTPS when serving the dashboard over HTTPS. This feature is a client integration, not a local tile-generation server. No private server credentials should be entered.

**Safari Web Inspector** · The optional MapLibre installation includes `vendor/maplibre-gl.js.map` from the same verified package as the JavaScript. An upgrade fetches the package if the map is missing. On an offline upgrade, SkyScope omits the unavailable source map reference from the served script. The source map is for inspecting code and is independent of geographic map tiles.

The vector layer requires browser WebGL; the decoder and Raspberry Pi do not render it. Aircraft, rings, labels and tracks remain on the existing local Canvas in a north-up, flat Mercator projection. The vector service receives map requests, not the aircraft feed. If the library or vector style cannot load, SkyScope automatically uses the configured OSM raster provider (or the geographic grid if raster tiles are also unavailable). The map status and attribution show the active provider; Retry vector map attempts the requested source again.

Provider documentation:
- [MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/) (separate BSD-3-Clause license, served at `vendor/maplibre-LICENSE.txt` when installed)
- [OpenFreeMap quick start](https://openfreemap.org/quick_start/)
- [OpenMapTiles documentation and attribution](https://openmaptiles.org/docs/)
- [OSM tile usage](https://operations.osmfoundation.org/policies/tiles/)
- [OSM copyright and license](https://www.openstreetmap.org/copyright)
- [Esri service data](https://developers.arcgis.com/rest/basemap-styles/service-data/)
- [Esri data attribution](https://www.esri.com/en-us/legal/terms/data-attributions)
- [OpenAIP API docs](https://docs.openaip.net/)
- [RainViewer API terms and FAQ](https://www.rainviewer.com/api.html)
- [RainViewer Weather Maps API](https://www.rainviewer.com/api/weather-maps-api.html)

## Decoder data contract

The server presents exactly three JSON files from readsb or dump1090-fa under `/data/`. The web UI polls `aircraft.json` every second by default, stats every five seconds and receiver metadata approximately every 30 seconds. Use: [readsb JSON specification](https://github.com/wiedehopf/readsb/blob/dev/README-json.md), [dump1090 JSON specification](https://github.com/flightaware/dump1090/blob/master/README-json.md). These are separate upstream projects and are not bundled.

### Strong signals

The statistic is computed for the chosen completed interval, not from individual aircraft RSSI:

```text
accepted = sum(stats[period].local.accepted)
strong_signals = stats[period].local.strong_signals
percentage = 100 × strong_signals / accepted
```

All accepted correction buckets count toward the denominator. The numerator and denominator both come from the **local SDR**. Network-only decoders, missing `local`, missing counters, impossible counters, or accepted=0 show an unavailable value (not a misleading 0%). A reported strong count of zero with positive accepted is legitimately 0%. `strong_signals / (end-start)` is the strong-message rate. Total messages/s uses `messages / (end-start)` and is explicitly labeled all sources. Gain is independent of the chosen aggregation window: the parser checks `gain_db` at top level and recent local/period locations; if absent, it displays unavailable, not a configured or guessed value. Actual fields differ by decoder/version/SDR support.

### Status and privacy

Known aircraft snapshots are retained if polling temporarily fails, but flagged stale; timestamps are read from the decoder. Clock skew may also produce a stale status. Optional receiver stats and aircraft metadata are omitted gracefully when unsupported. Tracks are browser-session-only, with bounded points per aircraft and eviction after 30 minutes. Flight metadata lookups stay on the receiver. The optional bulk refresh sends no receiver data to GitHub or OurAirports. Online map services still receive the requested map area.

## Tests and development

```sh
node --test tests/*.test.mjs
python3 -m unittest discover -s tests -p 'test_*.py'
bash -n install.sh && bash -n uninstall.sh && bash -n weather-setup.sh && sh -n upintheair.sh
```

Node 20.10+ is only required for development tests. CI runs automatically on GitHub pushes and pull requests. A push to main changing standing_data.py or mictronics_data.py also checks the respective public bulk import in the temporary runner directory. The downloaded data is never committed or uploaded as an artifact. The Python suite also exercises the aircraft card, weather controls, gain and hardware comparison, health alerts and configuration export, and analytics plots at two viewport widths if Google Chrome is installed or `CHROMIUM_EXECUTABLE` is set. The browser smoke script `tests/browser_smoke.py` requires Playwright and its Chromium installation (`pip install playwright && playwright install chromium`), not needed for normal use. Run with the test server on port 8089. Map smoke testing uses the offline grid and synthetic data so it does not fetch public tiles. Optional `tests/browser_vector.py` requires `python3 fetch_maplibre.py` and WebGL-capable Chromium; it exercises the actual local MapLibre renderer against deterministic style fixtures and checks fallback, theme changes, filters and kiosk. It does not depend on the public provider. The optional `tests/browser_analytics.py` runs against the same test server and verifies synthetic analytics, controls, map, CSV and mobile layout. For the additional live-path test, start a separate server with a fresh synthetic decoder fixture (as in `tests/test_analytics.py`, use current Unix timestamps, gain 38.6 dB, 6,000 messages in 60 sec and a known receiver location), a temporary analytics database, and run `ANALYTICS_FIXTURE=1 python3 tests/browser_analytics.py`. Do not run that fixture test against a real receiver. The optional `tests/browser_terrain.py` starts a temporary local server with a synthetic terrain file and tests actual Canvas rendering, vector integration, unit/theme changes, analytics, site mismatch and error states. Set `CHROMIUM_EXECUTABLE` to a custom Chromium binary if needed.

### Project structure

```text
web/           HTML, CSS, ES modules, map renderer and demo data
web/navigation.mjs  airport overlay, runway axes and two-point measurements
web/airspace.mjs  browser-only trails, bookmark validation and label placement
web/aircraft.mjs  original vector silhouettes, Canvas map and SVG selection badge
web/aircraft-types.json  offline aircraft families, categories and map profiles
web/intelligence.mjs  selection, local itinerary and direct-distance estimates
photos.py      click-only photo metadata lookup and temporary in-memory cache
aerodromes.py  local airport and runway index, weekly updates and offline import
standing_data.py  public bulk file import and daily cache replacement
intelligence.py   local aircraft, airline and callsign matching
targets.py        airport vehicles, fixed stations and obstacles
mictronics_data.py  optional aircraft identity cache importer
server.py      read-only decoder HTTP server (stdlib)
storage.py     recorder batching and Linux write counters
storage-profile.sh  administrator helper for installed receivers
us_airspace.py  on-demand FAA reference overlays and notice windows
weather.py     regional selection, background cache and on-demand radar
weather_sources.py   DWD, AEMET, NOAA, IEM and RainViewer adapters
weather-setup.sh     local profile and optional AEMET key
analytics.py   local SQLite receiver history and coverage aggregation
health.py      receiver checks, watch lists, event state and demo data
health_probes.py   Linux host, systemd, MLAT and Chrony readings
notifications.py   optional ntfy, Telegram and Home Assistant delivery
gain_analyzer.py   stable gain and hardware comparisons using stored observations
terrain.py     local terrain validation/discovery and CLI checker
upintheair.sh  validated HeyWhatsThat download and atomic installation
install.sh     optional systemd installation
portcheck.py   preflight port and service readiness checks
fetch_maplibre.py  verified optional local MapLibre bundle
uninstall.sh   removes SkyScope only
tests/         metric, geography, server and optional browser tests
.github/       CI workflow
LICENSE        MIT for the application
THIRD_PARTY_NOTICES.md  source credits and separate terms
```

## Roadmap

- **Shipped in 0.20.0** · [US airspace](#us-airspace).
- **Shipped in 0.19.0** · [Satellite and weather playback](#satellite-and-weather-playback).
- **Shipped in 0.18.0** · [Map Layer Center](#map-layer-center).
- **Shipped in 0.17.2** · [German ultralights and ICAO special designators](#ultralight-aircraft).
- **Shipped in 0.17.1** · Aircraft photo loading and MapLibre source maps.
- **Shipped in 0.17.0** · [Airports, runways and measurements](#airports-runways-and-measurements).
- **Shipped in 0.16.0** · [Rare aircraft, first sightings and optional photos](#rare-aircraft-and-first-sightings).
- **Shipped in 0.15.0** · [Directional reception and range warnings](#directional-reception).
- **Shipped in 0.14.0** · [Smart labels, aircraft follow, live trails and map bookmarks](#airspace-map-controls).
- **Shipped in 0.13.0** · [Storage profiles and write monitoring](#storage-profiles).
- **Shipped in 0.12.3** · Adjustable wheel and trackpad zoom.
- **Shipped in 0.12.2** · [Airport vehicles](#airport-vehicles) and [aircraft profiles](#aircraft-families-and-variants).
- **Shipped in 0.12.1** · [Business jet names and silhouettes](#business-jets).
- **Shipped in 0.12.0** · [Multi-Station Dashboard](#multi-station-dashboard).
- **Shipped in 0.11.0** · [Flight ID guide](#flight-id-guide) and additional aircraft silhouettes.
- **Shipped in 0.10.0** · [Receiver Health Center & Smart Alerts](#receiver-health-center--smart-alerts).
- Verify against real readsb and dump1090-fa installations (including RTL-SDR, Airspy and non-local input).
- Test all map providers with valid, restricted keys and real network access; improve attribution handling for imagery-specific coverage.
- Add optional permanent flight history and translated UI; validate analytics on real receiver hardware.
- Accessibility, large traffic loads and Safari/mobile testing.

This is a development preview, not full tar1090 feature parity. Contributions and issue reports welcome. Please redact exact receiver locations and credentials from logs.
