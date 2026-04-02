import { useState, useEffect, useCallback } from "react";
import {
  AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer,
  ReferenceLine, BarChart, Bar, LineChart, Line,
} from "recharts";

const LAT = 38.9517;
const LON = -77.4560;
const COURSE_NAME = "1757 Golf Club";

const FIELD_CAPACITY = 0.38;   // m³/m³ — below this, fairways are firm
const WILTING_POINT = 0.10;    // m³/m³ — practical lower bound
const SATURATED = 0.42;        // m³/m³ — full saturation
const DRAIN_RATE = 0.08;       // fraction of excess-above-FC drained per hour (~28hrs to drain)
const PRECIP_TO_SM = 0.29;     // inches → m³/m³ (0.0254/0.07 × 80% infiltration efficiency)
const ET_TO_SM = 0.01429;      // mm ET → m³/m³ (1mm / 0.07m soil depth)

function useWide() {
  const [wide, setWide] = useState(() => window.innerWidth >= 1100);
  useEffect(() => {
    const h = () => setWide(window.innerWidth >= 1100);
    window.addEventListener("resize", h);
    return () => window.removeEventListener("resize", h);
  }, []);
  return wide;
}

function getWeatherDesc(code) {
  if (code === 0) return { label: "Clear", icon: "☀️" };
  if (code === 1) return { label: "Mainly Clear", icon: "🌤️" };
  if (code === 2) return { label: "Partly Cloudy", icon: "⛅" };
  if (code === 3) return { label: "Overcast", icon: "☁️" };
  if (code <= 48) return { label: "Foggy", icon: "🌫️" };
  if (code <= 55) return { label: "Drizzle", icon: "🌦️" };
  if (code <= 65) return { label: "Rain", icon: "🌧️" };
  if (code <= 75) return { label: "Snow", icon: "❄️" };
  if (code <= 82) return { label: "Showers", icon: "🌦️" };
  if (code <= 86) return { label: "Snow Showers", icon: "🌨️" };
  if (code >= 95) return { label: "Thunderstorm", icon: "⛈️" };
  return { label: "Unknown", icon: "🌡️" };
}

function getMuddiness(sm) {
  if (sm <= FIELD_CAPACITY) {
    // Dry to firm range: WP→FC maps to 0→30
    const norm = Math.max(0, (sm - WILTING_POINT) / (FIELD_CAPACITY - WILTING_POINT));
    return Math.round(norm * 30);
  }
  // Soft to swampy range: FC→SAT maps to 30→100
  const norm = Math.min(1, (sm - FIELD_CAPACITY) / (SATURATED - FIELD_CAPACITY));
  return Math.round(30 + norm * 70);
}

function getMuddLabel(score) {
  if (score >= 80) return { label: "Swampy", color: "#7b3f00", bg: "#3d1a00", icon: "🟫" };
  if (score >= 60) return { label: "Muddy", color: "#c0651a", bg: "#3b1e08", icon: "🟤" };
  if (score >= 40) return { label: "Soft", color: "#b8a832", bg: "#2e2a00", icon: "🟡" };
  if (score >= 20) return { label: "Moist", color: "#4caf6e", bg: "#0d2e18", icon: "🟢" };
  return { label: "Firm", color: "#5ec4e8", bg: "#0a2030", icon: "🔵" };
}

function getPlayabilityAdvice(score) {
  if (score >= 80) return "Cart path only likely. Fairways unplayable. Consider rescheduling.";
  if (score >= 60) return "Expect muddy lies. Lift, clean & place rules probable. Bring extra towels.";
  if (score >= 40) return "Soft conditions. Some preferred lies possible. Course playable.";
  if (score >= 20) return "Good conditions. Greens receptive. Great day to play.";
  return "Firm and fast. Excellent playing conditions expected.";
}

function getUVLabel(uv) {
  if (uv >= 11) return { label: "Extreme", color: "#9b30ff" };
  if (uv >= 8) return { label: "Very High", color: "#ff4500" };
  if (uv >= 6) return { label: "High", color: "#ff8c00" };
  if (uv >= 3) return { label: "Moderate", color: "#ffd700" };
  return { label: "Low", color: "#4caf6e" };
}

function getWindDir(deg) {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return dirs[Math.round(deg / 45) % 8];
}

function fmtTime(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
}

