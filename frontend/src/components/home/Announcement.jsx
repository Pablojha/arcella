import { useState } from 'react';
import { Megaphone, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApi } from '../../hooks/useApi';
import { IconButton } from '../ui/Button';

const KEY = 'arcella_announcement_dismissed';
const read = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};

/** The Arcella team's current announcement, until the member closes it. */
export default function Announcement() {
  const { data } = useApi('/announcements/current');
  const [dismissed, setDismissed] = useState(read);
  const item = data?.announcement;
  if (!item || dismissed === item._id) return null;
  const close = () => {
    try {
      localStorage.setItem(KEY, item._id);
    } catch {
      // Without storage it simply shows again next time.
    }
    setDismissed(item._id);
  };
  return (
    <aside aria-label="Announcement from the Arcella team" className="card flex items-start gap-3 border-brand/40 p-4">
      <Megaphone size={20} className="mt-0.5 shrink-0 text-brand" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{item.title}</p>
        {item.body && <p className="text-sm text-muted">{item.body}</p>}
        {item.link && (
          <Link to={item.link} className="text-sm font-medium text-brand hover:underline">
            Take a look
          </Link>
        )}
      </div>
      <IconButton icon={X} label="Close the announcement" onClick={close} />
    </aside>
  );
}
