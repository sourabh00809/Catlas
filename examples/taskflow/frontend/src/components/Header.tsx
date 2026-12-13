interface HeaderProps {
  onRefresh: () => void;
  loading: boolean;
}

export function Header({ onRefresh, loading }: HeaderProps) {
  return (
    <header className="app-header">
      <div>
        <p className="eyebrow">TaskFlow</p>
        <h1>Plan the week, one task at a time.</h1>
      </div>
      <button type="button" onClick={onRefresh} disabled={loading}>
        {loading ? "Refreshing…" : "Refresh"}
      </button>
    </header>
  );
}
