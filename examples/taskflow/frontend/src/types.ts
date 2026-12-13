export type TaskStatus = "todo" | "doing" | "done";
export type TaskPriority = "low" | "medium" | "high";

export interface Task {
  id: number;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  owner_email: string | null;
  created_at: string;
}

export interface TaskStats {
  todo: number;
  doing: number;
  done: number;
  total: number;
}

export interface TaskInput {
  title: string;
  description?: string;
  priority?: TaskPriority;
  owner_email?: string | null;
}
