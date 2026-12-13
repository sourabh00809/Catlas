import type { Task, TaskStatus } from "../types";
import { sortByPriority } from "../utils/format";
import { TaskCard } from "./TaskCard";

interface TaskListProps {
  tasks: Task[];
  onMove: (task: Task, status: TaskStatus) => void;
  onDelete: (task: Task) => void;
}

export function TaskList({ tasks, onMove, onDelete }: TaskListProps) {
  if (tasks.length === 0) {
    return (
      <div className="empty">
        <h2>No tasks yet</h2>
        <p>Create your first task above. It will appear here immediately.</p>
      </div>
    );
  }
  return (
    <section className="task-list" aria-label="Tasks">
      {sortByPriority(tasks).map((task) => (
        <TaskCard key={task.id} task={task} onMove={onMove} onDelete={onDelete} />
      ))}
    </section>
  );
}
