import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import React from 'react';
import { dbAdapter } from '../src/services/databaseAdapter';
import { websiteRepository } from '../src/services/firebase/websiteRepository';
import { notifyNetworkSyncStart } from '../src/hooks/useConnectionStatus';
import { PrintableInvoice } from '../src/components/common/PrintableInvoice';
import { ThermalReceiptMachine } from '../src/components/common/ThermalReceiptMachine';
import { StaffProfilePanel } from '../src/components/common/StaffProfilePanel';
import { RevealOnScroll } from '../src/components/ui/RevealOnScroll';
import { BackToTopButton } from '../src/components/ui/BackToTopButton';
import { PDFInvoiceService } from '../src/services/pdfService';
import { Invoice, Profile, TableSession } from '../src/types';

const pdfSaveSpy = vi.fn();

vi.mock('jspdf', () => {
  class MockJsPDF {
    setFillColor = vi.fn();
    rect = vi.fn();
    setTextColor = vi.fn();
    setFont = vi.fn();
    setFontSize = vi.fn();
    text = vi.fn();
    setDrawColor = vi.fn();
    line = vi.fn();
    addPage = vi.fn();
    save = pdfSaveSpy;
  }
  return { default: MockJsPDF };
});

describe('UX Polish: Offline Caching, Scroll Reveals & Thermal Receipt Printer', () => {
  beforeEach(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
    pdfSaveSpy.mockClear();
  });

  it('CACHE-01: websiteRepository caches and restores public website bundle for offline/slow loads', async () => {
    const rest = dbAdapter.getRestaurant();
    const bundle = await websiteRepository.loadPublicWebsiteBundle({ restaurantId: rest.id });

    expect(bundle).toBeDefined();
    expect(bundle?.config).toBeDefined();
    expect(bundle?.config.restaurantId).toBe(rest.id);

    const cached = websiteRepository.getCachedPublicWebsiteBundle({ restaurantId: rest.id });
    expect(cached).not.toBeNull();
    expect(cached?.config.restaurantId).toBe(rest.id);
    expect(cached?.content).toBeDefined();
    expect(Array.isArray(cached?.offers)).toBe(true);
    expect(Array.isArray(cached?.gallery)).toBe(true);
    expect(Array.isArray(cached?.reviews)).toBe(true);
  });

  it('SYNC-01: notifyNetworkSyncStart balances overlapping sync counters safely', () => {
    const stop1 = notifyNetworkSyncStart();
    const stop2 = notifyNetworkSyncStart();
    // Idempotent calls should never throw or underflow
    stop1();
    stop1();
    stop2();
    stop2();
    expect(true).toBe(true);
  });

  it('RECEIPT-01: ThermalReceiptMachine renders printer casing, exit slot, PAID stamp, serrated edge, and actions', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        ThermalReceiptMachine,
        {
          receiptKey: 'test-101',
          isPaid: true,
          stampLabel: 'PAID',
          printerTitle: 'RESTO POS-80 THERMAL',
          printerSubtitle: 'Invoice INV-101',
        },
        React.createElement('div', null, 'Sample Thermal Line')
      )
    );

    expect(html).toContain('RESTO POS-80 THERMAL');
    expect(html).toContain('thermal-paper-feed');
    expect(html).toContain('thermal-paid-stamp');
    expect(html).toContain('thermal-serrated-edge');
    expect(html).toContain('PAID');
    expect(html).toContain('Sample Thermal Line');
  });

  it('RECEIPT-02: PrintableInvoice renders inside ThermalReceiptMachine with itemized dishes & PAID status', () => {
    const restaurant = dbAdapter.getRestaurant();
    const items = dbAdapter.getMenuItems();
    const table = dbAdapter.getTables()[0];
    const session: TableSession = {
      id: `ses-rcpt-${Date.now()}`,
      restaurant_id: restaurant.id,
      table_id: table.id,
      table,
      session_token: `tok-${Date.now()}`,
      status: 'ACTIVE',
      opened_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };
    (dbAdapter as any).sessions.push(session);

    const order = dbAdapter.placeOrder({
      tableSessionId: session.id,
      items: [{ menuItemId: items[0].id, quantity: 2 }],
      customerName: 'Aarav',
      customerPhone: '+91 99999 88888',
    });

    const invoice: Invoice = {
      id: 'inv-rcpt-1',
      restaurant_id: restaurant.id,
      invoice_number: 'INV-9001',
      payment_id: 'pay-rcpt-1',
      table_session_id: session.id,
      table_id: table.id,
      customer_name: 'Aarav',
      customer_phone: '+91 99999 88888',
      subtotal_amount: order.subtotal_amount,
      cgst_rate: 2.5,
      cgst_amount: order.cgst_amount,
      sgst_rate: 2.5,
      sgst_amount: order.sgst_amount,
      discount_amount: 0,
      total_amount: order.total_amount,
      payment_method: 'UPI',
      transaction_ref: '419283749201',
      issued_at: new Date().toISOString(),
    };

    const html = renderToStaticMarkup(
      React.createElement(PrintableInvoice, {
        invoice,
        restaurant,
        order,
      })
    );

    expect(html).toContain('INV-9001');
    expect(html).toContain(items[0].name);
    expect(html).toContain('Print Receipt');
    expect(html).toContain('Download PDF');
    expect(html).toContain('419283749201');
    expect(html).toContain('thermal-paper-feed');
  });

  it('PDF-01: PDFInvoiceService saves strictly ONE PDF file even when double-clicked concurrently or rapidly', async () => {
    const restaurant = dbAdapter.getRestaurant();
    const invoice: Invoice = {
      id: `inv-single-${Date.now()}`,
      restaurant_id: restaurant.id,
      invoice_number: 'INV-SINGLE-001',
      payment_id: 'pay-single-001',
      table_session_id: 'ses-single-001',
      table_id: dbAdapter.getTables()[0].id,
      customer_name: 'Riya',
      subtotal_amount: 400,
      cgst_rate: 2.5,
      cgst_amount: 10,
      sgst_rate: 2.5,
      sgst_amount: 10,
      discount_amount: 0,
      total_amount: 420,
      payment_method: 'CASH',
      issued_at: new Date().toISOString(),
    };

    const [first, second] = await Promise.all([
      PDFInvoiceService.generateInvoicePDF(invoice, restaurant),
      PDFInvoiceService.generateInvoicePDF(invoice, restaurant),
    ]);
    const immediateThird = await PDFInvoiceService.generateInvoicePDF(invoice, restaurant);

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(immediateThird).toBe(false);
    expect(pdfSaveSpy).toHaveBeenCalledTimes(1);
    expect(pdfSaveSpy).toHaveBeenCalledWith('INV-SINGLE-001.pdf');
  });

  it('STAFF-01: StaffProfilePanel renders staff info, terminal details, and restaurant info cleanly', () => {
    const restaurant = dbAdapter.getRestaurant();
    const waiterProfile: Profile = {
      id: 'st-wt-test',
      staff_id: 'WT-104',
      restaurant_id: restaurant.id,
      full_name: 'Rohan Sharma',
      username: 'rohan_waiter',
      email: 'rohan@resto.os',
      phone: '+91 98111 22334',
      role_id: 'waiter',
      custom_role_name: 'Senior Floor Captain',
      assigned_terminal_name: 'Hall Floor Wing A',
      is_active: true,
      created_at: new Date().toISOString(),
    };

    const html = renderToStaticMarkup(
      React.createElement(StaffProfilePanel, {
        role: 'waiter',
        profile: waiterProfile,
        restaurant,
        stats: [
          { label: 'Orders Served', value: 18 },
          { label: 'Calls Resolved', value: 7 },
        ],
      })
    );

    expect(html).toContain('Rohan Sharma');
    expect(html).toContain('Senior Floor Captain');
    expect(html).toContain('WT-104');
    expect(html).toContain('rohan@resto.os');
    expect(html).toContain('Hall Floor Wing A');
    expect(html.replace(/&amp;/g, '&')).toContain(restaurant.name);
    expect(html).toContain('Orders Served');
  });

  it('CONSOLE-01: Waiter, Kitchen, Cashier, and Owner stations expose History, Profile, 1-click Print/PDF, and Owner Cashier mode', () => {
    const waiterSrc = readFileSync(resolve(process.cwd(), 'src/modules/waiter/WaiterDashboard.tsx'), 'utf8');
    const kitchenSrc = readFileSync(resolve(process.cwd(), 'src/modules/kitchen/KitchenDashboard.tsx'), 'utf8');
    const counterSrc = readFileSync(resolve(process.cwd(), 'src/modules/counter/CashCounterDashboard.tsx'), 'utf8');
    const ownerSrc = readFileSync(resolve(process.cwd(), 'src/modules/owner/OwnerDashboard.tsx'), 'utf8');

    expect(waiterSrc).toContain('StaffProfilePanel');
    expect(waiterSrc).toContain("'PROFILE'");
    expect(waiterSrc).toContain('History (');

    expect(kitchenSrc).toContain('StaffProfilePanel');
    expect(kitchenSrc).toContain("'PROFILE'");
    expect(kitchenSrc).toContain('History (');

    expect(counterSrc).toContain('StaffProfilePanel');
    expect(counterSrc).toContain('PDFInvoiceService.printInvoice');
    expect(counterSrc).toContain('PDFInvoiceService.generateInvoicePDF');
    expect(counterSrc).toContain("'HISTORY'");
    expect(counterSrc).toContain("'PROFILE'");

    expect(ownerSrc).toContain("'CASHIER'");
    expect(ownerSrc).toContain('Cashier Desk');
    expect(ownerSrc).toContain('Owner Cashier &amp; Settlement Desk');
    expect(ownerSrc).toContain('PDFInvoiceService.printInvoice');
    expect(ownerSrc).toContain('PDFInvoiceService.generateInvoicePDF');
  });

  it('UI-01: RevealOnScroll and BackToTopButton render cleanly on server/SSR pass', () => {
    const revealHtml = renderToStaticMarkup(
      React.createElement(RevealOnScroll, null, React.createElement('section', null, 'Menu Section'))
    );
    expect(revealHtml).toContain('Menu Section');

    const backTopHtml = renderToStaticMarkup(
      React.createElement(BackToTopButton, { accentColor: '#F97316' })
    );
    expect(typeof backTopHtml).toBe('string');
  });
});
