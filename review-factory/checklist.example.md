---
repos: acme/payments, acme/ledger
paths: services/billing/, libs/money/
---

# Billing review notes

Money amounts are integers in minor units. Question any change that parses, rounds or converts an amount as a float.

## Where to look first

- **Ledger writes.** Follow a posting from the request handler to the commit. Every posting needs an idempotency key, and a retry must not post twice.
- **Currency.** Check each place that compares or adds amounts for a currency check before the arithmetic.
- **Refunds.** A refund may never exceed what was captured. Look for the guard, and for the test that fails without it.
