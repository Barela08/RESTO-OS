import React from 'react';
import { useSessionStore } from '../../store/sessionStore';
import { dbAdapter } from '../../services/databaseAdapter';
import { QrCode } from 'lucide-react';

export const CustomerSessionGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isVerified, verifyAndSetToken } = useSessionStore();
  const tables = dbAdapter.getTables();
  const qrTokens = dbAdapter.getQRTokens();

  // If session is already verified, render children
  if (isVerified) {
    return <>{children}</>;
  }

  // Fallback table selection when accessed directly without a scanned QR token in URL
  const handleSelectTableToken = (tableId: string) => {
    const token = qrTokens.find(t => t.table_id === tableId && !t.is_revoked);
    if (token) {
      verifyAndSetToken(token.token_hash);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF7F2] flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-2xl p-6 shadow-sm border border-slate-200 text-center">
        <div className="w-14 h-14 rounded-xl bg-orange-100 text-brand-orange flex items-center justify-center mx-auto mb-4">
          <QrCode className="w-7 h-7" />
        </div>
        <h2 className="text-xl font-extrabold text-slate-900 tracking-tight mb-1">
          Select Your Dining Table
        </h2>
        <p className="text-xs text-slate-500 mb-6">
          Scan the QR code on your table standee or select your table below to start an order session.
        </p>

        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 text-left mb-5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-800 mb-2.5">
            <QrCode className="w-4 h-4 text-brand-orange" />
            <span>Available Floor Tables</span>
          </div>
          <div className="grid grid-cols-2 gap-2">
            {tables.slice(0, 6).map((tbl) => (
              <button
                key={tbl.id}
                onClick={() => handleSelectTableToken(tbl.id)}
                className="p-2.5 rounded-xl bg-white border border-slate-200 hover:border-brand-orange hover:bg-orange-50 text-left transition-colors"
              >
                <p className="text-xs font-bold text-slate-900 tabular-nums">Table {tbl.table_number}</p>
                <p className="text-[10px] text-slate-500 tabular-nums">{tbl.floor_area} • {tbl.seating_capacity} Seats</p>
              </button>
            ))}
          </div>
        </div>

        <p className="text-[11px] text-slate-400">
          Sessions are verified against active restaurant table tokens for accurate billing.
        </p>
      </div>
    </div>
  );
};
