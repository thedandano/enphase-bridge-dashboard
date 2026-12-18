import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import App from '@/App';
import { DisplayPrefsProvider } from '@/context/DisplayPrefsProvider';

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', () => new Promise(() => {}));
});

describe('App dashboard panel visibility', () => {
  it('orders Your bill, Energy Flow, Inverter Performance, then Array layout', () => {
    render(
      <DisplayPrefsProvider>
        <App />
      </DisplayPrefsProvider>,
    );
    const headings = screen.getAllByRole('heading').map((h) => h.textContent ?? '');
    const order = [/Your bill/, /Energy Flow/i, /Inverter Performance/i, /Array layout/i]
      .map((pattern) => headings.findIndex((text) => pattern.test(text)));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('puts the billing year estimate before the selected-range cost in one bill section', () => {
    render(
      <DisplayPrefsProvider>
        <App />
      </DisplayPrefsProvider>,
    );
    const bill = screen.getByRole('region', { name: 'Your bill' });
    const headings = within(bill).getAllByRole('heading').map((h) => h.textContent ?? '');
    expect(headings).toEqual(['Your bill', 'Billing year estimate', 'Cost for TODAY']);
  });

  it('shows only the billing year estimate when Cost Over Time is off', () => {
    localStorage.setItem('displayPrefs.visible.costTimeline', 'false');
    render(
      <DisplayPrefsProvider>
        <App />
      </DisplayPrefsProvider>,
    );
    expect(screen.getByRole('heading', { name: 'Billing year estimate' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /Cost for/ })).toBeNull();
  });

  it('hides the bill section when both cost toggles are off', () => {
    localStorage.setItem('displayPrefs.visible.costTimeline', 'false');
    localStorage.setItem('displayPrefs.visible.trueup', 'false');
    render(
      <DisplayPrefsProvider>
        <App />
      </DisplayPrefsProvider>,
    );
    expect(screen.queryByRole('heading', { name: 'Your bill' })).toBeNull();
  });

  it('shows ArrayHealthPanel when both arrayHealth and trueup are visible (default)', () => {
    render(
      <DisplayPrefsProvider>
        <App />
      </DisplayPrefsProvider>,
    );
    // Array layout entry remains visible while readings load.
    expect(screen.getByRole('region', { name: 'Array layout' })).toBeInTheDocument();
    // TrueupPanel now renders inside ChartPanel.
    expect(screen.getByRole('heading', { name: 'Billing year estimate' })).toBeInTheDocument();
  });

  it('shows TrueupPanel and hides ArrayHealthPanel when only arrayHealth is false', () => {
    localStorage.setItem('displayPrefs.visible.arrayHealth', 'false');
    render(
      <DisplayPrefsProvider>
        <App />
      </DisplayPrefsProvider>,
    );
    expect(screen.queryByRole('region', { name: 'Array layout' })).toBeNull();
    // TrueupPanel still visible inside ChartPanel.
    expect(screen.getByRole('heading', { name: 'Billing year estimate' })).toBeInTheDocument();
  });

  it('shows ArrayHealthPanel and hides TrueupPanel when only trueup is false', () => {
    localStorage.setItem('displayPrefs.visible.trueup', 'false');
    render(
      <DisplayPrefsProvider>
        <App />
      </DisplayPrefsProvider>,
    );
    expect(screen.getByRole('region', { name: 'Array layout' })).toBeInTheDocument();
    // TrueupPanel heading absent, ArrayHealthPanel still renders below charts.
    expect(screen.queryByRole('heading', { name: 'Billing year estimate' })).toBeNull();
  });

  it('hides both panels when arrayHealth and trueup are both false', () => {
    localStorage.setItem('displayPrefs.visible.arrayHealth', 'false');
    localStorage.setItem('displayPrefs.visible.trueup', 'false');
    render(
      <DisplayPrefsProvider>
        <App />
      </DisplayPrefsProvider>,
    );
    expect(screen.queryByRole('region', { name: 'Array layout' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Billing year estimate' })).toBeNull();
  });
});

it('keeps the array layout on the dashboard selected period', () => {
  render(<DisplayPrefsProvider><App /></DisplayPrefsProvider>);
  const array = screen.getByRole('region', { name: 'Array layout' });
  expect(within(array).getByText(/TODAY · Estimated energy/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '24h' }));
  expect(within(array).getByText(/LAST 24H · Estimated energy/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '←' }));
  expect(within(array).getByText(/YESTERDAY · Estimated energy/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '7d' }));
  expect(within(array).getByText(/LAST 7 DAYS · Estimated energy/)).toBeInTheDocument();
});
