export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 10_000) return `${(value / 1_000).toFixed(0)}k`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  return `${Math.round(value * 100)}%`;
}

export function confidenceLabel(value: number | null | undefined): string {
  if (value === null || value === undefined) return "unknown";
  if (value >= 0.95) return "verified";
  if (value >= 0.8) return "likely";
  return "inferred";
}

export function titleCase(value: string): string {
  return value
    .replace(/[_-]+/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export function edgeTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    CONTAINS: "contains",
    IMPORTS: "imports",
    CALLS: "calls",
    RETURNS_TO: "returns to",
    PASSES_DATA_TO: "passes data",
    READS_FROM: "reads from",
    WRITES_TO: "writes to",
    EXTENDS: "extends",
    IMPLEMENTS: "implements",
    USES: "uses",
    TRIGGERS: "triggers",
    HANDLES: "handles",
    TESTS: "tests",
    REQUESTS: "requests",
  };
  return labels[type] ?? titleCase(type);
}

export function shortPath(path: string | null | undefined, segments = 3): string {
  if (!path) return "";
  const normalized = path.replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length <= segments) return normalized;
  return `…/${parts.slice(-segments).join("/")}`;
}

export function lineLabel(filePath: string | null | undefined, line: number | null | undefined): string {
  if (!filePath) return "";
  return line ? `${shortPath(filePath)}:${line}` : shortPath(filePath);
}

export function relativeTime(iso: string | null | undefined): string {
  if (!iso) return "never";
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "unknown";
  const seconds = Math.round((Date.now() - then) / 1000);
  if (seconds < 45) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(then).toLocaleDateString();
}

export function projectStatusTone(status: string): "success" | "warning" | "danger" | "muted" {
  if (status === "ready") return "success";
  if (status === "scanning") return "warning";
  if (status === "error") return "danger";
  return "muted";
}

export function truncate(value: string, length = 60): string {
  if (value.length <= length) return value;
  return `${value.slice(0, Math.max(0, length - 1))}…`;
}
