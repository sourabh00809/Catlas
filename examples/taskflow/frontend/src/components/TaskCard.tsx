import { useState } from "react";

import type { Task, TaskStatus } from "../types";
import { formatDate } from "../utils/format";

interface TaskCardProps {
  task: Task;
  onMove: (task: Task, status: TaskStatus) => void;
  onDelete: (task: Task) => void;
}

const nextStatus: Record<TaskStatus, TaskStatus> = {
  todo: "doing",
  doing: "done",
  done: "todo",
};

export function TaskCard({ task, onMove, onDelete }: TaskCardProps) {
  const [busy, setBusy] = useState(false);

  const handleAction = (action: "move" | "delete") => {
    const handlers = {
      move: () => onMove(task, nextStatus[task.status]),
      delete: () => onDelete(task),
    };
    // Selected by a runtime string: Code Atlas cannot resolve this call.
    const handler = handlers[action];
    handler?.();
  };

  return (
    <article className={`task-card priority-${task.priority}`}>
      <header>
        <h3>{task.title}</h3>
        <span className={`badge badge-${task.status}`}>{task.status}</span>
      </header>
      {task.description ? <p>{task.description}</p> : null}
      <footer>
        <span className="muted">{formatDate(task.created_at)}</span>
        {task.owner_email ? <span className="muted">{task.owner_email}</span> : null}
        <div className="actions">
          <button type="button" disabled={busy} onClick={() => handleAction("move")}>
            Move to {nextStatus[task.status]}
          </button>
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              handleAction("delete");
              setBusy(false);
            }}
          >
            Delete
          </button>
        </div>
      </footer>
    </article>
  );
}
