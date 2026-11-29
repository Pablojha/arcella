import { io } from 'socket.io-client';
import api, { SOCKET_URL } from './api';

/** The app's one real-time connection. App connects it while someone is signed in; it reconnects by itself after drops. */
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
