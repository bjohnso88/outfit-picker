import { useEffect, useState } from "react";
import type { MirrorView } from "../../shared/commands";
import { prettyTime } from "../api";
import { connectMirror, type Link } from "./link";
import "./mirror.css";

function useClock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** The next plan that hasn't started, or an all-day one if that's all there is. */
function nextEvent(events: MirrorView["events"], now: Date) {
  const time = now.toTimeString().slice(0, 5);
  return events.find((e) => e.start && e.start >= time) ?? events.find((e) => !e.start);
}

export function Mirror() {
  const now = useClock();
  const [link, setLink] = useState<Link>({ state: "connecting" });
  const [view, setView] = useState<MirrorView | null>(null);
  useEffect(() => connectMirror(setLink, setView), []);

  if (link.state === "pairing") {
    return (
      <div className="mirror pairing">
        <p>On your phone, open Settings, then Mirror, and enter</p>
        <p className="code" aria-label={link.code.split("").join(" ")}>{link.code.slice(0, 3)} {link.code.slice(3)}</p>
        <p className="dim">The code changes every 10 minutes.</p>
      </div>
    );
  }
  if (view && !view.on) return <div className="mirror" aria-label="Screen off" />;

  const event = view && nextEvent(view.events, now);
  const items = view?.outfit?.items ?? [];
  const [time, period] = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }).split(" ");
  // Cards run down both sides so the middle stays a mirror.
  const side = (n: number) => (
    <div className={`side ${n ? "right" : "left"}`}>
      {items.filter((_, i) => i % 2 === n).map((i) => (
        <figure key={i.photo_key}>
          <img src={`/api/mirror/photos/${i.photo_key}`} alt="" />
          <figcaption>{i.name}{i.locked && <span className="dim"> (locked)</span>}</figcaption>
        </figure>
      ))}
    </div>
  );

  return (
    <div className="mirror">
      <header>
        <div>
          <p className="time">{time}<small>{period}</small></p>
          <p>{now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}</p>
        </div>
        {view?.weather && (
          <div className="weather-now">
            <p className="time">{view.weather.now}°</p>
            <p>{view.weather.summary}</p>
            <p className="dim">{view.weather.high}° / {view.weather.low}°</p>
          </div>
        )}
      </header>
      {side(0)}
      {side(1)}
      <footer>
        {view?.outfit && <p className="why">{view.outfit.worn ? "Logged. Have a good one." : view.outfit.reason}</p>}
        {view?.message && <p className="why">{view.message}</p>}
        {event && <p>{event.start && <strong>{prettyTime(event.start)} </strong>}{event.title}</p>}
        {link.state === "offline" && <p className="dim" role="status">Reconnecting…</p>}
      </footer>
    </div>
  );
}
