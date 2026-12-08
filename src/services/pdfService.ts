// ====================================================================
// RESTO OS - Official GST Tax Invoice PDF Generator
// ====================================================================

import { Invoice, Order, Restaurant } from '../types';
import type { OnlineOrder } from '../types/website';
import { formatCurrency } from '../utils/currency';
import { formatDateTime } from '../utils/date';
import {
  formatOrderTargetLabel,
  isOnlineWebsiteOrderPayload,
} from '../utils/orderSource';

export class PDFInvoiceService {
  public static async generateInvoicePDF(
    invoice: Invoice,
    restaurant: Restaurant,
    order?: Order,
    onlineOrder?: OnlineOrder
  ): Promise<void> {
    const { default: jsPDF } = await import('jspdf');
    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
    });

    const primaryColor = '#111827';

    // Header Background
    doc.setFillColor(17, 24, 39); // #111827
    doc.rect(0, 0, 210, 36, 'F');

    // Restaurant Header
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(18);
    doc.text(restaurant.name.toUpperCase(), 14, 16);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.text(`${restaurant.address}, ${restaurant.city} - Phone: ${restaurant.phone}`, 14, 23);
    doc.text(`GSTIN: ${restaurant.gstin || '29ABCDE1234F1Z5'} | FSSAI: ${restaurant.fssai_license || '11223344556677'}`, 14, 29);

    const isOnline =
      Boolean(onlineOrder) ||
      isOnlineWebsiteOrderPayload({
        order_id: order?.id || invoice.order_id,
        table_id: invoice.table_id,
        table_number: order?.table?.table_number || (order as any)?.table_number,
        order_source: order?.order_source,
        fulfillment_type: order?.fulfillment_type,
      });

    const tableOrChannelLabel = isOnline
      ? onlineOrder
        ? `${onlineOrder.fulfillmentType === 'PICKUP' ? 'Self Pickup' : 'Online Delivery'} (${onlineOrder.orderCode})`
        : formatOrderTargetLabel({
            order_id: order?.id || invoice.order_id,
            table_id: invoice.table_id,
            table_number: order?.table?.table_number || (order as any)?.table_number || order?.order_number,
            order_source: order?.order_source || 'ONLINE_WEBSITE',
            fulfillment_type: order?.fulfillment_type,
          })
      : order?.table?.table_number || `Table #${invoice.table_id.substring(0, 5)}`;

    // Invoice Meta Header
    doc.setTextColor(primaryColor);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(14);
    doc.text('TAX INVOICE', 14, 48);

    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.text(`Invoice No:`, 14, 56);
    doc.setFont('helvetica', 'normal');
    doc.text(invoice.invoice_number, 36, 56);

    doc.setFont('helvetica', 'bold');
    doc.text(`Date & Time:`, 14, 62);
    doc.setFont('helvetica', 'normal');
    doc.text(formatDateTime(invoice.issued_at), 36, 62);

    doc.setFont('helvetica', 'bold');
    doc.text(`Payment:`, 14, 68);
    doc.setFont('helvetica', 'normal');
    doc.text(`${invoice.payment_method} (${invoice.transaction_ref || 'CONFIRMED'})`, 36, 68);

    // Table / Order Channel & Customer Box (Right column)
    doc.setFont('helvetica', 'bold');
    doc.text(isOnline ? `Channel:` : `Table:`, 135, 56);
    doc.setFont('helvetica', 'normal');
    doc.text(tableOrChannelLabel, 155, 56);

    if (invoice.customer_phone || invoice.customer_name) {
      doc.setFont('helvetica', 'bold');
      doc.text(`Customer:`, 135, 62);
      doc.setFont('helvetica', 'normal');
      doc.text(
        `${invoice.customer_name || 'Guest'}${invoice.customer_phone ? ` (${invoice.customer_phone})` : ''}`,
        155,
        62
      );
    }

    // Line Divider
    doc.setDrawColor(229, 231, 235);
    doc.line(14, 74, 196, 74);

    // Table Header
    doc.setFillColor(243, 244, 246);
    doc.rect(14, 78, 182, 8, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('ITEM DESCRIPTION', 18, 83);
    doc.text('QTY', 120, 83);
    doc.text('RATE', 145, 83);
    doc.text('AMOUNT', 175, 83);

    // Table Body
    let y = 92;
    doc.setFont('helvetica', 'normal');

    const lineItems =
      order && order.items && order.items.length > 0
        ? order.items
        : onlineOrder && onlineOrder.items && onlineOrder.items.length > 0
        ? onlineOrder.items.map((it) => ({
            item_name: it.name,
            quantity: it.quantity,
            unit_price: it.unitPrice,
            total_price: it.totalPrice,
          }))
        : null;

    if (lineItems) {
      lineItems.forEach((item) => {
        doc.text(item.item_name, 18, y);
        doc.text(String(item.quantity), 122, y);
        doc.text(formatCurrency(item.unit_price), 145, y);
        doc.text(formatCurrency(item.total_price), 175, y);
        y += 7;
      });
    } else {
      // Consolidated billing line
      doc.text('Restaurant Food & Beverage Service (Consolidated Session)', 18, y);
      doc.text('1', 122, y);
      doc.text(formatCurrency(invoice.subtotal_amount), 145, y);
      doc.text(formatCurrency(invoice.subtotal_amount), 175, y);
      y += 8;
    }

    // Divider
    doc.line(14, y + 2, 196, y + 2);
    y += 10;

    // Financial Breakdown
    const rightLabelX = 130;
    const rightValX = 175;

    doc.setFont('helvetica', 'normal');
    doc.text('Taxable Subtotal:', rightLabelX, y);
    doc.text(formatCurrency(invoice.subtotal_amount), rightValX, y);
    y += 6;

    doc.text(`CGST (${invoice.cgst_rate}%):`, rightLabelX, y);
    doc.text(formatCurrency(invoice.cgst_amount), rightValX, y);
    y += 6;

    doc.text(`SGST (${invoice.sgst_rate}%):`, rightLabelX, y);
    doc.text(formatCurrency(invoice.sgst_amount), rightValX, y);
    y += 6;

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
    if (deliveryFee > 0) {
      doc.text('Delivery Fee:', rightLabelX, y);
      doc.text(formatCurrency(deliveryFee), rightValX, y);
      y += 6;
    }

    if (invoice.discount_amount > 0) {
      doc.text('Discount:', rightLabelX, y);
      doc.text(`-${formatCurrency(invoice.discount_amount)}`, rightValX, y);
      y += 6;
    }

    // Total Highlight
    doc.setFillColor(243, 240, 255); // Purple tint
    doc.rect(rightLabelX - 5, y - 1, 71, 10, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(112, 71, 235); // #7047EB
    doc.text('TOTAL AMOUNT:', rightLabelX, y + 6);
    doc.text(formatCurrency(invoice.total_amount), rightValX, y + 6);

    // Footer
    doc.setTextColor(107, 114, 128);
    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.text('Thank you for ordering with us! System-generated tax invoice powered by RESTO OS — a product of HackifyPro.', 14, 275);
    doc.text('For queries or reservations, contact: ' + restaurant.phone, 14, 280);

    // Save PDF
    doc.save(`${invoice.invoice_number}.pdf`);
  }
}
