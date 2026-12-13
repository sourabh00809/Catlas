import type { TaskStats } from "../types";

interface StatsPanelProps {
  stats: TaskStats | null;
  loading: boolean;
}

// Intentionally duplicates the name used by TaskCard. Code Atlas should keep
// these two functions separate because they live in different files.
function formatDate(value: Date): string {
  return value.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

export function StatsPanel({ stats, loading }: StatsPanelProps) {
  const values = stats ?? { todo: 0, doing: 0, done: 0, total: 0 };
  const completion = values.total === 0 ? 0 : Math.round((values.done / values.total) * 100);

  return (
    <section className="stats" aria-label="Task statistics">
      <div className="stat">
        <span className="stat-value">{values.todo}</span>
        <span className="muted">To do</span>
      </div>
      <div className="stat">
        <span className="stat-value">{values.doing}</span>
        <span className="muted">In progress</span>
      </div>
      <div className="stat">
        <span className="stat-value">{values.done}</span>
        <span className="muted">Done</span>
      </div>
      <div className="stat">
        <span className="stat-value">{completion}%</span>
        <span className="muted">Complete</span>
      </div>
      <div className="stat">
        <span className="stat-value">{values.total}</span>
        <span className="muted">Total</span>
      </div>
      <p className="muted">
        {loading ? "Refreshing…" : `Updated at ${formatDate(new Date())}`}
      </p>
    </section>
  );
}
