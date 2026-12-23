import { defineWidget } from '@firstform/campus-hub-widget-sdk';

/**
 * Loaded by every host that reads the widget catalogue, so it must stay free
 * of component and library imports.
 */
export default defineWidget({
  manifest: {
    type: 'macos-stocks',
    name: 'macOS Stocks',
    description: 'Aqua-style stock tape and trend chart, with prices from your own source',
    icon: 'coins',
    minW: 3,
    minH: 3,
    defaultW: 4,
    defaultH: 3,
    tags: ['retro', 'info'],
    acceptsSources: [{ propName: 'apiUrl', types: ['api'], capabilityHint: 'A stock endpoint returning quotes and chart points.' }],
    defaultProps: {
      apiUrl: '',
      symbols: 'AAPL,MSFT,NVDA,GOOG',
      range: '6mo',
    },
  },
  load: () => import('./MacOSStocks'),
  loadOptions: () => import('./MacOSStocksOptions'),
});

