// Run: node tests/test.js   (Node 18+). Uses canned responses, no network.
const assert = require("assert");
const live = require("../live.js");
const sat = require("../satcodec.js");

const HOURS = [];
for (let d of ["08", "09"]) for (let h = 0; h < 24; h++) HOURS.push(`2026-12-${d}T${String(h).padStart(2, "0")}:00`);
const marine = () => ({
  current_units: { ocean_current_velocity: "km/h" },
  current: { time: "2026-12-08T04:00", wave_height: 1.84, wave_period: 7.2, swell_wave_height: 1.3,
    ocean_current_velocity: 1.8, ocean_current_direction: 95, sea_surface_temperature: 28.64 },
  hourly: { time: HOURS, wave_height: HOURS.map((_, i) => (i === 10 ? 3.1 : 1.0)) },
});
const wind = () => ({
  current: { time: "2026-12-08T04:00", wind_speed_10m: 27.6, wind_gusts_10m: 41, wind_direction_10m: 60 },
  hourly: { time: HOURS, wind_gusts_10m: HOURS.map((_, i) => (i === 12 ? 62 : 30)) },
});
const NOW = new Date("2026-12-08T04:30:00Z");
const feat = (id, name, lon, lat, level, cur, todate = "2026-12-10T00:00:00", type = "TC") => ({
  type: "Feature", geometry: { type: "Point", coordinates: [lon, lat] },
  properties: { eventtype: type, eventid: id, eventname: name, alertlevel: level, iscurrent: cur,
    todate, severitydata: { severitytext: "Tropical Storm (90 km/h)" },
    url: { report: `https://www.gdacs.org/report.aspx?eventid=${id}` } },
});
const stub = (map) => async (url) => {
  for (const [k, v] of Object.entries(map)) if (url.includes(k)) {
    if (v instanceof Error) throw v;
    return { ok: true, json: async () => v };
  }
  throw new Error("unexpected " + url);
};
const tests = {
  async conditions_parse() {
    const r = await live.getConditions(11.93, 79.83, stub({ "marine-api": marine(), "api.open-meteo": wind() }));
    const d = r.data;
    assert.equal(d.wave_height_m, 1.8); assert.equal(d.sea_surface_temp_c, 28.6);
    assert.equal(d.current_speed_ms, 0.5); assert.equal(d.wind_gust_kmph, 41);
    assert.equal(d.forecast_24h.max_wave_height_m, 3.1); assert.equal(d.forecast_24h.max_wind_gust_kmph, 62);
    assert.equal(d.caution.length, 2); assert.equal(r.observed, "2026-12-08T04:00+00:00");
  },
  async past_hours_ignored() {
    const m = marine(); m.hourly.wave_height[2] = 9.9;
    const r = await live.getConditions(11.9, 79.8, stub({ "marine-api": m, "api.open-meteo": wind() }));
    assert.equal(r.data.forecast_24h.max_wave_height_m, 3.1);
  },
  async unknown_unit_not_guessed() {
    const m = marine(); m.current_units.ocean_current_velocity = "furlongs";
    const r = await live.getConditions(11.9, 79.8, stub({ "marine-api": m, "api.open-meteo": wind() }));
    assert.equal(r.data.current_speed_ms, null);
  },
  async partial_and_total_failure() {
    const r = await live.getConditions(11.9, 79.8, stub({ "marine-api": new Error("x"), "api.open-meteo": wind() }));
    assert.equal(r.data.wave_height_m, null); assert.ok(r.notices.some((n) => /could not be loaded/.test(n)));
    await assert.rejects(live.getConditions(11.9, 79.8, stub({ "marine-api": new Error("x"), "api.open-meteo": new Error("y") })));
  },
  async gdacs_filter_order_swap() {
    const gj = { features: [feat(1, "NEAR-26", 82, 13, "Orange", "true"), feat(2, "FAR-26", -84, 37.5, "Red", "true"),
      feat(3, "OLD-26", 81, 12, "Red", "false", "2026-10-01T00:00:00"), feat(4, "FLOOD", 80, 12, "Red", "true", undefined, "FL"),
      feat(5, "CLOSE-26", 80.5, 12, "Green", "true")] };
    const r = await live.getHazards(11.93, 79.83, stub({ "gdacs.org": gj }), NOW);
    assert.deepEqual(r.data.map((x) => x.name), ["NEAR-26", "CLOSE-26"]);
    assert.deepEqual(r.data[0].center, [13, 82]);
    assert.ok(r.notices.some((n) => /IMD/.test(n)));
  },
  async gdacs_bad_report_link_dropped() {
    const f = feat(1, "X", 80, 12, "Red", "true"); f.properties.url.report = "https://evil.example/x";
    const r = await live.getHazards(12, 80, stub({ "gdacs.org": { features: [f] } }), NOW);
    assert.equal(r.data[0].report, null);
  },
  async gdacs_retry_without_filters() {
    const urls = [];
    const f = async (url) => { urls.push(url); if (url.includes("eventlist=TC")) throw new Error("400");
      return { ok: true, json: async () => ({ features: [feat(1, "N", 80.5, 12, "Red", "true")] }) }; };
    const r = await live.getHazards(12, 80, f, NOW);
    assert.equal(r.data.length, 1); assert.equal(urls.length, 2);
  },
  async gdacs_down_throws() {
    await assert.rejects(live.getHazards(12, 80, stub({ "gdacs.org": new Error("cors") }), NOW));
  },
  async pfz_not_connected() {
    const r = await live.getPfz(); assert.equal(r.status, "not_connected"); assert.deepEqual(r.data, []);
  },
  async bulletin_roundtrip_and_missing_flags() {
    const h = await live.getHazards(11.93, 79.83, stub({ "gdacs.org": { features: [feat(1, "NEAR-26", 82, 13, "Red", "true")] } }), NOW);
    const c = await live.getConditions(11.93, 79.83, stub({ "marine-api": marine(), "api.open-meteo": wind() }));
    let d = sat.decode(sat.makeBulletin(11.93, 79.83, h, c, NOW.getTime()));
    assert.ok(d.ok && d.hazards_ok && !d.is_sample && d.pfz_ok === false);
    assert.equal(d.hazards[0].severity, "red"); assert.equal(d.hazards[0].radius_km, 0);
    assert.equal(d.conditions.wave_height_m, 1.8);
    d = sat.decode(sat.makeBulletin(11.93, 79.83, null, c, NOW.getTime()));   // cyclone source failed
    assert.ok(d.ok && d.hazards_ok === false && d.hazards.length === 0);
    const bad = sat.makeBulletin(11.93, 79.83, h, c).slice(0, -3) + "AAA";
    assert.ok(!sat.decode(bad).ok); assert.ok(!sat.decode("hello").ok);
  },
};
(async () => {
  let failed = 0;
  for (const [n, fn] of Object.entries(tests)) {
    try { await fn(); console.log("ok", n); } catch (e) { failed++; console.log("FAIL", n, e.message); }
  }
  process.exit(failed ? 1 : 0);
})();
