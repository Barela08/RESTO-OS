import React from 'react';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { WebsiteBookingsAndOrdersPanel } from '../../components/common/WebsiteBookingsAndOrdersPanel';
import { Link } from 'react-router-dom';
import { Globe, ExternalLink } from 'lucide-react';

export const AdminWebsiteOrders: React.FC = () => {
  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              Website Bookings & Online Orders
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Dedicated control desk for public website table reservations and online delivery/pickup orders (shared across Counter, Admin & Owner)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/owner/website"
              className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Edit Website CMS</span>
            </Link>
            <Link
              to="/"
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 transition-colors inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open Website</span>
            </Link>
          </div>
        </div>

        <WebsiteBookingsAndOrdersPanel theme="light" />
      </div>
    </AdminLayout>
  );
};
