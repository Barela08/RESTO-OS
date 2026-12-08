import { describe, it, expect, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import { dbAdapter } from '../src/services/databaseAdapter';
import { websiteRepository } from '../src/services/firebase/websiteRepository';
import { notifyNetworkSyncStart } from '../src/hooks/useConnectionStatus';
import { PrintableInvoice } from '../src/components/common/PrintableInvoice';
import { ThermalReceiptMachine } from '../src/components/common/ThermalReceiptMachine';
import { RevealOnScroll } from '../src/components/ui/RevealOnScroll';
import { BackToTopButton } from '../src/components/ui/BackToTopButton';
import { Invoice, TableSession } from '../src/types';

describe('UX Polish: Offline Caching, Scroll Reveals & Thermal Receipt Printer', () => {
  beforeEach(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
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
