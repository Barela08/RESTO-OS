import React, { useState } from 'react';
import { useSessionStore } from '../../store/sessionStore';
import { dbAdapter } from '../../services/databaseAdapter';
import { QrCode } from 'lucide-react';

export const CustomerSessionGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isVerified, verifyAndSetTokenAsync } = useSessionStore();
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const tables = dbAdapter.getTables();
  const qrTokens = dbAdapter.getQRTokens();

  if (isVerified) {
    return <>{children}</>;
  }

  const handleSelectTableToken = async (tableId: string) => {
    setErrorMsg(null);
    const token = qrTokens.find((t) => t.table_id === tableId && !t.is_revoked);
    if (!token) {
      setErrorMsg('No active QR token is available for this table yet.');
      return;
    }
    const res = await verifyAndSetTokenAsync(token.token_hash, {
      restaurantId: token.restaurant_id,
      tableId: token.table_id,
    });
    if (!res.valid) {
      setErrorMsg(res.message || 'Unable to verify table QR token.');
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF7F2] flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-white rounded-3xl p-6 shadow-elevated border border-orange-100 text-center">
        <div className="w-16 h-16 rounded-2xl bg-orange-100 text-brand-orange flex items-center justify-center mx-auto mb-4 shadow-sm">
          <QrCode className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-extrabold text-slate-900 tracking-tight mb-1">
          Scan Table QR Standee
        </h2>
        <p className="text-xs text-slate-500 mb-6">
          To place orders and track kitchen updates, scan the QR code displayed at your dining table.
        </p>

        {errorMsg && (
          <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
            {errorMsg}
          </div>
        )}

        {qrTokens.length > 0 && (
          <div className="bg-amber-50/70 border border-amber-200/80 rounded-2xl p-4 text-left mb-6">
            <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900 mb-2">
              <QrCode className="w-4 h-4 text-brand-orange" />
              <span>Connect to a Table:</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {tables.slice(0, 6).map((tbl) => (
                <button
                  key={tbl.id}
                  onClick={() => handleSelectTableToken(tbl.id)}
                  className="p-2.5 rounded-xl bg-white border border-amber-200 hover:border-brand-orange hover:bg-orange-50 text-left transition-all shadow-sm"
                >
                  <p className="text-xs font-bold text-slate-900">Table {tbl.table_number}</p>
                  <p className="text-[10px] text-slate-500">
                    {tbl.floor_area} • {tbl.seating_capacity}p
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}

        <p className="text-[11px] text-slate-400">
          Table sessions are validated securely against server QR tokens.
        </p>
      </div>
    </div>
  );
};

