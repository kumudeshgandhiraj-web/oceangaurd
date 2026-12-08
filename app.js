const $ = (id) => document.getElementById(id);
const map = L.map("map").setView([11.93, 79.83], 6);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 18,
  attribution: "&copy; OpenStreetMap contributors",
}).addTo(map);

let boat = null;
const overlays = L.layerGroup().addTo(map);
const OLD_HOURS = 3;

function esc(s) {
  const d = document.createElement("div");
  d.textContent = s == null ? "" : String(s);
  return d.innerHTML;
}
const val = (v, unit) => (v == null ? "n/a" : `${v} ${unit}`);

function meta(r) {
  const checked = new Date(r.updated);
  const ageH = (Date.now() - checked.getTime()) / 3600000;
  let s = `Source: ${esc(r.source)}`;
  if (r.observed) s += ` · Data time ${esc(new Date(r.observed).toLocaleString())}`;
  s += ` · Checked ${esc(checked.toLocaleString())}`;
  if (r.saved) s += " · SAVED COPY";
  let html = `<div class="meta">${s}`;
  if (r.is_sample) html += ' <span class="sample">SAMPLE DATA</span>';
  html += "</div>";
  if (ageH > OLD_HOURS) html += `<div class="stale">This information is ${Math.round(ageH)} hours old (saved copy). Reconnect to update.</div>`;
  (r.notices || []).forEach((n) => (html += `<div class="notice">${esc(n)}</div>`));
  return html;
}

const SAVE = "og_saved_";
async function api(path, lat, lon) {
  const fn = { hazards: OGLive.getHazards, conditions: OGLive.getConditions, pfz: OGLive.getPfz }[path];
  try {
    const r = await fn(lat, lon);
    try { localStorage.setItem(SAVE + path, JSON.stringify(r)); } catch (e) {}
    return r;
  } catch (e) {
    // Offline or source down: show the last saved copy, clearly marked with its age.
    try {
      const s = JSON.parse(localStorage.getItem(SAVE + path));
      if (s) { s.saved = true; return s; }
    } catch (e2) {}
    throw e;
  }
}

const FAIL = (what) =>
  `<div class="unknown">${what} could not be checked. This does NOT mean it is safe. Check IMD and INCOIS.</div>`;

function renderHazards(r) {
  const w = r.data;
  const banner = $("banner");
  let html = "";
  if (w.length) {
    banner.textContent = `⚠ ${w.length} alert(s) near your area`;
    banner.classList.remove("hidden");
    w.forEach((x) => {
      const dist = x.distance_km != null ? `, about ${x.distance_km} km away` : "";
      const link = x.report ? ` <a href="${esc(x.report)}" target="_blank" rel="noopener">Report</a>` : "";
      html += `<div class="warning ${esc(x.severity)}"><b>${esc(x.name || x.type)}</b> (${esc(x.severity)}${dist})<br>${esc(x.message)}${link}</div>`;
      if (x.radius_km) L.circle(x.center, { radius: x.radius_km * 1000, color: "#c0392b" }).addTo(overlays);
      else L.circleMarker(x.center, { radius: 9, color: "#c0392b", fillOpacity: 0.5 }).bindPopup(esc(x.name || x.type)).addTo(overlays);
    });
  } else {
    banner.classList.add("hidden");
    html = "<div>No cyclone alerts near your position in this source. This does not guarantee safety.</div>";
  }
  $("hazards").innerHTML = html + meta(r);
}

function renderConditions(r) {
  const d = r.data, f = d.forecast_24h || {};
  let html = "";
  (d.caution || []).forEach((c) => (html += `<div class="warning orange">${esc(c)}</div>`));
  html += `<table>
    <tr><td>Wave height</td><td>${val(d.wave_height_m, "m")}</td></tr>
    <tr><td>Wave period</td><td>${val(d.wave_period_s, "s")}</td></tr>
    <tr><td>Wind</td><td>${val(d.wind_speed_kmph, "km/h")}</td></tr>
    <tr><td>Wind gusts</td><td>${val(d.wind_gust_kmph, "km/h")}</td></tr>
    <tr><td>Current</td><td>${val(d.current_speed_ms, "m/s")}</td></tr>
    <tr><td>Sea temperature</td><td>${val(d.sea_surface_temp_c, "°C")}</td></tr>
    <tr><td>Next 24 h: highest waves</td><td>${val(f.max_wave_height_m, "m")}</td></tr>
    <tr><td>Next 24 h: strongest gusts</td><td>${val(f.max_wind_gust_kmph, "km/h")}</td></tr>
  </table>`;
  $("conditions").innerHTML = html + meta(r);
}

function renderPfz(r) {
  if (r.status !== "ok") { $("pfz").innerHTML = `<div class="notice">${esc((r.notices || [])[0] || "Not connected.")}</div>`; return; }
  const z = r.data;
  $("pfz").innerHTML = (z.length
    ? z.map((x) => `<div>• ${esc(x.name)} – ${x.distance_km} km away</div>`).join("")
    : "No advisories nearby.") + meta(r);
  z.forEach((x) => L.marker([x.lat, x.lon]).bindPopup(esc(x.name)).addTo(overlays));
}

