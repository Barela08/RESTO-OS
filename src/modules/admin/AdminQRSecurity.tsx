import React from 'react';
import { AdminLayout } from '../../components/layout/AdminLayout';
import { QRAnalyticsAndSecurityPanel } from '../../components/common/QRAnalyticsAndSecurityPanel';
import { Link } from 'react-router-dom';
import { QrCode } from 'lucide-react';

export const AdminQRSecurity: React.FC = () => {
  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight">
              QR Scan Analytics & Device Security
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Track how many times and where every table QR is scanned, and suspend or permanently block fake-order devices
            </p>
          </div>
          <Link
            to="/admin/qr"
            className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition-colors inline-flex items-center gap-1.5 self-start sm:self-auto"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>Manage QR Standees</span>
          </Link>
        </div>

        <QRAnalyticsAndSecurityPanel />
      </div>
    </AdminLayout>
  );
};
