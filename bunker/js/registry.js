// registry.js — modules register their load-time work here; main.js runs the registrations in import order.
export const inits = [];
export function register(name, fn) { inits.push({ name, fn }); }
