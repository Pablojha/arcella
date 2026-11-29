import { Building2, MailOpen, ShieldCheck } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import Announcements from '../components/hq/Announcements';
import Approvals from '../components/hq/Approvals';
import Cases from '../components/hq/Cases';
import Departments from '../components/hq/Departments';
import Engineering from '../components/hq/Engineering';
import Incidents from '../components/hq/Incidents';
import Money from '../components/hq/Money';
import Overview from '../components/hq/Overview';
import People from '../components/hq/People';
import Button from '../components/ui/Button';
import EmptyState from '../components/ui/EmptyState';
import PageHeader from '../components/ui/PageHeader';
import { ListSkeleton } from '../components/ui/Skeleton';
import Tabs from '../components/ui/Tabs';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useApi } from '../hooks/useApi';
import api from '../lib/api';
import NotFound from './NotFound';

/** Each tab with the permission it needs, if any; the API checks the same on every request behind it. */
const TABS = [
  { value: 'overview', label: 'Command centre', permission: 'analytics:read', Panel: Overview },
  { value: 'money', label: 'Money', permission: 'finance:manage', Panel: Money },
  { value: 'cases', label: 'Workflows', Panel: Cases },
  { value: 'people', label: 'People', Panel: People },
  { value: 'departments', label: 'Departments', Panel: Departments },
  { value: 'approvals', label: 'Approvals', Panel: Approvals },
  { value: 'incidents', label: 'Incidents', Panel: Incidents },
  { value: 'engineering', label: 'Engineering', permission: 'system:read', Panel: Engineering },
  { value: 'announcements', label: 'Announcements', permission: 'announcements:send', Panel: Announcements },
];

function Invitation({ invitation, onAnswered }) {
  const toast = useToast();
  const { refresh } = useAuth();
  const answer = async (choice) => {
    if (await toast.run(() => api.post(`/hq/v1/invitation/${choice}`), choice === 'accept' ? 'Welcome to the Arcella team' : 'Invitation declined')) {
      await refresh();
      onAnswered();
    }
  };
  return (
    <EmptyState
      icon={MailOpen}
      title="You're invited to the Arcella team"
      text={`As ${invitation.title}, in ${invitation.department}.`}
      action={
        <div className="flex gap-2">
          <Button onClick={() => answer('accept')}>Accept</Button>
          <Button variant="secondary" onClick={() => answer('decline')}>
            Decline
          </Button>
        </div>
      }
    />
  );
}

/** Arcella HQ, the company's own workspace. The API decides who gets in; this page only follows its answer. */
export default function HQ() {
  const { data: me, error, loading, reload } = useApi('/hq/v1/me');
  const [params, setParams] = useSearchParams();
  if (error?.status === 403) return <NotFound />;
  const tabs = me?.permissions ? TABS.filter(({ permission }) => !permission || me.permissions.includes(permission)) : [];
  const { Panel, value: tab } = tabs.find(({ value }) => value === params.get('tab')) ?? tabs[0] ?? {};

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader title="Arcella HQ" subtitle={me?.employee?.title ? `${me.employee.title} · the company workspace` : 'The company workspace'} />
      {loading && <ListSkeleton count={4} />}
      {error && <EmptyState icon={Building2} title="HQ didn't load" text={error.message} />}
      {me?.invitation && <Invitation invitation={me.invitation} onAnswered={reload} />}
      {me?.employee && !me.twoFactor && (
        <EmptyState
          icon={ShieldCheck}
          title="Turn on two-factor sign-in first"
          text="HQ holds company and member records, so every team account needs a code from an authenticator app at sign-in."
          action={<Button to="/settings?section=security">Open security settings</Button>}
        />
      )}
      {me?.twoFactor && (
        <>
          <Tabs tabs={tabs} value={tab} onChange={(value) => setParams({ tab: value }, { replace: true })} className="mb-5" />
          <Panel me={me} />
        </>
      )}
    </div>
  );
}
