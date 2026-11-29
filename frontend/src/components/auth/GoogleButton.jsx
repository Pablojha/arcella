import { API_URL } from '../../lib/api';

/** Why a Google sign-in came back without signing in (the `google` query value the API redirects with). */
export const GOOGLE_MESSAGES = {
  cancelled: 'Google sign-in was cancelled.',
  failed: "Google sign-in didn't finish. Please try again.",
  oauth_state: 'That Google sign-in expired. Please try again.',
  oauth_failed: "Google didn't confirm the sign-in. Please try again.",
  oauth_invalid_token: "Google's answer couldn't be verified. Please try again.",
  email_unverified: "Google hasn't verified that email address, so it can't be used.",
  email_taken: 'An Arcella account already uses this email. Log in with your password, then connect Google in Settings → Security.',
  no_account: 'No Arcella account uses this Google account yet. Agree to the terms below, then continue with Google.',
  google_in_use: 'That Google account is already connected to another Arcella account.',
  google_unavailable: "Google sign-in isn't available right now.",
  unavailable: "Google sign-in isn't available right now.",
  account_blocked: 'This account is suspended or banned.',
};

/**
 * Starts Google sign-in. It's a plain link: the API sends the browser to Google and, afterwards, back to Arcella
 * with the session cookies set. `disabled` until a new member has accepted the terms.
 */
export default function GoogleButton({ intent, next = '/', disabled = false, label = 'Continue with Google' }) {
  const href = `${API_URL}/api/auth/google?intent=${intent}${intent === 'signup' ? '&terms=1' : ''}&next=${encodeURIComponent(next)}`;
  const className = 'flex h-12 w-full items-center justify-center gap-3 rounded-full border border-line bg-card text-sm font-semibold transition hover:border-ink/30';
  if (disabled) {
    return (
      <button type="button" disabled className={`${className} cursor-not-allowed opacity-60`} title="Agree to the terms first">
        <GoogleMark /> {label}
      </button>
    );
  }
  return (
    <a href={href} className={className}>
      <GoogleMark /> {label}
    </a>
  );
}

function GoogleMark() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
