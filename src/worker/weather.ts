import type { Place, TripDay, Weather } from "../shared/picks";
import { localNow, setSetting } from "./settings";

const FRESH = 30 * 60_000;
const USABLE = 3 * 3_600_000;

const summaryFor = (code: number) =>
  code === 0 ? "Clear" : code <= 2 ? "Partly cloudy" : code === 3 ? "Cloudy" : code <= 48 ? "Fog" : code <= 57 ? "Drizzle"
    : code <= 67 ? "Rain" : code <= 77 ? "Snow" : code <= 82 ? "Showers" : code <= 86 ? "Snow showers" : "Thunderstorms";

interface Forecast {
  current: { temperature_2m: number; weather_code: number };
  hourly: { time: string[]; apparent_temperature: number[]; precipitation_probability: number[]; weather_code: number[] };
  daily: { temperature_2m_max: number[]; temperature_2m_min: number[] };
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function fetchWeather(place: Place): Promise<Weather> {
  const query = new URLSearchParams({
    latitude: String(place.lat), longitude: String(place.lon), timezone: place.tz, temperature_unit: "fahrenheit", forecast_days: "1",
    current: "temperature_2m,weather_code", hourly: "apparent_temperature,precipitation_probability,weather_code", daily: "temperature_2m_max,temperature_2m_min",
  });
  const f = await getJson<Forecast>(`https://api.open-meteo.com/v1/forecast?${query}`);
  // The rest of the waking day, 7 am to 10 pm. Late at night, just the last hour.
  const hour = Math.min(Math.max(Number(localNow(place.tz).time.slice(0, 2)), 7), 22);
  const hours = f.hourly.time.map((_, h) => h).filter((h) => h >= hour && h <= 22);
  const feels = hours.reduce((sum, h) => sum + f.hourly.apparent_temperature[h], 0) / hours.length;
  if (!Number.isFinite(feels)) throw new Error("unexpected forecast");
  return {
    now: Math.round(f.current.temperature_2m),
    high: Math.round(f.daily.temperature_2m_max[0]),
    low: Math.round(f.daily.temperature_2m_min[0]),
    feels: Math.round(feels),
    wet: hours.some((h) => isWet(f.hourly.precipitation_probability[h], f.hourly.weather_code[h])),
    summary: summaryFor(f.current.weather_code),
    place: place.name,
  };
}

/** Null when there's no location, or no forecast from the last 3 hours. */
export async function getWeather(db: D1Database, place: Place | null): Promise<Weather | null> {
  if (!place) return null;
  const saved = await db.prepare("SELECT v FROM settings WHERE k = 'weather'").first<string>("v");
  const cached = saved ? (JSON.parse(saved) as { at: number; day: string; weather: Weather }) : null;
  const day = localNow(place.tz).day;
  const age = cached && cached.day === day && cached.weather.place === place.name ? Date.now() - cached.at : Infinity;
  if (age < FRESH) return cached!.weather;
  try {
    const weather = await fetchWeather(place);
    await setSetting(db, "weather", JSON.stringify({ at: Date.now(), day, weather })).run();
    return weather;
  } catch (err) {
    console.error("Weather failed:", err);
    return age < USABLE ? cached!.weather : null;
  }
}

const isWet = (chance: number, code: number) => chance >= 50 && code >= 51;

/** What to dress for on each day of a trip. The forecast reaches about two weeks ahead. */
export async function tripWeather(place: Place, start: string, end: string): Promise<TripDay[]> {
  const query = new URLSearchParams({
    latitude: String(place.lat), longitude: String(place.lon), timezone: place.tz, temperature_unit: "fahrenheit", start_date: start, end_date: end,
    hourly: "apparent_temperature,precipitation_probability,weather_code",
  });
  const { hourly: h } = await getJson<Pick<Forecast, "hourly">>(`https://api.open-meteo.com/v1/forecast?${query}`);
  const awake = h.time.map((t, n) => ({ day: t.slice(0, 10), hour: Number(t.slice(11, 13)), n })).filter(({ hour }) => hour >= 7 && hour <= 22);
  return [...new Set(awake.map((a) => a.day))].map((day) => {
    const hours = awake.filter((a) => a.day === day).map((a) => a.n);
    const temp = hours.reduce((sum, n) => sum + h.apparent_temperature[n], 0) / hours.length;
    // Past the end of the forecast, hours come back empty, which would add up as 0°.
    if (!Number.isFinite(temp) || hours.some((n) => h.apparent_temperature[n] === null)) throw new Error("unexpected forecast");
    return { day, temp: Math.round(temp), wet: hours.some((n) => isWet(h.precipitation_probability[n], h.weather_code[n])) };
  });
}

/** Rounded to about 7 miles, so the exact spot is never stored or sent. */
export const roundPlace = (p: Place): Place => ({ ...p, lat: Math.round(p.lat * 10) / 10, lon: Math.round(p.lon * 10) / 10 });

export async function findPlaces(q: string): Promise<Place[]> {
  const query = new URLSearchParams({ name: q, count: "5" });
  const { results = [] } = await getJson<{ results?: { name: string; admin1?: string; country_code: string; latitude: number; longitude: number; timezone: string }[] }>(
    `https://geocoding-api.open-meteo.com/v1/search?${query}`,
  );
  return results.map((r) => roundPlace({ name: [r.name, r.admin1 ?? r.country_code].join(", "), lat: r.latitude, lon: r.longitude, tz: r.timezone }));
}
