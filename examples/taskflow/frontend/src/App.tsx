import { Header } from "./components/Header";
import { StatsPanel } from "./components/StatsPanel";
import { TaskForm } from "./components/TaskForm";
import { TaskList } from "./components/TaskList";
import { useTasks } from "./hooks/useTasks";

export default function App() {
  const { tasks, stats, loading, error, reload, addTask, moveTask, removeTask } = useTasks();

  return (
    <main className="app">
      <Header onRefresh={() => void reload()} loading={loading} />
      <StatsPanel stats={stats} loading={loading} />
      <TaskForm onSave={addTask} />
      {error ? <p className="error">{error}</p> : null}
      <TaskList tasks={tasks} onMove={moveTask} onDelete={removeTask} />
    </main>
  );
}
