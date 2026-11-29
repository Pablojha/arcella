import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import api from '../lib/api';
import { cache } from '../lib/cache';
import { disablePush } from '../lib/push';

const AuthContext = createContext(null);
const USER_KEY = 'arcella_user';

function cachedUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY));
  } catch {
    return null;
  }
}

/**
 * Keeps the signed-in user. The session itself is an HttpOnly cookie the app can't read, so on every start the API
 * says who is signed in; the cached profile only lets the first screen appear at once.
 */
export function AuthProvider({ children }) {
  const [user, setUserState] = useState(cachedUser);
  const [ready, setReady] = useState(() => Boolean(cachedUser()));

  const setUser = useCallback((next) => {
    setUserState(next);
    if (next) localStorage.setItem(USER_KEY, JSON.stringify(next));
    else localStorage.removeItem(USER_KEY);
  }, []);

  // Whether the member signed out themselves (then members-only pages lead home, not to the login page).
  const [leftOnPurpose, setLeftOnPurpose] = useState(false);

  const login = useCallback(
    (session) => {
      cache.clear();
      setLeftOnPurpose(false);
      setUser(session.user);
    },
    [setUser],
  );

  /**
   * Signs out at once. In the background this device also stops getting the account's notifications, using the
   * session being ended (`signedOut`: it has already ended, so only the browser forgets the device). `expired` marks
   * a session that ran out rather than one the member ended.
   */
  const logout = useCallback(
    ({ signedOut = false, expired = false } = {}) => {
      // The push subscription is removed first, while the session still works; then the session itself is ended.
      disablePush({ signedOut })
        .catch(() => {})
        .finally(() => !signedOut && api.post('/auth/logout').catch(() => {}));
      cache.clear();
      setLeftOnPurpose(!expired);
      setUser(null);
    },
    [setUser],
  );

  const refresh = useCallback(() => api.get('/auth/me').then((data) => setUser(data.user)), [setUser]);

  useEffect(() => {
    refresh()
      .catch((error) => error.status === 401 && setUser(null))
      .finally(() => setReady(true));
    const expired = () => cachedUser() && logout({ signedOut: true, expired: true });
    window.addEventListener('auth:expired', expired);
    return () => window.removeEventListener('auth:expired', expired);
  }, [refresh, logout, setUser]);

  return <AuthContext value={{ user, ready, login, logout, refresh, setUser, leftOnPurpose }}>{children}</AuthContext>;
}

export const useAuth = () => useContext(AuthContext);
