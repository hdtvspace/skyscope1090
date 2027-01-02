# SkyScope 1090 · data sources and third-party notices

SkyScope 1090 contributors license the application code and original aircraft symbols
under the [MIT License](LICENSE). Keep the copyright and permission notice with
copies of the software. Each external source retains its own terms. An open data
license alone does not grant unlimited access to a hosted API, map style or tile service.

Third-party maps, weather products and aircraft data visible in screenshots
retain their source terms. Keep their credits when sharing screenshots.

## Optional aircraft photos

After an explicit click, the receiver requests metadata from the
[Planespotters.net photo API](https://www.planespotters.net/photo/api).
The browser loads the provider's original thumbnail URL directly.
Copyright stays with each named photographer. The thumbnail links to its
source page. Images are neither distributed with SkyScope nor stored on
the receiver. See the [provider terms](https://www.planespotters.net/legal/termsofuse).

## Runtime and development tools

- The server uses the system [Python 3 standard library](https://docs.python.org/3/license.html)
  and its sqlite3 interface to [SQLite](https://www.sqlite.org/copyright.html)
  (public domain). The systemd installer and optional setup scripts use
  separately installed system tools, including Bash and curl.
- Development tests use [Node.js](https://github.com/nodejs/node/blob/main/LICENSE).
  Optional browser checks use a local Chrome or Chromium installation.
  The standalone browser scripts also use [Playwright for Python](https://github.com/microsoft/playwright-python/blob/main/LICENSE)
  (Apache-2.0).
- The GitHub Actions workflow uses [checkout](https://github.com/actions/checkout/blob/v4/LICENSE),
  [setup-node](https://github.com/actions/setup-node/blob/v4/LICENSE) and
  [setup-python](https://github.com/actions/setup-python/blob/v5/LICENSE) (MIT).
  These runtimes, tools and actions are installed separately or run in CI.

## Receiver Health Center and Smart Alerts

The health monitor, rule editor and demo data are original SkyScope software under the MIT license.
They use local decoder measurements and the same aircraft identity sources credited below,
including VRS (CC0) and the [Mictronics Aircraft Database](https://github.com/Mictronics/aircraft-database)
([ODC-By 1.0](https://opendatacommons.org/licenses/by/1-0/)). Retain source credits when sharing aircraft alerts.

- Linux host readings, [systemd](https://www.freedesktop.org/software/systemd/man/latest/systemctl.html)
  unit states, [journalctl](https://www.freedesktop.org/software/systemd/man/latest/journalctl.html)
  statistics and [Chrony](https://chrony-project.org/doc/4.6/chronyc.html) tracking output come from
  the receiver. MLAT support reads numeric client statistics where available.
  These programs and the monitored feeder clients are installed separately.
- Optional [ntfy](https://docs.ntfy.sh/publish/), [Telegram Bot API](https://core.telegram.org/bots/api#sendmessage)
  and [Home Assistant webhook](https://www.home-assistant.io/docs/automation/trigger/#webhook-trigger)
  integrations use the Python standard library. No provider SDKs are bundled.
  Operators choose destinations and event categories. The selected providers' terms and privacy policies apply.

## Gain Analyzer and Hardware A/B

The analysis code, charts and synthetic examples are original SkyScope software
under the MIT license. Calculations use existing local receiver measurements and
aggregated decoder positions. Hardware labels come from built-in templates or user entries. Saved
profiles stay in the browser. Exports can contain these labels and notes. No external hardware
catalogue, analytics provider or additional runtime library is used.

## Weather Center

- **Source © Deutscher Wetterdienst (DWD)**. [Open weather data](https://opendata.dwd.de/weather/)
  and [DWD geoservices](https://maps.dwd.de/geoserver/web/) supply observations,
  MOSMIX forecasts, CAP warnings and radar. Retain the source credit, applicable
  [reuse conditions](https://www.dwd.de/copyright) and
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) attribution where applicable.
- **Fuente: AEMET · © AEMET**. [AEMET OpenData](https://opendata.aemet.es/),
  [coastal forecasts](https://www.aemet.es/es/eltiempo/prediccion/playas) and
  [regional warnings](https://www.aemet.es/es/rss_info/avisos/coo) are subject to
  [AEMET reuse terms](https://www.aemet.es/es/nota_legal). Preserve source names,
  update dates and the logo on original radar imagery.
- **NOAA / National Weather Service, Aviation Weather Center**. The
  [Data API](https://aviationweather.gov/data/api/) supplies international METAR,
  TAF and SIGMET products. Observe access limits and underlying provider terms.
- SkyScope selects regional records, converts units, reformats reports and joins
  observations to local analytics. Displayed products can be delayed or incomplete.
  These derived views are for receiver monitoring. Use official flight briefings.
  RainViewer credit and access guidance appear in the map section below.

## Aircraft Intelligence

- [Virtual Radar Server Standing Data](https://github.com/vradarserver/standing-data)
  by the VRS community. The public schema-01 CSV files for aircraft, model types,
  airlines, airports and callsign routes carry the
  [CC0 1.0 Universal dedication](https://github.com/vradarserver/standing-data/blob/main/LICENSE).
  See the [CC0 summary](https://creativecommons.org/publicdomain/zero/1.0/).
  SkyScope creates local SQLite tables from selected columns. Common type
  codes also have local family labels based on the public VRS model table. The
  [aircraft subset](https://github.com/vradarserver/standing-data/tree/main/aircraft/schema-01)
  excludes PlaneBase records. The
  [route schema](https://github.com/vradarserver/standing-data/tree/main/routes/schema-01)
  describes normalization and limitations of callsign matching.
- The small **SkyScope general aviation reference supplement** in
  `intelligence.py` contains four community-reported individual factual
  records (registration, model, year and serial supplied by the project
  contributor). The ICAO24 associations were individually cross-checked against
  public aircraft pages: [F-GTDM](https://www.flightradar24.com/data/aircraft/f-gtdm),
  [EC-NUV](https://www.airnavradar.com/data/mode-s/3472CA),
  [EC-GHS](https://www.planetrack.ai/aircraft/ec-ghs) and
  [F-HATI](https://de.airnavradar.com/data/registration/F-HATI).
  [Pipistrel's Explorer description](https://www.pipistrel-aircraft.com/products/explorer/)
  and [ICAO Doc 8643](https://www.icao.int/operational-safety/doc-8643-aircraft-type-designators)
  support the model-family terminology. All four designators are also present
  in the CC0 VRS model-type tables. No external proprietary database, history,
  photos, artwork, subscription or API is bundled or queried by this feature.
  These links identify factual cross-checks, not an open licence grant for the
  linked websites. The records are an independently maintained local gap-fill,
  not a substitute for an aircraft registry. Two additional community-reported
  passenger aircraft (SE-ROK / 4AC9EB and SE-RPG / 4ACA07) were independently
  matched in the Mictronics database; the contributor supplied build years
  and serial numbers. Their scheduled routes are not hard-coded.
  Decoder and compatible VRS
  identity fields take precedence. No personal owner information is included.
- The offline [aircraft catalog](web/aircraft-types.json) uses family names
  and designator associations checked against [VRS model types (CC0)](https://github.com/vradarserver/standing-data/tree/main/model-type/schema-01)
  and the [FAA Aircraft Type Designators order](https://www.faa.gov/regulations_policies/orders_notices/index.cfm/go/document.current/documentNumber/7360.1).
  It includes local display aliases, original labels and original SkyScope vector symbols.
  Additional terminology references include [NATO's RQ-4D Phoenix](https://nisrf.nato.int/home/about-us/nato-rq4d.aspx)
  and [Aero's L-39 Skyfox](https://www.aero.cz/en/aero-to-deliver-four-more-l-39-skyfox-aircraft-for-pilot-training/).
  The [FAA aircraft characteristics table](https://www.faa.gov/air_traffic/publications/media/aircraft_characteristics.pdf)
  lists the shared U2 designator. Variant references include the
  [U.S. Air Force U-2S and TU-2S fact sheet](https://www.af.mil/About-Us/Fact-Sheets/Display/Article/104560/u-2stu-2s/)
  and [NASA ER-2 aircraft description](https://www.nasa.gov/aeronautics/er-2-aircraft/).
  The balloon type `BALL` follows [ICAO Doc 8643 special designators](https://www.icao.int/operational-safety/doc-8643-aircraft-type-designators/special-designators).
- The offline [Flight ID guide](web/flight-ids.json) lists selected designators and radio names
  checked against [FAA JO 7340.2, Chapter 3, Section 3](https://www.faa.gov/air_traffic/publications/atpubs/cnt_html/chap3_section_3.html).
  SkyScope supplies its own labels, groupings and matching rules. The numeric suffix rules are
  conservative display checks. The `NATO` label is shared. The `FORTE`, `MAGMA`, `TROY`,
  `COMET` and `PHONX` patterns are unverified community suggestions. The separate `MAG`
  designator uses the radio name MAGMA. No live third-party tracking feed is used for this guide.
- Helicopter families use the VRS model types above and additional decoder aliases.
  [EASA type certificate data sheet R.010](https://www.easa.europa.eu/en/downloads/7941/en)
  covers the H145 and MBB-BK117 D-2 / D-3 designations. The FAA designator list
  above identifies CHX as CHRISTOPH. DRF Luftrettung describes the usual station
  aircraft for [Christoph 42 in Rendsburg](https://www.drf-luftrettung.de/luftrettung/luftrettungsstationen/rendsburg)
  and [Christoph Europa 5 in Niebüll](https://www.drf-luftrettung.de/luftrettung/luftrettungsstationen/niebuell).
  Callsign examples were cross-checked against the Schiffsradar24 station references for
  [CHX42](https://schiffsradar24.de/luftradar/christoph-42/) and
  [CHXE5](https://schiffsradar24.de/luftradar/christoph-europa-5/).
  Only public reference facts are included. SkyScope uses its own artwork and synthetic demo positions.
- Balloon references include the [EUROCONTROL planning example, p. 5](https://www.public.nm.eurocontrol.int/STATIC/docs/pdf/ON-25-075.pdf#page=5)
  and historical FlightAware community reports for [HBAL01 and HBAL03](https://discussions.flightaware.com/t/seven-balloons/67516),
  [HBAL356](https://discussions.flightaware.com/t/hbal356/18357) and [HBAL527](https://discussions.flightaware.com/t/hbal-balloons/76786).
  The German registration format follows the [Bundesnetzagentur aviation callsign plan](https://www.bundesnetzagentur.de/SharedDocs/Downloads/DE/Sachgebiete/Telekommunikation/Unternehmen_Institutionen/Frequenzen/SpezielleAnwendungen/Terrestrisch/Flugfunk/NummernplanRufzeichenFlugfunk_pdf.pdf?__blob=publicationFile&v=2#page=1).
  Historical registrations are documented by the [Finnish Aviation Museum (OH-FIN)](https://ilmailumuseo.fi/en/pallo/)
  and [Swiss safety investigation report (HB-QIK), p. 16](https://www.sust-stsb.admin.ch/media/publications/aviation/reports/AV_20120915_01/1330-de.pdf#page=16).
  These examples establish no current assignment. The guide includes no flight tracks or third-party images.
- The D-MMLW registration, ICAO24 address and nickname are a community report.
  The [DAeC registration guide](https://lsgb.daec.de/media/files/2012/luftsportgeraete_buero/formulare/technik/Kennzeichen_kurz_2009-10.pdf)
  documents the German D-M format. [ICAO special designators](https://www.icao.int/operational-safety/doc-8643-aircraft-type-designators/special-designators)
  describe the ULAC, UHEL and GYRO codes. Neither source verifies this individual address or a specific airframe model.
- The additional D-EIIH reference uses the [Itzehoer Luftsportverein aircraft page](https://fliegen-itzehoe.de/der-ilv/motorflug/)
  and [club airfield website](https://fliegen-itzehoe.de/). The individual ICAO24
  match was checked against the public [D-EIIH record](https://www.flightradar24.com/data/aircraft/d-eiih).
  The community-reported [D-FERO discrepancy](https://www.flightradar24.com/data/aircraft/d-fero)
  is retained as a caution only. No flight records or imagery from these sites are imported.
- [OurAirports](https://ourairports.com/data/) releases its airport data to the
  public domain. The optional airports.csv supplement fills missing names,
  locations, IATA codes and coordinates using an exact ICAO match. The local
  airport layer imports airports.csv and runways.csv from the same source.
  Its dashed extensions are calculated from runway endpoints. No warranties
  of accuracy or suitability are provided. The synthetic demo uses rounded public
  airport coordinates and invented aircraft identities.
- [readsb](https://github.com/wiedehopf/readsb)
  ([GPL-3.0-or-later](https://github.com/wiedehopf/readsb/blob/dev/LICENSE)) and
  [dump1090-fa](https://github.com/flightaware/dump1090)
  ([GPL-2.0-or-later](https://github.com/flightaware/dump1090/blob/master/LICENSE))
  are separately installed decoders. The local decoder may supply registration, type, description or
  other information from a separately licensed database. Preserve credits for
  your own decoder sources, including when sharing exports.
- **Contains information from the [Mictronics Aircraft Database](https://github.com/Mictronics/aircraft-database), made available under the [Open Data Commons Attribution License (ODC-By 1.0)](https://opendatacommons.org/licenses/by/1-0/).**
  See the [original license](https://github.com/Mictronics/aircraft-database/blob/main/LICENSE).
  From v0.8.1 SkyScope downloads the original aircraft_db.zip, imports only
  exact ICAO24 address, registration, type and description into a separate
  local SQLite cache and merges compatible missing identity details with VRS
  and decoder observations. It preserves credits in the selected-aircraft
  panel and live/history CSV exports. The cache and bulk data are not bundled
  with the MIT software. No owner records or flags are imported. The separate
  upstream [tar1090-db](https://github.com/wiedehopf/tar1090-db) distribution
  is not downloaded or installed by SkyScope.

The VRS ZIP, Mictronics ZIP and OurAirports CSV are bulk downloads. The local cache, receiver JSON,
analytics history and terrain file are excluded from the software distribution.
Aircraft lookups send no callsigns, ICAO addresses or positions to a data provider.
Routes are possible matches. The destination line and ETA are SkyScope calculations.
Flight History (v0.8.0) is original SkyScope software under the MIT license. It
records only local decoder observations and available identity fields from the
existing local reference cache. The separately stored observations are not part
of the software distribution; upstream data credits continue to apply to
exports that contain their data. No flight histories, replay data or aircraft
identifiers are fetched from or uploaded to external tracking services. Online
basemaps receive normal map requests, not the recorded track data. Offline demo
tracks are synthetic. Restricted history and raw database files are not exposed
as static web assets. The local dashboard API has no built-in authentication;
keep it within a trusted network.
Use this information for receiver monitoring only.

## Map rendering and layers

- [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js) v5.24.2,
  copyright (c) 2023, MapLibre contributors, BSD-3-Clause. The optional installer
  verifies the npm archive and installs its JavaScript, source map, CSS and complete upstream
  [LICENSE.txt](https://github.com/maplibre/maplibre-gl-js/blob/v5.24.2/LICENSE.txt) as
  web/vendor/maplibre-LICENSE.txt. It includes notices for earlier Mapbox GL JS
  code, Evan Wallace and Mike Bostock. The installed server exposes the file
  at /vendor/maplibre-LICENSE.txt. Keep this file with any redistributed bundle.
- [OpenFreeMap](https://openfreemap.org/quick_start/) provides the default vector
  basemap. Its visible credits include OpenFreeMap, © OpenMapTiles and data from
  OpenStreetMap. Custom servers may require additional attribution.
- [OpenMapTiles](https://openmaptiles.org/) credits MapTiler.com and OpenMapTiles
  contributors. Its [license](https://github.com/openmaptiles/openmaptiles/blob/master/LICENSE.md)
  covers code under BSD-3-Clause and cartographic design under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
  Keep the linked map credit. Check separate terms for styles, fonts, sprites,
  datasets and hosting.
- [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright).
  OpenStreetMap data is available under the Open Database License (ODbL).
  The public raster layer is subject to the
  [OSMF tile usage policy](https://operations.osmfoundation.org/policies/tiles/).
  Do not bulk download tiles or prefetch for offline use.
- [Esri World Imagery](https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer)
  requires permitted access. The map displays Powered by Esri and service credits.
  Review [interactive map attribution](https://developers.arcgis.com/documentation/esri-and-data-attribution/interactive-maps/)
  and [data terms](https://www.esri.com/en-us/legal/terms/data-attributions)
  for your use and coverage.
- [OpenAIP](https://www.openaip.net/) makes its aviation data available under
  [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).
  SkyScope displays the optional aviation tiles over the selected basemap.
  Keep the source and license links, indicate any changes when sharing, and
  check [OpenAIP's terms](https://www.openaip.net/legal) before commercial use.
  The [Tiles API](https://docs.openaip.net/?urls.primaryName=Tiles+API) requires
  a separate authorized key.
- The US Federal Aviation Administration (FAA) publishes the
  [TFR list and maps](https://tfr.faa.gov/tfr3/?page=list),
  [Special Use Airspace](https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/Special_Use_Airspace/FeatureServer/0)
  and [Boundary Airspace](https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/Boundary_Airspace/FeatureServer/0).
  SkyScope joins TFR polygons to the published list by NOTAM number, reads
  notice-wide dates from FAA XML on selection, requests simplified geometry
  for SUA and ARTCC and applies its own styling and labels. These optional
  references are fetched at runtime. SkyScope is independent of the FAA.
  Always consult official notices and [schedules](https://sua.faa.gov/).
- [NOAA nowCOAST](https://nowcoast.noaa.gov/) provides the
  [global longwave infrared mosaic](https://www.ospo.noaa.gov/products/imagery/gmgsi/)
  and continental US radar reflectivity via WMS. The map uses UTC image times from the service catalogs.
- [Iowa Environmental Mesonet, Iowa State University](https://mesonet.agron.iastate.edu/ogc/)
  provides the [NEXRAD mosaics](https://mesonet.agron.iastate.edu/docs/nexrad_mosaic/).
  The browser credits the provider when the layer is enabled.
- Weather data by [RainViewer](https://www.rainviewer.com/). Keep the visible
  credit and link. The [public API guidance](https://www.rainviewer.com/api.html)
  covers personal, educational and small community use. Verify separate terms
  before commercial or high-volume use.
- [HeyWhatsThat](https://www.heywhatsthat.com/) supplies the terrain-based
  visibility estimates in an operator's imported `upintheair.json`. SkyScope
  draws the outlines locally. Keep the provider credit and check permission
  with HeyWhatsThat before redistributing panorama data or derived outlines.
  Avoid publishing receiver coordinates or panorama IDs.

These are independent projects. No affiliation or endorsement is implied. Check
current provider terms before distributing data or operating a public instance.

## Optional reference overlays

The browser can request unmodified GeoJSON directly from the
[tar1090 reference directory](https://github.com/wiedehopf/tar1090/tree/2658c46d962361cba11df30083af5d77ae73c21b/html/geojson).
See the [upstream license and credits](https://github.com/wiedehopf/tar1090/blob/2658c46d962361cba11df30083af5d77ae73c21b/LICENSE)
and the [German source notes](https://github.com/olithissen/AwacsOrbitsDE).
The original files remain external and are not distributed under the SkyScope MIT license.
The reference years indicate upstream file revisions. The overlays do not report current operations.
