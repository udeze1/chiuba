// V1 PRODUCT SCOPE (founder decision, recorded 14 December 2026): the Emergency Fund / reserve is NOT part of V1. This single switch hides its customer-facing surfaces. The server enforces the same scope
// (EMERGENCY_FUND_ENABLED is off by default in the backend: no skim, no cover, no debt, and the Emergency Fund view answers 404), so hiding it here is a presentation of what the server already does, never the control itself.
export const V1_SCOPE = { emergencyFund: false } as const;
