// Definitions are deferred and order-independent: `pi := 4` overrides the
// constant, and `pi * 2` is 8 regardless of statement order.
// Run: npx tsx examples/deferred.ts
import { createMath } from '../src/main.js';

console.log(
  "evaluateAll(['pi * 2', 'pi := 4']) =>",
  createMath().evaluateAll(['pi * 2', 'pi := 4'])
);
