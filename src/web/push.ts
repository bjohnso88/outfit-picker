import { api } from "./api";

/** Must run from a tap: iPhones only show the permission prompt then. */
export async function subscribe(vapidKey: string) {
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
    throw new Error("This browser can't get notifications. On iPhone, add the app to your Home Screen and open it from there.");
  }
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are blocked for this app. You can allow them in your phone's settings.");
  await navigator.serviceWorker.register("/sw.js");
  const reg = await navigator.serviceWorker.ready;
  const key = Uint8Array.from(atob(vapidKey.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api.savePush(sub.toJSON());
}
