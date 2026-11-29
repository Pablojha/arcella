import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import api from '../../lib/api';
import { syncPush } from '../../lib/push';
import Button from '../ui/Button';
import Field from '../ui/Field';
import PasswordInput, { PasswordStrength } from '../ui/PasswordInput';

export default function ChangePassword() {
  const toast = useToast();
  const { user, refresh } = useAuth();
  const [form, setForm] = useState({ current: '', password: '' });
  const [busy, setBusy] = useState(false);
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      await api.patch('/auth/password', form);
      await refresh();
      // Signing out the other devices also stopped every device's notifications; this one keeps getting them.
      syncPush().catch(() => {});
      setForm({ current: '', password: '' });
      toast.success('Password changed. Your other devices were signed out.');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {user.hasPassword !== false && (
        <Field label="Current password">
          <PasswordInput value={form.current} onChange={set('current')} />
        </Field>
      )}
      <Field label={user.hasPassword === false ? 'Choose a password' : 'New password'} hint="At least 10 characters; a short phrase is easiest to remember">
        <PasswordInput value={form.password} onChange={set('password')} minLength={10} autoComplete="new-password" />
        <PasswordStrength password={form.password} />
      </Field>
      <Button type="submit" loading={busy}>
        Change password
      </Button>
    </form>
  );
}
