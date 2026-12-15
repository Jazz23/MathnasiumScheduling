import { ensureProxyWorker } from "./ensureProxyWorker";
import { useEffect, useState } from "react";

// Served by the server's Radius proxy (server/radiusProxy.ts).
const PROXY_SW = "/radius/__proxy-sw.js";
const CALENDAR = "/radius/Scheduling/Calendar";

// The Radius scheduling calendar, embedded through the proxy.
export function RadiusSchedule() {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    ensureProxyWorker(PROXY_SW, "/radius/").then(
      () => setState("ready"),
      (err) => {
        console.error(err);
        setState("error");
      },
    );
  }, [attempt]);

  if (state === "error") {
    return (
      <p className="radius-error" role="alert">
        Couldn't load the Radius schedule in this browser.{" "}
        <button type="button" className="link-button" onClick={() => {
          setState("loading");
          setAttempt(attempt + 1);
        }}>Retry</button>
      </p>
    );
  }
  if (state === "loading") return <p className="radius-note">Loading schedule…</p>;
  return <ServiceFrame title="Radius schedule" src={CALENDAR} />;
}

// A proxy can load a document before the embedded application is usable.
// Keep a manual reload available even after the iframe's load event.
export function ServiceFrame({ title, src }: { title: string; src: string }) {
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  return (
    <>
      <div className="service-tools">
        <span role="status">{loading ? `Loading ${title}…` : title}</span>
        <button type="button" className="link-button" onClick={() => {
          setLoading(true);
          setVersion(version + 1);
        }}>Reload {title}</button>
      </div>
      <iframe key={version} className="radius-frame" title={title} src={src} onLoad={() => setLoading(false)} />
    </>
  );
}
