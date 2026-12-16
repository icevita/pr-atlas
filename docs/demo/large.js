// Deterministic sample shared by the diff page and both panel modes.
(() => {
  const d = window.PA_DEMO;
  delete d.atlas._meta.seconds;
  delete d.atlas._meta.usage;
  if (new URLSearchParams(window.top.location.search).get('size') === '17') return;
  const paths = [], changes = [];
  for (let i = 1; i <= 1983; i++) {
    const path = 'fixtures/checkout/merchant-' + String(i).padStart(4, '0') + '.json';
    paths.push(path);
    changes.push(`diff --git a/${path} b/${path}
--- a/${path}
+++ b/${path}
@@ -1,3 +1,4 @@
 {
+  "idempotencyKey": "checkout-${i}",
   "merchantId": ${i}
 }`);
  }
  d.diff = d.diff.trimEnd() + '\n' + changes.join('\n') + '\n';
  d.atlas.skim.unshift({title:'Checkout test fixtures', paths,
    note:'Each merchant fixture adds a unique checkout key. Spot-check the pattern and check what happens when a request has no key.'});
  d.atlas.summary = 'Can a retry charge a customer twice? Follow the **payment key** from checkout to Stripe, then check the retry logic and support log. The other 1,983 edits repeat one fixture change.';
})();
