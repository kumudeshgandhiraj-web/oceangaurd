// Decoder for compact bulletins. Must stay in sync with services/satcodec.py.
(function (root) {
  "use strict";
  const PREFIX = "OG1:";
  const HAZ = { 1: "Cyclone", 2: "High wave", 3: "Strong wind", 15: "Other hazard" };
  const SEV = ["green", "yellow", "orange", "red"];

  function crc16(bytes, end) {
    let crc = 0xffff;
    for (let i = 0; i < end; i++) {
      crc ^= bytes[i] << 8;
      for (let j = 0; j < 8; j++) {
        crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
      }
    }
    return crc;
  }

  function decode(text) {
    try {
      text = String(text).trim();
      if (!text.startsWith(PREFIX)) return { ok: false, error: "Not a OceanGuard bulletin" };
      let s = text.slice(PREFIX.length).replace(/-/g, "+").replace(/_/g, "/");
      while (s.length % 4) s += "=";
      const bin = atob(s);
      const b = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
      if (b.length < 13) return { ok: false, error: "Bulletin too short" };
      const end = b.length - 2;
      const dv = new DataView(b.buffer);
      if (crc16(b, end) !== dv.getUint16(end)) return { ok: false, error: "Bulletin damaged (checksum failed)" };
      if (b[0] >> 4 !== 1 || (b[0] & 15) !== 1) return { ok: false, error: "Unsupported bulletin version" };
      const flags = b[9], nH = b[10] >> 4, nP = b[10] & 15;
      let pos = 11;
      const hazards = [];
      for (let i = 0; i < nH; i++) {
        hazards.push({
          type: b[pos], label: HAZ[b[pos]] || "Other hazard", severity: SEV[b[pos + 1]] || "red",
          lat: dv.getUint16(pos + 2) / 100 - 90, lon: dv.getUint16(pos + 4) / 100 - 180,
          radius_km: dv.getUint16(pos + 6),
        });
        pos += 8;
      }
      let conditions = null;
      if (flags & 2) {
        const sst = dv.getInt16(pos + 3);
        conditions = {
          wave_height_m: b[pos] === 255 ? null : b[pos] / 10,
          wind_speed_kmph: b[pos + 1] === 255 ? null : b[pos + 1],
          current_speed_ms: b[pos + 2] === 255 ? null : b[pos + 2] / 100,
          sea_surface_temp_c: sst === -32768 ? null : sst / 10,
        };
        pos += 5;
      }
      const pfz = [];
      for (let i = 0; i < nP; i++) {
        pfz.push({ lat: dv.getUint16(pos) / 100 - 90, lon: dv.getUint16(pos + 2) / 100 - 180 });
        pos += 4;
      }
      if (pos !== end) return { ok: false, error: "Bulletin length mismatch" };
      return {
        ok: true, issued: dv.getUint32(1) * 60, lat: dv.getUint16(5) / 100 - 90,
        lon: dv.getUint16(7) / 100 - 180, is_sample: !!(flags & 1),
        hazards_ok: !!(flags & 4), pfz_ok: !!(flags & 8), hazards, conditions, pfz,
      };
    } catch (e) {
      return { ok: false, error: "Could not read bulletin" };
    }
  }

  const SEV_CODE = { green: 0, yellow: 1, orange: 2, red: 3 };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(v)));
  const qLat = (v) => clamp((v + 90) * 100, 0, 18000);
  const qLon = (v) => clamp((v + 180) * 100, 0, 36000);
  function hazardCode(label) {
    const s = String(label || "").toLowerCase();
    if (/cyclone|depression|storm/.test(s)) return 1;
    if (/wave|swell|surge/.test(s)) return 2;
    if (/wind|gale/.test(s)) return 3;
    return 15;
  }
  // b: {lat, lon, issued (unix s), is_sample, hazards_ok, pfz_ok, hazards[], conditions|null, pfz[]}
  function encode(b) {
    const hz = (b.hazards || []).slice(0, 4), pz = (b.pfz || []).slice(0, 3), c = b.conditions;
    const buf = new Uint8Array(11 + 8 * hz.length + (c ? 5 : 0) + 4 * pz.length + 2);
    const dv = new DataView(buf.buffer);
    buf[0] = (1 << 4) | 1;
    dv.setUint32(1, Math.floor(b.issued / 60));
    dv.setUint16(5, qLat(b.lat)); dv.setUint16(7, qLon(b.lon));
    buf[9] = (b.is_sample ? 1 : 0) | (c ? 2 : 0) | (b.hazards_ok ? 4 : 0) | (b.pfz_ok ? 8 : 0);
    buf[10] = (hz.length << 4) | pz.length;
    let pos = 11;
    hz.forEach((h) => {
      buf[pos] = hazardCode(h.label); buf[pos + 1] = h.severity in SEV_CODE ? SEV_CODE[h.severity] : 3;
      dv.setUint16(pos + 2, qLat(h.lat)); dv.setUint16(pos + 4, qLon(h.lon));
      dv.setUint16(pos + 6, clamp(h.radius_km || 0, 0, 65535)); pos += 8;
    });
    if (c) {
      const u8 = (v, k) => (v == null ? 255 : clamp(v * k, 0, 254));
      buf[pos] = u8(c.wave_height_m, 10); buf[pos + 1] = u8(c.wind_speed_kmph, 1);
      buf[pos + 2] = u8(c.current_speed_ms, 100);
      dv.setInt16(pos + 3, c.sea_surface_temp_c == null ? -32768 : clamp(c.sea_surface_temp_c * 10, -32767, 32767));
      pos += 5;
    }
    pz.forEach((z) => { dv.setUint16(pos, qLat(z.lat)); dv.setUint16(pos + 2, qLon(z.lon)); pos += 4; });
    dv.setUint16(pos, crc16(buf, pos));
    let bin = ""; buf.forEach((x) => (bin += String.fromCharCode(x)));
    return PREFIX + btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  const RANK = { red: 0, orange: 1, yellow: 2, green: 3 };
  // hEnv / cEnv: results of OGLive.getHazards / getConditions, or null when that source failed.
  // Fishing zones are not connected, so pfz_ok is always false.
  function makeBulletin(lat, lon, hEnv, cEnv, nowMs) {
    const ws = hEnv ? hEnv.data.slice().sort((a, b) => (RANK[a.severity] ?? 0) - (RANK[b.severity] ?? 0) || (a.distance_km || 0) - (b.distance_km || 0)) : [];
    let cond = null;
    if (cEnv) {
      const d = cEnv.data;
      cond = { wave_height_m: d.wave_height_m, wind_speed_kmph: d.wind_speed_kmph, current_speed_ms: d.current_speed_ms, sea_surface_temp_c: d.sea_surface_temp_c };
      if (Object.values(cond).every((v) => v == null)) cond = null;
    }
    return encode({
      lat, lon, issued: Math.floor((nowMs || Date.now()) / 1000),
      is_sample: !!((hEnv && hEnv.is_sample) || (cEnv && cEnv.is_sample)),
      hazards_ok: !!hEnv, pfz_ok: false,
      hazards: ws.map((w) => ({ label: w.type, severity: w.severity, lat: w.center[0], lon: w.center[1], radius_km: w.radius_km || 0 })),
      conditions: cond, pfz: [],
    });
  }

  root.OGSat = { decode, encode, makeBulletin };
  if (typeof module !== "undefined") module.exports = { decode, encode, makeBulletin };
})(typeof window !== "undefined" ? window : globalThis);
