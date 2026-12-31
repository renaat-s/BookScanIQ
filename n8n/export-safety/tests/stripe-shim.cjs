// Stands in for Stripe. globalThis.testPlan is the plan the customer has: null for none, "down" when Stripe can't be reached.
const products = { starter: "prod_UFAjHWpuf52UEL", solo: "prod_Ux0JqEpkSviKSJ", enterprise: "prod_UFAkdM7qvMUtYv" };
module.exports = class {
  customers = { list: async () => { if (globalThis.testPlan === "down") throw new Error("Stripe is down"); return { data: [{ id: "c" }] }; } };
  subscriptions = { list: async () => ({ data: globalThis.testPlan ? [{ items: { data: [{ price: { product: products[globalThis.testPlan] } }] } }] : [] }) };
};
