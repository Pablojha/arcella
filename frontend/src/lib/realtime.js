import { io } from 'socket.io-client';
import api, { SOCKET_URL } from './api';

/**
 * The app's one real-time connection, open while someone is signed in (openRealtime/closeRealtime). It reconnects by
 * itself after drops.
 */
export const socket = io(SOCKET_URL, {
  autoConnect: false,
  // A WebSocket from the start, so no connection id appears in request addresses; plain requests only as a fallback
  // where a network blocks WebSockets.
  transports: ['websocket', 'polling'],
  tryAllTransports: true,
  // The socket goes straight to the API host, where the session cookie doesn't travel, so it opens with a 60-second ticket.
  auth: (send) =>
    api
      .get('/auth/socket-ticket')
      .then(({ ticket }) => send({ token: ticket }))
      .catch(() => send({})),
});

// Socket.IO retries a dropped connection by itself, but not one the API turned away. That happens when no ticket could
// be fetched, for example while the API is still starting after an update. Messages would then stop arriving live
// until the app was reopened, so such a connection is tried again here, waiting longer each time (up to 30 seconds).
// A session that has really ended stops it: fetching the ticket signs the member out, which closes the connection.
let wanted = false;
let retry = null;
let attempts = 0;
socket.on('connect', () => {
  attempts = 0;
});
socket.on('connect_error', () => {
  if (socket.active || !wanted) return;
  clearTimeout(retry);
  retry = setTimeout(() => wanted && !socket.connected && socket.connect(), Math.min(30_000, 2000 * 2 ** attempts++));
});

export function openRealtime() {
  wanted = true;
  socket.connect();
}

export function closeRealtime() {
  wanted = false;
  clearTimeout(retry);
  attempts = 0;
  socket.disconnect();
}
