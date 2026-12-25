/**
 * The GPU accuracy check's page (tickets 0290, 2740), `gpu-check.html`
 * on the dev server: the check alone, outside the site.
 */
import { renderGpuCheck } from './pages/gpu-check.js';
import { initSiteTheme } from './site-theme.js';

initSiteTheme();
renderGpuCheck(document.getElementById('app')!);
