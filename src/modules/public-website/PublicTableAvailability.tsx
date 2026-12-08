import React, { useMemo, useState } from 'react';
import { Armchair, ArrowRight, CheckCircle2, Clock, Sparkles, Users } from 'lucide-react';
import { RestaurantTable } from '../../types';
import { summarizeFloorTables } from '../../services/websiteLogic';

interface PublicTableAvailabilityProps {
  tables: RestaurantTable[];
  selectedTableNumber?: string;
  onSelectTable: (table: RestaurantTable) => void;
  primaryColor: string;
  surfaceColor: string;
  textColor: string;
  mutedTextColor: string;
  borderColor: string;
  buttonRadiusClass: string;
  headingFont: string;
  isDark: boolean;
}

export const PublicTableAvailability: React.FC<PublicTableAvailabilityProps> = ({
  tables,
  selectedTableNumber,
  onSelectTable,
  primaryColor,
  surfaceColor,
  textColor,
  mutedTextColor,
  borderColor,
  buttonRadiusClass,
  headingFont,
  isDark,
}) => {
  const [filterMode, setFilterMode] = useState<'ALL' | 'AVAILABLE' | string>('ALL');

  const activeTables = useMemo(
    () =>
      tables
        .filter((t) => t.is_active !== false && t.status !== 'OUT_OF_SERVICE' && t.status !== 'DISABLED')
        .sort((a, b) => a.table_number.localeCompare(b.table_number, undefined, { numeric: true })),
    [tables]
  );

  const summary = useMemo(() => summarizeFloorTables(activeTables), [activeTables]);

  const areas = useMemo(() => {
    const set = new Set<string>();
    activeTables.forEach((t) => {
      if (t.floor_area && t.floor_area.trim()) {
        set.add(t.floor_area.trim());
      }
    });
    return Array.from(set);
  }, [activeTables]);

  const filteredTables = useMemo(() => {
    if (filterMode === 'ALL') return activeTables;
    if (filterMode === 'AVAILABLE') return activeTables.filter((t) => t.status === 'AVAILABLE');
    return activeTables.filter((t) => (t.floor_area || '').trim() === filterMode);
  }, [activeTables, filterMode]);

  if (activeTables.length === 0) return null;

  const getStatusMeta = (status: RestaurantTable['status']) => {
    switch (status) {
      case 'AVAILABLE':
        return {
          label: 'Available Now',
          dotColor: '#16A34A',
          badgeBg: isDark ? 'rgba(22, 163, 74, 0.16)' : '#DCFCE7',
          badgeText: isDark ? '#4ADE80' : '#166534',
        };
      case 'RESERVED':
        return {
          label: 'Reserved',
          dotColor: '#9333EA',
          badgeBg: isDark ? 'rgba(147, 51, 234, 0.18)' : '#F3E8FF',
          badgeText: isDark ? '#D8B4FE' : '#6B21A8',
        };
      case 'CLEANING':
        return {
          label: 'Being Reset',
          dotColor: '#64748B',
          badgeBg: isDark ? 'rgba(100, 116, 139, 0.2)' : '#F1F5F9',
          badgeText: isDark ? '#CBD5E1' : '#334155',
        };
      case 'PAYMENT_PENDING':
        return {
          label: 'Wrapping Up',
          dotColor: '#0284C7',
          badgeBg: isDark ? 'rgba(2, 132, 199, 0.18)' : '#E0F2FE',
          badgeText: isDark ? '#7DD3FC' : '#075985',
        };
      case 'OCCUPIED':
      default:
        return {
          label: 'Occupied',
          dotColor: '#D97706',
          badgeBg: isDark ? 'rgba(217, 119, 6, 0.18)' : '#FEF3C7',
          badgeText: isDark ? '#FCD34D' : '#92400E',
        };
    }
  };

  return (
    <section
      id="tables"
      className="py-16 lg:py-20"
      style={{ borderBottom: `1px solid ${borderColor}` }}
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-10">
          <div className="max-w-2xl">
            <p
              className="text-xs font-semibold tracking-widest uppercase mb-2 flex items-center gap-2"
              style={{ color: primaryColor }}
            >
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <span>Live Floor Status</span>
            </p>
            <h2
              className="text-3xl sm:text-4xl font-semibold tracking-tight"
              style={{ color: textColor, fontFamily: headingFont }}
            >
              Live Table Availability
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed" style={{ color: mutedTextColor }}>
              Check which dining tables are open right now before walking in or booking. Tap any{' '}
              <strong style={{ color: textColor }}>Available</strong> table below to pre-select it for your reservation.
            </p>
          </div>

          {/* Live Summary Numbers */}
          <div className="grid grid-cols-3 gap-3 sm:gap-4 shrink-0">
            <div
              className="px-4 py-3 rounded-lg"
              style={{ backgroundColor: surfaceColor, border: `1px solid ${borderColor}` }}
            >
              <span className="block text-[11px] font-medium" style={{ color: mutedTextColor }}>
                Free Tables
              </span>
              <span className="text-2xl font-bold tabular-nums text-emerald-600">
                {summary.availableTables}
                <span className="text-xs font-normal ml-1" style={{ color: mutedTextColor }}>
                  / {summary.totalTables}
                </span>
              </span>
            </div>

            <div
              className="px-4 py-3 rounded-lg"
              style={{ backgroundColor: surfaceColor, border: `1px solid ${borderColor}` }}
            >
              <span className="block text-[11px] font-medium" style={{ color: mutedTextColor }}>
                Open Seats
              </span>
              <span className="text-2xl font-bold tabular-nums" style={{ color: primaryColor }}>
                {summary.availableSeats}
              </span>
            </div>

            <div
              className="px-4 py-3 rounded-lg"
              style={{ backgroundColor: surfaceColor, border: `1px solid ${borderColor}` }}
            >
              <span className="block text-[11px] font-medium" style={{ color: mutedTextColor }}>
                In Dining
              </span>
              <span className="text-2xl font-bold tabular-nums" style={{ color: textColor }}>
                {summary.occupiedTables + summary.reservedTables}
              </span>
            </div>
          </div>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-wrap items-center gap-2 mb-7">
          {[
            { id: 'ALL', label: `All Tables (${summary.totalTables})` },
            { id: 'AVAILABLE', label: `Available Only (${summary.availableTables})` },
            ...areas.map((area) => ({ id: area, label: area })),
          ].map((tab) => {
            const active = filterMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className={`px-3.5 py-1.5 text-xs font-semibold transition-colors ${buttonRadiusClass}`}
                style={{
                  backgroundColor: active ? primaryColor : surfaceColor,
                  color: active ? '#FFFFFF' : mutedTextColor,
                  border: `1px solid ${active ? primaryColor : borderColor}`,
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Table Grid */}
        {filteredTables.length === 0 ? (
          <div
            className="p-8 rounded-xl text-center text-sm"
            style={{ backgroundColor: surfaceColor, border: `1px dashed ${borderColor}`, color: mutedTextColor }}
          >
            All tables in this view are currently occupied. You can still submit a table reservation request below!
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
            {filteredTables.map((table) => {
              const isAvailable = table.status === 'AVAILABLE';
              const isSelected = selectedTableNumber === table.table_number;
              const meta = getStatusMeta(table.status);

              return (
                <button
                  key={table.id}
                  type="button"
                  disabled={!isAvailable}
                  onClick={() => isAvailable && onSelectTable(table)}
                  className={`p-4 rounded-xl text-left transition-all flex flex-col justify-between gap-3 ${
                    isAvailable
                      ? 'hover:-translate-y-0.5 cursor-pointer focus:outline-none focus-visible:ring-2'
                      : 'opacity-80 cursor-default'
                  }`}
                  style={{
                    backgroundColor: surfaceColor,
                    border: isSelected
                      ? `2px solid ${primaryColor}`
                      : isAvailable
                      ? `1px solid ${isDark ? 'rgba(74, 222, 128, 0.35)' : '#86EFAC'}`
                      : `1px solid ${borderColor}`,
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: mutedTextColor }}>
                        {table.floor_area || 'Main Floor'}
                      </span>
                      <h3
                        className="text-lg font-bold leading-tight mt-0.5 flex items-center gap-1.5"
                        style={{ color: textColor, fontFamily: headingFont }}
                      >
                        <Armchair className="w-4 h-4 shrink-0" style={{ color: isAvailable ? '#16A34A' : mutedTextColor }} />
                        <span>Table {table.table_number}</span>
                      </h3>
                    </div>

                    {isSelected && (
                      <CheckCircle2 className="w-4 h-4 shrink-0" style={{ color: primaryColor }} />
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs" style={{ color: mutedTextColor }}>
                      <span className="inline-flex items-center gap-1 font-medium">
                        <Users className="w-3.5 h-3.5" />
                        <span>{table.seating_capacity} Seats</span>
                      </span>
                      <span
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-bold"
                        style={{ backgroundColor: meta.badgeBg, color: meta.badgeText }}
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: meta.dotColor }}
                        />
                        {meta.label}
                      </span>
                    </div>

                    {isAvailable ? (
                      <div
                        className="pt-2 border-t flex items-center justify-between text-[11px] font-semibold"
                        style={{ borderColor, color: primaryColor }}
                      >
                        <span>{isSelected ? 'Selected for Booking' : 'Select This Table'}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </div>
                    ) : (
                      <div
                        className="pt-2 border-t flex items-center gap-1.5 text-[11px]"
                        style={{ borderColor, color: mutedTextColor }}
                      >
                        {table.status === 'CLEANING' ? (
                          <Sparkles className="w-3 h-3" />
                        ) : (
                          <Clock className="w-3 h-3" />
                        )}
                        <span>{table.status === 'RESERVED' ? 'Held for guest' : 'Currently busy'}</span>
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
