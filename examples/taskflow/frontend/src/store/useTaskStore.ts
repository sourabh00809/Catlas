import { create } from "zustand";

import * as api from "../api/client";
import type { Task, TaskInput, TaskStats, TaskStatus } from "../types";

interface TaskState {
  tasks: Task[];
  stats: TaskStats | null;
  loading: boolean;
  error: string | null;
  loadTasks: (status?: TaskStatus) => Promise<void>;
  addTask: (input: TaskInput) => Promise<void>;
  moveTask: (task: Task, status: TaskStatus) => Promise<void>;
  removeTask: (task: Task) => Promise<void>;
}

const emptyStats: TaskStats = { todo: 0, doing: 0, done: 0, total: 0 };

export const useTaskStore = create<TaskState>((set, get) => ({
  tasks: [],
  stats: emptyStats,
  loading: false,
  error: null,

  loadTasks: async (status) => {
    set({ loading: true, error: null });
    try {
      const [tasks, stats] = await Promise.all([api.getTasks(status), api.getTaskStats()]);
      set({ tasks, stats, loading: false });
    } catch (error) {
      set({ error: (error as Error).message, loading: false });
    }
  },

  addTask: async (input) => {
    try {
      const task = await api.createTask(input);
      set({ tasks: [task, ...get().tasks], error: null });
      await get().loadTasks();
    } catch (error) {
      set({ error: (error as Error).message });
    }
  },

  moveTask: async (task, status) => {
    const updated = await api.updateTask(task.id, { status });
    set({ tasks: get().tasks.map((item) => (item.id === updated.id ? updated : item)) });
    const stats = await api.getTaskStats();
    set({ stats });
  },

  removeTask: async (task) => {
    await api.deleteTask(task.id);
    set({ tasks: get().tasks.filter((item) => item.id !== task.id) });
    const stats = await api.getTaskStats();
    set({ stats });
  },
}));
