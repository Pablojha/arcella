import { useState } from 'react';

const LEVELS = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'];
const COLORS = ['bg-accent', 'bg-accent', 'bg-alert', 'bg-brand', 'bg-brand'];

/** A rough guide while typing (length and variety). The server's checks, including breached passwords, decide. */
export function PasswordStrength({ password }) {
  if (!password) return null;
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((pattern) => pattern.test(password)).length;
  const score = password.length < 10 ? 0 : Math.min(4, Math.floor(password.length / 6) + variety - 1);
  return (
    <span className="mt-2 flex items-center gap-2" aria-live="polite">
      <span className="flex h-1.5 flex-1 gap-1" aria-hidden="true">
        {[1, 2, 3, 4].map((step) => (
          <span key={step} className={`flex-1 rounded-full ${score >= step ? COLORS[score] : 'bg-ink/10'}`} />
        ))}
      </span>
      <span className="text-xs text-muted">Password strength: {LEVELS[score]}</span>
    </span>
  );
}
import { Eye, EyeOff } from 'lucide-react';

export default function PasswordInput({ value, onChange, autoComplete = 'current-password', minLength = 1 }) {
  const [shown, setShown] = useState(false);
  return (
    <span className="relative block">
      <input type={shown ? 'text' : 'password'} value={value} onChange={(event) => onChange(event.target.value)} required minLength={minLength} maxLength={100} autoComplete={autoComplete} className="input pr-11" />
      <button type="button" onClick={() => setShown((visible) => !visible)} aria-label={shown ? 'Hide password' : 'Show password'} className="absolute right-2 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-full text-muted hover:bg-ink/5">
        {shown ? <EyeOff size={17} /> : <Eye size={17} />}
      </button>
    </span>
  );
}
