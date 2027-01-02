import { Link } from 'react-router-dom';
import { Home } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PortalOrPublicLayout } from '@/layouts/PortalOrPublicLayout';

export function NotFoundPage() {
  return (
    <PortalOrPublicLayout>
      <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 py-16 text-center">
        <p className="text-7xl font-bold text-govt-300">404</p>
        <h1 className="mt-4 text-2xl font-bold text-white">Page not found</h1>
        <p className="mt-2 max-w-md text-navy-300">
          The page you are looking for does not exist or may have moved.
        </p>
        <Link to="/" className="mt-6">
          <Button variant="primary">
            <Home className="h-4 w-4" />
            Go home
          </Button>
        </Link>
      </div>
    </PortalOrPublicLayout>
  );
}