const CHART_VIEWS = ["overview", "muddiness", "temperature", "precipitation", "wind"];
const CHART_LABELS = { overview: "10-Day", muddiness: "Mud", temperature: "Temp", precipitation: "Rain", wind: "Wind" };

const CustomTooltip = ({ active, payload, label, chartType }) => {
  if (!active || !payload?.length) return null;
  const v = payload[0]?.value ?? 0;
  let display, color;
  if (chartType === "muddiness" || chartType === "overview") {
    const { label: ml, color: mc } = getMuddLabel(v);
    display = `${v}% — ${ml}`; color = mc;
  } else if (chartType === "temperature") {
    display = `${v.toFixed(1)}°F`; color = "#ff8c42";
  } else if (chartType === "precipitation") {
    display = `${v.toFixed(3)} in`; color = "#5ec4e8";
  } else {
    display = `${v.toFixed(1)} mph`; color = "#a78bfa";
  }
  return (
    <div style={{ background: "rgba(10,18,28,0.97)", border: `1px solid ${color}40`, borderRadius: 10, padding: "10px 16px", fontFamily: "'DM Mono', monospace", fontSize: 12 }}>
      <div style={{ color: "#8a9ab5", marginBottom: 4 }}>{label}</div>
      <div style={{ color, fontSize: 15, fontWeight: 700 }}>{display}</div>
    </div>
  );
};

