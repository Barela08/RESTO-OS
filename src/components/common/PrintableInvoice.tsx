import React, { useState } from 'react';
import { Invoice, Order, Restaurant } from '../../types';
import type { OnlineOrder } from '../../types/website';
import { formatCurrency } from '../../utils/currency';
import { formatDateTime } from '../../utils/date';
import {
  formatOrderTargetLabel,
  isOnlineWebsiteOrderPayload,
} from '../../utils/orderSource';
import { Button } from '../ui/Button';
import { Printer, Download } from 'lucide-react';
import { PDFInvoiceService } from '../../services/pdfService';
import { ThermalReceiptMachine } from './ThermalReceiptMachine';
import { RestoLogo } from './RestoLogo';

interface PrintableInvoiceProps {
  invoice: Invoice;
  restaurant: Restaurant;
  order?: Order;
  onlineOrder?: OnlineOrder;
  onClose?: () => void;
  animate?: boolean;
}

export const PrintableInvoice: React.FC<PrintableInvoiceProps> = ({
  invoice,
  restaurant,
  order,
  onlineOrder,
  animate = true,
}) => {
  const [isExporting, setIsExporting] = useState(false);

  const handlePrint = () => {
    PDFInvoiceService.printInvoice(invoice, restaurant, order, onlineOrder);
  };

  const handleDownloadPDF = async () => {
    if (isExporting) return;
    setIsExporting(true);
    try {
      await PDFInvoiceService.generateInvoicePDF(invoice, restaurant, order, onlineOrder);
    } finally {
      setIsExporting(false);
    }
  };

  const isOnline =
    Boolean(onlineOrder) ||
    isOnlineWebsiteOrderPayload({
      order_id: order?.id || invoice.order_id,
      table_id: invoice.table_id,
      table_number: order?.table?.table_number || (order as any)?.table_number,
      order_source: order?.order_source,
      fulfillment_type: order?.fulfillment_type,
    });

  const tableDisplay = isOnline
    ? onlineOrder
      ? `${onlineOrder.fulfillmentType === 'PICKUP' ? 'Self Pickup' : 'Online Delivery'} (${onlineOrder.orderCode})`
      : formatOrderTargetLabel({
          order_id: order?.id || invoice.order_id,
          table_id: invoice.table_id,
          table_number: order?.table?.table_number || (order as any)?.table_number || order?.order_number,
          order_source: order?.order_source || 'ONLINE_WEBSITE',
          fulfillment_type: order?.fulfillment_type,
        })
    : order?.table?.table_number ||
      (invoice.table_id ? `#${invoice.table_id.substring(0, 6)}` : 'Counter');

  const deliveryFee = onlineOrder?.deliveryFee
    ? onlineOrder.deliveryFee
    : isOnline
    ? Math.max(
        0,
        Math.round(
          (invoice.total_amount -
            (invoice.subtotal_amount +
              invoice.cgst_amount +
              invoice.sgst_amount -
              (invoice.discount_amount || 0))) *
            100
        ) / 100
      )
    : 0;

  const displayAddress = onlineOrder
    ? onlineOrder.fulfillmentType === 'PICKUP'
      ? 'Self Pickup at Restaurant Counter'
      : [onlineOrder.deliveryAddress, onlineOrder.landmark, onlineOrder.city, onlineOrder.pincode]
          .filter(Boolean)
          .join(', ')
    : '';

  const lineItems =
    order && order.items && order.items.length > 0
      ? order.items
      : onlineOrder && onlineOrder.items && onlineOrder.items.length > 0
      ? onlineOrder.items.map((it, idx) => ({
          id: `web-ln-${idx}`,
          item_name: it.name,
          quantity: it.quantity,
          unit_price: it.unitPrice,
          total_price: it.totalPrice,
        }))
      : null;

  return (
    <ThermalReceiptMachine
      receiptKey={`${invoice.id}-${invoice.invoice_number}`}
      isPaid={true}
      stampLabel="PAID"
      printerTitle="RESTO POS-80 THERMAL"
      printerSubtitle={`Invoice ${invoice.invoice_number}`}
      animate={animate}
      actions={
        <>
          <Button
            size="sm"
            variant="outline"
            leftIcon={<Printer className="w-4 h-4" />}
            onClick={handlePrint}
            className="flex-1 sm:flex-none"
          >
            Print Receipt
          </Button>
          <Button
            size="sm"
            variant="primary"
            isLoading={isExporting}
            leftIcon={<Download className="w-4 h-4" />}
            onClick={handleDownloadPDF}
            className="flex-1 sm:flex-none"
          >
            Download PDF
          </Button>
        </>
      }
    >
      {/* Restaurant Thermal Header */}
      <div className="border-b border-dashed border-slate-300 pb-3.5 text-center pr-14 sm:pr-0">
        <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight leading-tight">
          {restaurant.name}
        </h2>
        {restaurant.tagline && (
          <p className="text-[11px] text-slate-500 mt-0.5">{restaurant.tagline}</p>
        )}
        <p className="text-[11px] text-slate-600 mt-1">
          {restaurant.address}
          {restaurant.city ? `, ${restaurant.city}` : ''}
        </p>
        <p className="text-[11px] text-slate-600">
          Ph: {restaurant.phone} {restaurant.email ? `• ${restaurant.email}` : ''}
        </p>
        <div className="flex flex-wrap justify-center gap-x-2.5 gap-y-0.5 text-[10px] text-slate-500 mt-1 font-mono">
          <span>GSTIN: {restaurant.gstin || '29ABCDE1234F1Z5'}</span>
          <span>•</span>
          <span>FSSAI: {restaurant.fssai_license || '11223344556677'}</span>
        </div>
      </div>

      {/* Invoice & Payment Metadata */}
      <div className="my-3 py-2.5 border-b border-dashed border-slate-300 grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-2 gap-1.5 text-[11px]">
        <div className="space-y-0.5">
          <p>
            <span className="text-slate-500">Invoice:</span>{' '}
            <strong className="font-mono text-slate-900">{invoice.invoice_number}</strong>
          </p>
          <p>
            <span className="text-slate-500">Date:</span>{' '}
            <span className="text-slate-800">{formatDateTime(invoice.issued_at)}</span>
          </p>
          <p>
            <span className="text-slate-500">{isOnline ? 'Order:' : 'Table:'}</span>{' '}
            <strong className="text-slate-900">{tableDisplay}</strong>
          </p>
        </div>
        <div className="sm:text-right space-y-0.5">
          <p>
            <span className="text-slate-500">Mode:</span>{' '}
            <span className="font-bold text-emerald-700">{invoice.payment_method}</span>
          </p>
          {invoice.transaction_ref && (
            <p className="truncate">
              <span className="text-slate-500">Ref:</span>{' '}
              <span className="font-mono font-semibold text-slate-800">{invoice.transaction_ref}</span>
            </p>
          )}
          {(invoice.customer_name || invoice.customer_phone) && (
            <p className="truncate">
              <span className="text-slate-500">Guest:</span>{' '}
              <span className="font-medium text-slate-800">
                {invoice.customer_name || 'Guest'}
                {invoice.customer_phone ? ` (${invoice.customer_phone})` : ''}
              </span>
            </p>
          )}
        </div>
        {displayAddress && (
          <div className="col-span-full pt-1 text-[10px] text-slate-600 border-t border-slate-200/70">
            <span className="font-semibold text-slate-700">Fulfillment: </span>
            {displayAddress}
          </div>
        )}
      </div>

      {/* Itemized Receipt Lines */}
      <div className="overflow-x-auto my-3">
        <table className="w-full text-[11px] sm:text-xs text-left">
          <thead>
            <tr className="border-b border-dashed border-slate-300 font-bold text-slate-700 uppercase text-[10px] tracking-wider">
              <th className="py-1.5 pr-2">Item</th>
              <th className="py-1.5 px-1 text-center">Qty</th>
              <th className="py-1.5 px-1 text-right">Rate</th>
              <th className="py-1.5 pl-1 text-right">Amt</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70">
            {lineItems ? (
              lineItems.map((item) => (
                <tr key={item.id}>
                  <td className="py-1.5 pr-2 font-medium text-slate-900">{item.item_name}</td>
                  <td className="py-1.5 px-1 text-center tabular-nums">{item.quantity}</td>
                  <td className="py-1.5 px-1 text-right tabular-nums text-slate-600">
                    {formatCurrency(item.unit_price)}
                  </td>
                  <td className="py-1.5 pl-1 text-right font-semibold tabular-nums text-slate-900">
                    {formatCurrency(item.total_price)}
                  </td>
                </tr>
              ))
            ) : (
              <tr>
                <td className="py-1.5 pr-2 font-medium text-slate-900">
                  Dining Food &amp; Beverage Service
                </td>
                <td className="py-1.5 px-1 text-center tabular-nums">1</td>
                <td className="py-1.5 px-1 text-right tabular-nums text-slate-600">
                  {formatCurrency(invoice.subtotal_amount)}
                </td>
                <td className="py-1.5 pl-1 text-right font-semibold tabular-nums text-slate-900">
                  {formatCurrency(invoice.subtotal_amount)}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Totals Breakdown */}
      <div className="border-t border-dashed border-slate-300 pt-2.5 space-y-1 text-xs">
        <div className="flex justify-between text-slate-600">
          <span>Taxable Subtotal</span>
          <span className="tabular-nums">{formatCurrency(invoice.subtotal_amount)}</span>
        </div>
        <div className="flex justify-between text-slate-600">
          <span>CGST ({invoice.cgst_rate}%)</span>
          <span className="tabular-nums">{formatCurrency(invoice.cgst_amount)}</span>
        </div>
        <div className="flex justify-between text-slate-600">
          <span>SGST ({invoice.sgst_rate}%)</span>
          <span className="tabular-nums">{formatCurrency(invoice.sgst_amount)}</span>
        </div>
        {deliveryFee > 0 && (
          <div className="flex justify-between text-slate-600">
            <span>Delivery Fee</span>
            <span className="tabular-nums">{formatCurrency(deliveryFee)}</span>
          </div>
        )}
        {invoice.discount_amount > 0 && (
          <div className="flex justify-between text-emerald-700 font-semibold">
            <span>Discount</span>
            <span className="tabular-nums">-{formatCurrency(invoice.discount_amount)}</span>
          </div>
        )}
        <div className="flex justify-between text-sm sm:text-base font-extrabold text-slate-950 border-t-2 border-slate-900 pt-2 mt-1">
          <span>TOTAL PAID</span>
          <span className="tabular-nums text-brand-purple">
            {formatCurrency(invoice.total_amount)}
          </span>
        </div>
      </div>

      {/* Thermal Receipt Footer */}
      <div className="mt-4 pt-3 border-t border-dashed border-slate-300 text-center text-[10px] text-slate-500">
        <p className="font-bold text-slate-700 uppercase tracking-wider">
          *** {isOnline ? 'Thank You For Ordering Online' : 'Thank You For Dining With Us'} ***
        </p>
        <p className="mt-0.5">
          Visit again! For feedback &amp; table bookings, call {restaurant.phone}.
        </p>
        <p className="mt-1.5 font-mono text-slate-400 inline-flex items-center justify-center gap-1.5">
          <RestoLogo size="xs" className="w-4 h-4 rounded" />
          <span>Powered by RESTO OS • A product of HackifyPro</span>
        </p>
      </div>
    </ThermalReceiptMachine>
  );
};
