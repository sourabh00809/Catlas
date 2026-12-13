import { useEffect } from "react";

import { useTaskStore } from "../store/useTaskStore";

export function useTasks() {
  const tasks = useTaskStore((state) => state.tasks);
  const stats = useTaskStore((state) => state.stats);
  const loading = useTaskStore((state) => state.loading);
  const error = useTaskStore((state) => state.error);
  const loadTasks = useTaskStore((state) => state.loadTasks);
  const addTask = useTaskStore((state) => state.addTask);
  const moveTask = useTaskStore((state) => state.moveTask);
  const removeTask = useTaskStore((state) => state.removeTask);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  return { tasks, stats, loading, error, reload: loadTasks, addTask, moveTask, removeTask };
}