export default function App() {
  const wide = useWide();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedDay, setSelectedDay] = useState(0);
  const [chartView, setChartView] = useState("overview");

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const today = new Date();
      const fmtDate = d => d.toISOString().split("T")[0];

      const url = [
        `https://api.open-meteo.com/v1/forecast?latitude=${LAT}&longitude=${LON}`,
        `&hourly=precipitation,soil_moisture_0_to_7cm,temperature_2m,apparent_temperature`,
        `,wind_speed_10m,wind_direction_10m,relative_humidity_2m,cloud_cover,uv_index,weather_code,et0_fao_evapotranspiration`,
        `&daily=precipitation_sum,et0_fao_evapotranspiration,temperature_2m_max,temperature_2m_min`,
        `,wind_speed_10m_max,wind_direction_10m_dominant,uv_index_max,weather_code`,
        `,precipitation_probability_max,sunrise,sunset`,
        `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch`,
        `&timezone=America%2FNew_York&past_days=3&forecast_days=10`,
      ].join("");

      const res = await fetch(url);
      if (!res.ok) throw new Error("Weather API error");
      const { hourly, daily } = await res.json();

      // Seed from first available API soil moisture value
      let sm = hourly.soil_moisture_0_to_7cm.find(v => v != null && v > 0) ?? FIELD_CAPACITY;
      const hourlyModeled = hourly.time.map((t, i) => {
        // Always run water balance — API soil moisture is too coarse (9km grid)
        // to reflect local rain events, so we only use it as the initial seed.
        // 1. Precipitation infiltration
        sm = Math.min(SATURATED, sm + (hourly.precipitation[i] ?? 0) * PRECIP_TO_SM);
        // 2. Gravitational drainage above field capacity
        if (sm > FIELD_CAPACITY) {
          sm -= (sm - FIELD_CAPACITY) * DRAIN_RATE;
        }
        // 3. Evapotranspiration
        const etM3 = (hourly.et0_fao_evapotranspiration[i] ?? 0) * ET_TO_SM;
        sm = Math.max(WILTING_POINT, sm - etM3);
        return {
          time: t,
          muddiness: getMuddiness(sm),
          precip: hourly.precipitation[i] ?? 0,
          temp: hourly.temperature_2m[i] ?? null,
          feelsLike: hourly.apparent_temperature[i] ?? null,
          wind: hourly.wind_speed_10m[i] ?? null,
          humidity: hourly.relative_humidity_2m[i] ?? null,
          cloud: hourly.cloud_cover[i] ?? null,
        };
      });

      const dayMap = {};
      hourlyModeled.forEach(h => {
        const day = h.time.split("T")[0];
        if (!dayMap[day]) dayMap[day] = [];
        dayMap[day].push(h);
      });

      const days = daily.time.map((date, i) => {
        const hrs = dayMap[date] ?? [];
        const avg = arr => hrs.length ? Math.round(arr.reduce((s, x) => s + (x ?? 0), 0) / arr.length) : null;
        const avgMud = hrs.length ? Math.round(hrs.reduce((s, h) => s + h.muddiness, 0) / hrs.length) : 0;
        const morningMud = avgMud;
        return {
          date,
          label: new Date(date + "T12:00:00").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }),
          shortLabel: new Date(date + "T12:00:00").toLocaleDateString("en-US", { weekday: "short" }),
          avgMud, morningMud,
          peakMud: hrs.length ? Math.max(...hrs.map(h => h.muddiness)) : 0,
          totalPrecip: daily.precipitation_sum[i] ?? 0,
          et: daily.et0_fao_evapotranspiration[i] ?? 0,
          tempMax: daily.temperature_2m_max[i] ?? null,
          tempMin: daily.temperature_2m_min[i] ?? null,
          windMax: daily.wind_speed_10m_max[i] ?? null,
          windDirDom: daily.wind_direction_10m_dominant[i] ?? null,
          uvMax: daily.uv_index_max[i] ?? null,
          weatherCode: daily.weather_code[i] ?? null,
          precipProb: daily.precipitation_probability_max[i] ?? null,
          sunrise: daily.sunrise[i] ?? null,
          sunset: daily.sunset[i] ?? null,
          avgHumidity: avg(hrs.map(h => h.humidity)),
          avgCloud: avg(hrs.map(h => h.cloud)),
          hourly: hrs,
        };
      });

      const todayStr = fmtDate(today);
      const idx = Math.max(0, days.findIndex(d => d.date === todayStr));
      setData({ days, todayIdx: idx });
      setSelectedDay(idx);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchData(); }, [fetchData]);

  if (loading) return (
    <div style={S.root}>
      <div style={S.loadingWrap}>
        <div style={S.spinner} />
        <div style={{ color: "#5ec4e8", fontFamily: "'DM Mono', monospace", marginTop: 18, fontSize: 14 }}>
          Fetching course conditions…
        </div>
      </div>
    </div>
  );

  if (error) return (
    <div style={S.root}>
      <div style={{ color: "#ff6b6b", fontFamily: "monospace", padding: 40 }}>
        ⚠ {error} — Check network and try again.
        <button onClick={fetchData} style={S.refreshBtn}>Retry</button>
      </div>
    </div>
  );

  const { days, todayIdx } = data;
  const selected = days[selectedDay];
  const { label: mudLabel, color: mudColor, bg: mudBg, icon: mudIcon } = getMuddLabel(selected.morningMud);
  const isToday = selectedDay === todayIdx;
  const isPast = selectedDay < todayIdx;
  const weather = getWeatherDesc(selected.weatherCode);
  const uvInfo = selected.uvMax != null ? getUVLabel(selected.uvMax) : null;

  const hourlyChart = selected.hourly.map(h => ({
    time: h.time.split("T")[1]?.slice(0, 5) ?? "",
    muddiness: h.muddiness,
    precip: +h.precip.toFixed(3),
    temp: h.temp != null ? +h.temp.toFixed(1) : null,
    feelsLike: h.feelsLike != null ? +h.feelsLike.toFixed(1) : null,
    wind: h.wind != null ? +h.wind.toFixed(1) : null,
  }));

  const overviewChart = days.map(d => ({ day: d.shortLabel, muddiness: d.morningMud }));

  const P = wide ? 28 : 20; // horizontal padding

  return (
    <div style={S.root}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@300;400;500&family=Playfair+Display:wght@700;900&display=swap');
        * { box-sizing: border-box; margin: 0; padding: 0; }
        ::-webkit-scrollbar { width: 4px; height: 4px; }
        ::-webkit-scrollbar-track { background: #0a0f18; }
        ::-webkit-scrollbar-thumb { background: #1e3448; border-radius: 2px; }
        .day-btn:hover { background: #1a2e40 !important; }
        .day-btn.active { border-color: #5ec4e8 !important; background: #0d2535 !important; }
        .tab-btn:hover { opacity: 0.85; }
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes fadeIn { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
        .fadeIn { animation: fadeIn 0.4s ease forwards; }
      `}</style>

      {/* ── Header ─────────────────────────────────── */}
      <div style={{ ...S.header, padding: `24px ${P}px 16px` }}>
        <div style={S.headerLeft}>
          <div style={{ fontSize: 32 }}>⛳</div>
          <div>
            <div style={S.courseTitle}>{COURSE_NAME}</div>
            <div style={S.subtitle}>Muddiness Estimator · Ashburn, VA</div>
          </div>
        </div>
        <div style={S.headerRight}>
          <div style={S.liveChip}><span style={S.liveDot} />LIVE DATA</div>
          <button onClick={fetchData} style={S.refreshBtn} title="Refresh">↻</button>
        </div>
      </div>

      {/* ── Main layout ────────────────────────────── */}
      <div style={{
        display: "flex",
        flexDirection: wide ? "row" : "column",
        alignItems: "flex-start",
        gap: wide ? 20 : 0,
        padding: wide ? `20px ${P}px 0` : 0,
      }}>

        {/* Left panel: Hero + Weather tiles */}
        <div style={{ width: wide ? 420 : "auto", flexShrink: 0 }}>

          {/* Hero Card */}
          <div className="fadeIn" style={{
            ...S.heroCard,
            margin: wide ? "0 0 14px" : `20px ${P}px 0`,
            background: `linear-gradient(135deg, ${mudBg} 0%, #0a0f18 100%)`,
            borderColor: mudColor + "50",
            flexDirection: wide ? "column" : "row",
          }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16 }}>
              <div style={S.heroLeft}>
                <div style={S.heroLabel}>
                  {isToday ? "TODAY" : isPast ? "PAST" : "FORECAST"} · {selected.label.toUpperCase()}
                </div>
                <div style={{ fontSize: 13, color: "#6a8898", marginTop: 2 }}>{weather.icon} {weather.label}</div>
                <div style={{ display: "flex", alignItems: "baseline", gap: 10, margin: "8px 0 4px" }}>
                  <span style={{ ...S.heroScore, color: mudColor }}>{selected.morningMud}</span>
                  <span style={{ ...S.heroUnit, color: mudColor + "cc" }}>/ 100</span>
                </div>
                <div style={{ ...S.heroStatus, color: mudColor }}>{mudIcon} {mudLabel.toUpperCase()}</div>
                <div style={S.heroAdvice}>{getPlayabilityAdvice(selected.morningMud)}</div>
              </div>
              <div style={S.heroRight}>
                <StatPill label="Precip" value={`${selected.totalPrecip?.toFixed(2) ?? "—"} in`} />
                <StatPill label="Rain %" value={selected.precipProb != null ? `${selected.precipProb}%` : "—"} />
                <StatPill label="Peak Mud" value={`${selected.peakMud}%`} />
                <StatPill label="Evap" value={`${selected.et?.toFixed(1) ?? "—"} mm`} />
              </div>
            </div>
          </div>

          {/* Weather Tiles */}
          <div className="fadeIn" style={{
            display: "grid",
            gridTemplateColumns: wide ? "repeat(2, 1fr)" : "repeat(4, 1fr)",
            gap: 10,
            margin: wide ? 0 : `14px ${P}px 0`,
          }}>
            <WeatherTile icon="🌡️" label="High / Low"
              value={selected.tempMax != null ? `${Math.round(selected.tempMax)}° / ${Math.round(selected.tempMin)}°F` : "—"} />
            <WeatherTile icon="💨" label="Wind"
              value={selected.windMax != null ? `${Math.round(selected.windMax)} mph ${getWindDir(selected.windDirDom ?? 0)}` : "—"} />
            <WeatherTile icon="💧" label="Humidity"
              value={selected.avgHumidity != null ? `${selected.avgHumidity}%` : "—"} />
            <WeatherTile icon="☀️" label="UV Index"
              value={selected.uvMax != null ? `${selected.uvMax.toFixed(1)} · ${uvInfo?.label}` : "—"}
              valueColor={uvInfo?.color} />
            <WeatherTile icon="☁️" label="Cloud Cover"
              value={selected.avgCloud != null ? `${selected.avgCloud}%` : "—"} />
            <WeatherTile icon="🌅" label="Sunrise" value={fmtTime(selected.sunrise)} />
            <WeatherTile icon="🌇" label="Sunset" value={fmtTime(selected.sunset)} />
            <WeatherTile icon="🌿" label="Evapotransp."
              value={selected.et != null ? `${selected.et.toFixed(1)} mm` : "—"} />
          </div>

          {/* Muddiness Legend (shown in left panel on wide) */}
          {wide && (
            <div style={{ ...S.legend, padding: "16px 0 0" }}>
              {[
                { score: 80, label: "Swampy", color: "#7b3f00" },
                { score: 60, label: "Muddy", color: "#c0651a" },
                { score: 40, label: "Soft", color: "#b8a832" },
                { score: 20, label: "Moist", color: "#4caf6e" },
                { score: 0, label: "Firm", color: "#5ec4e8" },
              ].map(({ score, label, color }) => (
                <div key={label} style={S.legendItem}>
                  <div style={{ ...S.legendDot, background: color }} />
                  <span style={{ color: "#4a6070", fontSize: 11 }}>{score}+ = {label}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right panel: Day selector + Charts */}
        <div style={{ flex: 1, minWidth: 0, width: "100%" }}>

          {/* Day Selector */}
          <div style={{ ...S.dayRow, padding: wide ? "0 0 4px" : `16px ${P}px 4px` }}>
            {days.map((d, i) => {
              const { color } = getMuddLabel(d.morningMud);
              const isT = i === todayIdx;
              const wDesc = getWeatherDesc(d.weatherCode);
              return (
                <button
                  key={d.date}
                  className={`day-btn${selectedDay === i ? " active" : ""}`}
                  onClick={() => setSelectedDay(i)}
                  style={{
                    ...S.dayBtn,
                    borderColor: selectedDay === i ? "#5ec4e8" : "#1e3448",
                    background: selectedDay === i ? "#0d2535" : "transparent",
                  }}
                >
                  <div style={{ fontSize: 9, color: isT ? "#5ec4e8" : "#4a6070", letterSpacing: 1, marginBottom: 1 }}>
                    {isT ? "TODAY" : d.shortLabel.toUpperCase()}
                  </div>
                  <div style={{ fontSize: 16 }}>{wDesc.icon}</div>
                  <div style={{ fontSize: 12, fontWeight: 700, color }}>{d.morningMud}%</div>
                  {d.tempMax != null && (
                    <div style={{ fontSize: 9, color: "#8a9ab5", marginTop: 1 }}>
                      {Math.round(d.tempMax)}°/{Math.round(d.tempMin)}°
                    </div>
                  )}
                  {d.totalPrecip > 0.01 && (
                    <div style={{ fontSize: 9, color: "#5ec4e8aa", marginTop: 1 }}>
                      💧{d.totalPrecip.toFixed(2)}"
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Chart Card */}
          <div style={{ ...S.chartCard, margin: wide ? "16px 0 0" : `16px ${P}px 0` }} className="fadeIn">
            <div style={S.chartHeader}>
              <span style={S.chartTitle}>
                {isToday ? "Today's" : isPast ? "Past" : "Forecast"} Charts
              </span>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {CHART_VIEWS.map(v => (
                  <button key={v} className="tab-btn" onClick={() => setChartView(v)} style={{
                    ...S.tabBtn,
                    background: chartView === v ? "#1a3a52" : "transparent",
                    color: chartView === v ? "#5ec4e8" : "#4a6070",
                    borderColor: chartView === v ? "#5ec4e8" : "#1e3448",
                  }}>
                    {CHART_LABELS[v]}
                  </button>
                ))}
              </div>
            </div>

            <ResponsiveContainer width="100%" height={wide ? 280 : 210}>
              {chartView === "overview" ? (
                <AreaChart data={overviewChart} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="weekGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#5ec4e8" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#5ec4e8" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="day" tick={{ fill: "#3a5060", fontSize: 10 }} tickLine={false} axisLine={false} />
                  <YAxis domain={[0, 100]} tick={{ fill: "#3a5060", fontSize: 10 }} tickLine={false} axisLine={false} />
                  <Tooltip content={<CustomTooltip chartType="overview" />} />
                  <ReferenceLine y={60} stroke="#c0651a44" strokeDasharray="4 4" />
                  <Area type="monotone" dataKey="muddiness" stroke="#5ec4e8" strokeWidth={2} fill="url(#weekGrad)" dot={{ fill: "#5ec4e8", r: 3 }} />
                </AreaChart>
              ) : chartView === "muddiness" ? (
                <AreaChart data={hourlyChart} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="mudGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#c0651a" stopOpacity={0.4} />
                      <stop offset="95%" stopColor="#c0651a" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="time" tick={{ fill: "#3a5060", fontSize: 10 }} tickLine={false} axisLine={false} interval={3} />
                  <YAxis domain={[0, 100]} tick={{ fill: "#3a5060", fontSize: 10 }} tickLine={false} axisLine={false} />
                  <Tooltip content={<CustomTooltip chartType="muddiness" />} />
                  <ReferenceLine y={60} stroke="#c0651a33" strokeDasharray="4 4" />
                  <ReferenceLine y={80} stroke="#7b3f0033" strokeDasharray="4 4" />
                  <Area type="monotone" dataKey="muddiness" stroke="#c0651a" strokeWidth={2} fill="url(#mudGrad)" dot={false} />
                </AreaChart>
              ) : chartView === "temperature" ? (
                <LineChart data={hourlyChart} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <XAxis dataKey="time" tick={{ fill: "#3a5060", fontSize: 10 }} tickLine={false} axisLine={false} interval={3} />
                  <YAxis tick={{ fill: "#3a5060", fontSize: 10 }} tickLine={false} axisLine={false} unit="°" />
                  <Tooltip content={<CustomTooltip chartType="temperature" />} />
                  <Line type="monotone" dataKey="temp" stroke="#ff8c42" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="feelsLike" stroke="#ff8c4280" strokeWidth={1.5} dot={false} strokeDasharray="4 3" />
                </LineChart>
              ) : chartView === "precipitation" ? (
                <BarChart data={hourlyChart} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <XAxis dataKey="time" tick={{ fill: "#3a5060", fontSize: 10 }} tickLine={false} axisLine={false} interval={3} />
                  <YAxis tick={{ fill: "#3a5060", fontSize: 10 }} tickLine={false} axisLine={false} />
                  <Tooltip content={<CustomTooltip chartType="precipitation" />} />
                  <Bar dataKey="precip" fill="#5ec4e8" fillOpacity={0.7} radius={[2, 2, 0, 0]} />
                </BarChart>
              ) : (
                <AreaChart data={hourlyChart} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="windGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#a78bfa" stopOpacity={0.3} />
                      <stop offset="95%" stopColor="#a78bfa" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="time" tick={{ fill: "#3a5060", fontSize: 10 }} tickLine={false} axisLine={false} interval={3} />
                  <YAxis tick={{ fill: "#3a5060", fontSize: 10 }} tickLine={false} axisLine={false} unit=" mph" />
                  <Tooltip content={<CustomTooltip chartType="wind" />} />
                  <Area type="monotone" dataKey="wind" stroke="#a78bfa" strokeWidth={2} fill="url(#windGrad)" dot={false} />
                </AreaChart>
              )}
            </ResponsiveContainer>
          </div>

          {/* Legend (shown in right panel on narrow) */}
          {!wide && (
            <div style={{ ...S.legend, padding: `12px ${P}px 0` }}>
              {[
                { score: 80, label: "Swampy", color: "#7b3f00" },
                { score: 60, label: "Muddy", color: "#c0651a" },
                { score: 40, label: "Soft", color: "#b8a832" },
                { score: 20, label: "Moist", color: "#4caf6e" },
                { score: 0, label: "Firm", color: "#5ec4e8" },
              ].map(({ score, label, color }) => (
                <div key={label} style={S.legendItem}>
                  <div style={{ ...S.legendDot, background: color }} />
                  <span style={{ color: "#4a6070", fontSize: 11 }}>{score}+ = {label}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Footer */}
      <div style={{ ...S.footer, margin: `20px ${P}px 0` }}>
        Data: Open-Meteo (ERA5-Land soil moisture + HRRR forecast) · Temperatures in °F · Wind in mph · Precipitation in inches ·
        10-day forecast includes muddiness model, temperature, precipitation, wind, UV index, humidity &amp; cloud cover.
        Not a substitute for the pro shop conditions report.
      </div>
    </div>
  );
}

function StatPill({ label, value }) {
  return (
    <div style={{ background: "#0a1520", border: "1px solid #1e3448", borderRadius: 8, padding: "8px 14px", textAlign: "center", minWidth: 80 }}>
      <div style={{ color: "#3a5060", fontSize: 10, letterSpacing: 1, marginBottom: 4, fontFamily: "'DM Mono', monospace" }}>
        {label.toUpperCase()}
      </div>
      <div style={{ color: "#8ab4cc", fontSize: 13, fontWeight: 600, fontFamily: "'DM Mono', monospace" }}>{value}</div>
    </div>
  );
}

function WeatherTile({ icon, label, value, valueColor }) {
  return (
    <div style={{ background: "#080f18", border: "1px solid #0e1e2c", borderRadius: 12, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ fontSize: 18 }}>{icon}</div>
      <div style={{ color: "#3a5060", fontSize: 10, letterSpacing: 1, fontFamily: "'DM Mono', monospace" }}>{label.toUpperCase()}</div>
      <div style={{ color: valueColor ?? "#8ab4cc", fontSize: 13, fontWeight: 600, fontFamily: "'DM Mono', monospace" }}>{value}</div>
    </div>
  );
}

const S = {
  root: { minHeight: "100vh", background: "#050c14", color: "#c8dce8", fontFamily: "'DM Mono', monospace", padding: "0 0 40px" },
  loadingWrap: { display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: "100vh" },
  spinner: { width: 40, height: 40, borderRadius: "50%", border: "3px solid #1e3448", borderTopColor: "#5ec4e8", animation: "spin 0.9s linear infinite" },
  header: { display: "flex", alignItems: "center", justifyContent: "space-between", borderBottom: "1px solid #0e1e2c" },
  headerLeft: { display: "flex", alignItems: "center", gap: 14 },
  courseTitle: { fontFamily: "'Playfair Display', serif", fontSize: 20, fontWeight: 900, color: "#e0eef7", letterSpacing: 0.5 },
  subtitle: { fontSize: 11, color: "#3a6070", letterSpacing: 1, marginTop: 2 },
  headerRight: { display: "flex", alignItems: "center", gap: 10 },
  liveChip: { display: "flex", alignItems: "center", gap: 6, background: "#0a2030", border: "1px solid #1e3448", borderRadius: 20, padding: "4px 12px", fontSize: 10, color: "#5ec4e8", letterSpacing: 2 },
  liveDot: { width: 6, height: 6, borderRadius: "50%", background: "#4caf6e", boxShadow: "0 0 6px #4caf6e", display: "inline-block" },
  refreshBtn: { background: "transparent", border: "1px solid #1e3448", color: "#5ec4e8", borderRadius: 8, padding: "6px 12px", cursor: "pointer", fontSize: 16 },
  heroCard: { borderRadius: 16, border: "1px solid", padding: "24px", display: "flex", flexDirection: "column", gap: 0 },
  heroLeft: { flex: 1 },
  heroLabel: { fontSize: 10, color: "#4a7080", letterSpacing: 2 },
  heroScore: { fontSize: 68, fontFamily: "'Playfair Display', serif", fontWeight: 900, lineHeight: 1 },
  heroUnit: { fontSize: 20, fontWeight: 300 },
  heroStatus: { fontSize: 15, fontWeight: 700, letterSpacing: 3, marginBottom: 10 },
  heroAdvice: { fontSize: 12, color: "#6a8898", lineHeight: 1.6, maxWidth: 280 },
  heroRight: { display: "flex", flexDirection: "column", gap: 8, flexShrink: 0 },
  dayRow: { display: "flex", gap: 8, overflowX: "auto", scrollbarWidth: "none" },
  dayBtn: { flexShrink: 0, background: "transparent", border: "1px solid", borderRadius: 12, padding: "10px 10px", cursor: "pointer", textAlign: "center", minWidth: 60, transition: "all 0.15s ease", color: "inherit" },
  chartCard: { background: "#080f18", border: "1px solid #0e1e2c", borderRadius: 16, padding: "20px 16px 16px" },
  chartHeader: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, flexWrap: "wrap", gap: 8 },
  chartTitle: { fontSize: 12, color: "#4a6070", letterSpacing: 1 },
  tabBtn: { border: "1px solid", borderRadius: 8, padding: "4px 10px", cursor: "pointer", fontSize: 11, letterSpacing: 0.5, fontFamily: "'DM Mono', monospace", transition: "all 0.15s ease" },
  legend: { display: "flex", gap: 16, flexWrap: "wrap" },
  legendItem: { display: "flex", alignItems: "center", gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: "50%", flexShrink: 0 },
  footer: { fontSize: 10, color: "#1e3040", lineHeight: 1.7, borderTop: "1px solid #0e1e2c", paddingTop: 14 },
};
