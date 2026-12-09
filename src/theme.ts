import { createLightTheme } from '@fluentui/react-components';
import type { BrandVariants, Theme } from '@fluentui/react-components';

// Red brand ramp, anchored on #c8102e at 80.
const red: BrandVariants = {
  10: '#070001',
  20: '#2e0509',
  30: '#4d0711',
  40: '#660918',
  50: '#800b1e',
  60: '#9a0d24',
  70: '#b00f29',
  80: '#c8102e',
  90: '#d12a44',
  100: '#d9425a',
  110: '#e05a6e',
  120: '#e67384',
  130: '#ec8c9a',
  140: '#f1a5b0',
  150: '#f6bfc6',
  160: '#fad9dd',
};

const base = createLightTheme(red);

/** Keeps every status colour inside red, black and white: no green, yellow or blue banners. */
const neutralStatus = (prefix: string, fg: string, bg: string, border: string) =>
  Object.fromEntries(
    Object.keys(base)
      .filter((k) => k.startsWith(prefix))
      .map((k) => [k, k.includes('Foreground') ? fg : k.includes('Border') ? border : bg]),
  );

export const bpTheme: Theme = {
  ...base,
  ...neutralStatus('colorStatusSuccess', '#111111', '#f2f2f2', '#111111'),
  ...neutralStatus('colorStatusWarning', '#a50d25', '#fdecee', '#c8102e'),
  ...neutralStatus('colorPaletteGreen', '#111111', '#f2f2f2', '#111111'),
  ...neutralStatus('colorPaletteYellow', '#a50d25', '#fdecee', '#c8102e'),
  ...neutralStatus('colorPaletteDarkOrange', '#a50d25', '#fdecee', '#c8102e'),
};
