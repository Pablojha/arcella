import { Link } from 'react-router-dom';
import { plural } from '../../lib/format';
import FirmLogo from '../ui/FirmLogo';

export default function CommunityCard({ community }) {
  return (
    <Link to={`/c/${community.slug}`} className="card flex items-center gap-3.5 p-4 transition hover:border-ink/25">
      <FirmLogo name={community.name} size={52} />
      <div className="min-w-0">
        <p className="truncate font-semibold">{community.name}</p>
        {community.about && <p className="truncate text-sm text-muted">{community.about}</p>}
        <p className="text-xs text-muted">{[community.topic, plural(community.membersCount, 'member'), community.joined && 'Joined'].filter(Boolean).join(' · ')}</p>
      </div>
    </Link>
  );
}
