/** Production cannot opt out of subscription checks through a development flag. */
export function requiresSubscription(): boolean {
  return (
    process.env.NODE_ENV === 'production' ||
    process.env.BILLING_REQUIRE_SUBSCRIPTION === 'true'
  );
}
