test("checkout reconciliation retains the lock when any provider reference is ambiguous", async () => {
  const secondRef = "INCLURA_CHECKOUT_SECOND_12345";
  fixture.records.set(`advertisingPackageCheckouts/${secondRef}`, {
    txRef: secondRef, campaignId, packageId: "small", userId: uid,
    customerEmail: email, amount: 49, currency: "USD",
    paymentStatus: "pending", gateway: "flutterwave",
  });
  const response = await fetch(`${baseUrl}/reconcile-checkouts`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer integration-user-token" },
    body: JSON.stringify({ campaignId }),
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.success, true);
  assert.equal(result.lockRetained, true);
  assert.ok(result.outcomes.some((item) => item.outcome === "successful"));
  assert.ok(result.outcomes.some((item) => item.outcome === "unknown"));
  assert.equal(fixture.records.get(`advertisingPackageCheckoutLocks/${campaignId}`).paymentStatus, "pending");
  assert.equal(fixture.records.get(`advertisingPackageCheckouts/${txRef}`).paymentStatus, "pending");
  assert.equal(fixture.records.get(`advertisingPackageCheckouts/${secondRef}`).paymentStatus, "pending");
});

