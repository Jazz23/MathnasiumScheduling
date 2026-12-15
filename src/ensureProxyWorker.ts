// Registers the proxy's service worker and waits until it's active, so it
// controls the iframe from its first load.
export async function ensureProxyWorker(script: string, scope: string): Promise<void> {
  if (!("serviceWorker" in navigator)) throw new Error("This browser doesn't support service workers.");
  const registration = await navigator.serviceWorker.register(script, { scope });
  if (registration.active) return;
  const worker = registration.installing ?? registration.waiting;
  if (!worker) return;
  await new Promise<void>((resolve, reject) => {
    worker.addEventListener("statechange", () => {
      if (worker.state === "activated") resolve();
      if (worker.state === "redundant") reject(new Error("Service worker failed to install"));
    });
  });
}
