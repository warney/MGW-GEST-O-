import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DEMO_MENU_SECTIONS,
  FAQ_ENTRIES,
  MENU_STAGE_DEFINITIONS,
  PLAN_INCLUDED_ITEMS,
  PLAN_PRICING,
  SYSTEM_MODULES,
  WHATSAPP_SUPPORT_URL,
  getSegmentProfile,
  reorderDemoSections,
  resolveMenuStagePreview,
} from './landingLogic';

test('pricing and support constants match official MGW rules', () => {
  assert.equal(PLAN_PRICING.monthlyPriceLabel, 'R$ 49,90');
  assert.equal(PLAN_PRICING.trialDays, 3);
  assert.equal(PLAN_PRICING.commissionPercent, 0);
  assert.equal(WHATSAPP_SUPPORT_URL, 'https://wa.me/559292845161');
  assert.ok(PLAN_INCLUDED_ITEMS.length >= 6);
  assert.ok(FAQ_ENTRIES.length >= 5);
});

test('reorderDemoSections moves sections cleanly within bounds', () => {
  const movedDown = reorderDemoSections(DEFAULT_DEMO_MENU_SECTIONS, 0, 'down');
  assert.equal(movedDown[0].id, 'combos');
  assert.equal(movedDown[1].id, 'best_sellers');

  const movedUp = reorderDemoSections(movedDown, 1, 'up');
  assert.equal(movedUp[0].id, 'best_sellers');

  const boundaryTop = reorderDemoSections(DEFAULT_DEMO_MENU_SECTIONS, 0, 'up');
  assert.deepEqual(
    boundaryTop.map((s) => s.id),
    DEFAULT_DEMO_MENU_SECTIONS.map((s) => s.id),
  );
});

test('resolveMenuStagePreview switches between light and dark screenshots on stage 0', () => {
  const lightPreview = resolveMenuStagePreview(0, 'light');
  assert.equal(lightPreview.screenshotKey, 'menu_light');
  assert.equal(lightPreview.usesDarkFrame, false);

  const darkPreview = resolveMenuStagePreview(0, 'dark');
  assert.equal(darkPreview.screenshotKey, 'menu_dark');
  assert.equal(darkPreview.usesDarkFrame, true);

  const orderingPreview = resolveMenuStagePreview(1, 'dark');
  assert.equal(orderingPreview.screenshotKey, 'menu_order_admin');
  assert.equal(orderingPreview.stage.frameKind, 'desktop');

  const checkoutPreview = resolveMenuStagePreview(2, 'light');
  assert.equal(checkoutPreview.screenshotKey, 'menu_checkout');
  assert.equal(checkoutPreview.stage.frameKind, 'phone');

  const ordersPreview = resolveMenuStagePreview(99, 'light');
  assert.equal(ordersPreview.screenshotKey, 'orders_admin');
  assert.equal(ordersPreview.stage.step, MENU_STAGE_DEFINITIONS[3].step);
});

test('segment profiles and system modules expose complete domain coverage', () => {
  const lanchonete = getSegmentProfile('lanchonete');
  const adega = getSegmentProfile('adega');
  assert.match(lanchonete.tabLabel, /Lanchonetes/i);
  assert.match(adega.tabLabel, /Adegas/i);
  assert.ok(lanchonete.outcomes.length >= 4);
  assert.ok(adega.outcomes.length >= 4);

  const moduleKeys = SYSTEM_MODULES.map((m) => m.key);
  assert.deepEqual(moduleKeys, ['financeiro', 'pedidos', 'mgw_ai', 'despesas']);
});
