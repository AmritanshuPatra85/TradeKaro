// Site-wide notice shown above every page while the backend migration runs.
// Remove <MaintenanceBanner /> from app/layout.tsx once the migration is done.
export function MaintenanceBanner() {
  return (
    <div className="maintenance-banner" role="status">
      <p>
        <span aria-hidden="true">🚧</span> <strong>Backend migration in progress.</strong>{" "}
        TradeKaro&apos;s trading engine is being moved to new cloud infrastructure. Live prices, orders and
        leaderboards will be back shortly. Sign-in and the interface are available meanwhile.
      </p>
    </div>
  );
}
