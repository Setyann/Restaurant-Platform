// Plan -> features. The database enforces the limits (place_order, plan_limits);
// this file decides what the UI shows.
export const PLANS = {
  free: { label: 'Free', ordering: false, staffWindow: false, stockStatus: false, allLanguages: false },
  lite: { label: 'Lite', ordering: false, staffWindow: false, stockStatus: true, allLanguages: true },
  standard: { label: 'Standard', ordering: true, staffWindow: true, stockStatus: true, allLanguages: true }
}

export function normalizePlan(plan) {
  return typeof plan === 'string' && Object.hasOwn(PLANS, plan) ? plan : 'free'
}

export function hasFeature(plan, feature) {
  return PLANS[normalizePlan(plan)][feature] === true
}
