// Phone-sized regression fixture for the modal focus events from an Android activity.
// Bundle with NODE_ENV=development and expo export:embed --platform web --dev true
// to retain the Android branch. Read document.body.dataset.result on completion.
import { createRoot } from 'react-dom/client';
import { AppState, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AmountPrivacy } from '../components/PersonalAmounts';
import { Positions } from '../components/MarketViews';
import { samplePortfolio } from './portfolio.fixture.mjs';

const { items, quotes } = samplePortfolio();
const checked = Date.parse('2026-12-01T06:15:00Z');
Date.now = () => checked;
for (const quote of Object.values(quotes)) {
  Object.assign(quote, { daily: true, at: Date.parse('2026-11-30T00:00:00Z'), checked });
}
quotes.NVDA.extended = { session: 'Overnight', price: 155, at: checked - 60000,
  source: 'Yahoo Finance', url: 'https://finance.yahoo.com/quote/NVDA/' };
const root = createRoot(document.getElementById('root'));
const windowFocus = new EventTarget();
const listen = AppState.addEventListener.bind(AppState);
AppState.addEventListener = (type, listener) => {
  if (type !== 'blur') return listen(type, listener);
  windowFocus.addEventListener(type, listener);
  return { remove: () => windowFocus.removeEventListener(type, listener) };
};
Platform.OS = 'android';
function render(active, all = false) {
  root.render(<SafeAreaProvider><AmountPrivacy enabled={all} screen={active ? 'Portfolio' : 'Brief'}>
    <Positions items={items} quotes={quotes} holding privateMode
      active={active} onAdd={() => {}} onOpen={() => {}} /></AmountPrivacy></SafeAreaProvider>);
}
const button = (name) => document.querySelector('[aria-label="' + name + '"]');
const modal = () => document.querySelector('[role="dialog"]');
async function wait(check, description) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (check()) return;
    await new Promise((next) => setTimeout(next, 30));
  }
  throw Error(description);
}
async function run() {
  render(true);
  await wait(() => button('Reveal portfolio totals'), 'Expected a masked portfolio');
  const open = async () => {
    button('See overnight value by holding').click();
    await wait(modal, 'Expected the holdings list after the first tap');
    windowFocus.dispatchEvent(new Event('blur'));
    await new Promise((next) => requestAnimationFrame(() => requestAnimationFrame(next)));
    const rows = modal()?.innerText;
    if (!rows || !items.every((item) => rows.includes(item.symbol)) ||
        !rows.includes('$310.00') || !rows.includes('20 shares × $10.00') || !rows.includes('Overnight trade')) {
      throw Error('Lost the breakdown or a holding when the dialog took window focus');
    }
  };
  await open();
  button('Close breakdown').click();
  await wait(() => !modal() && button('Reveal portfolio totals'), 'Expected Close to restore the masked card');
  button('Reveal overnight totals').click();
  await wait(() => !button('Reveal portfolio totals'), 'Expected the amount control to reveal the totals');
  await open();
  document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }));
  await wait(() => !modal() && button('Reveal portfolio totals'), 'Expected modal back to return to the masked card');
  await open();
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await wait(() => !modal() && button('Reveal portfolio totals'), 'Expected background to close and remask');
  delete document.visibilityState;
  document.dispatchEvent(new Event('visibilitychange'));
  await open();
  render(false);
  await wait(() => !modal(), 'Expected leaving Portfolio to close the list');
  render(true);
  await wait(() => button('Reveal portfolio totals') && !modal(), 'Expected a masked card on return');
  render(true, true);
  const reveal = () => button('Reveal NVDA position');
  const hidden = () => reveal() && !document.body.textContent.includes('2 shares') &&
    !document.body.textContent.includes('$300.00') && document.body.textContent.includes('$150.00');
  await wait(hidden, 'Position amounts leaked or the public quote was hidden');
  reveal().click();
  await wait(() => document.body.textContent.includes('2 shares'), 'Position did not reveal');
  windowFocus.dispatchEvent(new Event('blur'));
  await wait(hidden, 'Position did not mask on blur');
  reveal().click();
  await wait(() => !reveal(), 'Reveal failed');
  render(false, true);
  await wait(hidden, 'Position did not mask when switching tabs');
  render(true, true);
  await wait(hidden, 'Position was visible on return');
  button('See overnight value by holding').click();
  await wait(() => modal() && button('Reveal NVDA overnight position'), 'Missing private breakdown');
  if (modal().textContent.includes('$310.00')) throw Error('Private overnight value leaked');
}
run().then(() => { document.body.dataset.result = 'pass'; }, (error) => {
  document.body.dataset.result = error.message;
});
