import { describe, it, expect, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import { dbAdapter } from '../src/services/databaseAdapter';
import { AnimatedPrice } from '../src/components/ui/AnimatedPrice';
import { QRWelcomeOverlay } from '../src/components/common/QRWelcomeOverlay';
import { InstantServiceBar } from '../src/components/common/InstantServiceBar';
import { TableSession } from '../src/types';

describe('QR Scan Welcome Animation, Dynamic Live Price & Instant Table Requests', () => {
  beforeEach(() => {
    if (typeof localStorage !== 'undefined') {
      localStorage.clear();
    }
  });

  it('PRICE-01: AnimatedPrice renders formatted INR currency with tabular-nums', () => {
    const html = renderToStaticMarkup(
      React.createElement(AnimatedPrice, { amount: 499.5, className: 'text-brand-orange' })
    );

    expect(html).toContain('tabular-nums');
    expect(html).toContain('text-brand-orange');
    expect(html).toContain('499');
  });

  it('QR-WELCOME-01: QRWelcomeOverlay renders welcome animation, live menu snapshot, and instant actions when open', () => {
    const restaurant = dbAdapter.getRestaurant();
    const table = dbAdapter.getTables()[0];

    const html = renderToStaticMarkup(
      React.createElement(QRWelcomeOverlay, {
        isOpen: true,
        restaurant,
        table,
        isTableVerified: true,
        availableDishCount: 18,
        lowestDishPrice: 120,
        liveSessionTotal: 640,
        onDismiss: () => {},
        onInstantRequest: async () => {},
      })
    );

    expect(html).toContain('qr-welcome-backdrop');
    expect(html).toContain('qr-welcome-card');
    expect(html).toContain('qr-welcome-ring');
    expect(html).toContain('qr-welcome-progress');
    expect(html.replace(/&amp;/g, '&')).toContain(`Welcome to ${restaurant.name}`);
    expect(html).toContain(`Table ${table.table_number} Connected`);
    expect(html).toContain('18 Dishes');
    expect(html).toContain('Current Table Total');
    expect(html).toContain('640');
    expect(html).toContain('Explore Live Menu');
    expect(html).toContain('Request Water');
    expect(html).toContain('Call Waiter');
  });

  it('QR-WELCOME-02: QRWelcomeOverlay renders nothing when closed', () => {
    const restaurant = dbAdapter.getRestaurant();
    const html = renderToStaticMarkup(
      React.createElement(QRWelcomeOverlay, {
        isOpen: false,
        restaurant,
        table: null,
        isTableVerified: false,
        availableDishCount: 10,
        lowestDishPrice: 99,
        liveSessionTotal: 0,
        onDismiss: () => {},
      })
    );

    expect(html).toBe('');
  });

  it('INSTANT-REQ-01: InstantServiceBar renders 1-tap request buttons in card and compact modes', () => {
    const cardHtml = renderToStaticMarkup(
      React.createElement(InstantServiceBar, {
        tableSessionId: 'ses-test-1',
        tableNumber: 'T-04',
        variant: 'card',
      })
    );

    expect(cardHtml).toContain('Instant Table Requests');
    expect(cardHtml).toContain('instant-req-CALL_WAITER');
    expect(cardHtml).toContain('instant-req-WATER');
    expect(cardHtml).toContain('instant-req-REQUEST_BILL');
    expect(cardHtml).toContain('instant-req-CUTLERY');
    expect(cardHtml).toContain('Call Waiter');
    expect(cardHtml).toContain('Water Refill');
    expect(cardHtml).toContain('Request Bill');
    expect(cardHtml).toContain('Extra Cutlery');

    const compactHtml = renderToStaticMarkup(
      React.createElement(InstantServiceBar, {
        tableSessionId: 'ses-test-1',
        tableNumber: 'T-04',
        variant: 'compact',
      })
    );

    expect(compactHtml).toContain('instant-req-WATER');
    expect(compactHtml).toContain('Water');
    expect(compactHtml).toContain('Cutlery');
  });

  it('INSTANT-REQ-02: dbAdapter.createServiceRequestAsync dispatches WATER, CUTLERY, REQUEST_BILL, and CALL_WAITER alerts', async () => {
    const restaurant = dbAdapter.getRestaurant();
    const table = dbAdapter.getTables()[0];
    const session: TableSession = {
      id: `ses-instant-${Date.now()}`,
      restaurant_id: restaurant.id,
      table_id: table.id,
      table,
      session_token: `tok-instant-${Date.now()}`,
      status: 'ACTIVE',
      opened_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };
    (dbAdapter as unknown as { sessions: TableSession[] }).sessions.push(session);

    const waterReq = await dbAdapter.createServiceRequestAsync({
      tableSessionId: session.id,
      requestType: 'WATER',
      notes: 'Drinking water refill',
    });
    const cutleryReq = await dbAdapter.createServiceRequestAsync({
      tableSessionId: session.id,
      requestType: 'CUTLERY',
      notes: 'Extra cutlery & napkins',
    });
    const billReq = await dbAdapter.createServiceRequestAsync({
      tableSessionId: session.id,
      requestType: 'REQUEST_BILL',
    });
    const waiterReq = await dbAdapter.createServiceRequestAsync({
      tableSessionId: session.id,
      requestType: 'CALL_WAITER',
    });

    expect(waterReq.request_type).toBe('WATER');
    expect(waterReq.table_session_id).toBe(session.id);
    expect(cutleryReq.request_type).toBe('CUTLERY');
    expect(billReq.request_type).toBe('REQUEST_BILL');
    expect(waiterReq.request_type).toBe('CALL_WAITER');

    const activeCalls = dbAdapter.getActiveWaiterCallForSession(session.id);
    expect(activeCalls).toBeDefined();
    expect(activeCalls?.table_session_id).toBe(session.id);
  });
});
