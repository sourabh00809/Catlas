import type { Task, TaskPriority } from "../types";

const priorityOrder: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 };

export function formatDate(value: string): string {
  return new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function sortByPriority(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => priorityOrder[a.priority] - priorityOrder[b.priority]);
}
