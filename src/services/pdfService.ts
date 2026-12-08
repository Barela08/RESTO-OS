// ====================================================================
// RESTO OS - Official GST Tax Invoice PDF & 1-Click Print Service
// ====================================================================

import { Invoice, Order, Restaurant } from '../types';
import type { OnlineOrder } from '../types/website';
import { formatCurrency } from '../utils/currency';
import { formatDateTime } from '../utils/date';
import {
  formatOrderTargetLabel,
  isOnlineWebsiteOrderPayload,
} from '../utils/orderSource';

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class PDFInvoiceService {
  private static activeDownloadPromise: Promise<boolean> | null = null;
  private static lastDownloadKey = '';
  private static lastDownloadAt = 0;
  private static lastPrintAt = 0;

  private static resolveInvoiceMetadata(
    invoice: Invoice,
    order?: Order,
    onlineOrder?: OnlineOrder
  ) {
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
            table_number:
              order?.table?.table_number ||
              (order as any)?.table_number ||
              order?.order_number,
            order_source: order?.order_source || 'ONLINE_WEBSITE',
            fulfillment_type: order?.fulfillment_type,
          })
      : order?.table?.table_number ||
        (invoice.table_id ? `Table #${invoice.table_id.substring(0, 5)}` : 'Counter');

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

    const lineItems =
      order && order.items && order.items.length > 0
        ? order.items.map((it) => ({
            item_name: it.item_name,
            quantity: it.quantity,
            unit_price: it.unit_price,
            total_price: it.total_price,
          }))
        : onlineOrder && onlineOrder.items && onlineOrder.items.length > 0
        ? onlineOrder.items.map((it) => ({
            item_name: it.name,
            quantity: it.quantity,
            unit_price: it.unitPrice,
            total_price: it.totalPrice,
          }))
        : null;

    const displayAddress = onlineOrder
      ? onlineOrder.fulfillmentType === 'PICKUP'
        ? 'Self Pickup at Restaurant Counter'
        : [onlineOrder.deliveryAddress, onlineOrder.landmark, onlineOrder.city, onlineOrder.pincode]
            .filter(Boolean)
            .join(', ')
      : '';

    return {
      isOnline,
      tableOrChannelLabel,
      deliveryFee,
      lineItems,
      displayAddress,
    };
  }

  /**
   * Generates and saves a single PDF file for the invoice.
   * Deduplicates rapid double-clicks so downloading triggers strictly ONE file.
   */
  public static async generateInvoicePDF(
    invoice: Invoice,
    restaurant: Restaurant,
    order?: Order,
    onlineOrder?: OnlineOrder
  ): Promise<boolean> {
    const downloadKey = `${invoice.id || invoice.invoice_number}`;
    const now = Date.now();
    if (
      this.activeDownloadPromise ||
      (this.lastDownloadKey === downloadKey && now - this.lastDownloadAt < 1200)
    ) {
      return false;
    }

    const run = async (): Promise<boolean> => {
      const { default: jsPDF } = await import('jspdf');
      const doc = new jsPDF({
        orientation: 'portrait',
        unit: 'mm',
        format: 'a4',
      });

      const primaryColor = '#111827';
      const { isOnline, tableOrChannelLabel, deliveryFee, lineItems } =
        this.resolveInvoiceMetadata(invoice, order, onlineOrder);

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
      doc.text(
        `GSTIN: ${restaurant.gstin || '29ABCDE1234F1Z5'} | FSSAI: ${restaurant.fssai_license || '11223344556677'}`,
        14,
        29
      );

      // Invoice Meta Header
      doc.setTextColor(primaryColor);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(14);
      doc.text('TAX INVOICE', 14, 48);

      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      doc.text('Invoice No:', 14, 56);
      doc.setFont('helvetica', 'normal');
      doc.text(invoice.invoice_number, 36, 56);

      doc.setFont('helvetica', 'bold');
      doc.text('Date & Time:', 14, 62);
      doc.setFont('helvetica', 'normal');
      doc.text(formatDateTime(invoice.issued_at), 36, 62);

      doc.setFont('helvetica', 'bold');
      doc.text('Payment:', 14, 68);
      doc.setFont('helvetica', 'normal');
      doc.text(`${invoice.payment_method} (${invoice.transaction_ref || 'CONFIRMED'})`, 36, 68);

      // Table / Order Channel & Customer Box (Right column)
      doc.setFont('helvetica', 'bold');
      doc.text(isOnline ? 'Channel:' : 'Table:', 135, 56);
      doc.setFont('helvetica', 'normal');
      doc.text(tableOrChannelLabel, 155, 56);

      if (invoice.customer_phone || invoice.customer_name) {
        doc.setFont('helvetica', 'bold');
        doc.text('Customer:', 135, 62);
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

      if (lineItems) {
        lineItems.forEach((item) => {
          if (y > 245) {
            doc.addPage();
            y = 20;
          }
          doc.text(item.item_name, 18, y);
          doc.text(String(item.quantity), 122, y);
          doc.text(formatCurrency(item.unit_price), 145, y);
          doc.text(formatCurrency(item.total_price), 175, y);
          y += 7;
        });
      } else {
        doc.text('Restaurant Food & Beverage Service (Consolidated Session)', 18, y);
        doc.text('1', 122, y);
        doc.text(formatCurrency(invoice.subtotal_amount), 145, y);
        doc.text(formatCurrency(invoice.subtotal_amount), 175, y);
        y += 8;
      }

      if (y > 235) {
        doc.addPage();
        y = 20;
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
      doc.text(
        'Thank you for ordering with us! System-generated tax invoice powered by RESTO OS — a product of HackifyPro.',
        14,
        275
      );
      doc.text('For queries or reservations, contact: ' + restaurant.phone, 14, 280);

      const safeFile = invoice.invoice_number.replace(/[^a-zA-Z0-9._-]/g, '-');
      doc.save(`${safeFile}.pdf`);
      this.lastDownloadKey = downloadKey;
      this.lastDownloadAt = Date.now();
      return true;
    };

    this.activeDownloadPromise = run().finally(() => {
      this.activeDownloadPromise = null;
    });

    return this.activeDownloadPromise;
  }

  /**
   * 1-Click Thermal/A4 Bill Print using a hidden iframe (never uses window.open()).
   * Isolates the receipt so underlying dashboard/modal chrome never prints.
   */
  public static printInvoice(
    invoice: Invoice,
    restaurant: Restaurant,
    order?: Order,
    onlineOrder?: OnlineOrder
  ): boolean {
    if (typeof document === 'undefined') return false;
    const now = Date.now();
    if (now - this.lastPrintAt < 800) {
      return false;
    }
    this.lastPrintAt = now;

    const { isOnline, tableOrChannelLabel, deliveryFee, lineItems, displayAddress } =
      this.resolveInvoiceMetadata(invoice, order, onlineOrder);

    const itemsRowsHtml = lineItems
      ? lineItems
          .map(
            (item) => `
        <tr>
          <td class="item-name">${escapeHtml(item.item_name)}</td>
          <td class="num center">${escapeHtml(String(item.quantity))}</td>
          <td class="num right">${escapeHtml(formatCurrency(item.unit_price))}</td>
          <td class="num right bold">${escapeHtml(formatCurrency(item.total_price))}</td>
        </tr>`
          )
          .join('')
      : `
        <tr>
          <td class="item-name">Dining Food &amp; Beverage Service</td>
          <td class="num center">1</td>
          <td class="num right">${escapeHtml(formatCurrency(invoice.subtotal_amount))}</td>
          <td class="num right bold">${escapeHtml(formatCurrency(invoice.subtotal_amount))}</td>
        </tr>`;

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      window.print();
      return true;
    }

    doc.open();
    doc.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Tax Invoice ${escapeHtml(invoice.invoice_number)} – ${escapeHtml(restaurant.name)}</title>
    <style>
      @page { margin: 8mm; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 12px;
        font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
        color: #0f172a;
        background: #fff;
        display: flex;
        justify-content: center;
      }
      .receipt {
        width: 340px;
        max-width: 100%;
        border: 1px solid #cbd5e1;
        padding: 16px 14px;
        background: #fff;
      }
      .hdr { text-align: center; border-bottom: 1px dashed #94a3b8; padding-bottom: 10px; }
      .hdr h1 { margin: 0; font-size: 17px; font-weight: 800; letter-spacing: -0.02em; }
      .hdr p { margin: 2px 0; font-size: 11px; color: #475569; }
      .hdr .reg { font-family: ui-monospace, monospace; font-size: 10px; color: #64748b; margin-top: 4px; }
      .paid-pill {
        display: inline-block;
        margin-top: 6px;
        padding: 2px 8px;
        border: 1.5px solid #059669;
        color: #047857;
        font-size: 10px;
        font-weight: 800;
        border-radius: 4px;
        letter-spacing: 0.08em;
      }
      .meta {
        margin: 10px 0;
        padding: 8px 0;
        border-bottom: 1px dashed #94a3b8;
        font-size: 11px;
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 4px 8px;
      }
      .meta .r { text-align: right; }
      .meta .full { grid-column: 1 / -1; border-top: 1px solid #e2e8f0; padding-top: 4px; margin-top: 2px; font-size: 10px; color: #475569; }
      .mono { font-family: ui-monospace, monospace; }
      table { width: 100%; border-collapse: collapse; font-size: 11px; margin: 8px 0; }
      th {
        text-align: left;
        font-size: 10px;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: #475569;
        border-bottom: 1px dashed #94a3b8;
        padding: 5px 2px;
      }
      td { padding: 5px 2px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
      .center { text-align: center; }
      .right { text-align: right; }
      .bold { font-weight: 700; }
      .totals { border-top: 1px dashed #94a3b8; padding-top: 8px; font-size: 11px; }
      .totals .row { display: flex; justify-content: space-between; margin: 3px 0; color: #334155; }
      .totals .grand {
        display: flex;
        justify-content: space-between;
        margin-top: 6px;
        padding-top: 6px;
        border-top: 2px solid #0f172a;
        font-size: 14px;
        font-weight: 800;
        color: #020617;
      }
      .foot {
        margin-top: 12px;
        padding-top: 8px;
        border-top: 1px dashed #94a3b8;
        text-align: center;
        font-size: 10px;
        color: #64748b;
      }
      .foot .thanks { font-weight: 700; color: #334155; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 3px; }
    </style>
  </head>
  <body>
    <div class="receipt">
      <div class="hdr">
        <h1>${escapeHtml(restaurant.name)}</h1>
        ${restaurant.tagline ? `<p>${escapeHtml(restaurant.tagline)}</p>` : ''}
        <p>${escapeHtml(restaurant.address)}${restaurant.city ? `, ${escapeHtml(restaurant.city)}` : ''}</p>
        <p>Ph: ${escapeHtml(restaurant.phone)}${restaurant.email ? ` • ${escapeHtml(restaurant.email)}` : ''}</p>
        <div class="reg">GSTIN: ${escapeHtml(restaurant.gstin || '29ABCDE1234F1Z5')} • FSSAI: ${escapeHtml(restaurant.fssai_license || '11223344556677')}</div>
        <div class="paid-pill">TAX INVOICE • PAID</div>
      </div>

      <div class="meta">
        <div>
          <div>Invoice: <strong class="mono">${escapeHtml(invoice.invoice_number)}</strong></div>
          <div>Date: ${escapeHtml(formatDateTime(invoice.issued_at))}</div>
          <div>${isOnline ? 'Order' : 'Table'}: <strong>${escapeHtml(tableOrChannelLabel)}</strong></div>
        </div>
        <div class="r">
          <div>Mode: <strong>${escapeHtml(invoice.payment_method)}</strong></div>
          ${invoice.transaction_ref ? `<div class="mono">Ref: ${escapeHtml(invoice.transaction_ref)}</div>` : ''}
          ${
            invoice.customer_name || invoice.customer_phone
              ? `<div>Guest: ${escapeHtml(invoice.customer_name || 'Guest')}${invoice.customer_phone ? ` (${escapeHtml(invoice.customer_phone)})` : ''}</div>`
              : ''
          }
        </div>
        ${displayAddress ? `<div class="full"><strong>Fulfillment:</strong> ${escapeHtml(displayAddress)}</div>` : ''}
      </div>

      <table>
        <thead>
          <tr>
            <th>Item</th>
            <th class="center">Qty</th>
            <th class="right">Rate</th>
            <th class="right">Amt</th>
          </tr>
        </thead>
        <tbody>
          ${itemsRowsHtml}
        </tbody>
      </table>

      <div class="totals">
        <div class="row"><span>Taxable Subtotal</span><span>${escapeHtml(formatCurrency(invoice.subtotal_amount))}</span></div>
        <div class="row"><span>CGST (${escapeHtml(String(invoice.cgst_rate))}%)</span><span>${escapeHtml(formatCurrency(invoice.cgst_amount))}</span></div>
        <div class="row"><span>SGST (${escapeHtml(String(invoice.sgst_rate))}%)</span><span>${escapeHtml(formatCurrency(invoice.sgst_amount))}</span></div>
        ${deliveryFee > 0 ? `<div class="row"><span>Delivery Fee</span><span>${escapeHtml(formatCurrency(deliveryFee))}</span></div>` : ''}
        ${invoice.discount_amount > 0 ? `<div class="row"><span>Discount</span><span>-${escapeHtml(formatCurrency(invoice.discount_amount))}</span></div>` : ''}
        <div class="grand"><span>TOTAL PAID</span><span>${escapeHtml(formatCurrency(invoice.total_amount))}</span></div>
      </div>

      <div class="foot">
        <div class="thanks">*** ${isOnline ? 'Thank You For Ordering Online' : 'Thank You For Dining With Us'} ***</div>
        <div>For feedback &amp; bookings, call ${escapeHtml(restaurant.phone)}</div>
        <div class="mono" style="margin-top:4px;">Powered by RESTO OS • HackifyPro</div>
      </div>
    </div>
  </body>
</html>`);
    doc.close();

    const triggerPrint = () => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        window.print();
      } finally {
        setTimeout(() => {
          if (iframe.parentNode) {
            iframe.parentNode.removeChild(iframe);
          }
        }, 1200);
      }
    };

    setTimeout(triggerPrint, 60);
    return true;
  }

  /**
   * 1-Click Print for a placed Online Order receipt from the public storefront drawer.
   */
  public static printOnlineOrderSummary(params: {
    onlineOrder: OnlineOrder;
    restaurantName: string;
    restaurantPhone?: string;
  }): boolean {
    if (typeof document === 'undefined') return false;
    const now = Date.now();
    if (now - this.lastPrintAt < 800) return false;
    this.lastPrintAt = now;

    const { onlineOrder, restaurantName, restaurantPhone } = params;
    const itemsRowsHtml = onlineOrder.items
      .map(
        (it) => `
      <tr>
        <td>${escapeHtml(it.name)}</td>
        <td style="text-align:center;">${escapeHtml(String(it.quantity))}</td>
        <td style="text-align:right;font-weight:700;">${escapeHtml(formatCurrency(it.totalPrice))}</td>
      </tr>`
      )
      .join('');

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      window.print();
      return true;
    }

    doc.open();
    doc.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Order ${escapeHtml(onlineOrder.orderCode)} – ${escapeHtml(restaurantName)}</title>
    <style>
      @page { margin: 8mm; }
      body { margin: 0; padding: 12px; font-family: ui-sans-serif, system-ui, sans-serif; color: #0f172a; display: flex; justify-content: center; }
      .card { width: 340px; border: 1px solid #cbd5e1; padding: 16px; }
      h1 { margin: 0; font-size: 17px; text-align: center; }
      p { margin: 3px 0; font-size: 11px; color: #475569; }
      .code { text-align: center; font-family: ui-monospace, monospace; font-size: 15px; font-weight: 800; margin: 8px 0; padding: 6px; background: #f1f5f9; border-radius: 6px; }
      table { width: 100%; border-collapse: collapse; font-size: 11px; margin: 10px 0; }
      th, td { padding: 5px 2px; border-bottom: 1px solid #e2e8f0; text-align: left; }
      .tot { display: flex; justify-content: space-between; font-size: 14px; font-weight: 800; padding-top: 8px; border-top: 2px solid #0f172a; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${escapeHtml(restaurantName)}</h1>
      <p style="text-align:center;">Online ${onlineOrder.fulfillmentType === 'PICKUP' ? 'Self Pickup' : 'Home Delivery'} Receipt</p>
      <div class="code">${escapeHtml(onlineOrder.orderCode)}</div>
      <p><strong>Customer:</strong> ${escapeHtml(onlineOrder.customerName)} (${escapeHtml(onlineOrder.mobileNumber)})</p>
      <p><strong>Time:</strong> ${escapeHtml(formatDateTime(onlineOrder.createdAt))}</p>
      <table>
        <thead><tr><th>Item</th><th style="text-align:center;">Qty</th><th style="text-align:right;">Amt</th></tr></thead>
        <tbody>${itemsRowsHtml}</tbody>
      </table>
      <div class="tot"><span>TOTAL</span><span>${escapeHtml(formatCurrency(onlineOrder.totalAmount))}</span></div>
      ${restaurantPhone ? `<p style="text-align:center;margin-top:10px;">Support: ${escapeHtml(restaurantPhone)}</p>` : ''}
    </div>
  </body>
</html>`);
    doc.close();

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        window.print();
      } finally {
        setTimeout(() => {
          if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
        }, 1200);
      }
    }, 60);

    return true;
  }
}
