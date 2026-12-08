# OceanGuard (GitHub Pages version, live data, no server)

Ocean-safety information for fishermen. Runs entirely in the browser and fetches **live** data directly:

| Information | Source | Status |
| --- | --- | --- |
| Tropical cyclone alerts near the boat | [GDACS](https://www.gdacs.org/) (UN / European Commission) | Live. Approximate distance. See the note on browser access below. |
| Wave height and period, swell, current, sea temperature, wind, gusts, next 24 h highest waves and gusts | [Open-Meteo](https://open-meteo.com/) | Live model data, less reliable near the coast |
| IMD warnings, INCOIS fishing zones, NCESS | Indian agencies | **Not connected** (no open API). The app says so. |

> **Not a certified maritime safety device.** It does not predict cyclones or guarantee any area is safe. Always follow official IMD and INCOIS warnings.

When a source cannot be reached the app says "could not be checked, this does NOT mean it is safe". Old saved information is labelled "SAVED COPY" with its age.

## Publish on GitHub Pages
1. In your repo, delete the old files, then upload everything from this folder to the **top level** (`index.html` must be at the top, next to `README.md`). Include the `vendor` folder and the hidden `.nojekyll` file.
2. Repo -> Settings -> Pages -> Source: "Deploy from a branch" -> Branch `main`, folder `/ (root)` -> Save.
3. Open `https://YOUR-USERNAME.github.io/REPO-NAME/` after a minute or two (HTTPS, so GPS works).

## Check the live connections
Open `check.html` on your phone (for example `https://YOUR-USERNAME.github.io/REPO-NAME/check.html`). It tests Open-Meteo and GDACS from your own device and shows WORKS or FAILED for each, with the exact error.

## Tests
`node tests/test.js` runs the adapters and the bulletin codec against canned responses (no network).

## Honest limits
- **Not yet tested against the live services.** Open-Meteo is documented as allowing browser calls. GDACS browser access (CORS) is **unconfirmed**. If the Cyclone alerts card always says "could not be checked", GDACS is blocking browsers; the fix is a tiny free proxy (for example a Cloudflare Worker) or the server version.
- Caution notes (waves 2.5 m or more, gusts 50 km/h or more) are model-forecast highlights, not official warnings. The thresholds are in `live.js` and should be reviewed with INCOIS or fishermen's cooperatives.

## Terms
Open-Meteo's free access is for **non-commercial** use under CC BY 4.0: keep the attribution on the page, and do not add ads or subscriptions. Credit GDACS. Map tiles use the public OpenStreetMap server, fine for a pilot.

## Files
`index.html` page, `check.html` connection check, `app.js` interface, `live.js` data adapters, `satcodec.js` compact bulletin format (satellite/SMS groundwork), `sw.js` offline support, `manifest.json` installable app, `vendor/` Leaflet map library.
