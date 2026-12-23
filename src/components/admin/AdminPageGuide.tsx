import { useLocation } from 'react-router-dom';
import { matchAdminNavItem } from '@/lib/admin-nav';

export function AdminPageGuide() {
  const { pathname } = useLocation();
  const item = matchAdminNavItem(pathname);
  if (!item || pathname === '/admin') return null;

  return (
    <p className="mb-4 text-sm text-zinc-400">{item.guide}</p>
  );
}