async function refresh(lat, lon) {
  overlays.clearLayers();
  const [h, c, p] = await Promise.allSettled([
    api("hazards", lat, lon), api("conditions", lat, lon), api("pfz", lat, lon),
  ]);
  window.__last = { lat, lon, h: h.status === "fulfilled" ? h.value : null, c: c.status === "fulfilled" ? c.value : null };
  if (h.status === "fulfilled") renderHazards(h.value);
  else { $("banner").classList.add("hidden"); $("hazards").innerHTML = FAIL("Cyclone alerts"); }
  if (c.status === "fulfilled") renderConditions(c.value);
  else $("conditions").innerHTML = FAIL("Sea conditions");
  if (p.status === "fulfilled") renderPfz(p.value);
  else $("pfz").innerHTML = FAIL("Fishing zones");
}

function locate() {
  if (!navigator.geolocation) {
    $("pos").textContent = "GPS not supported on this device.";
    return;
  }
  $("pos").textContent = "Getting GPS…";
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude: lat, longitude: lon } = pos.coords;
      $("pos").textContent = `${lat.toFixed(4)}° N, ${lon.toFixed(4)}° E`;
      if (boat) boat.setLatLng([lat, lon]);
      else boat = L.marker([lat, lon]).addTo(map).bindPopup("My boat");
      map.setView([lat, lon], 7);
      refresh(lat, lon);
    },
    () => ($("pos").textContent = "Could not get GPS. Allow location access and try again."),
    { enableHighAccuracy: true, timeout: 15000 }
  );
}

$("locate").addEventListener("click", locate);
locate();

// ---- Satellite / low-signal bulletin ----
const SAT_KEY = "og_last_bulletin";
const STALE_HOURS = 6;
function satLink() {
  $("linkstate").textContent = navigator.onLine ? "Internet" : "No internet, no satellite device";
}
addEventListener("online", satLink);
addEventListener("offline", satLink);
satLink();

function renderBulletin(text) {
  const d = OGSat.decode(text);
  const out = $("satout");
  if (!d.ok) { out.innerHTML = `<div class="unknown">${esc(d.error)}. Do not rely on it.</div>`; return false; }
  const ageH = (Date.now() / 1000 - d.issued) / 3600;
  const when = new Date(d.issued * 1000).toLocaleString();
  let html = `<div class="meta">Issued ${esc(when)} for ${d.lat.toFixed(2)}, ${d.lon.toFixed(2)}`
    + (d.is_sample ? ' <span class="sample">SAMPLE DATA</span>' : "") + "</div>";
  if (ageH > STALE_HOURS || ageH < -0.5)
    html += `<div class="stale">This bulletin is ${ageH < 0 ? "dated in the future (check phone clock)" : Math.round(ageH) + " hours old"}. Conditions may have changed.</div>`;
  if (!d.hazards_ok) html += '<div class="unknown">Warnings could not be checked. Absence of warnings here does NOT mean it is safe.</div>';
  else if (!d.hazards.length) html += "<div>No alerts in this bulletin. This does not guarantee safety.</div>";
  d.hazards.forEach((h) => {
    const where = h.radius_km ? `about ${h.radius_km} km around` : "near";
    html += `<div class="warning"><b>${esc(h.label)}</b> (${esc(h.severity)}), ${where} ${h.lat.toFixed(2)}, ${h.lon.toFixed(2)}</div>`;
  });
  if (d.conditions) {
    const c = d.conditions;
    html += `<div>Waves ${val(c.wave_height_m, "m")}, wind ${val(c.wind_speed_kmph, "km/h")}, current ${val(c.current_speed_ms, "m/s")}, sea ${val(c.sea_surface_temp_c, "°C")}</div>`;
  } else html += "<div>Sea conditions not included.</div>";
  if (!d.pfz_ok) html += "<div>Fishing zones were not included or could not be checked.</div>";
  else if (d.pfz.length) html += "<div>Fishing zones: " + d.pfz.map((z) => `${z.lat.toFixed(2)}, ${z.lon.toFixed(2)}`).join(" | ") + " (predictions only)</div>";
  out.innerHTML = html;
  return true;
}

function saveBulletin(t) { try { localStorage.setItem(SAT_KEY, t); } catch (e) {} }
$("satread").addEventListener("click", () => {
  const t = $("satin").value.trim();
  if (renderBulletin(t)) saveBulletin(t);
});
$("satget").addEventListener("click", () => {
  const L_ = window.__last;
  if (!L_) { $("satout").textContent = "Get a GPS position first."; return; }
  const text = OGSat.makeBulletin(L_.lat, L_.lon, L_.h, L_.c);
  $("satin").value = text;
  $("satout").innerHTML = `<div class="meta">Prepared (${text.length} characters). This is the text a relay would send.</div>`;
  saveBulletin(text);
});
try {
  const last = localStorage.getItem(SAT_KEY);
  if (last) { $("satin").value = last; renderBulletin(last); }
} catch (e) {}
