import React from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
} from 'recharts';
import { formatCurrency } from '../../utils/currency';

interface HourlyPoint {
  time: string;
  orders: number;
  sales: number;
}

interface OwnerRevenueChartProps {
  data: HourlyPoint[];
}

export const OwnerRevenueChart: React.FC<OwnerRevenueChartProps> = ({ data }) => {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data}>
        <defs>
          <linearGradient id="salesGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#7047EB" stopOpacity={0.4} />
            <stop offset="95%" stopColor="#7047EB" stopOpacity={0.0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#F1F5F9" />
        <XAxis dataKey="time" stroke="#94A3B8" fontSize={11} tickLine={false} />
        <YAxis stroke="#94A3B8" fontSize={11} tickLine={false} />
        <Tooltip
          formatter={(value: unknown) => [formatCurrency(Number(value)), 'Sales']}
          contentStyle={{
            backgroundColor: '#0B1220',
            borderRadius: '12px',
            border: 'none',
            color: '#fff',
            fontSize: '12px',
          }}
        />
        <Area
          type="monotone"
          dataKey="sales"
          stroke="#7047EB"
          strokeWidth={3}
          fillOpacity={1}
          fill="url(#salesGrad)"
        />
      </AreaChart>
    </ResponsiveContainer>
  );
};

export default OwnerRevenueChart;
