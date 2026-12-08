// Live data adapters that run in the browser (no server).
//   Sea state and wind: Open-Meteo.com (CC BY 4.0, free for non-commercial use)
//   Cyclone alerts:     GDACS (UN / European Commission)
// Mirrors the Python adapters in the server version. IMD and INCOIS have no open API
// and are NOT connected; the app says so.
(function (root) {
  "use strict";
  const MARINE = "https://marine-api.open-meteo.com/v1/marine";
  const FORECAST = "https://api.open-meteo.com/v1/forecast";
  const GDACS = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH";
  // Caution thresholds are NOT official warning levels. Review with INCOIS / cooperatives.
  const CFG = { waveCautionM: 2.5, gustCautionKmph: 50, cycloneRadiusKm: 1500 };
  const UNIT_TO_MS = { "km/h": 1 / 3.6, "m/s": 1, kn: 0.514444, "mp/h": 0.44704 };
  const RANK = { red: 0, orange: 1, green: 2 };

  const num = (v) => (typeof v === "number" && isFinite(v) ? v : null);
  const rnd = (v, n = 1) => (v == null ? null : Math.round(v * 10 ** n) / 10 ** n);
  const toMs = (v, u) => { v = num(v); const f = UNIT_TO_MS[u]; return v == null || f == null ? null : v * f; };

  function distKm(a, b, c, d) {
    const r = 6371, p = Math.PI / 180, x = (c - a) * p, y = (d - b) * p;
    const h = Math.sin(x / 2) ** 2 + Math.cos(a * p) * Math.cos(c * p) * Math.sin(y / 2) ** 2;
    return 2 * r * Math.asin(Math.sqrt(h));
  }

  async function getJson(url, params, f, timeoutMs) {
    const u = new URL(url);
    Object.entries(params || {}).forEach(([k, v]) => u.searchParams.set(k, v));
    const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const t = ctl ? setTimeout(() => ctl.abort(), timeoutMs || 15000) : null;
    try {
      const r = await f(u.toString(), ctl ? { signal: ctl.signal } : undefined);
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } finally { if (t) clearTimeout(t); }
  }

  function envelope(source, data, o) {
    o = o || {};
    return {
      source, updated: new Date().toISOString(), observed: o.observed || null, is_sample: false,
      status: o.status || "ok", notices: o.notices || [], data,
    };
  }

  function max24(block, key, nowStr) {
    if (!block || !block[key] || !block.time) return null;
    const hour = (nowStr || "").slice(0, 13);
    const vals = [];
    block.time.forEach((t, i) => { if (t.slice(0, 13) >= hour) vals.push(num(block[key][i])); });
    const v = vals.slice(0, 24).filter((x) => x != null);
    return v.length ? Math.max(...v) : null;
  }
  const utc = (t) => (t && !/[+Z]/.test(t) ? t + "+00:00" : t || null);

  async function getConditions(lat, lon, f) {
    f = f || fetch.bind(globalThis);
    const la = rnd(lat, 1), lo = rnd(lon, 1);
    const [m, w] = await Promise.allSettled([
      getJson(MARINE, {
        latitude: la, longitude: lo, timezone: "UTC", forecast_days: 2, hourly: "wave_height",
        current: "wave_height,wave_period,swell_wave_height,ocean_current_velocity,ocean_current_direction,sea_surface_temperature",
      }, f),
      getJson(FORECAST, {
        latitude: la, longitude: lo, timezone: "UTC", forecast_days: 2, wind_speed_unit: "kmh",
        current: "wind_speed_10m,wind_gusts_10m,wind_direction_10m", hourly: "wind_gusts_10m",
      }, f),
    ]);
    const marine = m.status === "fulfilled" ? m.value : null;
    const wind = w.status === "fulfilled" ? w.value : null;
    const notices = [];
    if (!marine) notices.push("Sea data (waves, currents, temperature) could not be loaded.");
    if (!wind) notices.push("Wind data could not be loaded.");
    if (!marine && !wind) throw new Error("Open-Meteo unreachable");

    const mc = (marine && marine.current) || {}, mu = (marine && marine.current_units) || {};
    const wc = (wind && wind.current) || {};
    const d = {
      wave_height_m: rnd(num(mc.wave_height)), wave_period_s: rnd(num(mc.wave_period)),
      swell_height_m: rnd(num(mc.swell_wave_height)),
      current_speed_ms: rnd(toMs(mc.ocean_current_velocity, mu.ocean_current_velocity), 2),
      current_dir_deg: rnd(num(mc.ocean_current_direction), 0),
      sea_surface_temp_c: rnd(num(mc.sea_surface_temperature)),
      wind_speed_kmph: rnd(num(wc.wind_speed_10m), 0), wind_gust_kmph: rnd(num(wc.wind_gusts_10m), 0),
      wind_dir_deg: rnd(num(wc.wind_direction_10m), 0),
    };
    const f24 = {
      max_wave_height_m: rnd(max24(marine && marine.hourly, "wave_height", mc.time)),
      max_wind_gust_kmph: rnd(max24(wind && wind.hourly, "wind_gusts_10m", wc.time), 0),
    };
    d.forecast_24h = f24;
    if (marine && d.wave_height_m == null && d.sea_surface_temp_c == null)
      notices.push("No sea-state data for this position (too close to land or outside model coverage).");

    const top = (...v) => { v = v.filter((x) => x != null); return v.length ? Math.max(...v) : null; };
    const wv = top(d.wave_height_m, f24.max_wave_height_m), gs = top(d.wind_gust_kmph, f24.max_wind_gust_kmph);
    d.caution = [];
    if (wv != null && wv >= CFG.waveCautionM) d.caution.push(`Model shows waves up to ${wv} m in the next 24 hours.`);
    if (gs != null && gs >= CFG.gustCautionKmph) d.caution.push(`Model shows wind gusts up to ${Math.round(gs)} km/h in the next 24 hours.`);
    if (d.caution.length) notices.push("Caution notes come from model forecasts, not an official warning. Check IMD and INCOIS before going to sea.");
    return envelope("Open-Meteo.com (model data)", d, { observed: utc(mc.time || wc.time), notices });
  }

  const isoDay = (d) => d.toISOString().slice(0, 10);
  const parseTs = (s) => { const t = Date.parse(s && !/[+Z]$/.test(s) ? s + "Z" : s); return isNaN(t) ? null : t; };

  async function getHazards(lat, lon, f, now) {
    f = f || fetch.bind(globalThis);
    now = now || new Date();
    let gj;
    try {
      gj = await getJson(GDACS, {
        eventlist: "TC", fromdate: isoDay(new Date(now - 10 * 864e5)), todate: isoDay(now),
        alertlevel: "Green;Orange;Red",
      }, f, 20000);
    } catch (e) {
      gj = await getJson(GDACS, null, f, 20000); // retry without filters
    }
    const out = [];
    (gj.features || []).forEach((ft) => {
      const p = ft.properties || {}, g = ft.geometry || {};
      if (p.eventtype !== "TC" || g.type !== "Point") return;
      const end = parseTs(p.todate);
      const active = String(p.iscurrent).toLowerCase() === "true" || (end != null && now - end >= 0 && now - end < 48 * 36e5);
      if (!active) return;
      const clon = Number(g.coordinates && g.coordinates[0]), clat = Number(g.coordinates && g.coordinates[1]);
      if (!isFinite(clat) || !isFinite(clon)) return;
      const dist = distKm(lat, lon, clat, clon);
      if (dist > CFG.cycloneRadiusKm) return;
      const level = String(p.alertlevel || "").toLowerCase();
      const sev = (p.severitydata && p.severitydata.severitytext) || "";
      const rep = p.url && typeof p.url === "object" ? p.url.report : null;
      out.push({
        id: String(p.eventid || ""), type: "Tropical cyclone", name: p.eventname || p.name || "Tropical cyclone",
        severity: level in RANK ? level : "green", message: `GDACS alert level ${p.alertlevel || "?"}. ${sev}`.trim(),
        center: [clat, clon], radius_km: null, distance_km: Math.round(dist), from: p.fromdate, to: p.todate,
        report: typeof rep === "string" && rep.startsWith("https://www.gdacs.org/") ? rep : null,
      });
    });
    out.sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.distance_km - b.distance_km);
    return envelope("GDACS (UN/EC) - cyclone alerts compiled from agency data", out, {
      notices: [
        "Shows major tropical cyclones from GDACS only. Local IMD warnings (high waves, strong winds, cyclone bulletins) are NOT connected yet. Check IMD and INCOIS.",
        "Cyclone distance is approximate (event reference point).",
      ],
    });
  }

  function getPfz() {
    return Promise.resolve(envelope("INCOIS PFZ", [], {
      status: "not_connected",
      notices: ["INCOIS fishing-zone advisories are not connected yet. Get them from INCOIS (incois.gov.in) or your fisheries department."],
    }));
  }

  root.OGLive = { getConditions, getHazards, getPfz, CFG };
  if (typeof module !== "undefined") module.exports = root.OGLive;
})(typeof window !== "undefined" ? window : globalThis);
