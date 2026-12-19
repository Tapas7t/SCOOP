import { fireEvent, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScrollToTop } from '../../components/ScrollToTop';
import { authValue, renderWithAuth } from '../../test/renderWithAuth';
import { LandingPage } from '../landing/LandingPage';
import { CookiePolicyPage } from './CookiePolicyPage';
import { RefundPolicyPage } from './RefundPolicyPage';
import { TermsOfServicePage } from './TermsOfServicePage';
import { COOKIE_CONSENT_KEY, readCookieConsent } from './cookieConsent';

describe('Legal pages and cookie consent', () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it('renders /terms, /refund-policy, and /cookie-policy without exposing platform login', () => {
    const { unmount } = renderWithAuth(
      <MemoryRouter initialEntries={['/terms']}>
        <Routes>
          <Route path="/terms" element={<TermsOfServicePage />} />
          <Route path="/refund-policy" element={<RefundPolicyPage />} />
          <Route path="/cookie-policy" element={<CookiePolicyPage />} />
        </Routes>
      </MemoryRouter>,
      authValue({ status: 'anonymous', user: null }),
    );
    expect(screen.getByRole('heading', { name: 'Terms of Service' })).toBeInTheDocument();
    expect(document.querySelector('a[href="/platform/login"]')).toBeNull();
    unmount();

    const refund = renderWithAuth(
      <MemoryRouter initialEntries={['/refund-policy']}>
        <Routes>
          <Route path="/refund-policy" element={<RefundPolicyPage />} />
        </Routes>
      </MemoryRouter>,
      authValue({ status: 'anonymous', user: null }),
    );
    expect(screen.getByRole('heading', { name: 'Refund Policy' })).toBeInTheDocument();
    refund.unmount();

    renderWithAuth(
      <MemoryRouter initialEntries={['/cookie-policy']}>
        <Routes>
          <Route path="/cookie-policy" element={<CookiePolicyPage />} />
        </Routes>
      </MemoryRouter>,
      authValue({ status: 'anonymous', user: null }),
    );
    expect(screen.getByRole('heading', { name: 'Cookie Policy' })).toBeInTheDocument();
    expect(screen.getAllByText(/scoop_rt/).length).toBeGreaterThan(0);
  });

  it('does not record consent before action or when closing preferences without saving', () => {
    renderWithAuth(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/cookie-policy" element={<CookiePolicyPage />} />
        </Routes>
      </MemoryRouter>,
      authValue({ status: 'anonymous', user: null }),
    );

    expect(window.localStorage.getItem(COOKIE_CONSENT_KEY)).toBeNull();
    expect(screen.getByRole('region', { name: 'Cookie consent' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /customize preferences/i }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('Always active')).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /close cookie preferences without saving/i }),
    );
    expect(window.localStorage.getItem(COOKIE_CONSENT_KEY)).toBeNull();
    expect(screen.getByRole('region', { name: 'Cookie consent' })).toBeInTheDocument();
  });

  it('persists Accept All, Reject Non-Essential, and footer reopening to change consent', () => {
    renderWithAuth(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/terms" element={<TermsOfServicePage />} />
          <Route path="/refund-policy" element={<RefundPolicyPage />} />
          <Route path="/cookie-policy" element={<CookiePolicyPage />} />
        </Routes>
      </MemoryRouter>,
      authValue({ status: 'anonymous', user: null }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Accept All' }));
    expect(readCookieConsent()?.decision).toBe('accepted');
    expect(readCookieConsent()?.categories.functional).toBe(true);
    expect(screen.queryByRole('region', { name: 'Cookie consent' })).toBeNull();

    // Reopen from footer and withdraw functional consent
    fireEvent.click(screen.getByRole('button', { name: 'Cookie preferences' }));
    const functionalSwitch = screen.getByRole('switch', { name: 'Functional' });
    expect(functionalSwitch).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(functionalSwitch);
    expect(functionalSwitch).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'Save Preferences' }));
    expect(readCookieConsent()?.decision).toBe('custom');
    expect(readCookieConsent()?.categories.functional).toBe(false);
  });

  it('persists Reject Non-Essential and saved preferences across remount (reload)', () => {
    const first = renderWithAuth(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
        </Routes>
      </MemoryRouter>,
      authValue({ status: 'anonymous', user: null }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Reject Non-Essential' }));
    expect(readCookieConsent()?.decision).toBe('rejected');
    expect(readCookieConsent()?.categories.functional).toBe(false);
    first.unmount();

    // Simulate page reload: banner stays hidden and functional remains false
    renderWithAuth(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
        </Routes>
      </MemoryRouter>,
      authValue({ status: 'anonymous', user: null }),
    );
    expect(screen.queryByRole('region', { name: 'Cookie consent' })).toBeNull();
    expect(readCookieConsent()?.decision).toBe('rejected');
  });

  it('resets scroll to top (0, 0) on every legal/landing navigation and sets manual scrollRestoration', () => {
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const hadScrollRestoration = 'scrollRestoration' in window.history;
    if (!hadScrollRestoration) {
      Object.defineProperty(window.history, 'scrollRestoration', {
        configurable: true,
        writable: true,
        value: 'auto',
      });
    }

    renderWithAuth(
      <MemoryRouter initialEntries={['/']}>
        <ScrollToTop />
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/terms" element={<TermsOfServicePage />} />
          <Route path="/refund-policy" element={<RefundPolicyPage />} />
          <Route path="/cookie-policy" element={<CookiePolicyPage />} />
        </Routes>
      </MemoryRouter>,
      authValue({ status: 'anonymous', user: null }),
    );

    expect(window.history.scrollRestoration).toBe('manual');
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' });
    scrollToSpy.mockClear();

    // Landing -> Terms
    fireEvent.click(screen.getByRole('link', { name: 'Terms of Service' }));
    expect(screen.getByRole('heading', { name: 'Terms of Service' })).toBeInTheDocument();
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' });
    scrollToSpy.mockClear();

    // Terms -> Refund Policy (via footer link)
    const refundLink = screen.getAllByRole('link', { name: 'Refund Policy' }).at(-1);
    expect(refundLink).toBeDefined();
    if (refundLink) fireEvent.click(refundLink);
    expect(screen.getByRole('heading', { name: 'Refund Policy' })).toBeInTheDocument();
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' });
    scrollToSpy.mockClear();

    // Refund Policy -> Cookie Policy (via footer link)
    const cookieLink = screen.getAllByRole('link', { name: 'Cookie Policy' }).at(-1);
    expect(cookieLink).toBeDefined();
    if (cookieLink) fireEvent.click(cookieLink);
    expect(screen.getByRole('heading', { name: 'Cookie Policy' })).toBeInTheDocument();
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' });
    scrollToSpy.mockClear();

    // Cookie Policy -> Landing (via Home footer link)
    fireEvent.click(screen.getByRole('link', { name: 'Home' }));
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, left: 0, behavior: 'instant' });

    scrollToSpy.mockRestore();
    if (!hadScrollRestoration) {
      Reflect.deleteProperty(window.history, 'scrollRestoration');
    }
  });
});
