import api from './api';
import { isNative, platform } from './native';

/** Fired whenever this device starts or stops getting push notifications. */
export const PUSH_CHANGED = 'push:changed';

// Remembers that the member turned notifications off on this device, so signing in again or reopening the app doesn't
// quietly turn them back on while the browser or phone still allows them.
const OFF_KEY = 'arcella_push_off';
// The Android app's Firebase token, kept so the app can tell the server to forget it.
const APP_TOKEN_KEY = 'arcella_app_push_token';

const stored = (key) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const store = (key, value) => {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the choice lasts for this visit only.
  }
};

let server;
/** The server's push settings: the Web Push key (null when off) and whether the Android app can get notifications. */
const serverPush = async () => (server ??= await api.get('/push/key'));
const keyOf = async () => (await serverPush()).key;

/**
 * The Android app gets notifications through Firebase Cloud Messaging when it was built with the Firebase project's
 * google-services.json (npm run build:app sets VITE_APP_PUSH then) and the server has the matching key. The iOS app
 * has no notifications yet (they need Apple's paid developer programme).
 */
const appPush = isNative && platform === 'android' && import.meta.env.VITE_APP_PUSH === 'on';
const pushPlugin = () => import('@capacitor/push-notifications').then((module) => module.PushNotifications);

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !window.Capacitor;
const registration = () => navigator.serviceWorker.getRegistration();

/** The server's base64url key as the bytes pushManager.subscribe wants. */
const bytesOf = (base64) => Uint8Array.from(atob(base64.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));

/** This phone's Firebase token, from the plugin's registration event. */
async function appToken(push) {
  const handles = [];
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Firebase did not answer')), 20_000);
      Promise.all([push.addListener('registration', ({ value }) => resolve(value)), push.addListener('registrationError', ({ error }) => reject(new Error(error)))])
        .then((added) => {
          handles.push(...added);
          return push.register();
        })
        .catch(reject);
    });
  } finally {
    clearTimeout(timer);
    handles.forEach((handle) => handle.remove());
  }
}

async function subscribeApp() {
  const push = await pushPlugin();
  // Messages get their own channel, so members can tune them in Android's settings; private on the lock screen.
  await push.createChannel({ id: 'messages', name: 'Messages', description: 'New messages and reactions', importance: 4, visibility: 0 }).catch(() => {});
  const token = await appToken(push);
  await api.post('/push/apps', { token });
  store(APP_TOKEN_KEY, token);
  window.dispatchEvent(new Event(PUSH_CHANGED));
}

/**
 * Where push notifications stand on this device: 'unsupported' (no service worker, e.g. iPhone Safari outside the
 * home-screen app, an app without notifications, or push isn't set up on the server), 'blocked' by the browser or
 * phone, 'new' (never asked), 'on' or 'off'.
 */
export async function pushState() {
  if (appPush) {
    if (!(await serverPush().catch(() => null))?.app) return 'unsupported';
    const { receive } = await (await pushPlugin()).checkPermissions();
    if (receive === 'denied') return 'blocked';
    if (stored(APP_TOKEN_KEY)) return 'on';
    return receive === 'granted' || stored(OFF_KEY) ? 'off' : 'new';
  }
  if (!supported() || !(await registration()) || !(await keyOf().catch(() => null))) return 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  if (Notification.permission === 'default') return 'new';
  const subscription = await (await registration()).pushManager.getSubscription();
  return subscription ? 'on' : 'off';
}

async function subscribe() {
  const { pushManager } = await registration();
  const subscription = (await pushManager.getSubscription()) ?? (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesOf(await keyOf()) }));
  await api.post('/push/subscriptions', subscription.toJSON());
  window.dispatchEvent(new Event(PUSH_CHANGED));
}

/** Asks for permission (call it from a tap) and registers this device. Resolves to 'granted', 'denied' or 'default'. */
export async function enablePush() {
  store(OFF_KEY, null);
  if (appPush) {
    const { receive } = await (await pushPlugin()).requestPermissions();
    if (receive === 'granted') await subscribeApp();
    return receive === 'granted' || receive === 'denied' ? receive : 'default';
  }
  const permission = await Notification.requestPermission();
  if (permission === 'granted') await subscribe();
  return permission;
}

/**
 * Re-registers this device after sign-in when notifications are already allowed (browsers also rotate subscriptions,
 * and Firebase tokens), unless the member turned them off here.
 */
export async function syncPush() {
  if (stored(OFF_KEY)) return;
  if (appPush) {
    if ((await serverPush()).app && (await (await pushPlugin()).checkPermissions()).receive === 'granted') await subscribeApp();
    return;
  }
  if (supported() && Notification.permission === 'granted' && (await registration()) && (await keyOf())) await subscribe();
}

/**
 * Stops notifications on this device: the server forgets it and it unsubscribes. With `signedOut` the session has
 * already ended, so only the device forgets. With `keepOff` the member turned them off, which this device remembers;
 * after a log-out they come back with the next sign-in.
 */
export async function disablePush({ signedOut = false, keepOff = false } = {}) {
  if (keepOff) store(OFF_KEY, '1');
  if (appPush) {
    const token = stored(APP_TOKEN_KEY);
    if (!token) return;
    if (!signedOut) await api.delete('/push/apps', { data: { token } }).catch(() => {});
    await (await pushPlugin()).unregister().catch(() => {});
    store(APP_TOKEN_KEY, null);
    window.dispatchEvent(new Event(PUSH_CHANGED));
    return;
  }
  if (!supported()) return;
  const subscription = await (await registration())?.pushManager.getSubscription();
  if (!subscription) return;
  if (!signedOut) await api.delete('/push/subscriptions', { data: { endpoint: subscription.endpoint } }).catch(() => {});
  await subscription.unsubscribe();
  window.dispatchEvent(new Event(PUSH_CHANGED));
}

/** This device's push address, so the server can skip pushing to a screen where the app is already open. */
export async function pushEndpoint() {
  if (appPush) return stored(APP_TOKEN_KEY) ? `fcm:${stored(APP_TOKEN_KEY)}` : null;
  if (!supported()) return null;
  return (await (await registration())?.pushManager.getSubscription())?.endpoint ?? null;
}

/** Closes the notifications of a chat once it is open on screen. */
export async function clearChatNotifications(userId) {
  if (appPush) {
    const push = await pushPlugin();
    const { notifications } = await push.getDeliveredNotifications();
    const chat = notifications.filter((notification) => notification.tag === `chat-${userId}`);
    if (chat.length) await push.removeDeliveredNotifications({ notifications: chat });
    return;
  }
  if (!supported()) return;
  const notifications = (await (await registration())?.getNotifications({ tag: `chat-${userId}` })) ?? [];
  notifications.forEach((notification) => notification.close());
}

/**
 * In the Android app, calls `open` with the page a tapped notification is for (also when the tap started the app).
 * Resolves to a handle whose remove() stops listening; null where the app has no notifications.
 */
export async function onNotificationTap(open) {
  if (!appPush) return null;
  return (await pushPlugin()).addListener('pushNotificationActionPerformed', ({ notification }) => {
    const url = notification.data?.url;
    if (typeof url === 'string' && url.startsWith('/') && !url.startsWith('//')) open(url);
  });
}
