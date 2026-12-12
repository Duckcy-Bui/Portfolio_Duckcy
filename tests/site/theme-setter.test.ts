import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initSite, setTheme } from '../../src/scripts/site';

const cleanups: Array<() => void> = [];

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  })));
  document.body.className = '';
  document.body.innerHTML = `<div id="theme-brand">
    <button id="theme-pill-btn" aria-controls="theme-picker"><span id="theme-pill-label"></span></button>
    <div id="theme-picker" role="menu">
      <button class="theme-picker-item" data-theme-key="dark">Dark</button>
      <button class="theme-picker-item" data-theme-key="forest">Forest</button>
    </div>
  </div><button id="outside">Outside</button>`;
  document.documentElement.removeAttribute('data-theme');
  localStorage.clear();
});

afterEach(() => {
  cleanups.splice(0).reverse().forEach((cleanup) => cleanup());
  vi.unstubAllGlobals();
});

describe('setTheme', () => {
  it('applies, persists and announces a theme once without moving focus', () => {
    cleanups.push(initSite());
    const announce = vi.fn();
    document.addEventListener('portfolio:themechange', announce);
    cleanups.push(() => document.removeEventListener('portfolio:themechange', announce));
    const outside = document.querySelector<HTMLButtonElement>('#outside')!;
    outside.focus();

    setTheme('forest');

    expect(document.documentElement.dataset.theme).toBe('forest');
    expect(document.body.classList.contains('theme-forest')).toBe(true);
    expect(document.querySelector('#theme-pill-label')?.textContent).toBe('Forest Terminal');
    expect(document.querySelector('[data-theme-key="forest"]')?.getAttribute('aria-checked')).toBe('true');
    expect(localStorage.getItem('portfolio-theme')).toBe('forest');
    expect(announce).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ detail: { theme: 'forest' } }));
    expect(document.activeElement).toBe(outside);
  });

  it('does nothing before initSite', () => {
    setTheme('forest');

    expect(document.documentElement.dataset.theme).toBeUndefined();
    expect(document.body.classList.contains('theme-forest')).toBe(false);
    expect(localStorage.getItem('portfolio-theme')).toBeNull();
  });

  it('does nothing after the active site is cleaned up', () => {
    const previousCleanup = initSite();
    cleanups.push(previousCleanup);
    const cleanup = initSite();
    cleanups.push(cleanup);

    previousCleanup();
    setTheme('forest');
    cleanup();
    setTheme('light');

    expect(document.documentElement.dataset.theme).toBe('forest');
    expect(localStorage.getItem('portfolio-theme')).toBe('forest');
  });

  it('falls back to dark for an unknown value just like a header click', () => {
    cleanups.push(initSite());
    const forest = document.querySelector<HTMLButtonElement>('[data-theme-key="forest"]')!;
    forest.dataset.themeKey = 'unknown';
    forest.click();
    const headerPreference = localStorage.getItem('portfolio-theme');

    setTheme('forest');
    setTheme('unknown' as Parameters<typeof setTheme>[0]);

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.body.classList.contains('theme-forest')).toBe(false);
    expect(document.querySelector('#theme-pill-label')?.textContent).toBe('Outer Space');
    expect(localStorage.getItem('portfolio-theme')).toBe(headerPreference);
  });
});
